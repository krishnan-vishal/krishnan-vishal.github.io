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
    jsonb_build_object('action','begin','id','20000000-0000-4000-8000-000000000001','digest',repeat('b',64),
        'repository','krishnan-vishal/krishnan-vishal.github.io')) as result;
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
    r:=public.gpir_mcp_rotate_reader('2:1',repeat('2',64),jsonb_build_object('action','begin','id',gen_random_uuid(),
        'digest',repeat('c',64),'repository','krishnan-vishal/krishnan-vishal.github.io'));
    if r->>'status'<>'BUSY' then raise exception 'lease failed'; end if;
    denied:=false;
    begin
      perform public.gpir_mcp_rotate_reader('1:1',repeat('2',64),jsonb_build_object('action','release','id',j.id,
          'repository','krishnan-vishal/krishnan-vishal.github.io'));
    exception when unique_violation then denied:=true;
    end;
    if not denied then raise exception 'replay accepted'; end if;
    denied:=false;
    begin
      perform public.gpir_mcp_rotate_reader('1:1',repeat('3',64),jsonb_build_object('action','revoke','id',j.id,
          'repository','krishnan-vishal/krishnan-vishal.github.io'));
    exception when others then denied:=true;
    end;
    if not denied then raise exception 'early revocation accepted'; end if;
    foreach tool in array tools loop
        req:=gen_random_uuid();
        insert into public.mcp_audit_logs values(req,clock_timestamp(),j.replacement_actor,'cloud_agent',tool,'success',1);
        direct_ids:=array_append(direct_ids,req);
    end loop;
    r:=public.gpir_mcp_rotate_reader('1:1',repeat('4',64),jsonb_build_object('action','receipts','id',j.id,
        'phase','direct','repository','krishnan-vishal/krishnan-vishal.github.io'));
    if jsonb_array_length(r->'receipts')<>3 then raise exception 'direct proof failed'; end if;
    perform public.gpir_mcp_rotate_reader('1:1',repeat('5',64),jsonb_build_object('action','advance','id',j.id,
        'expectedStage','ISSUED','next','VERIFIED','auditIds',direct_ids,
        'repository','krishnan-vishal/krishnan-vishal.github.io'));
    perform public.gpir_mcp_rotate_reader('1:1',repeat('6',64),jsonb_build_object('action','advance','id',j.id,
        'expectedStage','VERIFIED','next','REPLACED','auditIds','[]'::jsonb,
        'repository','krishnan-vishal/krishnan-vishal.github.io'));
    r:=public.gpir_mcp_rotate_reader('1:1',repeat('7',64),jsonb_build_object('action','receipts','id',j.id,
        'phase','consumer','repository','krishnan-vishal/krishnan-vishal.github.io'));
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
    perform public.gpir_mcp_rotate_reader('1:1',repeat('8',64),jsonb_build_object('action','advance','id',j.id,
        'expectedStage','REPLACED','next','CONSUMER_VERIFIED','auditIds',consumer_ids,
        'repository','krishnan-vishal/krishnan-vishal.github.io'));
    r:=public.gpir_mcp_rotate_reader('1:1',repeat('9',64),jsonb_build_object('action','revoke','id',j.id,
        'repository','krishnan-vishal/krishnan-vishal.github.io'));
    if r->>'status'<>'REVOKED' or not exists(select 1 from gpir_mcp_cloud_private.reader_credentials where credential_sha256=j.predecessor_digest and revoked_at is not null)
       or exists(select 1 from gpir_mcp_cloud_private.reader_credentials where credential_sha256=j.replacement_digest and revoked_at is not null)
       then raise exception 'revocation failed'; end if;
    r:=public.gpir_mcp_rotate_reader('3:1',repeat('e',64),jsonb_build_object('action','begin','id',gen_random_uuid(),
        'digest',repeat('d',64),'repository','krishnan-vishal/krishnan-vishal.github.io'));
    if r->>'status'<>'NOT_DUE' then raise exception 'unnecessary rotation'; end if;
end $$;

do $$
declare
    j gpir_mcp_cloud_private.rotation_journal%rowtype;
    gateway_predecessor text;
    website_digest text;
    tool text;
    proof uuid[]:='{}';
    req uuid;
    r jsonb;
    tools text[]:=array['get_relay_health','search_gpir','fetch_gpir_record'];
