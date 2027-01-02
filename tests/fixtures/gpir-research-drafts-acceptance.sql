do $$
declare
    v_embedding text := '[1,' || array_to_string(array_fill(0::real, array[383]), ',') || ']';
    v_result jsonb;
    v_count integer;
begin
    v_result := public.gpir_persist_research_draft(
        jsonb_build_object(
            'content_hash', repeat('a', 64),
            'document_identity', repeat('b', 64),
            'source_title', 'Official research title',
            'source_url', 'https://authority.example/research',
            'publication_date', '2027-01-02',
            'format', 'pdf',
            'extraction_method', 'pdftotext-layout',
            'visibility', 'DRAFT_ONLY',
            'embedding_status', 'AVAILABLE_HASHED_384',
            'embedding_model', 'gpir-domain-concepts-v1',
            'metadata', '{"workflowRunId":"fixture"}'::jsonb,
            'content', 'International settlement corridor research.',
            'embedding', v_embedding,
            'citation_complete', true
        ),
        jsonb_build_array(jsonb_build_object(
            'content_hash', repeat('a', 64),
            'chunk_id', repeat('c', 64),
            'locator', 'pdf:1',
            'start_offset', 0,
            'end_offset', 44,
            'content', 'International settlement corridor research.',
            'embedding', v_embedding
        ))
    );
    if v_result->>'status' <> 'persisted' or (v_result->>'chunksPersisted')::integer <> 1 then
        raise exception 'RESEARCH_DRAFT_RPC_RESULT_INVALID';
    end if;

    perform public.gpir_persist_research_draft(
        jsonb_build_object(
            'content_hash', repeat('a', 64),
            'document_identity', repeat('b', 64),
            'source_title', 'Official research title',
            'source_url', 'https://authority.example/research',
            'publication_date', '2027-01-02',
            'format', 'pdf',
            'extraction_method', 'pdftotext-layout',
            'visibility', 'DRAFT_ONLY',
            'embedding_status', 'AVAILABLE_HASHED_384',
            'embedding_model', 'gpir-domain-concepts-v1',
            'metadata', '{}'::jsonb,
            'content', 'International settlement corridor research.',
            'embedding', v_embedding,
            'citation_complete', true
        ),
        jsonb_build_array(jsonb_build_object(
            'content_hash', repeat('a', 64),
            'chunk_id', repeat('c', 64),
            'locator', 'pdf:1',
            'start_offset', 0,
            'end_offset', 44,
            'content', 'International settlement corridor research.',
            'embedding', v_embedding
        ))
    );
    select count(*) into v_count from public.gpir_research_drafts
      where content_hash = repeat('a', 64);
    if v_count <> 1 then raise exception 'RESEARCH_DRAFT_DEDUPLICATION_FAILED'; end if;
    select count(*) into v_count from public.gpir_research_draft_chunks
      where content_hash = repeat('a', 64);
    if v_count <> 1 then raise exception 'RESEARCH_CHUNK_DEDUPLICATION_FAILED'; end if;

    begin
        perform public.gpir_persist_research_draft(
            jsonb_build_object(
                'content_hash', repeat('d', 64),
                'document_identity', repeat('e', 64),
                'source_title', 'Atomic failure test',
                'source_url', 'https://authority.example/bad',
                'publication_date', '2027-01-02',
                'format', 'pdf',
                'extraction_method', 'pdftotext-layout',
                'visibility', 'DRAFT_ONLY',
                'embedding_status', 'AVAILABLE_HASHED_384',
                'embedding_model', 'gpir-domain-concepts-v1',
                'metadata', '{}'::jsonb,
                'content', 'Atomic rollback fixture.',
                'embedding', v_embedding,
                'citation_complete', true
            ),
            jsonb_build_array(jsonb_build_object(
                'content_hash', repeat('d', 64),
                'chunk_id', 'invalid-chunk-id',
                'locator', 'pdf:1',
                'start_offset', 0,
                'end_offset', 24,
                'content', 'Atomic rollback fixture.',
                'embedding', v_embedding
            ))
        );
        raise exception 'RESEARCH_DRAFT_ATOMIC_FAILURE_NOT_RAISED';
    exception when others then
        if sqlerrm = 'RESEARCH_DRAFT_ATOMIC_FAILURE_NOT_RAISED' then raise; end if;
    end;
    select count(*) into v_count from public.gpir_research_drafts
      where content_hash = repeat('d', 64);
    if v_count <> 0 then raise exception 'RESEARCH_DRAFT_PARTIAL_PARENT_WRITE'; end if;

    select count(*) into v_count
      from public.gpir_hybrid_research_drafts('cross-border transfer',
          v_embedding::vector(384), 10)
      where content_hash = repeat('a', 64);
    if v_count <> 1 then raise exception 'RESEARCH_HYBRID_VECTOR_RETRIEVAL_FAILED'; end if;

    if not has_function_privilege('service_role',
           'public.gpir_persist_research_draft(jsonb,jsonb)', 'execute') or
       has_function_privilege('anon',
           'public.gpir_persist_research_draft(jsonb,jsonb)', 'execute') or
       has_table_privilege('anon', 'public.gpir_research_drafts', 'select') then
        raise exception 'RESEARCH_DRAFT_ACCESS_BOUNDARY_FAILED';
    end if;
end
$$;
