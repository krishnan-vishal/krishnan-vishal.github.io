-- Owner-approved isolated credential management. No modification to Reader
-- verification, OAuth scope, quotas, existing audit or CMS/publication policy.
begin;

create table if not exists gpir_mcp_cloud_private.rotation_journal (
    id uuid primary key,
    predecessor_digest text not null references gpir_mcp_cloud_private.reader_credentials(credential_sha256),
    predecessor_actor uuid not null,
    replacement_digest text not null unique references gpir_mcp_cloud_private.reader_credentials(credential_sha256),
    replacement_actor uuid not null unique,
    stage text not null check (stage in ('ISSUED','VERIFIED','REPLACED','CONSUMER_VERIFIED','REVOKED','EXPIRED_WITHOUT_CONSUMER')),
    issued_at timestamptz not null,
    expires_at timestamptz not null,
    replaced_at timestamptz,
    direct_ids uuid[],
    consumer_ids uuid[],
    lease_run text,
    lease_until timestamptz,
    finished_at timestamptz,
    check (predecessor_digest <> replacement_digest and predecessor_actor <> replacement_actor)
);
create unique index if not exists gpir_reader_one_pending_rotation
    on gpir_mcp_cloud_private.rotation_journal ((true))
    where finished_at is null;
create table if not exists gpir_mcp_cloud_private.rotation_replay (
    token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
    received_at timestamptz not null default clock_timestamp()
);
alter table gpir_mcp_cloud_private.rotation_journal enable row level security;
alter table gpir_mcp_cloud_private.rotation_replay enable row level security;
revoke all on gpir_mcp_cloud_private.rotation_journal, gpir_mcp_cloud_private.rotation_replay
    from public, anon, authenticated, service_role;

-- Existing cloud-agent actor UUID is credential-specific (not the fixed OAuth
-- Reader identity). The new UUID makes existing audit receipts unambiguous.
-- No plaintext or recoverable encrypted credential is persisted.
create or replace function gpir_mcp_cloud_private.rotation_step(p_run text, p_replay text, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    t timestamptz := clock_timestamp();
    op text := p_request->>'action';
    operation uuid := (p_request->>'id')::uuid;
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
       or operation is null or op is null then raise exception 'ROTATION_DENIED'; end if;
    -- One transaction at a time, plus a durable lease across external requests.
    perform pg_advisory_xact_lock(771810503199::bigint);
    insert into gpir_mcp_cloud_private.rotation_replay(token_hash) values (p_replay);
    delete from gpir_mcp_cloud_private.rotation_replay where received_at < t - interval '1 day';

    if op = 'begin' then
        select * into j from gpir_mcp_cloud_private.rotation_journal
        where finished_at is null for update;
        if found then
            if j.lease_until > t and j.lease_run is distinct from p_run then
                return jsonb_build_object('status','BUSY');
            end if;
            -- If the target has not been used, preserve that fact; natural
            -- expiry of the predecessor is NOT revocation or consumer acceptance.
            -- Permit renewal of the installed, independently checked target
            -- before its expiry, even when no AI consumer is ever invoked.
            if j.stage = 'REPLACED' and j.expires_at <= t + interval '48 hours'
               and exists (select 1 from gpir_mcp_cloud_private.reader_credentials c
                    where c.credential_sha256=j.predecessor_digest and c.expires_at <= t)
               and (select count(distinct a.tool_name) from public.mcp_audit_logs a
                    where a.actor_id=j.replacement_actor and a.client_type='cloud_agent'
                    and a.outcome='success' and a.created_at > j.replaced_at
                    and a.tool_name=any(tool_names)) < 3 then
                update gpir_mcp_cloud_private.rotation_journal set stage='EXPIRED_WITHOUT_CONSUMER',
                    finished_at=t,lease_run=null,lease_until=null where id=j.id;
            else
                update gpir_mcp_cloud_private.rotation_journal set lease_run=p_run,
                    lease_until=t+interval '10 minutes' where id=j.id returning * into j;
                return jsonb_build_object('status','ACTIVE','id',j.id,'predecessorId',j.predecessor_actor,
                    'replacementId',j.replacement_actor,'stage',j.stage,'expiresAt',j.expires_at,
                    'digest',j.replacement_digest);
            end if;
        end if;
        -- First run is due immediately. Thereafter select only the previous
        -- managed target, even if it has just expired; never select another client.
        select * into j from gpir_mcp_cloud_private.rotation_journal
        where finished_at is not null order by finished_at desc limit 1;
        if found then
            select * into strict prev from gpir_mcp_cloud_private.reader_credentials
                where credential_sha256=j.replacement_digest and actor_id=j.replacement_actor and revoked_at is null;
            if prev.expires_at > t+interval '48 hours' then return jsonb_build_object('status','NOT_DUE'); end if;
        else
            select count(*) into n from gpir_mcp_cloud_private.reader_credentials
                where revoked_at is null and issued_at <= t and expires_at > t;
            if n <> 1 then raise exception 'ROTATION_BASELINE_AMBIGUOUS'; end if;
            select * into strict prev from gpir_mcp_cloud_private.reader_credentials
                where revoked_at is null and issued_at <= t and expires_at > t;
        end if;
        if fresh_digest is null or fresh_digest !~ '^[0-9a-f]{64}$' then raise exception 'ROTATION_DIGEST_INVALID'; end if;
        fresh_actor := gen_random_uuid();
        insert into gpir_mcp_cloud_private.reader_credentials(credential_sha256,actor_id,issued_at,expires_at)
            values(fresh_digest,fresh_actor,t,t+interval '7 days');
        insert into gpir_mcp_cloud_private.rotation_journal(id,predecessor_digest,predecessor_actor,
            replacement_digest,replacement_actor,stage,issued_at,expires_at,lease_run,lease_until)
            values(operation,prev.credential_sha256,prev.actor_id,fresh_digest,fresh_actor,'ISSUED',
                t,t+interval '7 days',p_run,t+interval '10 minutes') returning * into j;
        return jsonb_build_object('status','ACTIVE','id',j.id,'predecessorId',j.predecessor_actor,
            'replacementId',j.replacement_actor,'stage',j.stage,'expiresAt',j.expires_at,'digest',j.replacement_digest);
    end if;

    select * into strict j from gpir_mcp_cloud_private.rotation_journal where id=operation for update;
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
        -- Only independently committed, successful gateway audit rows.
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
        -- Revocation and terminal journal commit are atomic. Only the exact
        -- predecessor of this verified target may be revoked.
        update gpir_mcp_cloud_private.reader_credentials set revoked_at=coalesce(revoked_at,t)
            where credential_sha256=j.predecessor_digest and actor_id=j.predecessor_actor;
        if not found then raise exception 'ROTATION_PREDECESSOR_MISSING'; end if;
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

-- No SECURITY DEFINER API in the exposed schema; only the pre-existing
-- server-side service role can call the invoker wrapper.
create or replace function public.gpir_mcp_rotate_reader(p_run text,p_replay text,p_request jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
    select gpir_mcp_cloud_private.rotation_step(p_run,p_replay,p_request)
$$;
revoke all on function public.gpir_mcp_rotate_reader(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.gpir_mcp_rotate_reader(text,text,jsonb) to service_role;
commit;