begin
    perform set_config('request.jwt.claims','{"role":"service_role"}',true);
    select replacement_digest into strict website_digest from gpir_mcp_cloud_private.rotation_journal
        where target_repository='krishnan-vishal/krishnan-vishal.github.io';
    r:=public.gpir_mcp_rotate_reader('4:1',repeat('a',64),jsonb_build_object('action','begin',
        'id',gen_random_uuid(),'digest',repeat('d',64),'repository','krishnan-vishal/gpir-mcp-gateway'));
    if r->>'status'<>'ACTIVE' or r->>'repository'<>'krishnan-vishal/gpir-mcp-gateway'
       or r->>'predecessorId' is not null then raise exception 'gateway first issuance was not isolated'; end if;
    select * into strict j from gpir_mcp_cloud_private.rotation_journal
        where target_repository='krishnan-vishal/gpir-mcp-gateway';
    foreach tool in array tools loop
        req:=gen_random_uuid();
        insert into public.mcp_audit_logs values(req,clock_timestamp(),j.replacement_actor,'cloud_agent',tool,'success',1);
        proof:=array_append(proof,req);
    end loop;
    perform public.gpir_mcp_rotate_reader('4:1',repeat('b',64),jsonb_build_object('action','advance','id',j.id,
        'expectedStage','ISSUED','next','VERIFIED','auditIds',proof,'repository','krishnan-vishal/gpir-mcp-gateway'));
    perform public.gpir_mcp_rotate_reader('4:1',repeat('c',64),jsonb_build_object('action','advance','id',j.id,
        'expectedStage','VERIFIED','next','REPLACED','auditIds','[]'::jsonb,'repository','krishnan-vishal/gpir-mcp-gateway'));
    proof:='{}';
    foreach tool in array tools loop
        req:=gen_random_uuid();
        insert into public.mcp_audit_logs values(req,clock_timestamp(),j.replacement_actor,'cloud_agent',tool,'success',1);
        proof:=array_append(proof,req);
    end loop;
    perform public.gpir_mcp_rotate_reader('4:1',repeat('f',64),jsonb_build_object('action','advance','id',j.id,
        'expectedStage','REPLACED','next','CONSUMER_VERIFIED','auditIds',proof,'repository','krishnan-vishal/gpir-mcp-gateway'));
    r:=public.gpir_mcp_rotate_reader('4:1',repeat('0',64),jsonb_build_object('action','revoke','id',j.id,
        'repository','krishnan-vishal/gpir-mcp-gateway'));
    if r->>'status'<>'REVOKED'
       or exists(select 1 from gpir_mcp_cloud_private.reader_credentials where credential_sha256=website_digest and revoked_at is not null)
       or not exists(select 1 from gpir_mcp_cloud_private.reader_credentials where credential_sha256=j.replacement_digest and revoked_at is null)
       then raise exception 'gateway rotation changed the website credential'; end if;
    gateway_predecessor:=j.replacement_digest;
    update gpir_mcp_cloud_private.reader_credentials set expires_at=clock_timestamp()+interval '1 day'
        where credential_sha256=gateway_predecessor;
    update gpir_mcp_cloud_private.rotation_journal set expires_at=clock_timestamp()+interval '1 day'
        where target_repository='krishnan-vishal/gpir-mcp-gateway' and id=j.id;
    r:=public.gpir_mcp_rotate_reader('5:1',repeat('a',63)||'1',jsonb_build_object('action','begin',
        'id',gen_random_uuid(),'digest',repeat('e',64),'repository','krishnan-vishal/gpir-mcp-gateway'));
    if r->>'status'<>'ACTIVE' or r->>'predecessorId'<>j.replacement_actor::text then
        raise exception 'gateway renewal did not select its own predecessor'; end if;
    select * into strict j from gpir_mcp_cloud_private.rotation_journal
        where target_repository='krishnan-vishal/gpir-mcp-gateway' and finished_at is null;
    proof:='{}';
    foreach tool in array tools loop
        req:=gen_random_uuid();
        insert into public.mcp_audit_logs values(req,clock_timestamp(),j.replacement_actor,'cloud_agent',tool,'success',1);
        proof:=array_append(proof,req);
    end loop;
    perform public.gpir_mcp_rotate_reader('5:1',repeat('a',63)||'2',jsonb_build_object('action','advance','id',j.id,
        'expectedStage','ISSUED','next','VERIFIED','auditIds',proof,'repository','krishnan-vishal/gpir-mcp-gateway'));
    perform public.gpir_mcp_rotate_reader('5:1',repeat('a',63)||'3',jsonb_build_object('action','advance','id',j.id,
        'expectedStage','VERIFIED','next','REPLACED','auditIds','[]'::jsonb,'repository','krishnan-vishal/gpir-mcp-gateway'));
    proof:='{}';
    foreach tool in array tools loop
        req:=gen_random_uuid();
        insert into public.mcp_audit_logs values(req,clock_timestamp(),j.replacement_actor,'cloud_agent',tool,'success',1);
        proof:=array_append(proof,req);
    end loop;
    perform public.gpir_mcp_rotate_reader('5:1',repeat('a',63)||'4',jsonb_build_object('action','advance','id',j.id,
        'expectedStage','REPLACED','next','CONSUMER_VERIFIED','auditIds',proof,'repository','krishnan-vishal/gpir-mcp-gateway'));
    r:=public.gpir_mcp_rotate_reader('5:1',repeat('a',63)||'5',jsonb_build_object('action','revoke','id',j.id,
        'repository','krishnan-vishal/gpir-mcp-gateway'));
    if r->>'status'<>'REVOKED'
       or not exists(select 1 from gpir_mcp_cloud_private.reader_credentials
            where credential_sha256=gateway_predecessor and revoked_at is not null)
       or exists(select 1 from gpir_mcp_cloud_private.reader_credentials
            where credential_sha256=website_digest and revoked_at is not null)
       then raise exception 'gateway renewal revoked outside its destination'; end if;
end $$;
