-- Evidence only: separate from acquisition run history, RAW processing and all reader views.
create table if not exists public.gpir_m44_binary_evidence (
  lead_key text not null check (lead_key ~ '^[a-f0-9]{64}$'),
  attempt smallint not null check (attempt between 1 and 3),
  primary key (lead_key, attempt),
  source_id text not null,
  ingestion_run_id text not null,
  source_url text not null check (length(source_url) <= 1000),
  claimed_publication_date date not null,
  format text not null,
  worker_version text not null,
  status text not null check (status in ('DEFERRED','BYTES_VERIFIED_EVIDENCE_ONLY')),
  reason text not null,
  source_sha256 text check (source_sha256 ~ '^[a-f0-9]{64}$'),
  text_sha256 text check (text_sha256 ~ '^[a-f0-9]{64}$'),
  extraction_method text,
  extraction_scope text,
  evidence_text text check (length(evidence_text) <= 12000),
  received_at timestamptz not null default now(),
  check ((status='DEFERRED' and evidence_text is null and source_sha256 is null and text_sha256 is null)
      or (status='BYTES_VERIFIED_EVIDENCE_ONLY' and evidence_text is not null and source_sha256 is not null and text_sha256 is not null))
);
alter table public.gpir_m44_binary_evidence enable row level security;
revoke all on table public.gpir_m44_binary_evidence from public, anon, authenticated, service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname='gpir_mcp_reader') then
    execute 'revoke all on table public.gpir_m44_binary_evidence from gpir_mcp_reader';
  end if;
end $$;
grant select, insert on table public.gpir_m44_binary_evidence to service_role;
-- Fail the release if the table becomes exposed by effective grants.
do $$
begin
  if has_table_privilege('anon','public.gpir_m44_binary_evidence','SELECT') or
     has_table_privilege('authenticated','public.gpir_m44_binary_evidence','SELECT') or
     has_table_privilege('service_role','public.gpir_m44_binary_evidence','UPDATE') or
     has_table_privilege('service_role','public.gpir_m44_binary_evidence','DELETE') or
     has_table_privilege('service_role','public.gpir_m44_binary_evidence','TRUNCATE') or
     has_table_privilege('anon','public.gpir_m44_binary_evidence','INSERT') or
     has_table_privilege('authenticated','public.gpir_m44_binary_evidence','INSERT') then
    raise exception 'M44 evidence privilege invariant failed';
  end if;
end $$;
