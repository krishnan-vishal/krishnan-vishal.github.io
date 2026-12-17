-- M31 release candidate. Apply only after owner authorization and regression CI.
-- Dedicated non-login INSERT owner and separate expiring, RPC-only connection identity.
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE ROLE gpir_agent_ingestor NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE gpir_m31_stage_client NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 8 PASSWORD NULL;
CREATE SCHEMA gpir_m31_private;
REVOKE ALL ON SCHEMA gpir_m31_private FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO gpir_agent_ingestor;
GRANT USAGE, CREATE ON SCHEMA gpir_m31_private TO gpir_agent_ingestor;
GRANT INSERT (id, source_id, discovered_url, canonical_url, raw_title, raw_content,
 source_published_at, http_status, content_hash, metadata, ingestion_run_id)
 ON public.intelligence_raw_ingestion TO gpir_agent_ingestor;
CREATE POLICY gpir_m31_raw_only ON public.intelligence_raw_ingestion
 FOR INSERT TO gpir_agent_ingestor WITH CHECK (ingestion_status = 'RAW' AND rejection_reason IS NULL);
-- Separate non-login quota authority; the ingestion role cannot reset the counter.
CREATE ROLE gpir_m31_quota_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE, CREATE ON SCHEMA gpir_m31_private TO gpir_m31_quota_owner;
-- Governed policy: no API setter; administrator-only changes.
-- Each lane has its own bounded counter and independent capacity.
CREATE TABLE gpir_m31_private.raw_quota_policy (
 lane text PRIMARY KEY CHECK (lane IN ('REALTIME','BACKFILL')),
 records_per_minute integer NOT NULL CHECK (records_per_minute BETWEEN 0 AND 1200)
);
INSERT INTO gpir_m31_private.raw_quota_policy VALUES ('REALTIME',120),('BACKFILL',300);
ALTER TABLE gpir_m31_private.raw_quota_policy OWNER TO gpir_m31_quota_owner;
REVOKE ALL ON TABLE gpir_m31_private.raw_quota_policy FROM PUBLIC, anon, authenticated, service_role, gpir_agent_ingestor;
CREATE TABLE gpir_m31_private.raw_quota (
 lane text PRIMARY KEY REFERENCES gpir_m31_private.raw_quota_policy(lane),
 window_minute timestamptz NOT NULL,
 used integer NOT NULL CHECK (used BETWEEN 1 AND 1200)
);
ALTER TABLE gpir_m31_private.raw_quota OWNER TO gpir_m31_quota_owner;
REVOKE ALL ON TABLE gpir_m31_private.raw_quota FROM PUBLIC, anon, authenticated, service_role, gpir_agent_ingestor;
-- Derive lane from the trusted orchestrator's existing run record, not
-- publisher evidence or agent-supplied metadata. No new run creation rights.
GRANT USAGE ON SCHEMA public TO gpir_m31_quota_owner;
GRANT SELECT (id,metadata,run_status) ON public.intelligence_ingestion_runs TO gpir_m31_quota_owner;
CREATE POLICY gpir_m31_quota_read_running_run ON public.intelligence_ingestion_runs
 FOR SELECT TO gpir_m31_quota_owner USING (run_status='RUNNING');
CREATE FUNCTION gpir_m31_private.enforce_raw_quota() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $quota$
DECLARE v_minute timestamptz := date_trunc('minute',clock_timestamp());
 v_lane text; v_limit integer; v_used integer;
BEGIN
 SELECT CASE WHEN nullif(metadata->>'start_datetime','') IS NOT NULL
 AND nullif(metadata->>'end_datetime','') IS NOT NULL
 THEN 'BACKFILL' ELSE 'REALTIME' END INTO v_lane
 FROM public.intelligence_ingestion_runs WHERE id=NEW.ingestion_run_id AND run_status='RUNNING';
 IF v_lane IS NULL THEN RAISE EXCEPTION 'M31_ACTIVE_RUN_REQUIRED' USING ERRCODE='22023'; END IF;
 -- Policy row lock orders owner changes with in-flight writes.
 SELECT records_per_minute INTO v_limit FROM gpir_m31_private.raw_quota_policy
 WHERE lane=v_lane FOR SHARE;
 IF v_limit IS NULL OR v_limit=0 THEN RAISE EXCEPTION 'M31_RAW_QUOTA_DISABLED' USING ERRCODE='PT429'; END IF;
 INSERT INTO gpir_m31_private.raw_quota AS q(lane,window_minute,used)
 VALUES(v_lane,v_minute,1)
 ON CONFLICT(lane) DO UPDATE SET
 window_minute=greatest(q.window_minute,excluded.window_minute),
 used=CASE WHEN q.window_minute<excluded.window_minute THEN 1 ELSE q.used+1 END
 WHERE q.window_minute<excluded.window_minute OR q.used<v_limit
 RETURNING used INTO v_used;
 IF v_used IS NULL THEN RAISE EXCEPTION 'M31_RAW_QUOTA_EXCEEDED' USING ERRCODE='PT429'; END IF;
 RETURN NEW;
END $quota$;
REVOKE ALL ON FUNCTION gpir_m31_private.enforce_raw_quota() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION gpir_m31_private.enforce_raw_quota() OWNER TO gpir_m31_quota_owner;
REVOKE CREATE ON SCHEMA gpir_m31_private FROM gpir_m31_quota_owner;
CREATE TRIGGER m31_scoped_raw_quota BEFORE INSERT ON public.intelligence_raw_ingestion
 FOR EACH ROW WHEN (current_user = 'gpir_agent_ingestor') EXECUTE FUNCTION gpir_m31_private.enforce_raw_quota();
