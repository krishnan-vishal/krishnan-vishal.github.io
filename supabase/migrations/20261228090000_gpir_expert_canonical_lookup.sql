begin;
do $$
declare
    existing regprocedure := to_regprocedure('public.gpir_domain_experts(text,text,text,text,text,text,integer,text)');
begin
    if existing is null or not exists (select 1 from pg_proc where oid=existing and prosecdef)
       or has_function_privilege('anon',existing,'EXECUTE')
       or has_function_privilege('authenticated',existing,'EXECUTE')
       or not has_function_privilege('service_role',existing,'EXECUTE') then
        raise exception 'Existing expert release RPC authority differs; directory delta withheld';
    end if;
end
$$;
-- #1127: retain existing RPC, ACL, expiry, filters and bounded page.
-- Exact canonical-ID lookup for already released profiles only.
create or replace function public.gpir_domain_experts(
    p_query text, p_region text, p_industry text, p_topic text, p_title text,
    p_letter text, p_page integer, p_jurisdiction text
) returns jsonb
language sql stable security definer set search_path = ''
as $$
    with published as materialized (
        select id, profile from public.gpir_domain_expert_releases
        where release_through >= current_date
    ), matched as materialized (
        select * from published
        where (p_letter = '' or left(profile->>'sortKey', 1) = lower(p_letter))
          and (p_region = '' or profile->'regions' ? p_region)
          and (p_jurisdiction = '' or profile->>'jurisdiction' = p_jurisdiction)
          and (p_industry = '' or profile->'industries' ? p_industry)
          and (p_topic = '' or profile->'topics' ? p_topic)
          and (p_title = '' or strpos(lower(profile->>'title'), lower(p_title)) > 0)
          and (p_query = '' or
              (p_query ~ '^gpir-expert:[0-9a-f]{32}$' and id = p_query) or
              (p_query !~ '^gpir-expert:[0-9a-f]{32}$' and strpos(lower(concat_ws(' ', profile->>'name',
              profile->>'employer', profile->>'title', profile->>'jurisdiction', profile->>'topics')), lower(p_query)) > 0))
    ), page as (
        select * from matched order by profile->>'sortKey' collate "C", id
        limit 20 offset ((greatest(1, least(p_page, 1000)) - 1) * 20)
    )
    select jsonb_build_object(
        'total', (select count(*) from matched),
        'regions', (select coalesce(jsonb_agg(distinct value order by value), '[]') from published cross join lateral jsonb_array_elements_text(profile->'regions')),
        'jurisdictions', (select coalesce(jsonb_agg(distinct (profile->>'jurisdiction') order by (profile->>'jurisdiction')), '[]'::jsonb) from published where (p_region = '' or profile->'regions' ? p_region) and coalesce(profile->>'jurisdiction','') <> ''),
        'industries', (select coalesce(jsonb_agg(distinct value order by value), '[]') from published cross join lateral jsonb_array_elements_text(profile->'industries')),
        'topics', (select coalesce(jsonb_agg(distinct value order by value), '[]') from published cross join lateral jsonb_array_elements_text(profile->'topics')),
        'cards', (select coalesce(jsonb_agg(jsonb_build_object(
            'id', id, 'name', profile->'name', 'title', profile->'title',
            'employer', profile->'employer', 'jurisdiction', profile->'jurisdiction',
            'summary', profile->'summary', 'regions', profile->'regions',
            'industries', profile->'industries', 'topics', profile->'topics',
            'career', profile->'career', 'qualifications', profile->'qualifications',
            'contribution', profile->'contribution', 'recognition', profile->'recognition',
            'corrections', profile->'corrections', 'officialBio', profile->'officialBio',
            'checkedAt', profile->'checkedAt', 'verifiedYears', profile->'verifiedYears',
            'tenureEvidence', profile->'tenureEvidence', 'sortKey', profile->'sortKey',
            'linkedin', profile->'linkedin', 'portrait', profile->'portrait',
            'nationality', case when jsonb_typeof(profile->'nationality') = 'object' then jsonb_build_object('code',profile->'nationality'->'code','label',profile->'nationality'->'label','source',jsonb_build_object('url',profile->'nationality'->'source'->'url','publisher',profile->'nationality'->'source'->'publisher','checkedAt',profile->'nationality'->'source'->'checkedAt')) else null end
        ) order by profile->>'sortKey' collate "C", id), '[]') from page)
    );
$$;


commit;
