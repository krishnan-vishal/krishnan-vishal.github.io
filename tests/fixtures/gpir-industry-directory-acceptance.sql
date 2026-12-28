-- Isolated synthetic Core fixture, never production.
do $$ begin
    if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
    if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create table public.gpir_domain_expert_releases (
  id text primary key, release_through date, profile jsonb
);
create function public.gpir_domain_experts(
    p_query text,p_region text,p_industry text,p_topic text,p_title text,p_letter text,p_page integer,p_jurisdiction text
) returns jsonb language sql stable security definer set search_path='' as $$select '{}'::jsonb$$;
revoke all on function public.gpir_domain_experts(text,text,text,text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.gpir_domain_experts(text,text,text,text,text,text,integer,text) to service_role;
insert into public.gpir_domain_expert_releases values
 ('gpir-expert:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',current_date+1,'{"name":"Alpha Fixture","sortKey":"alpha fixture","regions":["APAC"],"industries":["Payments"],"topics":["Cards"],"jurisdiction":"Fixture"}'),
 ('gpir-expert:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',current_date+1,'{"name":"Beta Fixture","sortKey":"beta fixture","regions":["GCC"],"industries":["Payments"],"topics":["Cards"],"jurisdiction":"Fixture"}'),
 ('gpir-expert:cccccccccccccccccccccccccccccccc',current_date-1,'{"name":"Expired Fixture","sortKey":"expired fixture","regions":["APAC"],"industries":["Payments"],"topics":["Cards"],"jurisdiction":"Fixture"}');
\ir ../../supabase/migrations/20261228090000_gpir_expert_canonical_lookup.sql
do $$
declare
  result jsonb;
begin
  result := public.gpir_domain_experts('gpir-expert:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','','','','','',1,'');
  if result->>'total' <> '1' or result->'cards'->0->>'id' <> 'gpir-expert:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' then
      raise exception 'Canonical expert lookup did not resolve exact released identity'; end if;
  result := public.gpir_domain_experts('gpir-expert:cccccccccccccccccccccccccccccccc','','','','','',1,'');
  if result->>'total' <> '0' then raise exception 'Expired profile leaked'; end if;
  result := public.gpir_domain_experts('','APAC','','','','A',1,'Fixture');
  if result->>'total' <> '1' then raise exception 'Alphabetical region/country filters failed'; end if;
  if has_function_privilege('anon','public.gpir_domain_experts(text,text,text,text,text,text,integer,text)','EXECUTE')
     or has_function_privilege('authenticated','public.gpir_domain_experts(text,text,text,text,text,text,integer,text)','EXECUTE')
     or not has_function_privilege('service_role','public.gpir_domain_experts(text,text,text,text,text,text,integer,text)','EXECUTE')
     then raise exception 'Existing RPC privileges changed'; end if;
end $$;