CREATE FUNCTION gpir_m31_private.insert_raw(p_record jsonb) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
 -- Scope the credential to this operation, including already pooled sessions.
 IF session_user <> 'gpir_m31_stage_client' OR NOT EXISTS (
 SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=session_user AND rolcanlogin
 AND rolvaliduntil IS NOT NULL AND rolvaliduntil > clock_timestamp()) THEN
 RAISE EXCEPTION 'M31_STAGE_CREDENTIAL_DENIED' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_record) IS DISTINCT FROM 'object'
 OR octet_length(p_record::text) > 524288
 OR coalesce(p_record->>'ingestion_status','RAW') <> 'RAW'
 OR p_record ? 'id' OR p_record ? 'rejection_reason'
 OR nullif(p_record->>'source_id','') IS NULL
 OR nullif(p_record->>'content_hash','') IS NULL
 OR nullif(p_record->>'ingestion_run_id','') IS NULL
 THEN RAISE EXCEPTION 'M31_RAW_INPUT_REJECTED' USING ERRCODE='22023'; END IF;
 INSERT INTO public.intelligence_raw_ingestion
 (id,source_id,discovered_url,canonical_url,raw_title,raw_content,source_published_at,
  http_status,content_hash,metadata,ingestion_run_id)
 VALUES (v_id,p_record->>'source_id',p_record->>'discovered_url',p_record->>'canonical_url',
 p_record->>'raw_title',p_record->>'raw_content',(p_record->>'source_published_at')::timestamptz,
 (p_record->>'http_status')::integer,p_record->>'content_hash',
 coalesce(p_record->'metadata','{}'::jsonb),(p_record->>'ingestion_run_id')::uuid);
 RETURN v_id;
END $body$;
REVOKE ALL ON FUNCTION gpir_m31_private.insert_raw(jsonb) FROM PUBLIC, anon, authenticated, service_role, gpir_mcp_reader, gpir_editorial_publisher;
-- Migration administrator must be authorized to transfer ownership. Failure rolls back.
ALTER FUNCTION gpir_m31_private.insert_raw(jsonb) OWNER TO gpir_agent_ingestor;
REVOKE CREATE ON SCHEMA gpir_m31_private FROM gpir_agent_ingestor;
-- Only the separately provisioned DB login can invoke the private staging operation.
-- No public Data API route, authenticator membership, or service-role fallback.
GRANT USAGE ON SCHEMA gpir_m31_private TO gpir_m31_stage_client;
GRANT EXECUTE ON FUNCTION gpir_m31_private.insert_raw(jsonb) TO gpir_m31_stage_client;
DO $check$
DECLARE t text; p text;
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gpir_agent_ingestor' AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreaterole OR rolcreatedb)) THEN RAISE EXCEPTION 'M31_ROLE_UNSAFE'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.intelligence_raw_ingestion'::regclass) THEN RAISE EXCEPTION 'M31_RLS_REQUIRED'; END IF;
 IF NOT has_column_privilege('gpir_agent_ingestor','public.intelligence_raw_ingestion','source_id','INSERT') OR has_column_privilege('gpir_agent_ingestor','public.intelligence_raw_ingestion','ingestion_status','INSERT') THEN RAISE EXCEPTION 'M31_COLUMN_SCOPE'; END IF;
 FOREACH t IN ARRAY ARRAY['public.intelligence_raw_ingestion','public.intelligence_candidates','public.global_announcements'] LOOP
  FOREACH p IN ARRAY ARRAY['SELECT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'] LOOP
   IF has_table_privilege('gpir_agent_ingestor',t,p) THEN RAISE EXCEPTION 'M31_UNEXPECTED_GRANT % %',t,p; END IF;
  END LOOP;
  IF has_any_column_privilege('gpir_agent_ingestor',t,'UPDATE') OR has_any_column_privilege('gpir_agent_ingestor',t,'SELECT') THEN RAISE EXCEPTION 'M31_UNEXPECTED_COLUMN_GRANT %',t; END IF;
  IF t <> 'public.intelligence_raw_ingestion' AND has_any_column_privilege('gpir_agent_ingestor',t,'INSERT') THEN RAISE EXCEPTION 'M31_UNEXPECTED_INSERT %',t; END IF;
 END LOOP;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gpir_m31_stage_client' AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN RAISE EXCEPTION 'M31_CLIENT_ROLE_UNSAFE'; END IF;
 IF pg_has_role('gpir_m31_stage_client','gpir_agent_ingestor','MEMBER') OR pg_has_role('gpir_m31_stage_client','service_role','MEMBER') THEN RAISE EXCEPTION 'M31_CLIENT_MEMBERSHIP'; END IF;
 IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('public','auth','storage','gpir_m31_private') AND c.relkind IN ('r','p','v','m','f')
 AND (has_table_privilege('gpir_m31_stage_client',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
 OR has_any_column_privilege('gpir_m31_stage_client',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) THEN
 RAISE EXCEPTION 'M31_CLIENT_DIRECT_TABLE_ACCESS'; END IF;
 IF has_function_privilege('service_role','gpir_m31_private.insert_raw(jsonb)','EXECUTE') OR
 has_function_privilege('gpir_mcp_reader','gpir_m31_private.insert_raw(jsonb)','EXECUTE') THEN RAISE EXCEPTION 'M31_CLIENT_API_ACL'; END IF;
 IF pg_has_role('service_role','gpir_agent_ingestor','MEMBER') THEN RAISE EXCEPTION 'M31_SERVICE_MEMBERSHIP_UNEXPECTED'; END IF;
 IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('gpir_process_raw_record','gpir_process_raw_ingestion') AND has_function_privilege('gpir_agent_ingestor',p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'M31_PROCESSOR_PERMISSION'; END IF;
END $check$;
COMMIT;
