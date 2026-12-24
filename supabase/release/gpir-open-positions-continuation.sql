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
        and gpir_vacancy_private.original_posting_day(active.listing #>> '{source,postedAt}') is not null
        and (gpir_vacancy_private.original_posting_day(active.listing #>> '{source,postedAt}')::timestamp at time zone 'UTC') + interval '14 days' > now()
        and gpir_vacancy_private.original_posting_day(active.listing #>> '{source,postedAt}') <= (now() at time zone 'UTC')::date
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
            or coalesce(p_filters->>'workMode','') not in ('','REMOTE','HYBRID','ONSITE','NOT_STATED')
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

-- Only the existing native MCP gateway service may call this read-only
-- projection after verifying its OAuth client, reader entitlement and quota.
create or replace function public.gpir_open_positions_mcp(p_filters jsonb,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
    if p_limit is null or p_limit<1 or p_limit>25 or jsonb_typeof(p_filters) is distinct from 'object'
      or exists(select 1 from jsonb_object_keys(p_filters) k where k not in ('q','region','countryCode'))
    then raise exception 'VACANCY_MCP_FILTER_INVALID'; end if;
    if public.gpir_open_positions_catalogue()->>'status'<>'VERIFIED' then
        raise exception 'VACANCY_PUBLICATION_WITHHELD';
    end if;
    select coalesce(jsonb_agg(value order by ord),'[]'::jsonb) into rows
    from (select value,ord from jsonb_array_elements(public.gpir_open_positions_reader(p_filters)) with ordinality r(value,ord)
      where value->>'accessClass'='ENTITLED' order by ord limit p_limit) scoped;
    return jsonb_build_object('access','ENTITLED','records',rows);
end $$;
revoke all on function public.gpir_open_positions_mcp(jsonb,integer) from public,anon,authenticated;
grant execute on function public.gpir_open_positions_mcp(jsonb,integer) to service_role;

-- Preserve the three established audit names and add exactly one scoped tool.
-- NOT VALID enforces subsequent writes without scanning already accepted rows;
-- the prior validated narrower check guarantees the old rows satisfy this set.
do $$
declare existing text; checked boolean;
begin
    select pg_get_constraintdef(oid),convalidated into existing,checked
    from pg_constraint where conrelid='public.mcp_audit_logs'::regclass
      and conname='mcp_audit_logs_tool_name_check' and contype='c';
    if existing = 'CHECK ((tool_name = ANY (ARRAY[''search_gpir''::text, ''fetch_gpir_record''::text, ''get_relay_health''::text, ''search_open_positions''::text]))) NOT VALID'
       or existing = 'CHECK ((tool_name = ANY (ARRAY[''search_gpir''::text, ''fetch_gpir_record''::text, ''get_relay_health''::text, ''search_open_positions''::text])))' then return; end if;
    if existing is distinct from 'CHECK ((tool_name = ANY (ARRAY[''search_gpir''::text, ''fetch_gpir_record''::text, ''get_relay_health''::text])))' or checked is not true
       then raise exception 'GPIR_NATIVE_AUDIT_CONTRACT_CHANGED'; end if;
    alter table public.mcp_audit_logs drop constraint mcp_audit_logs_tool_name_check;
    alter table public.mcp_audit_logs add constraint mcp_audit_logs_tool_name_check
      check(tool_name in ('search_gpir','fetch_gpir_record','get_relay_health','search_open_positions')) not valid;
end $$;
