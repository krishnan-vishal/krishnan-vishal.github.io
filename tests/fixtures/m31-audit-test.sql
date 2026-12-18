-- Disposable DB only. Existing fixture stage role has been provisioned.
BEGIN;
SET LOCAL SESSION AUTHORIZATION gpir_m31_stage_client;
SELECT gpir_m31_private.insert_raw('{"source_id":"M31-FIXTURE","content_hash":"audit-fixture","ingestion_run_id":"11111111-1111-4111-8111-111111111111"}');
DO $$ BEGIN
 BEGIN INSERT INTO gpir_m31_audit.mutation_log(target,operation,login_role,requested_role) VALUES('forged','INSERT',session_user,'none'); RAISE EXCEPTION 'forgery accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE gpir_m31_audit.mutation_log SET target='forged'; RAISE EXCEPTION 'UPDATE accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN DELETE FROM gpir_m31_audit.mutation_log; RAISE EXCEPTION 'DELETE accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN TRUNCATE gpir_m31_audit.mutation_log; RAISE EXCEPTION 'TRUNCATE accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
SET LOCAL ROLE service_role;
INSERT INTO public.intelligence_candidates VALUES('44444444-4444-4444-8444-444444444444');
UPDATE public.intelligence_candidates SET id='55555555-5555-4555-8555-555555555555' WHERE id='44444444-4444-4444-8444-444444444444';
DELETE FROM public.intelligence_candidates WHERE id='55555555-5555-4555-8555-555555555555';
DO $$ BEGIN
 IF gpir_m31_audit.violations()<>0 THEN RAISE EXCEPTION 'monitor false positive'; END IF;
 BEGIN DELETE FROM gpir_m31_audit.mutation_log; RAISE EXCEPTION 'service delete accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM gpir_m31_audit.mutation_log)<>4 THEN RAISE EXCEPTION 'missing mutation receipts'; END IF;
 IF NOT EXISTS(SELECT 1 FROM gpir_m31_audit.mutation_log WHERE target='public.intelligence_raw_ingestion' AND login_role='gpir_m31_stage_client' AND operation='INSERT' AND new_sha256 IS NOT NULL) THEN RAISE EXCEPTION 'scoped receipt missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM gpir_m31_audit.mutation_log WHERE operation='UPDATE' AND old_sha256<>new_sha256) THEN RAISE EXCEPTION 'update digest missing'; END IF;
 BEGIN TRUNCATE gpir_m31_audit.mutation_log; RAISE EXCEPTION 'guard failed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ALTER TABLE public.intelligence_candidates DISABLE TRIGGER m31_audit_rows;
DO $$ BEGIN IF gpir_m31_audit.violations()<>1 THEN RAISE EXCEPTION 'disabled trigger not detected'; END IF; END $$;
ROLLBACK;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM gpir_m31_audit.mutation_log) THEN RAISE EXCEPTION 'rolled back writes persisted'; END IF; END $$;
SELECT 'M31 immutable committed mutation audit and scoped-role denial PASS';
