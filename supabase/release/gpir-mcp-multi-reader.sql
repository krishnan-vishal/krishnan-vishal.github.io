-- #1104 additive native MCP authorization. No Reader or client is provisioned
-- by this release. The rollout remains disabled until the owner validates every
-- existing direct-access guard and authorizes activation. No private IDs here.
begin;
create schema if not exists gpir_mcp_access_private;
revoke all on schema gpir_mcp_access_private from public, anon, authenticated, gpir_mcp_reader;
create table if not exists gpir_mcp_access_private.rollout (
    singleton boolean primary key default true check(singleton),
    enabled boolean not null default false
);
insert into gpir_mcp_access_private.rollout(singleton) values(true) on conflict do nothing;
create table if not exists gpir_mcp_access_private.reader_grants (
    reader_id uuid not null references auth.users(id),
    client_id uuid not null references auth.oauth_clients(id),
    redirect_uri text not null check (length(redirect_uri) between 10 and 2048
      and redirect_uri ~ '^(https://[^/?#@]+/[^?#]*|http://127[.]0[.]0[.]1:[0-9]+/[^?#]*)$'),
    approval_reference text not null check(length(trim(approval_reference)) between 1 and 256),
    active boolean not null default false,
    allow_vacancies boolean not null default false,
    expires_at timestamptz,
    primary key(reader_id,client_id)
);
alter table gpir_mcp_access_private.rollout enable row level security;
alter table gpir_mcp_access_private.reader_grants enable row level security;
revoke all on table gpir_mcp_access_private.rollout, gpir_mcp_access_private.reader_grants from public, anon, authenticated, gpir_mcp_reader, service_role, supabase_auth_admin;

-- Narrow private definer: returns only the authorization decision; does not
-- expose Auth users, client registrations, grant rows, credentials or data.
create or replace function gpir_mcp_access_private.reader_decision(p_reader text,p_client text,p_redirect text)
returns jsonb language sql stable security definer set search_path='' as $$
  with eligible as (
    select g.allow_vacancies
    from gpir_mcp_access_private.reader_grants g
    join auth.users u on u.id=g.reader_id
    join auth.oauth_clients c on c.id=g.client_id
    where g.reader_id::text=p_reader
      and (p_client is null or g.client_id::text=p_client)
      and (p_redirect is null or g.redirect_uri=p_redirect)
      and g.active and (g.expires_at is null or g.expires_at>statement_timestamp())
      and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
      and c.deleted_at is null and c.redirect_uris=g.redirect_uri
      and exists(select 1 from gpir_mcp_access_private.rollout where singleton and enabled)
  )
  select jsonb_build_object(
    'managed_reader',exists(select 1 from gpir_mcp_access_private.reader_grants where reader_id::text=p_reader),
    'managed_client',exists(select 1 from gpir_mcp_access_private.reader_grants where client_id::text=p_client),
    'allowed',exists(select 1 from eligible),
    'vacancies',coalesce((select bool_or(allow_vacancies) from eligible),false));
$$;
revoke all on function gpir_mcp_access_private.reader_decision(text,text,text) from public, anon, authenticated, gpir_mcp_reader;
grant usage on schema gpir_mcp_access_private to service_role,supabase_auth_admin;
grant execute on function gpir_mcp_access_private.reader_decision(text,text,text) to service_role,supabase_auth_admin;

-- The existing native Edge gateway invokes this fixed, service-only RPC.
create or replace function public.gpir_mcp_reader_access(p_reader text,p_client text,p_redirect text)
returns jsonb language sql stable set search_path='' as $$
    select gpir_mcp_access_private.reader_decision(p_reader,p_client,p_redirect);
$$;
revoke all on function public.gpir_mcp_reader_access(text,text,text) from public, anon, authenticated, gpir_mcp_reader;
grant execute on function public.gpir_mcp_reader_access(text,text,text) to service_role,supabase_auth_admin;

-- Snapshot the exact reviewed deployed hooks behind private, non-public
-- functions. The original behavior is retained for every legacy grant.
do $preserve$
declare original text;
begin
  if to_regprocedure('gpir_mcp_access_private.legacy_token_hook(jsonb)') is null then
    select pg_get_functiondef('public.gpir_mcp_access_token_hook(jsonb)'::regprocedure) into original;
    if md5(original)<>'f251133488f2e80e5417a2def03bfc22' then raise exception 'MCP_TOKEN_HOOK_BASE_CHANGED'; end if;
    execute replace(original,'FUNCTION public.gpir_mcp_access_token_hook(', 'FUNCTION gpir_mcp_access_private.legacy_token_hook(');
  else
    select replace(pg_get_functiondef('gpir_mcp_access_private.legacy_token_hook(jsonb)'::regprocedure),'FUNCTION gpir_mcp_access_private.legacy_token_hook(','FUNCTION public.gpir_mcp_access_token_hook(') into original;
    if md5(original)<>'f251133488f2e80e5417a2def03bfc22' or position('gpir_mcp_access_private.legacy_token_hook' in pg_get_functiondef('public.gpir_mcp_access_token_hook(jsonb)'::regprocedure))=0 then raise exception 'MCP_TOKEN_HOOK_DRIFT'; end if;
  end if;
  if to_regprocedure('gpir_mcp_access_private.legacy_data_guard()') is null then
    select pg_get_functiondef('public.gpir_mcp_block_direct_data_api()'::regprocedure) into original;
    if md5(original)<>'1c525b52779f21decdd1273746e05b3b' then raise exception 'MCP_DATA_GUARD_BASE_CHANGED'; end if;
    execute replace(original,'FUNCTION public.gpir_mcp_block_direct_data_api(', 'FUNCTION gpir_mcp_access_private.legacy_data_guard(');
  else
    select replace(pg_get_functiondef('gpir_mcp_access_private.legacy_data_guard()'::regprocedure),'FUNCTION gpir_mcp_access_private.legacy_data_guard(','FUNCTION public.gpir_mcp_block_direct_data_api(') into original;
    if md5(original)<>'1c525b52779f21decdd1273746e05b3b' or position('gpir_mcp_access_private.legacy_data_guard' in pg_get_functiondef('public.gpir_mcp_block_direct_data_api()'::regprocedure))=0 then raise exception 'MCP_DATA_GUARD_DRIFT'; end if;
  end if;
