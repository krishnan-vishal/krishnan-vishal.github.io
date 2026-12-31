-- Disposable fixture; no production content, credential, or external requests.
do $$
declare source jsonb; listing jsonb; batch jsonb; v jsonb; pending jsonb; raw_id uuid; unchanged jsonb; g text;
begin
    if not has_function_privilege('gpir_m31_stage_client','gpir_vacancy_private.stage_cycle(jsonb)','EXECUTE')
       or has_table_privilege('gpir_m31_stage_client','gpir_vacancy_private.raw_cycles','SELECT')
       or has_function_privilege('gpir_m31_stage_client','public.gpir_open_positions_decide_cycle(uuid,jsonb)','EXECUTE')
       or has_function_privilege('service_role','public.gpir_open_positions_sync(jsonb)','EXECUTE')
       or has_function_privilege('anon','public.gpir_open_positions_reader(jsonb)','EXECUTE')
       or has_function_privilege('anon','public.gpir_open_positions_cycle_state(jsonb)','EXECUTE')
       or has_function_privilege('authenticated','public.gpir_open_positions_cycle_state(jsonb)','EXECUTE')
       or has_function_privilege('authenticated','public.gpir_open_positions_catalogue()','EXECUTE') then
        raise exception 'VACANCY_PERMISSION_BOUNDARY';
    end if;
    source:=jsonb_build_array(jsonb_build_object('sourceId','fixture-employer','publisher','Synthetic fixture',
      'sourceType','OFFICIAL_EMPLOYER','accessMethod','PERMITTED_API','approvalReference','Synthetic fixture only',
      'verifiedAt',(now() at time zone 'UTC')::date::text,'feedUrl','https://jobs.example.test/feed',
      'sourceHosts',jsonb_build_array('jobs.example.test'),'applicationHosts',jsonb_build_array('jobs.example.test'),
      'employerCountryHosts','[]'::jsonb,'regions','[]'::jsonb,'countries','[]'::jsonb,'approved',true,'enabled',true,'completeSnapshot',true));
    listing:=jsonb_build_object('id','fixture-employer:ROLE-1','dedupeKey','fixture-employer:ROLE-1',
      'requisitionId','ROLE-1','title','Synthetic vacancy','employer','Synthetic fixture','location','London',
      'status','ACTIVE','roleFamily','BANKING_PAYMENTS','workMode','OFFSITE','employmentType','FULL_TIME',
      'skills','[]'::jsonb,'source',jsonb_build_object('sourceId','fixture-employer','url','https://jobs.example.test/role',
      'publisher','Synthetic fixture','evidence','Synthetic test only','postedAt',(now() at time zone 'UTC')::date::text,'validatedAt',(now() at time zone 'UTC')::date::text),
      'applicationUrl','https://jobs.example.test/apply');
    batch:=jsonb_build_object('baseGeneration','0','sources',source,'listings',jsonb_build_array(listing),'retirements','[]'::jsonb,'marks','["daily-validation","weekly-discovery"]'::jsonb);
    raw_id:=gpir_vacancy_private.stage_cycle(batch);
    v:=public.gpir_open_positions_decide_cycle(raw_id,'[]'::jsonb);
    if v->>'status'<>'REFUSED' then raise exception 'RAW_SOURCE_OVERRIDE'; end if;
    v:=public.gpir_open_positions_decide_cycle(raw_id,source);
    if v->>'status'<>'APPROVED' or v->>'accepted'<>'1' then raise exception 'CORE_REFUSED %',v; end if;
    if public.gpir_open_positions_cycle_state(source)->'sourceConfig' is distinct from source then
        raise exception 'APPROVED_SOURCE_CONFIG_NOT_REPLAYABLE';
    end if;
    if public.gpir_open_positions_catalogue()->>'status'<>'WITHHELD' or jsonb_array_length(public.gpir_open_positions_reader('{}'))<>0 then raise exception 'UNSIGNED_RECORD_LEAK'; end if;
    v:=public.gpir_open_positions_prepare_edition(); pending:=v->'package';
    if v->>'status'<>'APPROVED' or jsonb_array_length(pending->'records')<>1 then raise exception 'PACKAGE_INVALID %',v; end if;
    if public.gpir_open_positions_prepare_edition()->'package'<>pending then raise exception 'PENDING_REPLAY_CHANGED'; end if;
    begin
        perform public.gpir_open_positions_activate_edition(pending,repeat('a',64),repeat('b',64));
        raise exception 'MISMATCH_ACCEPTED';
    exception when others then
        if SQLERRM<>'VACANCY_SIGNED_READBACK_INVALID' then raise; end if;
    end;
    v:=public.gpir_open_positions_activate_edition(pending,repeat('a',64),repeat('a',64));
    if v->>'status'<>'VERIFIED' or public.gpir_open_positions_reader('{}')#>>'{0,accessClass}'<>'ENTITLED' then raise exception 'ACTIVATION_MISSING'; end if;
    if jsonb_array_length(public.gpir_open_positions_mcp('{}',5)->'records')<>1 then raise exception 'MCP_SIGNED_READ_MISSING'; end if;
    if has_function_privilege('anon','public.gpir_open_positions_mcp(jsonb,integer)','EXECUTE')
       or has_function_privilege('authenticated','public.gpir_open_positions_preferences(uuid,text,jsonb)','EXECUTE') then raise exception 'VACANCY_GATEWAY_BYPASS'; end if;
    unchanged:=public.gpir_open_positions_prepare_edition();
    if unchanged->>'status'<>'UNCHANGED' or unchanged->'package'<>pending then raise exception 'UNCHANGED_REPUBLISHED'; end if;
    -- An unavailable authoritative feed does not erase or retire a live key;
    -- both the existing signed Reader and MCP must withhold it immediately.
    g:=public.gpir_open_positions_cycle_state(source)->>'generation';
    batch:=jsonb_build_object('baseGeneration',g,'sources',source,'listings','[]'::jsonb,'retirements','[]'::jsonb,'marks','[]'::jsonb,'unavailableSources','["fixture-employer"]'::jsonb);
    begin
        perform gpir_vacancy_private.stage_cycle(batch||'{"unavailableSources":["unregistered-source"]}'::jsonb);
        raise exception 'UNKNOWN_SOURCE_FAILURE_ACCEPTED';
    exception when others then if SQLERRM<>'VACANCY_SOURCE_STATUS_INVALID' then raise; end if; end;
    v:=public.gpir_open_positions_decide_cycle(gpir_vacancy_private.stage_cycle(batch||jsonb_build_object('retirements','[{"dedupeKey":"fixture-employer:ROLE-1","reason":"closed"}]'::jsonb)),source);
    if v->>'status'<>'REFUSED' then raise exception 'UNAVAILABLE_SOURCE_RETIRED'; end if;
    v:=public.gpir_open_positions_decide_cycle(gpir_vacancy_private.stage_cycle(batch),source);
    if v->>'status'<>'APPROVED' or v->>'retired'<>'0'
       or jsonb_array_length(public.gpir_open_positions_active_records())<>1
       or jsonb_array_length(public.gpir_open_positions_reader('{}'))<>0
       or jsonb_array_length(public.gpir_open_positions_mcp('{}',5)->'records')<>0 then raise exception 'UNAVAILABLE_SOURCE_LEAK_OR_ERASURE'; end if;
    v:=public.gpir_open_positions_prepare_edition();pending:=v->'package';
    if jsonb_array_length(pending->'records')<>0 then raise exception 'UNAVAILABLE_SOURCE_SNAPSHOT'; end if;
    perform public.gpir_open_positions_activate_edition(pending,repeat('c',64),repeat('c',64));
    -- Verified recovery is not a resurrected retired key and still needs the signed gate.
    g:=public.gpir_open_positions_cycle_state(source)->>'generation';
    batch:=jsonb_build_object('baseGeneration',g,'sources',source,'listings',jsonb_build_array(listing),'retirements','[]'::jsonb,'marks','[]'::jsonb,'unavailableSources','[]'::jsonb);
    v:=public.gpir_open_positions_decide_cycle(gpir_vacancy_private.stage_cycle(batch),source);
    if v->>'status'<>'APPROVED' or v->>'accepted'<>'1' or jsonb_array_length(public.gpir_open_positions_reader('{}'))<>0 then raise exception 'RECOVERY_UNSIGNED_LEAK'; end if;
    v:=public.gpir_open_positions_prepare_edition();pending:=v->'package';
    if jsonb_array_length(pending->'records')<>1 then raise exception 'RECOVERY_SNAPSHOT_MISSING'; end if;
    perform public.gpir_open_positions_activate_edition(pending,repeat('d',64),repeat('d',64));
    if jsonb_array_length(public.gpir_open_positions_reader('{}'))<>1 then raise exception 'RECOVERY_SIGNED_READ_MISSING'; end if;
    g:=public.gpir_open_positions_cycle_state(source)->>'generation';
    batch:=jsonb_build_object('baseGeneration',g,'sources',source,'listings','[]'::jsonb,'retirements','[{"dedupeKey":"fixture-employer:ROLE-1","reason":"closed"}]'::jsonb,'marks','[]'::jsonb);
    v:=public.gpir_open_positions_decide_cycle(gpir_vacancy_private.stage_cycle(batch),source);
    if v->>'retired'<>'1' or jsonb_array_length(public.gpir_open_positions_mcp('{}',5)->'records')<>0 or jsonb_array_length(public.gpir_open_positions_reader('{}'))<>0 then raise exception 'RETIRED_RECORD_LEAK'; end if;
    v:=public.gpir_open_positions_prepare_edition(); pending:=v->'package';
    if jsonb_array_length(pending->'records')<>0 then raise exception 'RETIRED_SNAPSHOT'; end if;
    perform public.gpir_open_positions_activate_edition(pending,repeat('b',64),repeat('b',64));
    if (select count(*) from gpir_vacancy_private.edition_receipts)<>4 then raise exception 'AUDIT_RECEIPTS'; end if;
    if exists(select 1 from gpir_vacancy_private.raw_cycles where status='APPROVED' and body<>'{}'::jsonb) then raise exception 'RAW_BODY_RETAINED'; end if;
    g:=public.gpir_open_positions_cycle_state(source)->>'generation';
    batch:=jsonb_build_object('baseGeneration',g,'sources',source,'listings',jsonb_build_array(listing),'retirements','[]'::jsonb,'marks','[]'::jsonb);
    v:=public.gpir_open_positions_decide_cycle(gpir_vacancy_private.stage_cycle(batch),source);
    if v->>'status'<>'APPROVED' or v->>'accepted'<>'0' then raise exception 'RETIRED_RESURRECTION'; end if;
