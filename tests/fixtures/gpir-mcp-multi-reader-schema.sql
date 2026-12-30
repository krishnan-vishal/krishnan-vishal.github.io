-- Disposable isolated test database ONLY.
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
  if not exists(select 1 from pg_roles where rolname='gpir_mcp_reader') then create role gpir_mcp_reader nologin; end if;
  if not exists(select 1 from pg_roles where rolname='supabase_auth_admin') then create role supabase_auth_admin nologin; end if;
end $$;
create schema auth;
grant usage on schema auth to anon,authenticated,service_role,gpir_mcp_reader,supabase_auth_admin;
create table auth.users(id uuid primary key,deleted_at timestamptz,is_anonymous boolean,email_confirmed_at timestamptz,banned_until timestamptz);
create table auth.oauth_clients(id uuid primary key,deleted_at timestamptz,redirect_uris text);
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function public.gpir_mcp_access_token_hook(event jsonb) returns jsonb language plpgsql stable set search_path='' as $$
begin
 if event->>'user_id'='00000000-0000-4000-8000-000000000001' and event#>>'{claims,sub}'=event->>'user_id' and
    (event#>>'{claims,client_id}'='10000000-0000-4000-8000-000000000001' or event#>>'{claims,client_id}' is null) then
   return jsonb_set(jsonb_set(event,'{claims,role}',to_jsonb('gpir_mcp_reader'::text)),'{claims,aud}',to_jsonb(case when event#>>'{claims,client_id}' is null then 'authenticated' else 'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel' end));
 end if;
 return event;
end $$;
create function public.gpir_mcp_block_direct_data_api() returns void language plpgsql set search_path='' as $$
begin
 if auth.jwt()->>'sub'='00000000-0000-4000-8000-000000000001' then raise insufficient_privilege using message='GPIR_MCP_REQUIRED'; end if;
end $$;
