-- Add a separately leased Reader rotation lane for the approved gateway
-- repository. Existing journal rows remain bound to the website destination.
begin;

alter table gpir_mcp_cloud_private.rotation_journal
    add column if not exists target_repository text not null
        default 'krishnan-vishal/krishnan-vishal.github.io';
alter table gpir_mcp_cloud_private.rotation_journal
    alter column predecessor_digest drop not null,
    alter column predecessor_actor drop not null;

do $$
declare
    constraint_name text;
begin
    select conname into constraint_name
    from pg_constraint
    where conrelid='gpir_mcp_cloud_private.rotation_journal'::regclass
      and contype='c'
      and pg_get_constraintdef(oid) ilike '%predecessor_digest <> replacement_digest%';
    if constraint_name is not null then
        execute format('alter table gpir_mcp_cloud_private.rotation_journal drop constraint %I',constraint_name);
    end if;
end $$;
alter table gpir_mcp_cloud_private.rotation_journal
    drop constraint if exists rotation_journal_target_repository_check,
    drop constraint if exists rotation_journal_predecessor_pair_check;
alter table gpir_mcp_cloud_private.rotation_journal
    add constraint rotation_journal_target_repository_check check (
        target_repository in ('krishnan-vishal/krishnan-vishal.github.io','krishnan-vishal/gpir-mcp-gateway')
    ),
    add constraint rotation_journal_predecessor_pair_check check (
        (predecessor_digest is null and predecessor_actor is null)
        or (predecessor_digest is not null and predecessor_actor is not null
            and predecessor_digest <> replacement_digest and predecessor_actor <> replacement_actor)
    );

drop index if exists gpir_mcp_cloud_private.gpir_reader_one_pending_rotation;
create unique index if not exists gpir_reader_one_pending_rotation_per_repository
    on gpir_mcp_cloud_private.rotation_journal(target_repository)
    where finished_at is null;