end $$;


do $$
declare a uuid:='11111111-1111-4111-8111-111111111111'; b uuid:='22222222-2222-4222-8222-222222222222';
begin
    if public.gpir_open_positions_preferences(a,'save','{"q":"payments","sort":"NEWEST"}')->>'q'<>'payments' then raise exception 'PREFERENCE_SAVE'; end if;
    if public.gpir_open_positions_preferences(b,'read','{}')<>'{}'::jsonb then raise exception 'PREFERENCE_ISOLATION'; end if;
    perform public.gpir_open_positions_preferences(b,'save','{"countryCode":"GB"}');
    if public.gpir_open_positions_preferences(a,'read','{}')->>'q'<>'payments' then raise exception 'PREFERENCE_RESTORE'; end if;
    if public.gpir_open_positions_preferences(a,'reset',null)<>'{}'::jsonb then raise exception 'PREFERENCE_RESET'; end if;
    if public.gpir_open_positions_preferences(b,'read',null)->>'countryCode'<>'GB' then raise exception 'PREFERENCE_RESET_ISOLATION'; end if;
    begin perform public.gpir_open_positions_preferences(a,'save','{"user_id":"forbidden"}');raise exception 'UNSAFE_PREFERENCE_ACCEPTED';
    exception when others then if sqlerrm<>'VACANCY_PREFERENCE_INVALID' then raise; end if;end;
    insert into public.mcp_audit_logs values('search_open_positions');
    begin insert into public.mcp_audit_logs values('unapproved');raise exception 'AUDIT_SCOPE_WIDENED';
    exception when check_violation then null;end;
end $$;
