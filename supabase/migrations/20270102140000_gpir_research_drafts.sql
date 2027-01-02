begin;

create extension if not exists vector;

create table if not exists public.gpir_research_drafts (
    id uuid primary key default gen_random_uuid(),
    content_hash text not null unique check (content_hash ~ '^[0-9a-f]{64}$'),
    document_identity text not null check (document_identity ~ '^[0-9a-f]{64}$'),
    source_url text check (source_url is null or source_url ~ '^https://'),
    publication_date date,
    format text not null,
    extraction_method text not null,
    visibility text not null default 'DRAFT_ONLY'
        check (visibility = 'DRAFT_ONLY'),
    embedding_status text not null default 'UNAVAILABLE'
        check (embedding_status in ('UNAVAILABLE', 'AVAILABLE_HASHED_384')),
    metadata jsonb not null default '{}'::jsonb,
    content text not null,
    embedding vector(384),
    search_document tsvector,
    citation_complete boolean not null default false,
    created_at timestamptz not null default now()
);

create table if not exists public.gpir_research_draft_chunks (
    id uuid primary key default gen_random_uuid(),
    content_hash text not null references public.gpir_research_drafts(content_hash) on delete cascade,
    chunk_id text not null unique check (chunk_id ~ '^[0-9a-f]{64}$'),
    locator text not null,
    start_offset integer not null check (start_offset >= 0),
    end_offset integer not null check (end_offset >= start_offset),
    content text not null,
    embedding vector(384),
    search_chunk tsvector,
    created_at timestamptz not null default now()
);

create or replace function public.gpir_research_draft_search_vector()
returns trigger language plpgsql
set search_path = pg_catalog
as $function$
begin
    new.search_document := pg_catalog.to_tsvector('english', coalesce(new.content, ''));
    return new;
end
$function$;

create or replace function public.gpir_research_draft_chunk_search_vector()
returns trigger language plpgsql
set search_path = pg_catalog
as $function$
begin
    new.search_chunk := pg_catalog.to_tsvector('english', coalesce(new.content, ''));
    return new;
end
$function$;

drop trigger if exists gpir_research_draft_search_vector on public.gpir_research_drafts;
create trigger gpir_research_draft_search_vector
before insert or update of content on public.gpir_research_drafts
for each row execute function public.gpir_research_draft_search_vector();

drop trigger if exists gpir_research_draft_chunk_search_vector on public.gpir_research_draft_chunks;
create trigger gpir_research_draft_chunk_search_vector
before insert or update of content on public.gpir_research_draft_chunks
for each row execute function public.gpir_research_draft_chunk_search_vector();

create index if not exists gpir_research_drafts_search_idx
    on public.gpir_research_drafts using gin(search_document);
create index if not exists gpir_research_draft_chunks_search_idx
    on public.gpir_research_draft_chunks using gin(search_chunk);

create or replace function public.gpir_hybrid_research_drafts(
    p_query text,
    p_embedding vector(384),
    p_limit integer default 10
) returns table(
    content_hash text,
    document_identity text,
    source_url text,
    publication_date date,
    chunk_id text,
    locator text,
    content text,
    score double precision
) language sql security invoker stable
set search_path = pg_catalog, public
as $function$
    with lexical as (
        select c.content_hash, c.chunk_id, c.locator, c.content,
               pg_catalog.ts_rank(c.search_chunk, pg_catalog.plainto_tsquery('english', coalesce(p_query, ''))) as rank,
               row_number() over (
                   order by pg_catalog.ts_rank(c.search_chunk, pg_catalog.plainto_tsquery('english', coalesce(p_query, ''))) desc,
                            c.chunk_id
               ) as rank_number
        from public.gpir_research_draft_chunks c
        where coalesce(p_query, '') <> ''
          and c.search_chunk @@ pg_catalog.plainto_tsquery('english', p_query)
    ),
    semantic as (
        select c.content_hash, c.chunk_id, c.locator, c.content,
               1 - (c.embedding <=> p_embedding) as similarity,
               row_number() over (
                   order by c.embedding <=> p_embedding, c.chunk_id
               ) as rank_number
        from public.gpir_research_draft_chunks c
        where p_embedding is not null
          and c.embedding is not null
    ),
    fused as (
        select coalesce(l.content_hash, s.content_hash) as content_hash,
               coalesce(l.chunk_id, s.chunk_id) as chunk_id,
               coalesce(l.locator, s.locator) as locator,
               coalesce(l.content, s.content) as content,
               coalesce(1.0 / (60 + l.rank_number), 0.0)
                 + coalesce(0.65 / (60 + s.rank_number), 0.0) as fused_score
        from lexical l
        full outer join semantic s
          on s.content_hash = l.content_hash and s.chunk_id = l.chunk_id
    )
    select d.content_hash, d.document_identity, d.source_url, d.publication_date,
           f.chunk_id, f.locator, f.content, f.fused_score
    from fused f
    join public.gpir_research_drafts d on d.content_hash = f.content_hash
    where d.visibility = 'DRAFT_ONLY'
    order by f.fused_score desc
    limit greatest(1, least(coalesce(p_limit, 10), 25));
$function$;

alter table public.gpir_research_drafts enable row level security;
alter table public.gpir_research_draft_chunks enable row level security;
revoke all on public.gpir_research_drafts, public.gpir_research_draft_chunks from public, anon, authenticated;
grant all on public.gpir_research_drafts, public.gpir_research_draft_chunks to service_role;
revoke all on function public.gpir_hybrid_research_drafts(text, vector(384), integer) from public, anon, authenticated;
grant execute on function public.gpir_hybrid_research_drafts(text, vector(384), integer) to service_role;

commit;
