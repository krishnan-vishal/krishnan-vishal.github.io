-- S11: approved release only, transactionally capture committed mutations.
-- No historical reconstruction, raw payload, key or JWT stored.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE gpir_m31_audit_writer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA gpir_m31_audit;
REVOKE ALL ON SCHEMA gpir_m31_audit FROM PUBLIC,anon,authenticated,service_role,gpir_agent_ingestor,gpir_m31_stage_client,gpir_mcp_reader,gpir_editorial_publisher;
CREATE TABLE gpir_m31_audit.mutation_log (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 transaction_id bigint NOT NULL DEFAULT txid_current(),
 target text NOT NULL,
 operation text NOT NULL CHECK(operation IN ('INSERT','UPDATE','DELETE','TRUNCATE')),
 login_role name NOT NULL,
 requested_role text NOT NULL,
 old_record_key text,
 new_record_key text,
 old_sha256 text,
 new_sha256 text,
 CHECK (old_sha256 IS NULL OR old_sha256 ~ '^[a-f0-9]{64}$'),
 CHECK (new_sha256 IS NULL OR new_sha256 ~ '^[a-f0-9]{64}$')
);
ALTER TABLE gpir_m31_audit.mutation_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gpir_m31_audit.mutation_log FROM PUBLIC,anon,authenticated,service_role,gpir_agent_ingestor,gpir_m31_stage_client,gpir_mcp_reader,gpir_editorial_publisher;
GRANT USAGE,CREATE ON SCHEMA gpir_m31_audit TO gpir_m31_audit_writer;
GRANT INSERT ON gpir_m31_audit.mutation_log TO gpir_m31_audit_writer;
CREATE POLICY writer_append ON gpir_m31_audit.mutation_log FOR INSERT TO gpir_m31_audit_writer WITH CHECK(true);
CREATE FUNCTION gpir_m31_audit.capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $capture$
DECLARE before_row jsonb; after_row jsonb;
BEGIN
 IF TG_TABLE_SCHEMA||'.'||TG_TABLE_NAME <> ALL(ARRAY['public.intelligence_raw_ingestion','public.intelligence_candidates','public.global_announcements','public.source_registry','public.intelligence_ingestion_runs','public.intelligence_canonical_handoffs','public.intelligence_rejection_log','public.intelligence_source_run_claims','public.mcp_audit_logs','public.intelligence_publication_audits','gpir_m31_private.raw_quota_policy']) THEN
  RAISE EXCEPTION 'M31_AUDIT_TARGET_DENIED' USING ERRCODE='42501';
 END IF;
 IF TG_OP IN ('UPDATE','DELETE') THEN before_row:=to_jsonb(OLD); END IF;
 IF TG_OP IN ('INSERT','UPDATE') THEN after_row:=to_jsonb(NEW); END IF;
 INSERT INTO gpir_m31_audit.mutation_log(target,operation,login_role,requested_role,old_record_key,new_record_key,old_sha256,new_sha256)
 VALUES(TG_TABLE_SCHEMA||'.'||TG_TABLE_NAME,TG_OP,session_user,current_setting('role'),
 coalesce(before_row->>'id',before_row->>'source_id',before_row->>'lane'),coalesce(after_row->>'id',after_row->>'source_id',after_row->>'lane'),
 encode(sha256(convert_to(before_row::text,'UTF8')),'hex'),encode(sha256(convert_to(after_row::text,'UTF8')),'hex'));
 RETURN NULL;
END $capture$;
REVOKE ALL ON FUNCTION gpir_m31_audit.capture() FROM PUBLIC,anon,authenticated,service_role,gpir_agent_ingestor,gpir_m31_stage_client,gpir_mcp_reader,gpir_editorial_publisher;
ALTER FUNCTION gpir_m31_audit.capture() OWNER TO gpir_m31_audit_writer;
REVOKE CREATE ON SCHEMA gpir_m31_audit FROM gpir_m31_audit_writer;
CREATE FUNCTION gpir_m31_audit.deny_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN RAISE EXCEPTION 'M31_AUDIT_APPEND_ONLY' USING ERRCODE='42501'; END $guard$;
REVOKE ALL ON FUNCTION gpir_m31_audit.deny_mutation() FROM PUBLIC;
CREATE TRIGGER m31_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON gpir_m31_audit.mutation_log FOR EACH STATEMENT EXECUTE FUNCTION gpir_m31_audit.deny_mutation();
ALTER TABLE gpir_m31_audit.mutation_log ENABLE ALWAYS TRIGGER m31_append_only;
DO $install$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['public.intelligence_raw_ingestion','public.intelligence_candidates','public.global_announcements','public.source_registry','public.intelligence_ingestion_runs','public.intelligence_canonical_handoffs','public.intelligence_rejection_log','public.intelligence_source_run_claims','public.mcp_audit_logs','public.intelligence_publication_audits','gpir_m31_private.raw_quota_policy'] LOOP
  EXECUTE format('CREATE TRIGGER m31_audit_rows AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION gpir_m31_audit.capture()',t::regclass);
  EXECUTE format('CREATE TRIGGER m31_audit_truncate AFTER TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION gpir_m31_audit.capture()',t::regclass);
  EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER m31_audit_rows',t::regclass);
  EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER m31_audit_truncate',t::regclass);
 END LOOP;
