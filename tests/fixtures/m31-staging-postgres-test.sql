-- Run after exact release SQL in a disposable database.
ALTER ROLE gpir_m31_stage_client LOGIN VALID UNTIL 'infinity'; -- disposable fixture only
SET SESSION AUTHORIZATION gpir_m31_stage_client;
SELECT gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"fixture-hash","raw_title":"Synthetic test","ingestion_run_id":"11111111-1111-4111-8111-111111111111"}'::jsonb) AS raw_id \gset
RESET SESSION AUTHORIZATION;
SET ROLE service_role;
SELECT set_config('m31.fixture_id', :'raw_id', false);
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.intelligence_raw_ingestion WHERE id=current_setting('m31.fixture_id')::uuid AND ingestion_status='RAW') THEN RAISE EXCEPTION 'Returned staging UUID missing'; END IF;
 IF public.gpir_process_raw_record(current_setting('m31.fixture_id')::uuid)<>'PROCESSED' THEN RAISE EXCEPTION 'Processor handshake failed'; END IF;
END $$;
RESET ROLE;
SET SESSION AUTHORIZATION gpir_m31_stage_client;
DO $$ BEGIN
 BEGIN
  PERFORM gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"PROCESSED","content_hash":"bad"}'::jsonb);
  RAISE EXCEPTION 'PROCESSED override accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM gpir_m31_private.insert_raw('{"source_id":"MISSING","content_hash":"bad","ingestion_run_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
  RAISE EXCEPTION 'Unknown source accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;

 BEGIN PERFORM public.gpir_process_raw_record(current_setting('m31.fixture_id')::uuid); RAISE EXCEPTION 'Client processor allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.global_announcements SET id=gen_random_uuid(); RAISE EXCEPTION 'Client archive UPDATE allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.intelligence_raw_ingestion(source_id) VALUES('M31-FIXTURE'); RAISE EXCEPTION 'Client direct insert allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
SET ROLE service_role;
DO $$ BEGIN
 BEGIN PERFORM gpir_m31_private.insert_raw('{}'); RAISE EXCEPTION 'Service staging credential bypass'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE gpir_agent_ingestor;
DO $$
BEGIN
 BEGIN INSERT INTO public.intelligence_raw_ingestion(source_id,ingestion_status) VALUES('M31-FIXTURE','PROCESSED'); RAISE EXCEPTION 'Status override accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.global_announcements(id) VALUES(gen_random_uuid()); RAISE EXCEPTION 'Archive INSERT accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.global_announcements SET id=gen_random_uuid(); RAISE EXCEPTION 'Archive UPDATE accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN DELETE FROM public.global_announcements; RAISE EXCEPTION 'Archive DELETE accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.intelligence_raw_ingestion SET raw_title='modified'; RAISE EXCEPTION 'Staging UPDATE accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN DELETE FROM public.intelligence_raw_ingestion; RAISE EXCEPTION 'Staging DELETE accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.gpir_process_raw_record(current_setting('m31.fixture_id')::uuid); RAISE EXCEPTION 'Processor accessible'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE gpir_mcp_reader;
DO $$ BEGIN
 BEGIN PERFORM gpir_m31_private.insert_raw('{}'::jsonb); RAISE EXCEPTION 'Reader staging allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM gpir_m31_private.insert_raw('{}'::jsonb); RAISE EXCEPTION 'Authenticated staging allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.global_announcements)<>1 OR (SELECT count(*) FROM public.intelligence_raw_ingestion)<>1 THEN RAISE EXCEPTION 'Unexpected data changes'; END IF;
END $$;
SELECT 'M31 PostgreSQL scoped staging and denial checks PASS';


-- Rollback-only lane quota tests; preserve original row-count assertions.
BEGIN;
INSERT INTO gpir_m31_private.raw_quota(lane,window_minute,used)
 VALUES ('BACKFILL',date_trunc('minute',clock_timestamp())+interval '1 minute',300)
 ON CONFLICT(lane) DO UPDATE SET window_minute=excluded.window_minute,used=excluded.used;
