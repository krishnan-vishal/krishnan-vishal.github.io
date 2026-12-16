-- Run only after restoring previous acquisition Edge revision and owner approval.
BEGIN;
DROP FUNCTION public.gpir_m31_stage_raw(jsonb);
DROP FUNCTION gpir_m31_private.insert_raw(jsonb);
DROP POLICY gpir_m31_raw_only ON public.intelligence_raw_ingestion;
REVOKE INSERT (id, source_id, discovered_url, canonical_url, raw_title, raw_content,
 source_published_at, http_status, content_hash, metadata, ingestion_run_id)
 ON public.intelligence_raw_ingestion FROM gpir_agent_ingestor;
REVOKE USAGE ON SCHEMA public FROM gpir_agent_ingestor;
REVOKE USAGE ON SCHEMA gpir_m31_private FROM gpir_agent_ingestor, service_role;
DROP SCHEMA gpir_m31_private;
DROP ROLE gpir_agent_ingestor;
COMMIT;
