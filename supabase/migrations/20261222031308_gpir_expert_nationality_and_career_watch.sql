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
          and (p_query = '' or strpos(lower(concat_ws(' ', profile->>'name',
              profile->>'employer', profile->>'title', profile->>'jurisdiction', profile->>'topics')), lower(p_query)) > 0)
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

revoke all on function public.gpir_domain_experts(text,text,text,text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.gpir_domain_experts(text,text,text,text,text,text,integer,text) to service_role;


-- Private evidence-only leads. No new reader or external MCP permission.
create table if not exists public.gpir_expert_career_review (
  expert_id text not null,
  announcement_id uuid not null,
  detected_at timestamptz not null default now(),
  primary key (expert_id, announcement_id)
);
alter table public.gpir_expert_career_review enable row level security;
revoke all on table public.gpir_expert_career_review from public, anon, authenticated;
grant select on table public.gpir_expert_career_review to service_role;

create or replace function public.gpir_watch_expert_careers()
returns integer language sql security definer set search_path = '' as $$
  with eligible as (
    select e.id, trim(regexp_replace(translate(lower(e.profile->>'name'),'áàâäéèêëíìîïóòôöúùûüñç','aaaaeeeeiiiioooouuuunc'),'[^[:alnum:]]+',' ','g')) as name
    from public.gpir_domain_expert_releases e
    where e.profile is not null
  ), recent as (
    select a.id, ' '||trim(regexp_replace(translate(lower(concat_ws(' ',a.title,a.summary_narration)),'áàâäéèêëíìîïóòôöúùûüñç','aaaaeeeeiiiioooouuuunc'),'[^[:alnum:]]+',' ','g'))||' ' as body
    from public.global_announcements a
    join public.source_registry s on s.source_id=a.source_id and s.source_status='GREEN'
    where a.publication_status='approved' and a.published_at >= now()-interval '90 days'
      and a.canonical_url like 'https://%'
      and concat_ws(' ',a.title,a.summary_narration) ~* '(appoint|promot|retir|resign|step(ped|s|ping)? down|departure|succeed|joins?|new (chief|head|director|governor|president)|leav(es|ing)|transition)'
  ), inserted as (
    insert into public.gpir_expert_career_review(expert_id,announcement_id)
    select distinct e.id,a.id from eligible e cross join recent a
    where length(e.name)>=5 and (strpos(a.body,' '||e.name||' ')>0 or
      (length(regexp_replace(e.name,' [[:alpha:]] ',' ','g'))>=5 and strpos(a.body,' '||regexp_replace(e.name,' [[:alpha:]] ',' ','g')||' ')>0))
    on conflict do nothing returning 1
  ) select count(*)::integer from inserted;
$$;
revoke all on function public.gpir_watch_expert_careers() from public, anon, authenticated;
grant execute on function public.gpir_watch_expert_careers() to service_role;
