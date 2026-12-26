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
