-- The supplementary collector may retain a discovery without a source date.
alter table if exists public.gpir_alerts
    alter column published_at drop not null,
    add column if not exists discovered_at timestamptz;
-- Existing discoveries keep an unknown collection time. New rows can be
-- ordered independently of whether the feed supplied a publication time.
alter table if exists public.gpir_alerts alter column discovered_at set default clock_timestamp();

-- The release is also exercised independently in the G1 PostgreSQL acceptance
-- fixture, before the M40 aggregates migration. Keep its date-only projection
-- additive and idempotent in either application order.
alter table if exists public.global_announcements
    add column if not exists publication_date date,
    add column if not exists publication_date_evidence jsonb;

-- The existing publication RPCs write their audit in the same transaction as
-- the announcement. A verified calendar date belongs in history only, even
-- when its storage representation happens to fall inside the relay window.
create or replace function public.gpir_keep_date_only_publication_archival()
returns trigger language plpgsql security invoker set search_path = pg_catalog
as $$
begin
    update public.global_announcements
       set ticker_eligible = false,
           publication_date = (new.source_published_at at time zone 'UTC')::date
     where id = new.announcement_id and canonical_url = new.canonical_url
       and published_at = new.source_published_at;

    update public.intelligence_candidates
       set ticker_eligible = false, freshness_status = 'HISTORICAL'
     where id = new.candidate_id;
    return new;
end;
$$;

revoke all on function public.gpir_keep_date_only_publication_archival() from public, anon, authenticated;
grant execute on function public.gpir_keep_date_only_publication_archival() to service_role;

create or replace trigger gpir_keep_date_only_publication_archival
after insert or update on public.intelligence_publication_audits
for each row when (
    new.decision = 'PUBLISHED'
    and new.announcement_id is not null
    and new.validation_payload ->> 'publication_precision' = 'DATE_ONLY'
)
execute function public.gpir_keep_date_only_publication_archival();

-- Restore precision for already-published rows using their own verified audit.
update public.global_announcements a
   set ticker_eligible = false, publication_date = (a.published_at at time zone 'UTC')::date
 where a.publication_date is null and exists (
    select 1 from public.intelligence_publication_audits audit
     where audit.announcement_id = a.id and audit.decision = 'PUBLISHED'
       and audit.canonical_url = a.canonical_url and audit.source_published_at = a.published_at
       and audit.validation_payload ->> 'publication_precision' = 'DATE_ONLY'
 );

-- Align exact-time T3 approvals with the approved relay window. Preserve
-- existing validation, grants, publication timestamps and historical rows.
do $ticker_policy$
declare
  routine_name text;
  routine_oid oid;
  definition text;
  previous_cutoff constant text := 'p_source_published_at >= clock_timestamp() - interval ''12 hours''';
  current_cutoff constant text := 'p_source_published_at >= clock_timestamp() - interval ''72 hours''';
begin
  foreach routine_name in array array[
    'gpir_publish_t3_automatic_candidate',
    'gpir_publish_t3_editorial_candidate'
  ] loop
    select p.oid into strict routine_oid
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = routine_name;

    definition := pg_catalog.pg_get_functiondef(routine_oid);
    if strpos(definition, current_cutoff) > 0 and strpos(definition, previous_cutoff) = 0 then
      continue;
    end if;
    if strpos(definition, current_cutoff) > 0 or
        length(definition) - length(replace(definition, previous_cutoff, '')) <> length(previous_cutoff) then
      raise exception 'Unexpected ticker cutoff in %', routine_name;
    end if;

    execute replace(definition, previous_cutoff, current_cutoff);
  end loop;
end
$ticker_policy$;
