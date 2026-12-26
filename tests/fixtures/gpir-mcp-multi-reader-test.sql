begin;
insert into auth.users(id,email_confirmed_at,is_anonymous) values
 ('00000000-0000-4000-8000-000000000002',now(),false),
 ('00000000-0000-4000-8000-000000000003',now(),false);
insert into auth.oauth_clients(id,redirect_uris) values
 ('10000000-0000-4000-8000-000000000001','https://first.fixture.test/callback'),
 ('10000000-0000-4000-8000-000000000002','https://other.fixture.test/callback');
insert into gpir_mcp_access_private.reader_grants(reader_id,client_id,redirect_uri,approval_reference,active,allow_vacancies) values
 ('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','https://first.fixture.test/callback','fixture',true,false),
 ('00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','https://other.fixture.test/callback','fixture',true,true);
do $$
declare d jsonb; legacy jsonb; evt jsonb;
begin
 d:=public.gpir_mcp_reader_access('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',null);
 if d->>'allowed'<>'false' then raise exception 'ROLLOUT_NOT_FAIL_CLOSED'; end if;
 legacy:=jsonb_build_object('user_id','00000000-0000-4000-8000-000000000001','claims',jsonb_build_object('sub','00000000-0000-4000-8000-000000000001','client_id','10000000-0000-4000-8000-000000000001','role','authenticated'));
 if public.gpir_mcp_access_token_hook(legacy)#>>'{claims,role}'<>'gpir_mcp_reader' then raise exception 'LEGACY_REGRESSED'; end if;
 update gpir_mcp_access_private.rollout set enabled=true;
 d:=public.gpir_mcp_reader_access('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','https://first.fixture.test/callback');
 if d->>'allowed'<>'true' or d->>'vacancies'<>'false' then raise exception 'SCOPED_GRANT_FAILED'; end if;
 if public.gpir_mcp_reader_access('00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002',null)->>'vacancies'<>'true' then raise exception 'VACANCY_GRANT_FAILED'; end if;
 if public.gpir_mcp_reader_access('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',null)->>'allowed'<>'false' then raise exception 'CROSS_READER_ACCESS'; end if;
 if public.gpir_mcp_reader_access('00000000-0000-4000-8000-000000000002',null,'https://wrong.fixture.test/callback')->>'allowed'<>'false' then raise exception 'CALLBACK_BYPASS'; end if;
 evt:=jsonb_build_object('authentication_method','token_refresh','user_id','00000000-0000-4000-8000-000000000002','claims',jsonb_build_object('sub','00000000-0000-4000-8000-000000000002','client_id','10000000-0000-4000-8000-000000000001','role','authenticated'));
 if public.gpir_mcp_access_token_hook(evt)#>>'{claims,role}'<>'gpir_mcp_reader' then raise exception 'RENEWAL_ROLE_MISSING'; end if;
 begin
  perform public.gpir_mcp_access_token_hook(jsonb_set(evt,'{claims,sub}',to_jsonb('wrong'::text)));
  raise exception 'SUBJECT_MISMATCH_ALLOWED';
 exception when insufficient_privilege then null; end;
 update gpir_mcp_access_private.reader_grants set active=false where reader_id='00000000-0000-4000-8000-000000000002';
 if public.gpir_mcp_reader_access('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',null)->>'allowed'<>'false' then raise exception 'REVOCATION_FAILED'; end if;
 begin perform public.gpir_mcp_access_token_hook(evt); raise exception 'REVOKED_REFRESH_ALLOWED'; exception when insufficient_privilege then null; end;
 if public.gpir_mcp_access_token_hook(legacy)#>>'{claims,role}'<>'gpir_mcp_reader' then raise exception 'LEGACY_REGRESSED_AFTER_REVOCATION'; end if;
 if has_function_privilege('authenticated','public.gpir_mcp_reader_access(text,text,text)','execute') or has_function_privilege('gpir_mcp_reader','public.gpir_mcp_reader_access(text,text,text)','execute') or has_table_privilege('service_role','gpir_mcp_access_private.reader_grants','insert') then raise exception 'GRANT_REGISTRY_ACCESS_EXPANDED'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 begin perform public.gpir_mcp_block_direct_data_api(); raise exception 'STALE_TOKEN_DIRECT_ACCESS'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"unmanaged","role":"authenticated","aud":"authenticated"}',true);
select public.gpir_mcp_block_direct_data_api();
reset role;
rollback;