END $install$;
-- Monitor relative to the existing asynchronous snapshot, without exposing ledger data.
CREATE FUNCTION gpir_m31_audit.violations() RETURNS integer LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $check$
 -- Catalog-only resolution: do not grant the monitor USAGE on the private quota schema.
 -- LEFT JOIN keeps absent targets visible so missing coverage still fails closed.
 WITH targets AS (
  SELECT c.oid FROM (VALUES
   ('public','intelligence_raw_ingestion'),('public','intelligence_candidates'),
   ('public','global_announcements'),('public','source_registry'),
   ('public','intelligence_ingestion_runs'),('public','intelligence_canonical_handoffs'),
   ('public','intelligence_rejection_log'),('public','intelligence_source_run_claims'),
   ('public','mcp_audit_logs'),('public','intelligence_publication_audits'),
   ('gpir_m31_private','raw_quota_policy')
  ) AS expected(schema_name,table_name)
  LEFT JOIN pg_namespace n ON n.nspname=expected.schema_name
  LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=expected.table_name AND c.relkind IN ('r','p')
 ),
 roles AS (SELECT oid,rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','gpir_agent_ingestor','gpir_m31_stage_client','gpir_mcp_reader','gpir_editorial_publisher','gpir_m31_audit_writer')),
 ledger AS (SELECT to_regclass('gpir_m31_audit.mutation_log') oid)
 SELECT ((SELECT count(*) FROM targets t WHERE (SELECT count(*) FROM pg_trigger WHERE tgrelid=t.oid AND tgname IN ('m31_audit_rows','m31_audit_truncate') AND tgenabled='A' AND tgfoid='gpir_m31_audit.capture()'::regprocedure)<>2)
 + (8-(SELECT count(*) FROM roles))
 + (SELECT count(*) FROM roles r CROSS JOIN ledger l WHERE has_table_privilege(r.oid,l.oid,'UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR has_any_column_privilege(r.oid,l.oid,'UPDATE,REFERENCES') OR (r.rolname<>'gpir_m31_audit_writer' AND (has_table_privilege(r.oid,l.oid,'INSERT') OR has_any_column_privilege(r.oid,l.oid,'INSERT') OR pg_has_role(r.oid,'gpir_m31_audit_writer','MEMBER'))))
 + (SELECT count(*) FROM ledger l WHERE NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid=l.oid AND c.relrowsecurity) OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=l.oid AND tgname='m31_append_only' AND tgenabled='A' AND tgfoid='gpir_m31_audit.deny_mutation()'::regprocedure)))::integer;
$check$;
REVOKE ALL ON FUNCTION gpir_m31_audit.violations() FROM PUBLIC;
GRANT USAGE ON SCHEMA gpir_m31_audit TO service_role;
GRANT EXECUTE ON FUNCTION gpir_m31_audit.violations() TO service_role;
DO $verify$ BEGIN IF gpir_m31_audit.violations()<>0 THEN RAISE EXCEPTION 'M31_AUDIT_PERMISSION_OR_COVERAGE_FAILURE'; END IF; END $verify$;
CREATE OR REPLACE FUNCTION public.gpir_m31_monitor_snapshot()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $body$
WITH targets AS (
 SELECT c.oid,c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname IN ('intelligence_raw_ingestion','intelligence_candidates','global_announcements','mcp_audit_logs','intelligence_publication_audits')
), roles AS (
 SELECT oid,rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','gpir_mcp_reader','gpir_editorial_publisher','service_role')
), violations AS (
 SELECT count(*) n FROM targets t CROSS JOIN roles r WHERE CASE WHEN r.rolname='service_role' THEN
 CASE WHEN t.relname='mcp_audit_logs' THEN has_table_privilege(r.oid,t.oid,'UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege(r.oid,t.oid,'UPDATE')
 WHEN t.relname='intelligence_publication_audits' THEN has_table_privilege(r.oid,t.oid,'DELETE,TRUNCATE') ELSE false END
 ELSE has_table_privilege(r.oid,t.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR has_any_column_privilege(r.oid,t.oid,'INSERT,UPDATE') END
), runs AS (
 SELECT count(*) n,count(*) FILTER(WHERE run_status='FAILED') failed,max(completed_at) last_run
 FROM public.intelligence_ingestion_runs WHERE completed_at>now()-interval '1 hour'
), news AS (
 SELECT count(*) FILTER(WHERE publication_status='approved' AND published_at BETWEEN now()-interval '24 hours' AND now()) recent,
 count(*) FILTER(WHERE ticker_eligible AND (publication_status IS DISTINCT FROM 'approved' OR published_at IS NULL OR published_at<=now()-interval '72 hours' OR published_at>now())) bad_ticker
 FROM public.global_announcements
)
SELECT jsonb_build_object('checked_at',now(),'missing_tables',5-(SELECT count(*) FROM targets),'missing_roles',5-(SELECT count(*) FROM roles),'rls_disabled',(SELECT count(*) FROM targets WHERE NOT relrowsecurity),'permission_violations',(SELECT n FROM violations)+gpir_m31_audit.violations(),'runs',runs.n,'failed_runs',runs.failed,'last_run',runs.last_run,'recent_approved',news.recent,'invalid_ticker',news.bad_ticker) FROM runs CROSS JOIN news;
$body$;
REVOKE ALL ON FUNCTION public.gpir_m31_monitor_snapshot() FROM PUBLIC, anon, authenticated, gpir_mcp_reader, gpir_editorial_publisher;
GRANT EXECUTE ON FUNCTION public.gpir_m31_monitor_snapshot() TO service_role;
COMMIT;
