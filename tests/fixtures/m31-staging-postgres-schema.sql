-- Synthetic database only. No production connection or secrets.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE gpir_mcp_reader NOLOGIN;
CREATE ROLE gpir_editorial_publisher NOLOGIN;
CREATE TABLE public.source_registry(source_id text PRIMARY KEY);
CREATE TABLE public.intelligence_ingestion_runs(id uuid PRIMARY KEY, metadata jsonb NOT NULL DEFAULT '{}'::jsonb, run_status text NOT NULL DEFAULT 'RUNNING');
ALTER TABLE public.intelligence_ingestion_runs ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.intelligence_raw_ingestion(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id text NOT NULL REFERENCES public.source_registry,
 discovered_url text, canonical_url text, raw_title text, raw_content text,
 discovered_at timestamptz NOT NULL DEFAULT now(), source_published_at timestamptz,
 http_status integer, content_hash text,
 ingestion_status text NOT NULL DEFAULT 'RAW' CHECK(ingestion_status IN ('RAW','PROCESSED','REJECTED','ERROR')),
 rejection_reason text, metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 ingestion_run_id uuid REFERENCES public.intelligence_ingestion_runs
);
CREATE TABLE public.intelligence_candidates(id uuid PRIMARY KEY);
CREATE TABLE public.global_announcements(id uuid PRIMARY KEY);
ALTER TABLE public.intelligence_raw_ingestion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.global_announcements ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.intelligence_raw_ingestion,public.intelligence_candidates,public.global_announcements TO service_role;
CREATE FUNCTION public.gpir_process_raw_record(p_raw_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
 UPDATE public.intelligence_raw_ingestion SET ingestion_status='PROCESSED' WHERE id=p_raw_id AND ingestion_status='RAW';
 IF NOT FOUND THEN RAISE EXCEPTION 'FIXTURE_RAW_ID_NOT_FOUND'; END IF;
 RETURN 'PROCESSED';
END $$;
REVOKE ALL ON FUNCTION public.gpir_process_raw_record(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpir_process_raw_record(uuid) TO service_role;
INSERT INTO public.source_registry VALUES ('M31-FIXTURE');
INSERT INTO public.intelligence_ingestion_runs VALUES ('11111111-1111-4111-8111-111111111111');
INSERT INTO public.intelligence_ingestion_runs(id,metadata) VALUES ('33333333-3333-4333-8333-333333333333','{"start_datetime":"2025-01-01T00:00:00Z","end_datetime":"2025-02-01T00:00:00Z"}');
INSERT INTO public.global_announcements VALUES ('22222222-2222-4222-8222-222222222222');
