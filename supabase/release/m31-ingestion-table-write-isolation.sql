-- M31: explicit owner-approved release; preserve all backend and reader SELECT grants.
BEGIN;
SET LOCAL lock_timeout = '3s';
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES
ON TABLE public.intelligence_raw_ingestion, public.intelligence_candidates, public.global_announcements
FROM PUBLIC, anon, authenticated;
DO $check$
DECLARE t text; r text; p text;
BEGIN
  FOREACH t IN ARRAY ARRAY['public.intelligence_raw_ingestion','public.intelligence_candidates','public.global_announcements'] LOOP
    FOREACH r IN ARRAY ARRAY['anon','authenticated','gpir_mcp_reader','gpir_editorial_publisher'] LOOP
      FOREACH p IN ARRAY ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'] LOOP
        IF has_table_privilege(r,t,p) THEN RAISE EXCEPTION 'Unexpected permission: % % %',r,t,p; END IF;
      END LOOP;
      IF has_any_column_privilege(r,t,'INSERT') OR has_any_column_privilege(r,t,'UPDATE') THEN
        RAISE EXCEPTION 'Unexpected column write permission: % %',r,t;
      END IF;
    END LOOP;
    FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
      IF NOT has_table_privilege('service_role',t,p) THEN RAISE EXCEPTION 'Backend permission missing: % %',t,p; END IF;
    END LOOP;
  END LOOP;
END
$check$;
COMMIT;
-- No row data, RLS policy, reader SELECT, or backend grant is modified.
-- Restore previous exact ACL only with owner-approved rollback after checking captured pre-release grants.
