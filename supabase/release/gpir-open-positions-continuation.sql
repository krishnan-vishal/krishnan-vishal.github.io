-- #1104. Delta to the already deployed current-only vacancy release. Apply
-- atomically through the existing reviewed main deployment; no historical content.
create or replace function gpir_vacancy_private.original_posting_day(p_value text)
returns date language plpgsql immutable strict set search_path='' as $$
declare d date;
begin
    if p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return null; end if;
    begin d:=p_value::date; exception when others then return null; end;
    if to_char(d,'YYYY-MM-DD')<>p_value then return null; end if;
    return d;
end $$;
revoke all on function gpir_vacancy_private.original_posting_day(text) from public,anon,authenticated;

create or replace function gpir_vacancy_private.enforce_original_posting()
returns trigger language plpgsql set search_path='' as $$
declare current_day date; prior_day date;
begin
    current_day:=gpir_vacancy_private.original_posting_day(new.listing #>> '{source,postedAt}');
    if tg_op='UPDATE' then
        prior_day:=gpir_vacancy_private.original_posting_day(old.listing #>> '{source,postedAt}');
        if prior_day is not null then current_day:=least(prior_day,current_day); end if;
    end if;
    if current_day is null or current_day>(now() at time zone 'UTC')::date
       or (current_day::timestamp at time zone 'UTC')+interval '14 days'<=now()
        then raise exception 'VACANCY_ORIGINAL_DATE_REQUIRED'; end if;
    new.listing:=jsonb_set(new.listing,'{source,postedAt}',to_jsonb(to_char(current_day,'YYYY-MM-DD')));
    new.expires_at:=least(new.expires_at,(current_day::timestamp at time zone 'UTC')+interval '14 days');
    return new;
end $$;
revoke all on function gpir_vacancy_private.enforce_original_posting() from public,anon,authenticated;
drop trigger if exists gpir_vacancy_original_posting on public.gpir_open_positions_active;
create trigger gpir_vacancy_original_posting before insert or update on public.gpir_open_positions_active
for each row execute function gpir_vacancy_private.enforce_original_posting();

-- A source transport/identity failure is not a closure. Store only the bounded
-- source identifiers in the existing private Core state; no new grants or scheduler.
alter table gpir_vacancy_private.release_state add column if not exists unavailable_sources text[] not null default '{}';

create or replace function gpir_vacancy_private.stage_cycle(p_body jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; base bigint;
begin
    if jsonb_typeof(p_body) is distinct from 'object'
       or coalesce(octet_length(p_body::text),0)>1800000
       or coalesce(p_body->>'baseGeneration','') !~ '^[0-9]{1,18}$'
       or jsonb_typeof(p_body->'sources') is distinct from 'array'
       or jsonb_typeof(p_body->'listings') is distinct from 'array'
       or jsonb_typeof(p_body->'retirements') is distinct from 'array'
       or jsonb_typeof(p_body->'marks') is distinct from 'array'
       or jsonb_array_length(p_body->'sources')>250
       or jsonb_array_length(p_body->'listings')>1500
       or jsonb_array_length(p_body->'retirements')>1500
       or jsonb_array_length(p_body->'marks')>2
       or exists(select 1 from jsonb_object_keys(p_body) as k(name)
          where name not in ('baseGeneration','sources','listings','retirements','marks','unavailableSources'))
       then raise exception 'VACANCY_RAW_INVALID'; end if;
    if p_body ? 'unavailableSources' then
        if jsonb_typeof(p_body->'unavailableSources') is distinct from 'array'
           or jsonb_array_length(p_body->'unavailableSources')>250
           or exists(select 1 from jsonb_array_elements(p_body->'unavailableSources') u(value)
               where jsonb_typeof(u.value)<>'string' or (u.value#>>'{}') !~ '^[a-z0-9-]{1,80}$'
               or not exists(select 1 from jsonb_array_elements(p_body->'sources') s(value)
                   where s.value->>'sourceId'=u.value#>>'{}'))
           or (select count(*)<>count(distinct value) from jsonb_array_elements(p_body->'unavailableSources'))
           then raise exception 'VACANCY_SOURCE_STATUS_INVALID'; end if;
    end if;
    base:=(p_body->>'baseGeneration')::bigint;
    -- Serialize RAW append quota, not the separate Core decision lock.
    perform pg_advisory_xact_lock(771810503201::bigint);
    if (select count(*) from gpir_vacancy_private.raw_cycles where created_at>clock_timestamp()-interval '1 hour')>=12
       then raise exception 'VACANCY_RAW_RATE_LIMIT'; end if;
    delete from gpir_vacancy_private.raw_cycles where created_at<clock_timestamp()-interval '24 hours';
    insert into gpir_vacancy_private.raw_cycles(base_generation,body,raw_digest)
    values(base,p_body,encode(sha256(convert_to(p_body::text,'UTF8')),'hex')) returning id into result;
    return result;
end;
$$;
create or replace function public.gpir_open_positions_cycle_state(p_sources jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object(
      'generation',s.generation::text,
      'sourceChanged',s.source_config is distinct from p_sources,
      'sourceConfig',coalesce(s.source_config,'[]'::jsonb),
      'unavailableSources',to_jsonb(s.unavailable_sources),
      'hasExpired',exists(select 1 from public.gpir_open_positions_active where expires_at<=now()),
      'schedule',public.gpir_open_positions_schedule_state(),
      'active',public.gpir_open_positions_active_records())
    from gpir_vacancy_private.release_state s where singleton
$$;

create or replace function public.gpir_open_positions_decide_cycle(p_raw_id uuid,p_approved_sources jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare raw gpir_vacancy_private.raw_cycles%rowtype;
    s gpir_vacancy_private.release_state%rowtype;
    item jsonb; mark text; accepted int:=0; retired int:=0; expired int:=0; unavailable text[];
begin
    perform pg_advisory_xact_lock(771810503202::bigint);
    select * into strict raw from gpir_vacancy_private.raw_cycles where id=p_raw_id for update;
    select * into strict s from gpir_vacancy_private.release_state where singleton for update;
    if raw.status<>'RAW' or raw.created_at<clock_timestamp()-interval '30 minutes'
       or raw.base_generation<>s.generation
       or raw.body->'sources' is distinct from p_approved_sources
       or raw.raw_digest<>encode(sha256(convert_to(raw.body::text,'UTF8')),'hex')
       then return jsonb_build_object('status','REFUSED'); end if;
    begin
        if (select count(*)<>count(distinct value->>'dedupeKey') from jsonb_array_elements(raw.body->'listings'))
           or (select count(*)<>count(distinct value->>'dedupeKey') from jsonb_array_elements(raw.body->'retirements'))
           then raise exception 'VACANCY_DUPLICATE_RAW'; end if;
        unavailable:=case when raw.body ? 'unavailableSources'
            then array(select jsonb_array_elements_text(raw.body->'unavailableSources'))
            else s.unavailable_sources end;
        if exists(select 1 from jsonb_array_elements(raw.body->'listings') l(value)
               where l.value#>>'{source,sourceId}'=any(unavailable))
           or exists(select 1 from jsonb_array_elements(raw.body->'retirements') r(value)
               join public.gpir_open_positions_active a on a.dedupe_key=r.value->>'dedupeKey'
               where a.source_id=any(unavailable))
           then raise exception 'VACANCY_UNAVAILABLE_SOURCE_MUTATION'; end if;
        perform public.gpir_open_positions_sync_source_registry(raw.body->'sources');
        expired:=public.gpir_open_positions_retire_expired();
        for item in select value from jsonb_array_elements(raw.body->'retirements') loop
            if public.gpir_open_positions_retire(item->>'dedupeKey',item->>'reason') then retired:=retired+1; end if;
        end loop;
        for item in select value from jsonb_array_elements(raw.body->'listings') loop
            -- Existing Core checks approved source, stable identity, allowed
            -- HTTPS source/application hosts, field types, dates, status and
            -- hard 14-day no-resurrection constraints in the isolated scope.
            if public.gpir_open_positions_sync(item) then accepted:=accepted+1; end if;
        end loop;
        for mark in select jsonb_array_elements_text(raw.body->'marks') loop
            perform public.gpir_open_positions_mark_schedule(mark);
        end loop;
        update gpir_vacancy_private.release_state set generation=generation+1,
            source_config=raw.body->'sources',unavailable_sources=unavailable,pending=null where singleton
            returning * into s;
        update gpir_vacancy_private.raw_cycles set status='APPROVED',decision_at=clock_timestamp() where id=raw.id;
        -- Do not retain old job content in the decision journal.
        update gpir_vacancy_private.raw_cycles set body='{}'::jsonb where id=raw.id;
        return jsonb_build_object('status','APPROVED','accessClass','ENTITLED',
            'generation',s.generation::text,'accepted',accepted,'retired',retired,'expired',expired,'rawDigest',raw.raw_digest,'unavailableSources',to_jsonb(unavailable));
    exception when others then
        -- All candidate and scheduling effects of this subtransaction roll
        -- back. The refused RAW receipt survives in quarantine for 24h.
        update gpir_vacancy_private.raw_cycles set status='REFUSED',decision_at=clock_timestamp() where id=raw.id;
        return jsonb_build_object('status','REFUSED');
    end;
end;
$$;

create or replace function public.gpir_open_positions_candidate_reader(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
    q text := left(coalesce(p_filters->>'q',''),120);
    region_filter text := left(coalesce(p_filters->>'region',''),80);
    country_filter text := coalesce(p_filters->>'countryCode','');
    role_filter text := coalesce(p_filters->>'roleFamily','');
    mode_filter text := coalesce(p_filters->>'workMode','');
    employment_filter text := coalesce(p_filters->>'employmentType','');
    experience_filter text := coalesce(p_filters->>'experience','');
    sort_filter text := coalesce(p_filters->>'sort','NEWEST');
begin
    if coalesce(jsonb_typeof(p_filters),'null') <> 'object'
       or (country_filter <> '' and country_filter !~ '^[A-Z]{2}$')
       or (role_filter <> '' and role_filter not in ('BUSINESS_LEADERSHIP','IT_FRONTEND','IT_BACKEND','IT_FULL_STACK','IT_OTHER','BANKING_PAYMENTS','PRODUCT_OPERATIONS','AML_RISK_COMPLIANCE','FINANCE_TREASURY','CYBER_AI_DATA','OTHER'))
       or (mode_filter <> '' and mode_filter not in ('REMOTE','HYBRID','ONSITE','OFFSITE','NOT_STATED'))
       or (employment_filter <> '' and employment_filter not in ('FULL_TIME','PART_TIME','CONTRACT','FREELANCE','INTERNSHIP','TEMPORARY','NOT_STATED'))
       or (experience_filter <> '' and experience_filter not in ('FRESHER','UNKNOWN','1','3','5','10'))
       or sort_filter not in ('NEWEST','OLDEST','EMPLOYER','ROLE','LOCATION')
       or exists (select 1 from jsonb_object_keys(coalesce(p_filters, '{}'::jsonb)) as filter_key(key_name)
            where key_name not in ('q','region','countryCode','roleFamily','workMode','employmentType','experience','sort')) then
        raise exception 'OPEN_POSITION_FILTER_INVALID';
    end if;
    return coalesce((select jsonb_agg(active.listing || jsonb_build_object(
        'firstPublishedAt', first_published_at, 'expiresAt', expires_at, 'lastVerifiedAt', last_verified_at)
      order by
        case when sort_filter = 'OLDEST' then active.first_published_at end asc nulls last,
        case when sort_filter = 'NEWEST' then active.first_published_at end desc nulls last,
        case when sort_filter = 'EMPLOYER' then lower(active.listing->>'employer') end asc nulls last,
        case when sort_filter = 'ROLE' then lower(active.listing->>'title') end asc nulls last,
        case when sort_filter = 'LOCATION' then lower(active.listing->>'location') end asc nulls last,
        active.dedupe_key)
      from public.gpir_open_positions_active as active
      where active.expires_at > now() and active.last_verified_at >= now() - interval '24 hours'
        and gpir_vacancy_private.original_posting_day(active.listing #>> '{source,postedAt}') is not null
        and (gpir_vacancy_private.original_posting_day(active.listing #>> '{source,postedAt}')::timestamp at time zone 'UTC') + interval '14 days' > now()
        and gpir_vacancy_private.original_posting_day(active.listing #>> '{source,postedAt}') <= (now() at time zone 'UTC')::date
        and not exists (select 1 from gpir_vacancy_private.release_state s
          where s.singleton and active.source_id=any(s.unavailable_sources))
        and exists (select 1 from public.gpir_open_positions_sources as approved_source
          where approved_source.source_id = active.source_id and approved_source.approved and
            approved_source.enabled and approved_source.complete_snapshot)
        and (q = '' or strpos(lower(concat_ws(' ', active.listing->>'title', active.listing->>'employer',
            active.listing->>'location', active.listing->>'summary', active.listing->>'skills')), lower(q)) > 0)
        and (region_filter = '' or active.listing->>'region' = region_filter)
        and (country_filter = '' or active.listing->>'countryCode' = country_filter)
        and (role_filter = '' or active.listing->>'roleFamily' = role_filter)
        and (mode_filter = '' or active.listing->>'workMode' = mode_filter)
        and (employment_filter = '' or active.listing->>'employmentType' = employment_filter)
        and (experience_filter = '' or
            (experience_filter = 'UNKNOWN' and active.listing->>'experienceYears' is null) or
            (experience_filter = 'FRESHER' and active.listing->>'experienceYears' = '0') or
            (experience_filter not in ('UNKNOWN','FRESHER') and
                nullif(active.listing->>'experienceYears','null')::integer >= experience_filter::integer))
      ), '[]'::jsonb);
end;
$$;

revoke all on function public.gpir_open_positions_candidate_reader(jsonb) from public,anon,authenticated,service_role;

-- Minimal user-controlled preferences. Only the server-verified subscriber
-- route may supply the authenticated user's identity. No public table grants.
create table if not exists gpir_vacancy_private.reader_preferences (
    user_id uuid primary key,
    filters jsonb not null check(jsonb_typeof(filters)='object' and octet_length(filters::text)<=1400),
    updated_at timestamptz not null default now()
);
alter table gpir_vacancy_private.reader_preferences enable row level security;
revoke all on gpir_vacancy_private.reader_preferences from public,anon,authenticated,service_role;
create or replace function public.gpir_open_positions_preferences(p_user_id uuid,p_action text,p_filters jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare chosen jsonb;
begin
    if p_user_id is null or p_action is null or p_action not in ('read','save','reset') then raise exception 'VACANCY_PREFERENCE_INVALID'; end if;
    if p_action='save' then
        if p_filters is null or jsonb_typeof(p_filters)<>'object' or octet_length(p_filters::text)>1400
            or exists(select 1 from jsonb_each(p_filters) x(key,value) where key not in ('q','region','countryCode','roleFamily','workMode','employmentType','experience','sort') or jsonb_typeof(value)<>'string' or length(value#>>'{}')>120)
            or coalesce(p_filters->>'countryCode','') !~ '^([A-Z]{2})?$'
            or coalesce(p_filters->>'experience','') not in ('','FRESHER','UNKNOWN','1','3','5','10')
            or coalesce(p_filters->>'sort','NEWEST') not in ('NEWEST','OLDEST','EMPLOYER','ROLE','LOCATION')
            or coalesce(p_filters->>'roleFamily','') not in ('','BUSINESS_LEADERSHIP','IT_FRONTEND','IT_BACKEND','IT_FULL_STACK','IT_OTHER','BANKING_PAYMENTS','PRODUCT_OPERATIONS','AML_RISK_COMPLIANCE','FINANCE_TREASURY','CYBER_AI_DATA','OTHER')
            or coalesce(p_filters->>'workMode','') not in ('','REMOTE','HYBRID','ONSITE','OFFSITE','NOT_STATED')
            or coalesce(p_filters->>'employmentType','') not in ('','FULL_TIME','PART_TIME','CONTRACT','FREELANCE','INTERNSHIP','TEMPORARY','NOT_STATED')
        then raise exception 'VACANCY_PREFERENCE_INVALID'; end if;
        insert into gpir_vacancy_private.reader_preferences(user_id,filters) values(p_user_id,p_filters)
            on conflict(user_id) do update set filters=excluded.filters,updated_at=now()
            where reader_preferences.filters is distinct from excluded.filters;
    elsif p_action='reset' then
        delete from gpir_vacancy_private.reader_preferences where user_id=p_user_id;
    end if;
    select filters into chosen from gpir_vacancy_private.reader_preferences where user_id=p_user_id;
    return coalesce(chosen,'{}'::jsonb);
end $$;
revoke all on function public.gpir_open_positions_preferences(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.gpir_open_positions_preferences(uuid,text,jsonb) to service_role;

-- Extend the approved Core enum for explicitly stated off-site work.
create or replace function public.gpir_open_positions_sync(p_listing jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
    source_row public.gpir_open_positions_sources%rowtype;
    key text := p_listing->>'dedupeKey';
    requisition text := p_listing->>'requisitionId';
    source_key text := p_listing #>> '{source,sourceId}';
    source_url text := p_listing #>> '{source,url}';
    apply_url text := p_listing->>'applicationUrl';
    role text := p_listing->>'roleFamily';
    work_mode text := p_listing->>'workMode';
    employment text := p_listing->>'employmentType';
    firm_country_url text := p_listing #>> '{firmCountryEvidence,url}';
    firm_country_date text := p_listing #>> '{firmCountryEvidence,checkedAt}';
    deadline date;
    existing_first timestamptz;
    new_expiry timestamptz;
    inserted integer;
begin
    if p_listing is null or jsonb_typeof(p_listing) <> 'object'
       or coalesce(p_listing->>'status','') <> 'ACTIVE'
       or coalesce(length(key),0) = 0 or length(key) > 250 or coalesce(length(requisition),0) = 0
       or coalesce(length(source_key),0) = 0 or coalesce(length(source_url),0) = 0
       or coalesce(length(apply_url),0) = 0 or key <> source_key || ':' || requisition
       or coalesce(length(p_listing->>'title'),0) = 0 or length(p_listing->>'title') > 180
       or coalesce(length(p_listing->>'employer'),0) = 0 or length(p_listing->>'employer') > 180
       or coalesce(length(p_listing->>'location'),0) = 0 or length(p_listing->>'location') > 180
       or coalesce(length(p_listing #>> '{source,evidence}'),0) = 0
       or length(p_listing #>> '{source,evidence}') > 1000
       or coalesce(length(p_listing->>'summary'),0) > 800
       or coalesce(jsonb_typeof(p_listing->'skills'),'') <> 'array'
       or coalesce(p_listing #>> '{source,validatedAt}','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or coalesce(role,'') not in ('BUSINESS_LEADERSHIP','IT_FRONTEND','IT_BACKEND','IT_FULL_STACK','IT_OTHER',
           'BANKING_PAYMENTS','PRODUCT_OPERATIONS','AML_RISK_COMPLIANCE','FINANCE_TREASURY','CYBER_AI_DATA','OTHER')
       or coalesce(work_mode,'') not in ('REMOTE','HYBRID','ONSITE','OFFSITE','NOT_STATED')
       or coalesce(employment,'') not in ('FULL_TIME','PART_TIME','CONTRACT','FREELANCE','INTERNSHIP','TEMPORARY','NOT_STATED')
       or (p_listing->>'experienceYears' is not null and p_listing->>'experienceYears' <> 'null'
           and p_listing->>'experienceYears' !~ '^(0|[1-9]|[1-5][0-9]|60)$')
       or (p_listing->>'countryCode' is not null and p_listing->>'countryCode' <> 'null' and p_listing->>'countryCode' !~ '^[A-Z]{2}$')
       or (p_listing->>'hiringCountryCode' is not null and p_listing->>'hiringCountryCode' <> 'null' and p_listing->>'hiringCountryCode' !~ '^[A-Z]{2}$') then
        raise exception 'OPEN_POSITION_INVALID';
    end if;
    if p_listing->>'deadline' is not null and p_listing->>'deadline' <> 'null' then
        if p_listing->>'deadline' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'OPEN_POSITION_INVALID'; end if;
        deadline := (p_listing->>'deadline')::date;
        if to_char(deadline, 'YYYY-MM-DD') <> p_listing->>'deadline' then raise exception 'OPEN_POSITION_INVALID'; end if;
    end if;
    if to_char((p_listing #>> '{source,validatedAt}')::date, 'YYYY-MM-DD') <> p_listing #>> '{source,validatedAt}'
       or (p_listing #>> '{source,validatedAt}')::date <> (now() at time zone 'UTC')::date then
        raise exception 'OPEN_POSITION_INVALID';
    end if;
    select * into source_row from public.gpir_open_positions_sources
      where source_id = source_key and approved and enabled and complete_snapshot;
    if not found or left(source_url, 8) <> 'https://' or left(apply_url, 8) <> 'https://'
       or lower(substring(source_url from '^https://([^/:?#]+)')) <> all (source_row.source_hosts)
       or lower(substring(apply_url from '^https://([^/:?#]+)')) <> all (source_row.application_hosts)
       or (cardinality(source_row.regions) > 0 and not (coalesce(p_listing->>'region','') = any(source_row.regions)))
       or (cardinality(source_row.countries) > 0 and not (coalesce(p_listing->>'countryCode','') = any(source_row.countries)))
       or (p_listing->>'hiringCountryCode' is not null and p_listing->>'hiringCountryCode' <> 'null' and
           (firm_country_url is null or left(firm_country_url,8) <> 'https://' or
            lower(substring(firm_country_url from '^https://([^/:?#]+)')) <> all (source_row.employer_country_hosts) or
            coalesce(firm_country_date,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
            to_char(firm_country_date::date, 'YYYY-MM-DD') <> firm_country_date)) then
        raise exception 'OPEN_POSITION_SOURCE_NOT_AUTHORIZED';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(key, 0));
    if exists (select 1 from public.gpir_open_positions_retired where dedupe_key = key) then return false; end if;
    select first_published_at into existing_first from public.gpir_open_positions_active where dedupe_key = key;
    new_expiry := least(coalesce(existing_first, now()) + interval '14 days',
        case when deadline is null then 'infinity'::timestamptz else ((deadline + 1)::timestamp at time zone 'UTC') end);
    if new_expiry <= now() then
        delete from public.gpir_open_positions_active where dedupe_key = key;
        insert into public.gpir_open_positions_retired(dedupe_key, first_published_at, reason)
        values (key, coalesce(existing_first, now()), case when deadline is not null then 'deadline-passed' else 'expired' end)
        on conflict (dedupe_key) do nothing;
        return false;
    end if;
    insert into public.gpir_open_positions_active as previous
        (dedupe_key, requisition_id, source_id, listing, first_published_at, expires_at, last_verified_at)
    values (key, requisition, source_key, p_listing, now(), new_expiry, now())
    on conflict (dedupe_key) do update set
        requisition_id = excluded.requisition_id,
        source_id = excluded.source_id,
        listing = excluded.listing,
        expires_at = least(previous.first_published_at + interval '14 days',
            case when deadline is null then 'infinity'::timestamptz else ((deadline + 1)::timestamp at time zone 'UTC') end),
        last_verified_at = now()
    where previous.expires_at > now()
      and not exists (select 1 from public.gpir_open_positions_retired where dedupe_key = key)
    returning 1 into inserted;
    if inserted is not null then
        insert into public.gpir_open_positions_audit(dedupe_key, action)
        values (key, case when existing_first is null then 'CORE_APPROVED' else 'CORE_UPDATED' end);
        return true;
    end if;
    return false;
end;
$$;