end $preserve$;
revoke all on function gpir_mcp_access_private.legacy_token_hook(jsonb) from public, anon, authenticated, service_role, gpir_mcp_reader;
grant execute on function gpir_mcp_access_private.legacy_token_hook(jsonb) to supabase_auth_admin;
revoke all on function gpir_mcp_access_private.legacy_data_guard() from public, anon, authenticated, service_role, gpir_mcp_reader, supabase_auth_admin;
grant execute on function gpir_mcp_access_private.legacy_data_guard() to anon, authenticated, service_role, gpir_mcp_reader;
grant usage on schema gpir_mcp_access_private to anon, authenticated, gpir_mcp_reader;

-- Works at initial issuance AND refresh. Claims are applied to dedicated
-- machine Reader identities only; ordinary human/owner sessions stay legacy.
create or replace function public.gpir_mcp_access_token_hook(event jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare uid text:=event->>'user_id'; subj text:=event#>>'{claims,sub}';
  cid text:=event#>>'{claims,client_id}'; decision jsonb; previous jsonb;
begin
  decision:=gpir_mcp_access_private.reader_decision(uid,cid,null);
  if decision->>'allowed'='true' then
    if uid is null or uid is distinct from subj then
      raise insufficient_privilege using message='GPIR_INDEPENDENT_IDENTITY_DENIED';
    end if;
    return jsonb_set(jsonb_set(event,'{claims,role}',to_jsonb('gpir_mcp_reader'::text)),
      '{claims,aud}',to_jsonb(case when cid is null then 'authenticated'
        else 'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel' end));
  end if;
  -- Even when a legacy Reader later adds another grant, the exact original
  -- legacy binding stays valid; a new denied pair cannot inherit old claims.
  if decision->>'managed_reader'='true' or decision->>'managed_client'='true' then
    previous:=gpir_mcp_access_private.legacy_token_hook(
      jsonb_set(jsonb_set(event,'{claims,role}',to_jsonb('authenticated'::text)),
        '{claims,aud}',to_jsonb('authenticated'::text)));
    if uid is null or uid is distinct from subj or previous#>>'{claims,role}' is distinct from 'gpir_mcp_reader' or
      (cid is not null and previous#>>'{claims,aud}' is distinct from
       'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel') or
      (cid is null and previous#>>'{claims,aud}' is distinct from 'authenticated') then
      raise insufficient_privilege using message='GPIR_INDEPENDENT_IDENTITY_DENIED';
    end if;
    return previous;
  end if;
  return gpir_mcp_access_private.legacy_token_hook(event);
end $$;
revoke all on function public.gpir_mcp_access_token_hook(jsonb) from public, anon, authenticated, service_role, gpir_mcp_reader;
grant execute on function public.gpir_mcp_access_token_hook(jsonb) to supabase_auth_admin;

-- Detect even a pre-onboarding token of a managed identity or client. Only a
-- boolean is exposed to the pre-request guard, never the grant registry.
create or replace function gpir_mcp_access_private.is_managed(p_reader text,p_client text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from gpir_mcp_access_private.reader_grants
    where reader_id::text=p_reader or client_id::text=p_client);
$$;
revoke all on function gpir_mcp_access_private.is_managed(text,text) from public;
grant execute on function gpir_mcp_access_private.is_managed(text,text) to anon,authenticated,service_role,gpir_mcp_reader;
create or replace function public.gpir_mcp_block_direct_data_api()
returns void language plpgsql set search_path='' as $$
begin
  if auth.jwt()->>'role'='gpir_mcp_reader'
    or auth.jwt()->>'aud'='https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel'
    or gpir_mcp_access_private.is_managed(auth.jwt()->>'sub',auth.jwt()->>'client_id') then
    raise insufficient_privilege using message='GPIR_MCP_REQUIRED';
  end if;
  perform gpir_mcp_access_private.legacy_data_guard();
end $$;
revoke all on function public.gpir_mcp_block_direct_data_api() from public;
grant execute on function public.gpir_mcp_block_direct_data_api() to anon,authenticated,service_role,gpir_mcp_reader;
commit;
