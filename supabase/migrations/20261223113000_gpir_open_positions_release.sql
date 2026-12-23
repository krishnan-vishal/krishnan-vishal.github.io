-- Candidate Core inventory is not reader-visible until a matching Primary and
-- signed Secondary current catalogue has been committed by the release service.
-- No GPIR publication/GA/archive tables or M31 grant are modified.
begin;
create schema if not exists gpir_vacancy_private;
revoke all on schema gpir_vacancy_private from public,anon,authenticated;
create table if not exists gpir_vacancy_private.release_state (
    singleton boolean primary key default true check(singleton),
    generation bigint not null default 0,
    source_config jsonb,
    pending jsonb,
    published jsonb,
    published_digest text check(published_digest is null or published_digest ~ '^[a-f0-9]{64}$'),
    activated_at timestamptz
);
insert into gpir_vacancy_private.release_state(singleton) values(true) on conflict do nothing;
create table if not exists gpir_vacancy_private.raw_cycles (
    id uuid primary key default gen_random_uuid(),
    base_generation bigint not null,
    body jsonb not null,
    raw_digest text not null check(raw_digest ~ '^[a-f0-9]{64}$'),
    status text not null default 'RAW' check(status in ('RAW','APPROVED','REFUSED')),
    created_at timestamptz not null default clock_timestamp(),
    decision_at timestamptz
);
create table if not exists gpir_vacancy_private.edition_receipts (
    generation bigint primary key,
    edition_id uuid not null unique,
    digest text not null check(digest ~ '^[a-f0-9]{64}$'),
    record_count integer not null,
    verified_at timestamptz not null default clock_timestamp()
);
alter table gpir_vacancy_private.release_state enable row level security;
alter table gpir_vacancy_private.raw_cycles enable row level security;
alter table gpir_vacancy_private.edition_receipts enable row level security;
revoke all on all tables in schema gpir_vacancy_private from public,anon,authenticated,service_role,gpir_m31_stage_client;

