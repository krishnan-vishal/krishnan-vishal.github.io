-- Additive policy. Neither client onboarding nor the owner rollout is activated here.
begin;
alter table gpir_mcp_access_private.reader_grants add column if not exists access_role text
  not null default 'existing_reader' check(access_role in
  ('existing_reader','internal_reader','analyst','publisher','external_reader','administrator'));
create table if not exists gpir_mcp_access_private.access_events(
  recorded_at timestamptz not null default clock_timestamp(),
  operator_name text not null default session_user,
  reader_id uuid not null, client_id uuid not null, previous_role text, next_role text not null,
  active boolean not null, vacancies boolean not null, expires_at timestamptz, approval_reference text not null
);
alter table gpir_mcp_access_private.access_events enable row level security;
revoke all on gpir_mcp_access_private.access_events from public,anon,authenticated,service_role,gpir_mcp_reader,supabase_auth_admin;

-- Private operator entry point. Exact registered callback, confirmed identity,
-- explicit approval. An operator can suspend a grant even after the user is banned.
create or replace function gpir_mcp_access_private.assign_access(
  who uuid, client uuid, callback text, profile text, vacancies boolean,
  until_at timestamptz, approval text, enabled boolean default false)
returns void language plpgsql security invoker set search_path='' as $$
declare old_role text;
begin
  if profile is null or profile not in ('internal_reader','analyst','publisher','external_reader','administrator')
     or nullif(trim(approval),'') is null or enabled is null then raise exception 'INVALID_APPROVAL'; end if;
  select access_role into old_role from gpir_mcp_access_private.reader_grants
   where reader_id=who and client_id=client for update;
  if not enabled then
    update gpir_mcp_access_private.reader_grants set active=false,approval_reference=approval
      where reader_id=who and client_id=client;
    if not found then
      -- A legacy binding may have no registry row. Only an approved exact
      -- client can be suspended this way. Retain a tombstone for denial.
      if not exists(select 1 from auth.oauth_clients where id=client and redirect_uris=callback)
        then raise exception 'UNKNOWN_GRANT'; end if;
      insert into gpir_mcp_access_private.reader_grants
        (reader_id,client_id,redirect_uri,approval_reference,active,allow_vacancies,access_role)
        values(who,client,callback,approval,false,false,profile);
    end if;
  else
    if (profile='external_reader' and until_at is null) or until_at<=statement_timestamp()
      or not exists(select 1 from auth.oauth_clients where id=client and deleted_at is null and redirect_uris=callback)
      or not exists(select 1 from auth.users u where u.id=who and u.deleted_at is null
        and not coalesce(u.is_anonymous,false) and u.email_confirmed_at is not null
        and (u.banned_until is null or u.banned_until<=statement_timestamp())
        and (profile<>'administrator' or u.raw_app_meta_data->'gpir_admin_reader'='true'::jsonb))
      then raise exception 'ACCESS_BINDING_DENIED'; end if;
    insert into gpir_mcp_access_private.reader_grants
      (reader_id,client_id,redirect_uri,approval_reference,active,allow_vacancies,expires_at,access_role)
      values(who,client,callback,approval,true,vacancies,until_at,profile)
      on conflict(reader_id,client_id) do update set redirect_uri=excluded.redirect_uri,
        approval_reference=excluded.approval_reference,active=true,allow_vacancies=excluded.allow_vacancies,
        expires_at=excluded.expires_at,access_role=excluded.access_role;
  end if;
  insert into gpir_mcp_access_private.access_events(reader_id,client_id,previous_role,next_role,active,vacancies,expires_at,approval_reference)
   select reader_id,client_id,old_role,access_role,active,allow_vacancies,expires_at,approval_reference
   from gpir_mcp_access_private.reader_grants where reader_id=who and client_id=client;
end $$;
revoke all on function gpir_mcp_access_private.assign_access(uuid,uuid,text,text,boolean,timestamptz,text,boolean)
 from public,anon,authenticated,service_role,gpir_mcp_reader,supabase_auth_admin;

-- Called only after native binding verification, including for the pinned legacy pair.
-- A recorded suspension always wins. No role implies permission to publish or mutate.
create or replace function public.gpir_core_mcp_access(p_reader uuid,p_client uuid,p_legacy boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare g gpir_mcp_access_private.reader_grants; admin_reader boolean; profile text;
  denied constant jsonb := '{"allowed":false}'; paid boolean;
begin
  select coalesce(u.raw_app_meta_data->'gpir_admin_reader'='true'::jsonb,false) into admin_reader
    from auth.users u join auth.oauth_clients c on c.id=p_client and c.deleted_at is null
    where u.id=p_reader and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=statement_timestamp());
  if not found then return denied; end if;
  select * into g from gpir_mcp_access_private.reader_grants where reader_id=p_reader and client_id=p_client;
  if found then
    if (gpir_mcp_access_private.reader_decision(p_reader::text,p_client::text,null)->>'allowed') is distinct from 'true' then
      -- The new managed-onboarding switch does not suspend a previously
      -- approved pinned legacy administrator. Preserve explicit suspension,
      -- expiry, exact callback, confirmed identity and all nonlegacy denials.
      if not (
        p_legacy is true and admin_reader is true and g.access_role='existing_reader'
        and g.active and (g.expires_at is null or g.expires_at>statement_timestamp())
        and exists(select 1 from auth.oauth_clients c where c.id=p_client
          and c.deleted_at is null and c.redirect_uris=g.redirect_uri)
        and exists(select 1 from gpir_mcp_access_private.rollout where singleton and not enabled)
      ) then return denied; end if;
    end if;
    profile:=g.access_role;
  elsif p_legacy is true then profile:='existing_reader';
  else return denied; end if;
  if profile='administrator' and not admin_reader then return denied; end if;
  if profile='existing_reader' and admin_reader then profile:='administrator'; end if;
  if profile='external_reader' then
    if g.expires_at is null then return denied; end if;
    select s.status='ACTIVE' and (s.effective_from is null or s.effective_from<=statement_timestamp())
      and (s.effective_until is null or s.effective_until>statement_timestamp()) into paid
      from public.gpir_paypal_subscriptions s where s.user_id=p_reader and s.environment='PRODUCTION'
      order by s.updated_at desc limit 1;
    if paid is not true then return denied; end if;
  end if;
  return jsonb_build_object('allowed',true,'profile',profile,
    'health',profile in ('administrator','existing_reader','analyst','publisher'),
    'vacancies',coalesce(g.allow_vacancies,p_legacy,false));
end $$;
revoke all on function public.gpir_core_mcp_access(uuid,uuid,boolean) from public,anon,authenticated,gpir_mcp_reader,supabase_auth_admin;
grant execute on function public.gpir_core_mcp_access(uuid,uuid,boolean) to service_role;
commit;
