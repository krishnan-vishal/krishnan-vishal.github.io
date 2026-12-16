-- Run after exact release SQL in a disposable database.
SET ROLE service_role;
SELECT public.gpir_m31_stage_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"fixture-hash","raw_title":"Synthetic test","ingestion_run_id":"11111111-1111-4111-8111-111111111111"}'::jsonb) AS raw_id \gset
SELECT set_config('m31.fixture_id', :'raw_id', false);
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.intelligence_raw_ingestion WHERE id=current_setting('m31.fixture_id')::uuid AND ingestion_status='RAW') THEN RAISE EXCEPTION 'Returned staging UUID missing'; END IF;
 BEGIN
  PERFORM public.gpir_m31_stage_raw('{"source_id":"M31-FIXTURE","ingestion_status":"PROCESSED","content_hash":"bad"}'::jsonb);
  RAISE EXCEPTION 'PROCESSED override accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM public.gpir_m31_stage_raw('{"source_id":"MISSING","content_hash":"bad"}'::jsonb);
  RAISE EXCEPTION 'Unknown source accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 IF public.gpir_process_raw_record(current_setting('m31.fixture_id')::uuid)<>'PROCESSED' THEN RAISE EXCEPTION 'Processor handshake failed'; END IF;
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
 BEGIN PERFORM public.gpir_m31_stage_raw('{}'::jsonb); RAISE EXCEPTION 'Reader staging allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.gpir_m31_stage_raw('{}'::jsonb); RAISE EXCEPTION 'Authenticated staging allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.global_announcements)<>1 OR (SELECT count(*) FROM public.intelligence_raw_ingestion)<>1 THEN RAISE EXCEPTION 'Unexpected data changes'; END IF;
END $$;
SELECT 'M31 PostgreSQL scoped staging and denial checks PASS';

-- Keep quota tests rollback-only so prior preservation assertions remain unchanged.
BEGIN;
UPDATE gpir_m31_private.raw_quota SET window_minute=date_trunc('minute',clock_timestamp())+interval '1 minute',used=119;
SET LOCAL ROLE service_role;
SELECT public.gpir_m31_stage_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"quota-final"}'::jsonb);
DO $$ BEGIN
 BEGIN
  PERFORM public.gpir_m31_stage_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"quota-excess"}'::jsonb);
  RAISE EXCEPTION 'Quota exceeded without rejection';
 EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE gpir_agent_ingestor;
DO $$ BEGIN
 BEGIN
  INSERT INTO public.intelligence_raw_ingestion(source_id,content_hash) VALUES('M31-FIXTURE','direct-quota-bypass');
  RAISE EXCEPTION 'Direct insert bypassed quota';
 EXCEPTION WHEN SQLSTATE 'PT429' THEN NULL; END;
 BEGIN
  UPDATE gpir_m31_private.raw_quota SET used=1;
  RAISE EXCEPTION 'Quota reset allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
UPDATE gpir_m31_private.raw_quota SET window_minute=date_trunc('minute',clock_timestamp())-interval '1 minute',used=120;
SET LOCAL ROLE service_role;
SELECT public.gpir_m31_stage_raw('{"source_id":"M31-FIXTURE","ingestion_status":"RAW","content_hash":"quota-recovery"}'::jsonb);
RESET ROLE;
DO $$ BEGIN
 IF (SELECT used FROM gpir_m31_private.raw_quota WHERE bucket)<>1 THEN RAISE EXCEPTION 'Quota reset failed'; END IF;
END $$;
ROLLBACK;
SELECT 'M31 scoped ingestion quota and recovery PASS';
