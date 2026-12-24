do $$
begin
    if has_function_privilege('anon','public.gpir_mcp_rotate_reader(text,text,jsonb)','execute') or
       has_function_privilege('authenticated','public.gpir_mcp_rotate_reader(text,text,jsonb)','execute') or
       has_table_privilege('service_role','gpir_mcp_cloud_private.rotation_journal','select') or
       not has_function_privilege('service_role','public.gpir_mcp_rotate_reader(text,text,jsonb)','execute')
    then raise exception 'rotation privileges failed'; end if;
end $$;
set role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',false);
select public.gpir_mcp_rotate_reader('1:1',repeat('1',64),
    jsonb_build_object('action','begin','id','20000000-0000-4000-8000-000000000001','digest',repeat('b',64))) as result;
reset role;
do $$
declare
    j gpir_mcp_cloud_private.rotation_journal%rowtype;
    tools text[]:=array['get_relay_health','search_gpir','fetch_gpir_record'];
    tool text;
    direct_ids uuid[]:='{}';
    consumer_ids uuid[]:='{}';
    req uuid;
    r jsonb;
    denied boolean;
begin
    perform set_config('request.jwt.claims','{"role":"service_role"}',true);
    select * into strict j from gpir_mcp_cloud_private.rotation_journal;
    if j.stage<>'ISSUED' then raise exception 'expected issue'; end if;
    r:=public.gpir_mcp_rotate_reader('2:1',repeat('2',64),jsonb_build_object('action','begin','id',gen_random_uuid(),'digest',repeat('c',64)));
    if r->>'status'<>'BUSY' then raise exception 'lease failed'; end if;
    denied:=false;
    begin
      perform public.gpir_mcp_rotate_reader('1:1',repeat('2',64),jsonb_build_object('action','release','id',j.id));
    exception when unique_violation then denied:=true;
    end;
    if not denied then raise exception 'replay accepted'; end if;
    denied:=false;
    begin
      perform public.gpir_mcp_rotate_reader('1:1',repeat('3',64),jsonb_build_object('action','revoke','id',j.id));
    exception when others then denied:=true;
    end;
    if not denied then raise exception 'early revocation accepted'; end if;
    foreach tool in array tools loop
        req:=gen_random_uuid();
        insert into public.mcp_audit_logs values(req,clock_timestamp(),j.replacement_actor,'cloud_agent',tool,'success',1);
        direct_ids:=array_append(direct_ids,req);
    end loop;
    r:=public.gpir_mcp_rotate_reader('1:1',repeat('4',64),jsonb_build_object('action','receipts','id',j.id,'phase','direct'));
    if jsonb_array_length(r->'receipts')<>3 then raise exception 'direct proof failed'; end if;
    perform public.gpir_mcp_rotate_reader('1:1',repeat('5',64),jsonb_build_object('action','advance','id',j.id,'expectedStage','ISSUED','next','VERIFIED','auditIds',direct_ids));
    perform public.gpir_mcp_rotate_reader('1:1',repeat('6',64),jsonb_build_object('action','advance','id',j.id,'expectedStage','VERIFIED','next','REPLACED','auditIds','[]'::jsonb));
    r:=public.gpir_mcp_rotate_reader('1:1',repeat('7',64),jsonb_build_object('action','receipts','id',j.id,'phase','consumer'));
    if jsonb_array_length(r->'receipts')<>0 then raise exception 'direct receipts mistaken for consumer'; end if;
    if exists(select 1 from gpir_mcp_cloud_private.reader_credentials where credential_sha256=j.predecessor_digest and revoked_at is not null)
    then raise exception 'predecessor revoked before consumer'; end if;
    foreach tool in array tools loop
        -- Wrong actor receipts must not count.
        insert into public.mcp_audit_logs values(gen_random_uuid(),clock_timestamp(),j.predecessor_actor,'cloud_agent',tool,'success',1);
        req:=gen_random_uuid();
        insert into public.mcp_audit_logs values(req,clock_timestamp(),j.replacement_actor,'cloud_agent',tool,'success',1);
        consumer_ids:=array_append(consumer_ids,req);
    end loop;
    perform public.gpir_mcp_rotate_reader('1:1',repeat('8',64),jsonb_build_object('action','advance','id',j.id,'expectedStage','REPLACED','next','CONSUMER_VERIFIED','auditIds',consumer_ids));
    r:=public.gpir_mcp_rotate_reader('1:1',repeat('9',64),jsonb_build_object('action','revoke','id',j.id));
    if r->>'status'<>'REVOKED' or not exists(select 1 from gpir_mcp_cloud_private.reader_credentials where credential_sha256=j.predecessor_digest and revoked_at is not null)
       or exists(select 1 from gpir_mcp_cloud_private.reader_credentials where credential_sha256=j.replacement_digest and revoked_at is not null)
       then raise exception 'revocation failed'; end if;
    r:=public.gpir_mcp_rotate_reader('3:1',repeat('e',64),jsonb_build_object('action','begin','id',gen_random_uuid(),'digest',repeat('d',64)));
    if r->>'status'<>'NOT_DUE' then raise exception 'unnecessary rotation'; end if;
end $$;
