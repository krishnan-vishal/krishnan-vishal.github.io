-- Disposable PostgreSQL only.
CREATE TABLE public.intelligence_canonical_handoffs(id uuid PRIMARY KEY);
CREATE TABLE public.intelligence_rejection_log(id uuid PRIMARY KEY);
CREATE TABLE public.intelligence_source_run_claims(id uuid PRIMARY KEY);
CREATE TABLE public.mcp_audit_logs(id uuid PRIMARY KEY);
CREATE TABLE public.intelligence_publication_audits(id uuid PRIMARY KEY);
ALTER TABLE public.mcp_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_publication_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_ingestion_runs ADD COLUMN completed_at timestamptz;
ALTER TABLE public.global_announcements ADD COLUMN publication_status text, ADD COLUMN published_at timestamptz, ADD COLUMN ticker_eligible boolean;
GRANT SELECT ON public.intelligence_ingestion_runs TO service_role;
