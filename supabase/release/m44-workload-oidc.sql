-- Private append-only workload authorization receipts; never store bearer tokens.
create table if not exists public.gpir_m44_workload_receipts (
  run_id text not null check (run_id ~ '^[1-9][0-9]{0,19}$'),
  run_attempt text not null check (run_attempt ~ '^[1-9][0-9]{0,19}$'),
  check_run_id text not null check (check_run_id ~ '^[1-9][0-9]{0,19}$'),
  workflow_sha text not null check (workflow_sha ~ '^[a-f0-9]{40}$'),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  action text not null check (action in ('queue','receipt')),
  lead_key text check (lead_key ~ '^[a-f0-9]{64}$'),
  lead_attempt smallint check (lead_attempt between 1 and 3),
  ingestion_run_id text,
  received_at timestamptz not null default now(),
  primary key(run_id,run_attempt,action),
  check ((lead_key is null and lead_attempt is null and ingestion_run_id is null and action='queue')
      or (lead_key is not null and lead_attempt is not null and ingestion_run_id is not null))
);
alter table public.gpir_m44_workload_receipts enable row level security;
revoke all on table public.gpir_m44_workload_receipts from public, anon, authenticated, service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname='gpir_mcp_reader') then
    execute 'revoke all on table public.gpir_m44_workload_receipts from gpir_mcp_reader';
  end if;
end $$;
grant select, insert on table public.gpir_m44_workload_receipts to service_role;
do $$
begin
  if has_table_privilege('anon','public.gpir_m44_workload_receipts','SELECT,INSERT,UPDATE,DELETE') or
     has_table_privilege('authenticated','public.gpir_m44_workload_receipts','SELECT,INSERT,UPDATE,DELETE') or
     has_table_privilege('service_role','public.gpir_m44_workload_receipts','UPDATE,DELETE,TRUNCATE') then
     raise exception 'M44 workload receipt privilege invariant failed';
  end if;
  if exists(select 1 from pg_roles where rolname='gpir_mcp_reader') then
    if has_table_privilege('gpir_mcp_reader','public.gpir_m44_workload_receipts','SELECT,INSERT,UPDATE,DELETE') then
      raise exception 'M44 MCP workload receipt isolation failed';
    end if;
  end if;
end $$;
