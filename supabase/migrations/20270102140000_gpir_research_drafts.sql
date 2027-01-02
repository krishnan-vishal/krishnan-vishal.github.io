begin;

set local search_path = pg_catalog, public, extensions;

create extension if not exists vector;

create table if not exists public.gpir_research_drafts (
    id uuid primary key default gen_random_uuid(),
    content_hash text not null unique check (content_hash ~ '^[0-9a-f]{64}$'),
    document_identity text not null check (document_identity ~ '^[0-9a-f]{64}$'),
    source_title text,
    source_url text check (source_url is null or source_url ~ '^https://'),
    publication_date date,
    format text not null,
    extraction_method text not null,
    visibility text not null default 'DRAFT_ONLY'
        check (visibility = 'DRAFT_ONLY'),
    embedding_status text not null default 'UNAVAILABLE'
        check (embedding_status in ('UNAVAILABLE', 'AVAILABLE_HASHED_384')),
    embedding_model text not null default 'gpir-domain-concepts-v1',
    metadata jsonb not null default '{}'::jsonb,
    content text not null,
    embedding vector(384),
    search_document tsvector,
    citation_complete boolean not null default false,
    created_at timestamptz not null default now()
);
alter table public.gpir_research_drafts
    add column if not exists embedding_model text not null default 'gpir-hashed-token-v0';
alter table public.gpir_research_drafts
    alter column embedding_model set default 'gpir-domain-concepts-v1';
alter table public.gpir_research_drafts
    add column if not exists source_title text;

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

create or replace function public.gpir_persist_research_draft(
    p_draft jsonb,
    p_chunks jsonb
) returns jsonb language plpgsql security invoker
set search_path = pg_catalog, public, extensions
as $function$
declare
    v_hash text;
    v_chunk jsonb;
    v_rows integer;
    v_expected integer;
begin
    if jsonb_typeof(p_draft) is distinct from 'object' or
       jsonb_typeof(p_chunks) is distinct from 'array' then
        raise exception 'RESEARCH_DRAFT_PAYLOAD_INVALID';
    end if;
    if p_draft->>'visibility' is distinct from 'DRAFT_ONLY' or
       p_draft->>'citation_complete' is distinct from 'true' or
       coalesce(p_draft->>'source_title', '') = '' or
       coalesce(p_draft->>'source_url', '') !~ '^https://' or
       coalesce(p_draft->>'publication_date', '') = '' then
        raise exception 'RESEARCH_DRAFT_CITATION_OR_VISIBILITY_INVALID';
    end if;
    v_hash := p_draft->>'content_hash';
    if coalesce(v_hash, '') !~ '^[0-9a-f]{64}$' or
       coalesce(p_draft->>'document_identity', '') !~ '^[0-9a-f]{64}$' or
       coalesce(p_draft->>'format', '') = '' or
       coalesce(p_draft->>'extraction_method', '') = '' or
       coalesce(p_draft->>'content', '') = '' or
       coalesce(p_draft->>'embedding_model', '') = '' then
        raise exception 'RESEARCH_DRAFT_IDENTITY_INVALID';
    end if;
    v_expected := jsonb_array_length(p_chunks);
    if v_expected < 1 or v_expected > 128 or
       (select count(distinct value->>'chunk_id') from jsonb_array_elements(p_chunks)) <> v_expected then
        raise exception 'RESEARCH_DRAFT_CHUNK_SET_INVALID';
    end if;
    if p_draft->>'embedding' is null or
       vector_dims((p_draft->>'embedding')::vector) is distinct from 384 then
        raise exception 'RESEARCH_DRAFT_VECTOR_DIMENSION_INVALID';
    end if;

    insert into public.gpir_research_drafts (
        content_hash, document_identity, source_title, source_url, publication_date, format,
        extraction_method, visibility, embedding_status, embedding_model,
        metadata, content, embedding, citation_complete
    ) values (
        v_hash, p_draft->>'document_identity', p_draft->>'source_title', p_draft->>'source_url',
        (p_draft->>'publication_date')::date, p_draft->>'format',
        p_draft->>'extraction_method', 'DRAFT_ONLY', 'AVAILABLE_HASHED_384',
        p_draft->>'embedding_model', coalesce(p_draft->'metadata', '{}'::jsonb),
        p_draft->>'content', (p_draft->>'embedding')::vector, true
    )
    on conflict (content_hash) do update set
        source_title = coalesce(public.gpir_research_drafts.source_title, excluded.source_title),
        source_url = coalesce(public.gpir_research_drafts.source_url, excluded.source_url),
        publication_date = coalesce(public.gpir_research_drafts.publication_date, excluded.publication_date),
        metadata = public.gpir_research_drafts.metadata || excluded.metadata,
        embedding_model = excluded.embedding_model,
        embedding = excluded.embedding,
        citation_complete = true;

    for v_chunk in select value from jsonb_array_elements(p_chunks)
    loop
        if coalesce(v_chunk->>'chunk_id', '') !~ '^[0-9a-f]{64}$' or
           coalesce(v_chunk->>'locator', '') = '' or
           coalesce(v_chunk->>'content', '') = '' or
           (v_chunk->>'start_offset')::integer < 0 or
           (v_chunk->>'end_offset')::integer < (v_chunk->>'start_offset')::integer or
           v_chunk->>'embedding' is null or
           vector_dims((v_chunk->>'embedding')::vector) is distinct from 384 then
            raise exception 'RESEARCH_DRAFT_CHUNK_INVALID';
        end if;
        insert into public.gpir_research_draft_chunks (
            content_hash, chunk_id, locator, start_offset, end_offset,
            content, embedding
        ) values (
            v_hash, v_chunk->>'chunk_id', v_chunk->>'locator',
            (v_chunk->>'start_offset')::integer, (v_chunk->>'end_offset')::integer,
            v_chunk->>'content', (v_chunk->>'embedding')::vector
        )
        on conflict (chunk_id) do update set
            locator = excluded.locator,
            start_offset = excluded.start_offset,
            end_offset = excluded.end_offset,
            content = excluded.content,
            embedding = excluded.embedding
        where public.gpir_research_draft_chunks.content_hash = excluded.content_hash;
        get diagnostics v_rows = row_count;
        if v_rows <> 1 then
            raise exception 'RESEARCH_DRAFT_CHUNK_IDENTITY_CONFLICT';
        end if;
    end loop;

    return jsonb_build_object(
        'status', 'persisted',
        'contentHash', v_hash,
        'chunksPersisted', v_expected
    );
end
$function$;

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
set search_path = pg_catalog, public, extensions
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
        join public.gpir_research_drafts d
          on d.content_hash = c.content_hash and d.embedding_model = 'gpir-domain-concepts-v1'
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
revoke all on function public.gpir_persist_research_draft(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.gpir_persist_research_draft(jsonb, jsonb) to service_role;

commit;