-- Reuse the existing restricted RAW login. It can only append bounded raw
-- vacancy cycles; it cannot read raw, approve, publish, retire or activate.
create or replace function gpir_vacancy_private.stage_cycle(p_body jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; base bigint;
begin
    if jsonb_typeof(p_body) is distinct from 'object'
       or coalesce(octet_length(p_body::text),0)>1800000
       or coalesce(p_body->>'baseGeneration','') !~ '^[0-9]{1,18}$'
       or jsonb_typeof(p_body->'sources') is distinct from 'array'
       or jsonb_typeof(p_body->'listings') is distinct from 'array'
       or jsonb_typeof(p_body->'retirements') is distinct from 'array'
       or jsonb_typeof(p_body->'marks') is distinct from 'array'
       or jsonb_array_length(p_body->'sources')>250
       or jsonb_array_length(p_body->'listings')>1500
       or jsonb_array_length(p_body->'retirements')>1500
       or jsonb_array_length(p_body->'marks')>2
       or exists(select 1 from jsonb_object_keys(p_body) as k(name)
          where name not in ('baseGeneration','sources','listings','retirements','marks'))
       then raise exception 'VACANCY_RAW_INVALID'; end if;
    base:=(p_body->>'baseGeneration')::bigint;
    -- Serialize RAW append quota, not the separate Core decision lock.
    perform pg_advisory_xact_lock(771810503201::bigint);
    if (select count(*) from gpir_vacancy_private.raw_cycles where created_at>clock_timestamp()-interval '1 hour')>=12
       then raise exception 'VACANCY_RAW_RATE_LIMIT'; end if;
    delete from gpir_vacancy_private.raw_cycles where created_at<clock_timestamp()-interval '24 hours';
    insert into gpir_vacancy_private.raw_cycles(base_generation,body,raw_digest)
    values(base,p_body,encode(sha256(convert_to(p_body::text,'UTF8')),'hex')) returning id into result;
    return result;
end;
$$;
revoke all on function gpir_vacancy_private.stage_cycle(jsonb) from public,anon,authenticated,service_role;
grant usage on schema gpir_vacancy_private to gpir_m31_stage_client;
grant execute on function gpir_vacancy_private.stage_cycle(jsonb) to gpir_m31_stage_client;

-- Existing direct mutation functions are internal Core validation primitives,
-- not an externally callable vacancy publisher. Only the decision RPC can
-- apply their effects after restricted RAW has committed.
revoke execute on function public.gpir_open_positions_sync(jsonb),
    public.gpir_open_positions_retire(text,text),public.gpir_open_positions_retire_expired(),
    public.gpir_open_positions_sync_source_registry(jsonb),public.gpir_open_positions_mark_schedule(text)
from service_role,public,anon,authenticated;

create or replace function public.gpir_open_positions_cycle_state(p_sources jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object(
      'generation',s.generation::text,
      'sourceChanged',s.source_config is distinct from p_sources,
      'hasExpired',exists(select 1 from public.gpir_open_positions_active where expires_at<=now()),
      'schedule',public.gpir_open_positions_schedule_state(),
      'active',public.gpir_open_positions_active_records())
    from gpir_vacancy_private.release_state s where singleton
$$;

create or replace function public.gpir_open_positions_decide_cycle(p_raw_id uuid,p_approved_sources jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare raw gpir_vacancy_private.raw_cycles%rowtype;
    s gpir_vacancy_private.release_state%rowtype;
    item jsonb; mark text; accepted int:=0; retired int:=0; expired int:=0;
begin
    perform pg_advisory_xact_lock(771810503202::bigint);
    select * into strict raw from gpir_vacancy_private.raw_cycles where id=p_raw_id for update;
    select * into strict s from gpir_vacancy_private.release_state where singleton for update;
    if raw.status<>'RAW' or raw.created_at<clock_timestamp()-interval '30 minutes'
       or raw.base_generation<>s.generation
       or raw.body->'sources' is distinct from p_approved_sources
       or raw.raw_digest<>encode(sha256(convert_to(raw.body::text,'UTF8')),'hex')
       then return jsonb_build_object('status','REFUSED'); end if;
    begin
        if (select count(*)<>count(distinct value->>'dedupeKey') from jsonb_array_elements(raw.body->'listings'))
           or (select count(*)<>count(distinct value->>'dedupeKey') from jsonb_array_elements(raw.body->'retirements'))
           then raise exception 'VACANCY_DUPLICATE_RAW'; end if;
        perform public.gpir_open_positions_sync_source_registry(raw.body->'sources');
        expired:=public.gpir_open_positions_retire_expired();
        for item in select value from jsonb_array_elements(raw.body->'retirements') loop
            if public.gpir_open_positions_retire(item->>'dedupeKey',item->>'reason') then retired:=retired+1; end if;
        end loop;
        for item in select value from jsonb_array_elements(raw.body->'listings') loop
            -- Existing Core checks approved source, stable identity, allowed
            -- HTTPS source/application hosts, field types, dates, status and
            -- hard 14-day no-resurrection constraints in the isolated scope.
            if public.gpir_open_positions_sync(item) then accepted:=accepted+1; end if;
        end loop;
        for mark in select jsonb_array_elements_text(raw.body->'marks') loop
            perform public.gpir_open_positions_mark_schedule(mark);
        end loop;
        update gpir_vacancy_private.release_state set generation=generation+1,
            source_config=raw.body->'sources',pending=null where singleton
            returning * into s;
        update gpir_vacancy_private.raw_cycles set status='APPROVED',decision_at=clock_timestamp() where id=raw.id;
        -- Do not retain old job content in the decision journal.
        update gpir_vacancy_private.raw_cycles set body='{}'::jsonb where id=raw.id;
        return jsonb_build_object('status','APPROVED','accessClass','ENTITLED',
            'generation',s.generation::text,'accepted',accepted,'retired',retired,'expired',expired,'rawDigest',raw.raw_digest);
    exception when others then
        -- All candidate and scheduling effects of this subtransaction roll
        -- back. The refused RAW receipt survives in quarantine for 24h.
        update gpir_vacancy_private.raw_cycles set status='REFUSED',decision_at=clock_timestamp() where id=raw.id;
        return jsonb_build_object('status','REFUSED');
    end;
end;
$$;

-- Build a current-only immutable projection from Core-approved candidates.
-- The catalogue is a separate type and not a research publication/archive.
-- Preserve original typed filters as a PRIVATE candidate projection. A signed
-- edition only exposes records still matching the current Core candidates and
-- current freshness/expiry/source eligibility. No direct unsigned read.
do $$ begin
    if to_regprocedure('public.gpir_open_positions_candidate_reader(jsonb)') is null then
        alter function public.gpir_open_positions_reader(jsonb) rename to gpir_open_positions_candidate_reader;
    end if;
end $$;
revoke all on function public.gpir_open_positions_candidate_reader(jsonb) from public,anon,authenticated,service_role;
create or replace function public.gpir_open_positions_prepare_edition()
returns jsonb language plpgsql security definer set search_path='' as $$
declare s gpir_vacancy_private.release_state%rowtype; records jsonb; package jsonb;
begin
    perform pg_advisory_xact_lock(771810503202::bigint);
    select * into strict s from gpir_vacancy_private.release_state where singleton for update;
    if s.source_config is null then return jsonb_build_object('status','NOT_READY'); end if;
    select coalesce(jsonb_agg(r.value||jsonb_build_object('accessClass','ENTITLED') order by r.value->>'dedupeKey'),'[]'::jsonb)
      into records from jsonb_array_elements(public.gpir_open_positions_candidate_reader('{}'::jsonb)) r(value);
    if s.published is not null and s.published->'records'=records and s.pending is null then
        return jsonb_build_object('status','UNCHANGED','editionId',s.published->>'editionId',
            'generation',s.published->>'generation','digest',s.published_digest,'recordCount',jsonb_array_length(records),'package',s.published);
    end if;
    if s.pending is not null and s.pending->'records'=records then
        return jsonb_build_object('status','APPROVED','package',s.pending);
    end if;
    package:=jsonb_build_object('kind','gpir-vacancy-catalogue','editionId',gen_random_uuid(),
      'generation',(s.generation+1)::text,'accessClass','ENTITLED','records',records);
    if octet_length(package::text)>900000 then raise exception 'VACANCY_EDITION_SIZE_LIMIT'; end if;
    update gpir_vacancy_private.release_state set generation=generation+1,pending=package where singleton;
    return jsonb_build_object('status','APPROVED','package',package);
end;
$$;

create or replace function public.gpir_open_positions_activate_edition(p_package jsonb,p_primary_digest text,p_secondary_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s gpir_vacancy_private.release_state%rowtype; edition uuid; total integer; records jsonb;
begin
    perform pg_advisory_xact_lock(771810503202::bigint);
    select * into strict s from gpir_vacancy_private.release_state where singleton for update;
    if p_primary_digest is null or p_primary_digest !~ '^[a-f0-9]{64}$'
       or p_secondary_digest is distinct from p_primary_digest then
        raise exception 'VACANCY_SIGNED_READBACK_INVALID'; end if;
    if p_package=s.published and p_primary_digest=s.published_digest and s.pending is null then
        return jsonb_build_object('status','VERIFIED','editionId',s.published->>'editionId','generation',s.published->>'generation',
          'digest',s.published_digest,'recordCount',jsonb_array_length(s.published->'records'));
    end if;
    if s.pending is null or p_package is distinct from s.pending or p_package->>'accessClass' is distinct from 'ENTITLED' then
        raise exception 'VACANCY_CORE_EDITION_MISMATCH'; end if;
    select coalesce(jsonb_agg(r.value||jsonb_build_object('accessClass','ENTITLED') order by r.value->>'dedupeKey'),'[]'::jsonb)
      into records from jsonb_array_elements(public.gpir_open_positions_candidate_reader('{}'::jsonb)) r(value);
    if records is distinct from s.pending->'records' then raise exception 'VACANCY_CORE_EDITION_STALE'; end if;
    edition:=(p_package->>'editionId')::uuid; total:=jsonb_array_length(records);
    insert into gpir_vacancy_private.edition_receipts(generation,edition_id,digest,record_count)
      values((p_package->>'generation')::bigint,edition,p_primary_digest,total);
    update gpir_vacancy_private.release_state set published=p_package,published_digest=p_primary_digest,
      activated_at=clock_timestamp(),pending=null where singleton;
    return jsonb_build_object('status','VERIFIED','editionId',edition,'generation',p_package->>'generation','digest',p_primary_digest,'recordCount',total);
end;
$$;

create or replace function public.gpir_open_positions_reader(p_filters jsonb default '{}'::jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
    select coalesce(jsonb_agg(candidate.value||jsonb_build_object('accessClass','ENTITLED') order by candidate.ordinality),'[]'::jsonb)
    from gpir_vacancy_private.release_state s
    cross join lateral jsonb_array_elements(public.gpir_open_positions_candidate_reader(p_filters)) with ordinality candidate(value,ordinality)
    where s.singleton and s.published_digest is not null and exists(
        select 1 from jsonb_array_elements(s.published->'records') as signed(value)
        where signed.value=(candidate.value||jsonb_build_object('accessClass','ENTITLED')))
$$;
-- Reader returns a withheld state before the first signed release instead of
-- falsely reporting an empty catalogue as the result of a successful release.
create or replace function public.gpir_open_positions_catalogue()
returns jsonb language sql stable security definer set search_path='' as $$
    select case when published is null then jsonb_build_object('status','WITHHELD')
        else jsonb_build_object('status','VERIFIED','editionId',published->>'editionId',
            'digest',published_digest,'records',public.gpir_open_positions_reader('{}'::jsonb)) end
    from gpir_vacancy_private.release_state where singleton
$$;

revoke all on function public.gpir_open_positions_cycle_state(jsonb),public.gpir_open_positions_decide_cycle(uuid,jsonb),
    public.gpir_open_positions_prepare_edition(),public.gpir_open_positions_activate_edition(jsonb,text,text),
    public.gpir_open_positions_reader(jsonb),public.gpir_open_positions_catalogue()
from public,anon,authenticated;
grant execute on function public.gpir_open_positions_cycle_state(jsonb),public.gpir_open_positions_decide_cycle(uuid,jsonb),
    public.gpir_open_positions_prepare_edition(),public.gpir_open_positions_activate_edition(jsonb,text,text),
    public.gpir_open_positions_reader(jsonb),public.gpir_open_positions_catalogue()
to service_role;
commit;
