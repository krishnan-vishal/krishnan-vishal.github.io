begin;

create table if not exists public.gpir_open_positions_sources (
    source_id text primary key check (source_id ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
    publisher text not null,
    source_type text not null check (source_type in ('OFFICIAL_EMPLOYER','RECOGNIZED_PORTAL')),
    access_method text not null check (access_method in ('PERMITTED_API','PUBLIC_JSON_FEED')),
    approval_reference text not null,
    approved_at date not null,
    feed_url text not null check (feed_url ~ '^https://'),
    source_hosts text[] not null,
    application_hosts text[] not null,
    employer_country_hosts text[] not null default '{}',
    regions text[] not null default '{}',
    countries text[] not null default '{}',
    complete_snapshot boolean not null default false,
    approved boolean not null default false,
    enabled boolean not null default false,
    updated_at timestamptz not null default now(),
    check (not enabled or (approved and complete_snapshot))
);

create table if not exists public.gpir_open_positions_active (
    dedupe_key text primary key,
    requisition_id text not null,
    source_id text not null references public.gpir_open_positions_sources(source_id),
    listing jsonb not null,
    first_published_at timestamptz not null,
    expires_at timestamptz not null,
    last_verified_at timestamptz not null,
    check (expires_at <= first_published_at + interval '14 days')
);

create table if not exists public.gpir_open_positions_retired (
    dedupe_key text primary key,
    first_published_at timestamptz not null,
    retired_at timestamptz not null default now(),
    reason text not null check (reason in (
        'deadline-passed', 'expired', 'closed', 'withdrawn', 'absent-from-authoritative-feed',
        'original-application-link-unverified', 'source-not-authorized'
    ))
);

create table if not exists public.gpir_open_positions_audit (
    audit_id bigint generated always as identity primary key,
    dedupe_key text not null,
    action text not null check (action in ('CORE_APPROVED', 'CORE_UPDATED', 'RETIRED')),
    reason text,
    occurred_at timestamptz not null default now()
);

create table if not exists public.gpir_open_positions_source_audit (
    audit_id bigint generated always as identity primary key,
    source_id text not null,
    action text not null check (action in ('REGISTERED_OR_UPDATED','DISABLED')),
    occurred_at timestamptz not null default now()
);

create table if not exists public.gpir_open_positions_schedule (
    singleton boolean primary key default true check (singleton),
    last_weekly_discovery_at timestamptz,
    last_daily_validation_at timestamptz
);
insert into public.gpir_open_positions_schedule(singleton) values (true) on conflict do nothing;

alter table public.gpir_open_positions_sources enable row level security;
alter table public.gpir_open_positions_active enable row level security;
alter table public.gpir_open_positions_retired enable row level security;
alter table public.gpir_open_positions_audit enable row level security;
alter table public.gpir_open_positions_source_audit enable row level security;
alter table public.gpir_open_positions_schedule enable row level security;
revoke all on public.gpir_open_positions_sources, public.gpir_open_positions_active,
    public.gpir_open_positions_retired, public.gpir_open_positions_audit,
    public.gpir_open_positions_source_audit,
    public.gpir_open_positions_schedule from public, anon, authenticated, service_role;

create or replace function public.gpir_open_positions_sync_source_registry(p_sources jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
    item jsonb;
    item_id text;
    item_feed text;
    changed integer;
    touched integer := 0;
begin
    if coalesce(jsonb_typeof(p_sources),'null') <> 'array' then
        raise exception 'OPEN_POSITION_SOURCE_REGISTRY_INVALID';
    end if;
    if jsonb_array_length(p_sources) > 250 or
       (select count(*) <> count(distinct value->>'sourceId') from jsonb_array_elements(p_sources)) then
        raise exception 'OPEN_POSITION_SOURCE_REGISTRY_INVALID';
    end if;
    for item in select value from jsonb_array_elements(p_sources) loop
        item_id := item->>'sourceId';
        item_feed := item->>'feedUrl';
        if coalesce(jsonb_typeof(item),'null') <> 'object' then
            raise exception 'OPEN_POSITION_SOURCE_REGISTRY_INVALID';
        end if;
        if coalesce(item->>'approved','false') <> 'true' or coalesce(item->>'enabled','false') <> 'true'
           or coalesce(item->>'completeSnapshot','false') <> 'true'
           or coalesce(item->>'sourceType','') not in ('OFFICIAL_EMPLOYER','RECOGNIZED_PORTAL')
           or coalesce(item->>'accessMethod','') not in ('PERMITTED_API','PUBLIC_JSON_FEED')
           or coalesce(length(item->>'approvalReference'),0) < 3
           or coalesce(item->>'verifiedAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           or coalesce(item_feed,'') !~ '^https://[^/:?#]+(/|$)'
           or coalesce(jsonb_typeof(item->'sourceHosts'),'') <> 'array'
           or (case when jsonb_typeof(item->'sourceHosts') = 'array' then jsonb_array_length(item->'sourceHosts') = 0 else true end)
           or coalesce(jsonb_typeof(item->'applicationHosts'),'') <> 'array'
           or (case when jsonb_typeof(item->'applicationHosts') = 'array' then jsonb_array_length(item->'applicationHosts') = 0 else true end)
           or coalesce(jsonb_typeof(item->'regions'),'') <> 'array'
           or coalesce(jsonb_typeof(item->'countries'),'') <> 'array'
           or (item ? 'employerCountryHosts' and coalesce(jsonb_typeof(item->'employerCountryHosts'),'') <> 'array')
           or not (lower(substring(item_feed from '^https://([^/:?#]+)')) = any(
                array(select jsonb_array_elements_text(item->'sourceHosts')))) then
            raise exception 'OPEN_POSITION_SOURCE_REGISTRY_INVALID';
        end if;
        if exists (select 1 from jsonb_array_elements_text(item->'sourceHosts') as hosts(host)
                   where host <> lower(host) or host !~ '^[a-z0-9.-]+$')
           or exists (select 1 from jsonb_array_elements_text(item->'applicationHosts') as hosts(host)
                   where host <> lower(host) or host !~ '^[a-z0-9.-]+$')
           or exists (select 1 from jsonb_array_elements_text(item->'employerCountryHosts') as hosts(host)
                   where host <> lower(host) or host !~ '^[a-z0-9.-]+$') then
            raise exception 'OPEN_POSITION_SOURCE_REGISTRY_INVALID';
        end if;
        insert into public.gpir_open_positions_sources as previous
            (source_id, publisher, source_type, access_method, approval_reference, approved_at,
             feed_url, source_hosts, application_hosts, employer_country_hosts, regions, countries,
             complete_snapshot, approved, enabled, updated_at)
        values (item_id, item->>'publisher', item->>'sourceType', item->>'accessMethod',
            item->>'approvalReference', (item->>'verifiedAt')::date, item_feed,
            array(select jsonb_array_elements_text(item->'sourceHosts')),
            array(select jsonb_array_elements_text(item->'applicationHosts')),
            coalesce(array(select jsonb_array_elements_text(item->'employerCountryHosts')), '{}'),
            array(select jsonb_array_elements_text(item->'regions')),
            array(select jsonb_array_elements_text(item->'countries')), true, true, true, now())
        on conflict (source_id) do update set
            publisher = excluded.publisher,
            source_type = excluded.source_type,
            access_method = excluded.access_method,
            approval_reference = excluded.approval_reference,
            approved_at = excluded.approved_at,
            feed_url = excluded.feed_url,
            source_hosts = excluded.source_hosts,
            application_hosts = excluded.application_hosts,
            employer_country_hosts = excluded.employer_country_hosts,
            regions = excluded.regions,
            countries = excluded.countries,
            complete_snapshot = excluded.complete_snapshot,
            approved = true,
            enabled = true,
            updated_at = now()
        where (previous.publisher, previous.source_type, previous.access_method, previous.approval_reference,
            previous.approved_at, previous.feed_url, previous.source_hosts, previous.application_hosts,
            previous.employer_country_hosts, previous.regions, previous.countries, previous.complete_snapshot,
            previous.approved, previous.enabled)
          is distinct from
            (excluded.publisher, excluded.source_type, excluded.access_method, excluded.approval_reference,
            excluded.approved_at, excluded.feed_url, excluded.source_hosts, excluded.application_hosts,
            excluded.employer_country_hosts, excluded.regions, excluded.countries, excluded.complete_snapshot,
            excluded.approved, excluded.enabled);
        get diagnostics changed = row_count;
        if changed > 0 then
            insert into public.gpir_open_positions_source_audit(source_id, action)
            values (item_id, 'REGISTERED_OR_UPDATED');
            touched := touched + 1;
        end if;
    end loop;
    with disabled as (
        update public.gpir_open_positions_sources set approved = false, enabled = false, updated_at = now()
          where (approved or enabled)
            and source_id <> all(array(select value->>'sourceId' from jsonb_array_elements(p_sources)))
          returning source_id
    )
    insert into public.gpir_open_positions_source_audit(source_id, action)
      select source_id, 'DISABLED' from disabled;
    return touched;
end;
$$;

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
       or coalesce(work_mode,'') not in ('REMOTE','HYBRID','ONSITE','NOT_STATED')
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

create or replace function public.gpir_open_positions_retire(p_dedupe_key text, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
    first_at timestamptz;
begin
    if p_reason not in ('deadline-passed','expired','closed','withdrawn','absent-from-authoritative-feed',
        'original-application-link-unverified','source-not-authorized') then raise exception 'OPEN_POSITION_REASON_INVALID'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_dedupe_key, 0));
    delete from public.gpir_open_positions_active where dedupe_key = p_dedupe_key returning first_published_at into first_at;
    if first_at is null then return false; end if;
    insert into public.gpir_open_positions_retired(dedupe_key, first_published_at, reason)
    values (p_dedupe_key, first_at, p_reason) on conflict (dedupe_key) do nothing;
    insert into public.gpir_open_positions_audit(dedupe_key, action, reason)
    values (p_dedupe_key, 'RETIRED', p_reason);
    return true;
end;
$$;

create or replace function public.gpir_open_positions_retire_expired()
returns integer language plpgsql security definer set search_path = '' as $$
declare
    item record;
    reason text;
    total integer := 0;
begin
    for item in select dedupe_key from public.gpir_open_positions_active where expires_at <= now() order by dedupe_key loop
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(item.dedupe_key, 0));
        select dedupe_key, first_published_at, listing->>'deadline' as deadline into item
        from public.gpir_open_positions_active where dedupe_key = item.dedupe_key and expires_at <= now();
        if not found then continue; end if;
        reason := case when item.deadline is not null and item.deadline <> 'null' and
            ((item.deadline::date + 1)::timestamp at time zone 'UTC') <= now()
            then 'deadline-passed' else 'expired' end;
        insert into public.gpir_open_positions_retired(dedupe_key, first_published_at, reason)
        values (item.dedupe_key, item.first_published_at, reason)
        on conflict (dedupe_key) do nothing;
        insert into public.gpir_open_positions_audit(dedupe_key, action, reason)
        values (item.dedupe_key, 'RETIRED', reason);
        delete from public.gpir_open_positions_active where dedupe_key = item.dedupe_key;
        total := total + 1;
    end loop;
    return total;
end;
$$;

create or replace function public.gpir_open_positions_active_records()
returns jsonb language sql stable security definer set search_path = '' as $$
    select coalesce(jsonb_agg(listing || jsonb_build_object(
        'firstPublishedAt', first_published_at, 'expiresAt', expires_at,
        'lastVerifiedAt', last_verified_at)), '[]'::jsonb)
    from public.gpir_open_positions_active
    where expires_at > now()
$$;

create or replace function public.gpir_open_positions_reader(p_filters jsonb default '{}'::jsonb)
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
       or (mode_filter <> '' and mode_filter not in ('REMOTE','HYBRID','ONSITE','NOT_STATED'))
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

create or replace function public.gpir_open_positions_schedule_state()
returns jsonb language sql stable security definer set search_path = '' as $$
    select jsonb_build_object(
        'discoverDue', last_weekly_discovery_at is null or last_weekly_discovery_at <= now() - interval '7 days',
        'validateDue', last_daily_validation_at is null or last_daily_validation_at <= now() - interval '12 hours')
    from public.gpir_open_positions_schedule where singleton
$$;

create or replace function public.gpir_open_positions_mark_schedule(p_kind text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
    if p_kind = 'weekly-discovery' then
        update public.gpir_open_positions_schedule set last_weekly_discovery_at = now() where singleton;
    elsif p_kind = 'daily-validation' then
        update public.gpir_open_positions_schedule set last_daily_validation_at = now() where singleton;
    else raise exception 'OPEN_POSITION_SCHEDULE_KIND_INVALID';
    end if;
    return true;
end;
$$;

revoke all on function public.gpir_open_positions_sync(jsonb),
    public.gpir_open_positions_retire(text,text), public.gpir_open_positions_retire_expired(),
    public.gpir_open_positions_active_records(), public.gpir_open_positions_reader(jsonb),
    public.gpir_open_positions_schedule_state(), public.gpir_open_positions_mark_schedule(text),
    public.gpir_open_positions_sync_source_registry(jsonb)
    from public, anon, authenticated;
grant execute on function public.gpir_open_positions_sync(jsonb),
    public.gpir_open_positions_retire(text,text), public.gpir_open_positions_retire_expired(),
    public.gpir_open_positions_active_records(), public.gpir_open_positions_reader(jsonb),
    public.gpir_open_positions_schedule_state(), public.gpir_open_positions_mark_schedule(text),
    public.gpir_open_positions_sync_source_registry(jsonb)
    to service_role;

commit;

