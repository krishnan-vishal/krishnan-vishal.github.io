begin;
create table if not exists gpir_mcp_access_private.operator_intents(
 id uuid primary key default gen_random_uuid(), actor uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(), applied_at timestamptz,
 command jsonb not null, result jsonb
);
alter table gpir_mcp_access_private.operator_intents enable row level security;
revoke all on gpir_mcp_access_private.operator_intents from public,anon,authenticated,service_role,gpir_mcp_reader,supabase_auth_admin;
-- The Reader metadata alone is insufficient for writes. Bind both approved
-- identities to the confirmed GPIR account, independent of ChatGPT login.
create or replace function public.gpir_operator(p_actor uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 intent gpir_mcp_access_private.operator_intents;
 cmd jsonb; target uuid; client uuid; profile text; approval text;
 publisher bigint; running boolean; outcome jsonb; expires timestamptz;
begin
 if not exists(select 1 from auth.users u where u.id=p_actor and u.deleted_at is null
   and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
   and (u.banned_until is null or u.banned_until<=statement_timestamp())
   and u.raw_app_meta_data->'gpir_admin_reader'='true'::jsonb
   and encode(sha256(convert_to(u.id::text||':'||lower(u.email),'UTF8')),'hex') in
     ('f04b636a4514d1fae8abf691fb1dd3c79d576f6aeafcb67eb197ae765feecee1','1777ca8398f1567673f02c3269f0cb2043178b4d6680eb6cd9fbfb35899adbea')) then return '{"allowed":false}'; end if;
 if p_action='eligible' then return '{"allowed":true}'; end if;
 select jobid,active into publisher,running from cron.job
 where jobname='g1-intelligence-publication' and command like '%/functions/v1/gpir-intelligence-publish%';
 if p_action='summary' then
   return jsonb_build_object('allowed',true,'publisher',running,
     'rollout',(select enabled from gpir_mcp_access_private.rollout where singleton),
     'grants',coalesce((select jsonb_agg(jsonb_build_object('reader',reader_id,'client',client_id,
        'profile',access_role,'active',active,'expires',expires_at,'vacancies',allow_vacancies))
        from gpir_mcp_access_private.reader_grants),'[]'::jsonb),
     'recent',coalesce((select jsonb_agg(row) from (select created_at,applied_at,command->>'operation' as operation
        from gpir_mcp_access_private.operator_intents where actor=p_actor order by created_at desc limit 10) row),'[]'::jsonb));
 end if;
 if p_action='prepare' then
   if jsonb_typeof(p_data) is distinct from 'object' or length(p_data::text)>2048 or
     coalesce(p_data->>'operation','') not in ('assign','suspend','resume_publisher') then raise exception 'BAD_COMMAND'; end if;
   insert into gpir_mcp_access_private.operator_intents(actor,command) values(p_actor,p_data) returning * into intent;
   return jsonb_build_object('allowed',true,'intent',intent.id,'expires',intent.created_at+interval '5 minutes');
 elsif p_action='apply' then
   select * into intent from gpir_mcp_access_private.operator_intents
    where id=(p_data->>'intent')::uuid and actor=p_actor for update;
   if not found or intent.applied_at is not null or intent.created_at<=clock_timestamp()-interval '5 minutes'
     then raise exception 'INVALID_INTENT'; end if;
 else raise exception 'INVALID_OPERATION'; end if;
 cmd:=intent.command;
 approval:=trim(cmd->>'approval');
 if coalesce(length(approval),0) not between 4 and 160 then raise exception 'APPROVAL_REQUIRED'; end if;
 if cmd->>'operation'='resume_publisher' then
   if publisher is null then raise exception 'SCHEDULE_MISSING'; end if;
   if running is false then perform cron.alter_job(publisher,active:=true); end if;
   outcome:='{"allowed":true,"schedule":"active"}';
 else
   target:=(cmd->>'reader')::uuid; client:=(cmd->>'client')::uuid;
   profile:=cmd->>'profile'; expires:=nullif(cmd->>'expires','')::timestamptz;
   if target=p_actor or not exists(select 1 from auth.users u where u.id=target and
     (u.raw_app_meta_data->'gpir_admin_reader') is distinct from 'true'::jsonb)
     then raise exception 'PROTECTED_IDENTITY'; end if;
   if profile is null or profile not in ('internal_reader','external_reader','analyst','publisher')
     then raise exception 'INVALID_PROFILE'; end if;
   if cmd->>'operation'='assign' and exists(select 1 from gpir_mcp_access_private.reader_grants
     where reader_id=target and client_id=client and access_role in ('administrator','existing_reader'))
     then raise exception 'PROTECTED_GRANT'; end if;
   perform gpir_mcp_access_private.assign_access(target,client,cmd->>'callback',profile,
     coalesce((cmd->>'vacancies')::boolean,false),expires,approval,cmd->>'operation'='assign');
   outcome:=jsonb_build_object('allowed',true,'operation',cmd->>'operation');
 end if;
 update gpir_mcp_access_private.operator_intents set applied_at=clock_timestamp(),result=outcome where id=intent.id;
 return outcome;
end $$;
revoke all on function public.gpir_operator(uuid,text,jsonb) from public,anon,authenticated,gpir_mcp_reader,supabase_auth_admin;
grant execute on function public.gpir_operator(uuid,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
-- Aggregate deployment evidence only. Never return actor, grant or client identifiers.
with operators as (
  select id from auth.users where raw_app_meta_data->'gpir_admin_reader'='true'::jsonb
  and public.gpir_operator(id,'eligible','{}')->>'allowed'='true'
)
select (select count(*) from operators) as confirmed_operators,
 (select count(distinct o.id) from operators o join gpir_mcp_access_private.reader_grants g on o.id=g.reader_id
   where public.gpir_core_mcp_access(o.id,g.client_id,false)->>'profile'='administrator') as managed_admins,
 (select enabled from gpir_mcp_access_private.rollout where singleton) as managed_onboarding,
 (select active from cron.job where jobname='g1-intelligence-publication'
   and command like '%/functions/v1/gpir-intelligence-publish%') as publisher_active;
