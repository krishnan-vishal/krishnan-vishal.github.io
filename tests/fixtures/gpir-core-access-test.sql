do $$
declare u uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); r text:='https://example.org/redirect'; response jsonb;
begin
  insert into auth.users(id,email_confirmed_at,raw_app_meta_data) values(u,now(),'{"gpir_admin_reader":true}');
  insert into auth.oauth_clients(id,redirect_uris) values(c,r);
  update gpir_mcp_access_private.rollout set enabled=true;
  assert public.gpir_core_mcp_access(u,c,false)='{"allowed":false}'::jsonb;
  assert public.gpir_core_mcp_access(u,c,true)->>'profile'='administrator';
  perform gpir_mcp_access_private.assign_access(u,c,r,'administrator',true,null,'test',true);
  assert public.gpir_core_mcp_access(u,c,false)->>'profile'='administrator';
  update auth.users set raw_app_meta_data='{}';
  assert public.gpir_core_mcp_access(u,c,false)='{"allowed":false}'::jsonb;
  perform gpir_mcp_access_private.assign_access(u,c,r,'external_reader',false,now()+interval '1 day','test',true);
  assert public.gpir_core_mcp_access(u,c,false)='{"allowed":false}'::jsonb;
  insert into public.gpir_paypal_subscriptions values(u,'PRODUCTION','ACTIVE',now(),now()+interval '1 hour',now());
  response:=public.gpir_core_mcp_access(u,c,false);
  assert response @> '{"allowed":true,"vacancies":false,"health":false}'::jsonb;
  update public.gpir_paypal_subscriptions set effective_until=now();
  assert public.gpir_core_mcp_access(u,c,false)='{"allowed":false}'::jsonb;
  perform gpir_mcp_access_private.assign_access(u,c,r,'internal_reader',true,null,'test',true);
  assert public.gpir_core_mcp_access(u,c,false) @> '{"vacancies":true,"health":false}'::jsonb;
  perform gpir_mcp_access_private.assign_access(u,c,r,'internal_reader',true,null,'stop',false);
  assert public.gpir_core_mcp_access(u,c,true)='{"allowed":false}'::jsonb;
  assert (select count(*) from gpir_mcp_access_private.access_events)=4;
  assert not has_function_privilege('authenticated','public.gpir_core_mcp_access(uuid,uuid,boolean)','execute');
  assert not has_function_privilege('service_role','gpir_mcp_access_private.assign_access(uuid,uuid,text,text,boolean,timestamptz,text,boolean)','execute');
end $$;

-- Regression: a valid pinned legacy administrator may already have a
-- registry row before new managed onboarding is enabled. Preserve the prior
-- entitlement without activating onboarding or relaxing any negative gates.
do $$
declare u uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); r text:='https://example.org/legacy-callback';
begin
  insert into auth.users(id,email_confirmed_at,raw_app_meta_data) values(u,now(),'{"gpir_admin_reader":true}');
  insert into auth.oauth_clients(id,redirect_uris) values(c,r);
  insert into gpir_mcp_access_private.reader_grants(reader_id,client_id,redirect_uri,approval_reference,active,allow_vacancies,access_role)
    values(u,c,r,'legacy fixture',true,false,'existing_reader');
  update gpir_mcp_access_private.rollout set enabled=false;
  assert public.gpir_core_mcp_access(u,c,true) @> '{"allowed":true,"profile":"administrator","health":true,"vacancies":false}'::jsonb;
  assert public.gpir_core_mcp_access(u,c,false)='{"allowed":false}'::jsonb;
  assert not (select enabled from gpir_mcp_access_private.rollout where singleton);
  update gpir_mcp_access_private.reader_grants set active=false where reader_id=u and client_id=c;
  assert public.gpir_core_mcp_access(u,c,true)='{"allowed":false}'::jsonb;
  update gpir_mcp_access_private.reader_grants set active=true,expires_at=now()-interval '1 second' where reader_id=u and client_id=c;
  assert public.gpir_core_mcp_access(u,c,true)='{"allowed":false}'::jsonb;
  update gpir_mcp_access_private.reader_grants set expires_at=null,redirect_uri='https://example.org/changed' where reader_id=u and client_id=c;
  assert public.gpir_core_mcp_access(u,c,true)='{"allowed":false}'::jsonb;
  update gpir_mcp_access_private.reader_grants set redirect_uri=r,access_role='administrator' where reader_id=u and client_id=c;
  assert public.gpir_core_mcp_access(u,c,true)='{"allowed":false}'::jsonb;
  update gpir_mcp_access_private.reader_grants set access_role='existing_reader' where reader_id=u and client_id=c;
  update auth.users set raw_app_meta_data='{}' where id=u;
  assert public.gpir_core_mcp_access(u,c,true)='{"allowed":false}'::jsonb;
  update auth.users set raw_app_meta_data='{"gpir_admin_reader":true}' where id=u;
  update gpir_mcp_access_private.rollout set enabled=true;
  assert public.gpir_core_mcp_access(u,c,true) @> '{"allowed":true,"profile":"administrator","health":true,"vacancies":false}'::jsonb;
  assert public.gpir_core_mcp_access(u,c,false) @> '{"allowed":true,"profile":"administrator","health":true,"vacancies":false}'::jsonb;
end $$;
