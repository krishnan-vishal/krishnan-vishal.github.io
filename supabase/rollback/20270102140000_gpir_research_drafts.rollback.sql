-- Non-destructive capability rollback. Redeploy the previous approved Edge bundle
-- first; retain draft rows and the shared pgvector extension for recovery.
begin;
revoke execute on function public.gpir_persist_research_draft(jsonb, jsonb)
    from public, anon, authenticated, service_role;
revoke execute on function public.gpir_hybrid_research_drafts(text, vector(384), integer)
    from public, anon, authenticated, service_role;
commit;
