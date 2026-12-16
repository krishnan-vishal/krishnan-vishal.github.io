-- Preserve the existing publication attempt/completion lifecycle.
BEGIN;
SET LOCAL lock_timeout = '3s';
REVOKE DELETE, TRUNCATE ON TABLE public.intelligence_publication_audits FROM PUBLIC, anon, authenticated, service_role, gpir_mcp_reader, gpir_editorial_publisher;
DO $check$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','gpir_mcp_reader','gpir_editorial_publisher'] LOOP
    IF has_table_privilege(r,'public.intelligence_publication_audits','DELETE,TRUNCATE') THEN
      RAISE EXCEPTION 'Audit deletion privilege retained: %', r;
    END IF;
  END LOOP;
  IF NOT (has_table_privilege('service_role','public.intelligence_publication_audits','SELECT') AND has_table_privilege('service_role','public.intelligence_publication_audits','INSERT') AND has_table_privilege('service_role','public.intelligence_publication_audits','UPDATE')) THEN
    RAISE EXCEPTION 'Publication lifecycle privileges missing';
  END IF;
END
$check$;
COMMIT;
