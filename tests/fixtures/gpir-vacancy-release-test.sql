-- Disposable fixture; no production content, credential, or external requests.
do $$
declare source jsonb; listing jsonb; batch jsonb; v jsonb; pending jsonb; raw_id uuid; unchanged jsonb; g text;
begin
    if not has_function_privilege('gpir_m31_stage_client','gpir_vacancy_private.stage_cycle(jsonb)','EXECUTE')
       or has_table_privilege('gpir_m31_stage_client','gpir_vacancy_private.raw_cycles','SELECT')
       or has_function_privilege('gpir_m31_stage_client','public.gpir_open_positions_decide_cycle(uuid,jsonb)','EXECUTE')
       or has_function_privilege('service_role','public.gpir_open_positions_sync(jsonb)','EXECUTE')
       or has_function_privilege('anon','public.gpir_open_positions_reader(jsonb)','EXECUTE')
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
      'status','ACTIVE','roleFamily','BANKING_PAYMENTS','workMode','HYBRID','employmentType','FULL_TIME',
      'skills','[]'::jsonb,'source',jsonb_build_object('sourceId','fixture-employer','url','https://jobs.example.test/role',
      'publisher','Synthetic fixture','evidence','Synthetic test only','validatedAt',(now() at time zone 'UTC')::date::text),
      'applicationUrl','https://jobs.example.test/apply');
    batch:=jsonb_build_object('baseGeneration','0','sources',source,'listings',jsonb_build_array(listing),'retirements','[]'::jsonb,'marks','["daily-validation","weekly-discovery"]'::jsonb);
    raw_id:=gpir_vacancy_private.stage_cycle(batch);
    v:=public.gpir_open_positions_decide_cycle(raw_id,'[]'::jsonb);
    if v->>'status'<>'REFUSED' then raise exception 'RAW_SOURCE_OVERRIDE'; end if;
    v:=public.gpir_open_positions_decide_cycle(raw_id,source);
    if v->>'status'<>'APPROVED' or v->>'accepted'<>'1' then raise exception 'CORE_REFUSED %',v; end if;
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
    unchanged:=public.gpir_open_positions_prepare_edition();
    if unchanged->>'status'<>'UNCHANGED' or unchanged->'package'<>pending then raise exception 'UNCHANGED_REPUBLISHED'; end if;
    g:=public.gpir_open_positions_cycle_state(source)->>'generation';
    batch:=jsonb_build_object('baseGeneration',g,'sources',source,'listings','[]'::jsonb,'retirements','[{"dedupeKey":"fixture-employer:ROLE-1","reason":"closed"}]'::jsonb,'marks','[]'::jsonb);
    v:=public.gpir_open_positions_decide_cycle(gpir_vacancy_private.stage_cycle(batch),source);
    if v->>'retired'<>'1' or jsonb_array_length(public.gpir_open_positions_reader('{}'))<>0 then raise exception 'RETIRED_RECORD_LEAK'; end if;
    v:=public.gpir_open_positions_prepare_edition(); pending:=v->'package';
    if jsonb_array_length(pending->'records')<>0 then raise exception 'RETIRED_SNAPSHOT'; end if;
    perform public.gpir_open_positions_activate_edition(pending,repeat('b',64),repeat('b',64));
    if (select count(*) from gpir_vacancy_private.edition_receipts)<>2 then raise exception 'AUDIT_RECEIPTS'; end if;
    if exists(select 1 from gpir_vacancy_private.raw_cycles where status='APPROVED' and body<>'{}'::jsonb) then raise exception 'RAW_BODY_RETAINED'; end if;
    g:=public.gpir_open_positions_cycle_state(source)->>'generation';
    batch:=jsonb_build_object('baseGeneration',g,'sources',source,'listings',jsonb_build_array(listing),'retirements','[]'::jsonb,'marks','[]'::jsonb);
    v:=public.gpir_open_positions_decide_cycle(gpir_vacancy_private.stage_cycle(batch),source);
    if v->>'status'<>'APPROVED' or v->>'accepted'<>'0' then raise exception 'RETIRED_RESURRECTION'; end if;
end $$;