create or replace function gpir_mcp_cloud_private.rotation_step(p_run text, p_replay text, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    t timestamptz := clock_timestamp();
    op text := p_request->>'action';
    operation uuid := (p_request->>'id')::uuid;
    target text := p_request->>'repository';
    j gpir_mcp_cloud_private.rotation_journal%rowtype;
    prev gpir_mcp_cloud_private.reader_credentials%rowtype;
    fresh_actor uuid;
    fresh_digest text := p_request->>'digest';
    proof uuid[];
    receipt_json jsonb;
    receipt_after timestamptz;
    phase text := p_request->>'phase';
    tool_names text[] := array['get_relay_health','search_gpir','fetch_gpir_record'];
    n int;
begin
    if coalesce(auth.jwt()->>'role','') <> 'service_role'
       or p_run is null or p_run !~ '^[1-9][0-9]{0,19}:[1-9][0-9]{0,19}$'
       or p_replay is null or p_replay !~ '^[0-9a-f]{64}$'
       or operation is null or op is null
       or target is null
       or target not in ('krishnan-vishal/krishnan-vishal.github.io','krishnan-vishal/gpir-mcp-gateway')
       then raise exception 'ROTATION_DENIED'; end if;
    perform pg_advisory_xact_lock(771810503199::bigint);
    insert into gpir_mcp_cloud_private.rotation_replay(token_hash) values (p_replay);
    delete from gpir_mcp_cloud_private.rotation_replay where received_at < t - interval '1 day';

    if op = 'begin' then
        select * into j from gpir_mcp_cloud_private.rotation_journal
        where target_repository=target and finished_at is null for update;
        if found then
            if j.lease_until > t and j.lease_run is distinct from p_run then
                return jsonb_build_object('status','BUSY');
            end if;
            if j.stage = 'REPLACED' and j.expires_at <= t + interval '48 hours'
               and (j.predecessor_digest is null or exists (
                    select 1 from gpir_mcp_cloud_private.reader_credentials c
                    where c.credential_sha256=j.predecessor_digest and c.expires_at <= t))
               and (select count(distinct a.tool_name) from public.mcp_audit_logs a
                    where a.actor_id=j.replacement_actor and a.client_type='cloud_agent'
                    and a.outcome='success' and a.created_at > j.replaced_at
                    and a.tool_name=any(tool_names)) < 3 then
                update gpir_mcp_cloud_private.rotation_journal set stage='EXPIRED_WITHOUT_CONSUMER',
                    finished_at=t,lease_run=null,lease_until=null where id=j.id;
            else
                update gpir_mcp_cloud_private.rotation_journal set lease_run=p_run,
                    lease_until=t+interval '10 minutes' where id=j.id returning * into j;
                return jsonb_build_object('status','ACTIVE','id',j.id,'repository',j.target_repository,
                    'predecessorId',j.predecessor_actor,'replacementId',j.replacement_actor,
                    'stage',j.stage,'expiresAt',j.expires_at,'digest',j.replacement_digest);
            end if;
        end if;
        select * into j from gpir_mcp_cloud_private.rotation_journal
        where target_repository=target and finished_at is not null order by finished_at desc limit 1;
        if found then
            select * into strict prev from gpir_mcp_cloud_private.reader_credentials
                where credential_sha256=j.replacement_digest and actor_id=j.replacement_actor and revoked_at is null;
            if prev.expires_at > t+interval '48 hours' then return jsonb_build_object('status','NOT_DUE'); end if;
        elsif target='krishnan-vishal/krishnan-vishal.github.io' then
            select count(*) into n from gpir_mcp_cloud_private.reader_credentials
                where revoked_at is null and issued_at <= t and expires_at > t;
            if n <> 1 then raise exception 'ROTATION_BASELINE_AMBIGUOUS'; end if;
            select * into strict prev from gpir_mcp_cloud_private.reader_credentials
                where revoked_at is null and issued_at <= t and expires_at > t;
        else
            prev.credential_sha256 := null;
            prev.actor_id := null;
        end if;
        if fresh_digest is null or fresh_digest !~ '^[0-9a-f]{64}$' then raise exception 'ROTATION_DIGEST_INVALID'; end if;
        fresh_actor := gen_random_uuid();
        insert into gpir_mcp_cloud_private.reader_credentials(credential_sha256,actor_id,issued_at,expires_at)
            values(fresh_digest,fresh_actor,t,t+interval '7 days');
        insert into gpir_mcp_cloud_private.rotation_journal(target_repository,id,predecessor_digest,predecessor_actor,
            replacement_digest,replacement_actor,stage,issued_at,expires_at,lease_run,lease_until)
            values(target,operation,prev.credential_sha256,prev.actor_id,fresh_digest,fresh_actor,'ISSUED',
                t,t+interval '7 days',p_run,t+interval '10 minutes') returning * into j;
        return jsonb_build_object('status','ACTIVE','id',j.id,'repository',j.target_repository,
            'predecessorId',j.predecessor_actor,'replacementId',j.replacement_actor,'stage',j.stage,
            'expiresAt',j.expires_at,'digest',j.replacement_digest);
    end if;

    select * into strict j from gpir_mcp_cloud_private.rotation_journal
        where id=operation and target_repository=target for update;
    if op='release' then
        if j.lease_run = p_run then
            update gpir_mcp_cloud_private.rotation_journal set lease_run=null,lease_until=null where id=j.id;
        end if;
        return jsonb_build_object('status','RELEASED');
    end if;
    if j.finished_at is not null or j.lease_run is distinct from p_run or j.lease_until <= t or
       not exists (select 1 from gpir_mcp_cloud_private.reader_credentials c
           where c.credential_sha256=j.replacement_digest and c.actor_id=j.replacement_actor
           and c.revoked_at is null and c.issued_at<=t and c.expires_at>t)
       then raise exception 'ROTATION_LEASE_OR_REPLACEMENT_INVALID'; end if;

    if op='receipts' then
        if phase='direct' and j.stage='ISSUED' then receipt_after := j.issued_at;
        elsif phase='consumer' and j.stage in ('REPLACED','CONSUMER_VERIFIED') then receipt_after := j.replaced_at;
        else raise exception 'ROTATION_PHASE_INVALID'; end if;
        select coalesce(jsonb_agg(jsonb_build_object('tool',r.tool_name,'credentialId',j.replacement_actor,
            'ok',true,'auditId',r.request_id) order by array_position(tool_names,r.tool_name)),'[]'::jsonb)
        into receipt_json from (
            select distinct on (a.tool_name) a.tool_name,a.request_id from public.mcp_audit_logs a
            where a.actor_id=j.replacement_actor and a.client_type='cloud_agent' and a.outcome='success'
              and a.created_at > receipt_after and a.tool_name=any(tool_names)
            order by a.tool_name,a.created_at desc,a.request_id
        ) r;
        return jsonb_build_object('receipts',receipt_json);
    elsif op='advance' then
        if p_request->>'expectedStage' is distinct from j.stage then raise exception 'ROTATION_STATE_CHANGED'; end if;
        if j.stage='VERIFIED' and p_request->>'next'='REPLACED' then
            if p_request->'auditIds' is distinct from '[]'::jsonb then raise exception 'ROTATION_PROOF_INVALID'; end if;
            update gpir_mcp_cloud_private.rotation_journal set stage='REPLACED',replaced_at=t where id=j.id;
        elsif (j.stage='ISSUED' and p_request->>'next'='VERIFIED')
           or (j.stage='REPLACED' and p_request->>'next'='CONSUMER_VERIFIED') then
            proof := array(select jsonb_array_elements_text(p_request->'auditIds')::uuid);
            receipt_after := case when j.stage='ISSUED' then j.issued_at else j.replaced_at end;
            if cardinality(proof) <> 3 then raise exception 'ROTATION_PROOF_INVALID'; end if;
            select count(*) into n from public.mcp_audit_logs a
            where a.actor_id=j.replacement_actor and a.client_type='cloud_agent' and a.outcome='success'
              and a.created_at>receipt_after and a.request_id=any(proof) and a.tool_name=any(tool_names);
            if n<>3 or (select count(distinct a.tool_name) from public.mcp_audit_logs a
                where a.actor_id=j.replacement_actor and a.client_type='cloud_agent' and a.outcome='success'
                and a.created_at>receipt_after and a.request_id=any(proof) and a.tool_name=any(tool_names))<>3
                then raise exception 'ROTATION_PROOF_INVALID'; end if;
            if j.stage='ISSUED' then
                update gpir_mcp_cloud_private.rotation_journal set stage='VERIFIED',direct_ids=proof where id=j.id;
            else
                update gpir_mcp_cloud_private.rotation_journal set stage='CONSUMER_VERIFIED',consumer_ids=proof where id=j.id;
            end if;
        else raise exception 'ROTATION_TRANSITION_DENIED'; end if;
        return jsonb_build_object('status','ADVANCED');
    elsif op='revoke' then
        if j.stage<>'CONSUMER_VERIFIED' or cardinality(j.consumer_ids) is distinct from 3 then
            raise exception 'ROTATION_CONSUMER_PROOF_REQUIRED'; end if;
        if j.predecessor_digest is not null then
            update gpir_mcp_cloud_private.reader_credentials set revoked_at=coalesce(revoked_at,t)
                where credential_sha256=j.predecessor_digest and actor_id=j.predecessor_actor;
            if not found then raise exception 'ROTATION_PREDECESSOR_MISSING'; end if;
        end if;
        update gpir_mcp_cloud_private.rotation_journal set stage='REVOKED',finished_at=t,
            lease_run=null,lease_until=null where id=j.id;
        return jsonb_build_object('status','REVOKED');
    end if;
    raise exception 'ROTATION_ACTION_DENIED';
end;
$$;

revoke all on function gpir_mcp_cloud_private.rotation_step(text,text,jsonb) from public, anon, authenticated;
grant usage on schema gpir_mcp_cloud_private to service_role;
grant execute on function gpir_mcp_cloud_private.rotation_step(text,text,jsonb) to service_role;
create or replace function public.gpir_mcp_rotate_reader(p_run text,p_replay text,p_request jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
    select gpir_mcp_cloud_private.rotation_step(p_run,p_replay,p_request)
$$;
revoke all on function public.gpir_mcp_rotate_reader(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.gpir_mcp_rotate_reader(text,text,jsonb) to service_role;
commit;
