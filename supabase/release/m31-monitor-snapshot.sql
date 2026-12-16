BEGIN;
SET LOCAL lock_timeout = '3s';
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
SELECT jsonb_build_object('checked_at',now(),'missing_tables',5-(SELECT count(*) FROM targets),'missing_roles',5-(SELECT count(*) FROM roles),'rls_disabled',(SELECT count(*) FROM targets WHERE NOT relrowsecurity),'permission_violations',(SELECT n FROM violations),'runs',runs.n,'failed_runs',runs.failed,'last_run',runs.last_run,'recent_approved',news.recent,'invalid_ticker',news.bad_ticker) FROM runs CROSS JOIN news;
$body$;
REVOKE ALL ON FUNCTION public.gpir_m31_monitor_snapshot() FROM PUBLIC, anon, authenticated, gpir_mcp_reader, gpir_editorial_publisher;
GRANT EXECUTE ON FUNCTION public.gpir_m31_monitor_snapshot() TO service_role;
COMMIT;
