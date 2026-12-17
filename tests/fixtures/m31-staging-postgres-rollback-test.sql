DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('gpir_agent_ingestor','gpir_m31_stage_client')) OR to_regnamespace('gpir_m31_private') IS NOT NULL OR to_regprocedure('public.gpir_m31_stage_raw(jsonb)') IS NOT NULL THEN RAISE EXCEPTION 'Rollback left objects'; END IF;
 IF (SELECT count(*) FROM public.intelligence_raw_ingestion)<>1 OR (SELECT count(*) FROM public.global_announcements)<>1 THEN RAISE EXCEPTION 'Rollback changed rows'; END IF;
 IF NOT has_table_privilege('service_role','public.intelligence_raw_ingestion','INSERT') THEN RAISE EXCEPTION 'Trusted permission lost'; END IF;
END $$;
SELECT 'M31 rollback preservation PASS';
