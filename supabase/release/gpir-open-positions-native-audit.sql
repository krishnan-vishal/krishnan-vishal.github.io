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
