-- Synthetic database only; no production credentials or data.
do $$ begin
    if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
    if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
$$;
grant usage on schema auth to service_role;
create schema gpir_mcp_cloud_private;
create table gpir_mcp_cloud_private.reader_credentials (
    credential_sha256 text primary key check(credential_sha256 ~ '^[a-f0-9]{64}$'),
    actor_id uuid not null default gen_random_uuid(),
    issued_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null,
    revoked_at timestamptz,
    check(expires_at>issued_at and expires_at<=issued_at+interval '7 days')
);
alter table gpir_mcp_cloud_private.reader_credentials enable row level security;
create table public.mcp_audit_logs (
    request_id uuid primary key, created_at timestamptz not null default now(),
    actor_id uuid not null, client_type text not null, tool_name text not null,
    outcome text not null, duration_ms integer not null
);
insert into gpir_mcp_cloud_private.reader_credentials(credential_sha256,actor_id,issued_at,expires_at)
values(repeat('a',64),'10000000-0000-4000-8000-000000000001',now()-interval '1 hour',now()+interval '6 days');
