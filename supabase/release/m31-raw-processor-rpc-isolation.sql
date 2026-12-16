-- M31: owner-approved release only, after verifying deployed backend callers.
-- No data changes, function rewrite, scheduler or publication changes.
BEGIN;
SET LOCAL lock_timeout = '3s';
REVOKE EXECUTE ON FUNCTION public.gpir_process_raw_record(uuid) FROM PUBLIC, anon, authenticated;
DO $check$
BEGIN
  IF has_function_privilege('anon','public.gpir_process_raw_record(uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.gpir_process_raw_record(uuid)','EXECUTE')
     OR has_function_privilege('gpir_mcp_reader','public.gpir_process_raw_record(uuid)','EXECUTE')
     OR has_function_privilege('gpir_editorial_publisher','public.gpir_process_raw_record(uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.gpir_process_raw_record(uuid)','EXECUTE')
  THEN RAISE EXCEPTION 'M31 raw processor permission acceptance failed';
  END IF;
END
$check$;
COMMIT;
-- Prior production ACL: postgres, anon, authenticated, service_role.
-- Owner-authorized rollback only: GRANT EXECUTE ON FUNCTION public.gpir_process_raw_record(uuid) TO anon, authenticated;