UPDATE gpir_m31_private.raw_quota SET window_minute=date_trunc('minute',clock_timestamp())+interval '1 minute',used=119 WHERE lane='REALTIME';
SET LOCAL SESSION AUTHORIZATION gpir_m31_stage_client;
DO $$ BEGIN
 BEGIN
  PERFORM gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"backfill-exhausted","ingestion_run_id":"33333333-3333-4333-8333-333333333333"}'::jsonb);
  RAISE EXCEPTION 'Backfill quota exceeded without rejection';
 EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
END $$;
SELECT gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"realtime-reserved","ingestion_run_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
DO $$ BEGIN
 BEGIN
  PERFORM gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"realtime-exhausted","ingestion_run_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
  RAISE EXCEPTION 'Realtime quota exceeded without rejection';
 EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
SET LOCAL ROLE gpir_agent_ingestor;
DO $$ BEGIN
 BEGIN
  INSERT INTO public.intelligence_raw_ingestion(source_id,content_hash,ingestion_run_id) VALUES('M31-FIXTURE','direct-quota-bypass','11111111-1111-4111-8111-111111111111');
  RAISE EXCEPTION 'Direct insert bypassed quota';
 EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
 BEGIN
  UPDATE gpir_m31_private.raw_quota SET used=1;
  RAISE EXCEPTION 'Quota reset allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE gpir_m31_private.raw_quota_policy SET records_per_minute=1200;
  RAISE EXCEPTION 'Quota policy modification allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE public.intelligence_ingestion_runs SET metadata='{}'::jsonb;
  RAISE EXCEPTION 'Run classification manipulation allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE gpir_m31_private.raw_quota_policy SET records_per_minute=600 WHERE lane='BACKFILL';
SET LOCAL SESSION AUTHORIZATION gpir_m31_stage_client;
SELECT gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"backfill-expanded","ingestion_run_id":"33333333-3333-4333-8333-333333333333"}'::jsonb);
RESET SESSION AUTHORIZATION;
UPDATE gpir_m31_private.raw_quota_policy SET records_per_minute=0 WHERE lane='BACKFILL';
SET LOCAL SESSION AUTHORIZATION gpir_m31_stage_client;
DO $$ BEGIN
 BEGIN
  PERFORM gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"backfill-paused","ingestion_run_id":"33333333-3333-4333-8333-333333333333"}'::jsonb);
  RAISE EXCEPTION 'Disabled lane accepted insert';
 EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
 BEGIN
  PERFORM gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"unknown-run","ingestion_run_id":"44444444-4444-4444-8444-444444444444"}'::jsonb);
  RAISE EXCEPTION 'Unknown run accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
UPDATE gpir_m31_private.raw_quota SET window_minute=date_trunc('minute',clock_timestamp())-interval '1 minute',used=120 WHERE lane='REALTIME';
SET LOCAL SESSION AUTHORIZATION gpir_m31_stage_client;
SELECT gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"realtime-recovery","ingestion_run_id":"11111111-1111-4111-8111-111111111111"}'::jsonb);
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
 IF (SELECT used FROM gpir_m31_private.raw_quota WHERE lane='REALTIME')<>1 THEN RAISE EXCEPTION 'Quota reset failed'; END IF;
 IF (SELECT used FROM gpir_m31_private.raw_quota WHERE lane='BACKFILL')<>301 THEN RAISE EXCEPTION 'Backfill counter incorrect'; END IF;
END $$;
ROLLBACK;
SELECT 'M31 independent quota lanes, protected capacity, governed escalation and recovery PASS';
\nALTER ROLE gpir_m31_stage_client VALID UNTIL '2000-01-01';
SET SESSION AUTHORIZATION gpir_m31_stage_client;
DO $$ BEGIN
 BEGIN PERFORM gpir_m31_private.insert_raw('{}'); RAISE EXCEPTION 'Expired credential accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
