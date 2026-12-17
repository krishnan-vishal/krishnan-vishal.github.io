-- Run only after restoring previous acquisition Edge revision and owner approval.
BEGIN;
REVOKE USAGE ON SCHEMA gpir_m31_private FROM gpir_m31_stage_client;
DROP FUNCTION gpir_m31_private.insert_raw(jsonb);
DROP TRIGGER m31_scoped_raw_quota ON public.intelligence_raw_ingestion;
DROP FUNCTION gpir_m31_private.enforce_raw_quota();
DROP TABLE gpir_m31_private.raw_quota;
DROP TABLE gpir_m31_private.raw_quota_policy;
DROP POLICY gpir_m31_quota_read_running_run ON public.intelligence_ingestion_runs;
REVOKE SELECT (id,metadata,run_status) ON public.intelligence_ingestion_runs FROM gpir_m31_quota_owner;
REVOKE USAGE ON SCHEMA public FROM gpir_m31_quota_owner;
REVOKE USAGE ON SCHEMA gpir_m31_private FROM gpir_m31_quota_owner;
DROP ROLE gpir_m31_quota_owner;
DROP POLICY gpir_m31_raw_only ON public.intelligence_raw_ingestion;
REVOKE INSERT (id, source_id, discovered_url, canonical_url, raw_title, raw_content,
 source_published_at, http_status, content_hash, metadata, ingestion_run_id)
 ON public.intelligence_raw_ingestion FROM gpir_agent_ingestor;
REVOKE USAGE ON SCHEMA public FROM gpir_agent_ingestor;
REVOKE USAGE ON SCHEMA gpir_m31_private FROM gpir_agent_ingestor;
DROP ROLE gpir_m31_stage_client;
DROP SCHEMA gpir_m31_private;
DROP ROLE gpir_agent_ingestor;
COMMIT;
