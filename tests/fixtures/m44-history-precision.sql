begin;
insert into public.source_registry(source_id,source_name,official_url,trust_tier,source_status)
values ('M44-ARCHIVE-TEST','M44 archive test','https://example.org','T1','GREEN');
insert into public.global_announcements(source_id,title,summary_narration,canonical_url,published_at,publication_date,publication_status)
select 'M44-ARCHIVE-TEST','Fixture '||n,'A long verified fixture description for archive pagination.','https://example.org/fixture/'||n,
       case when n <> 1001 then timestamptz '2026-10-01 00:00:00+00' - n * interval '1 day' end,
       case when n = 1001 then date '2026-10-01' - n end,'approved'
from generate_series(1,1077) n;
set local role service_role;
do $$
declare
  page jsonb;
  cursor_page jsonb;
  after_date jsonb;
begin
  page := public.gpir_m40_repository_records_v1('announcements',null,null,null,null,'Fixture',null,null,2,1000);
  if jsonb_array_length(page->'records') <> 2
     or page #>> '{records,0,publication_precision}' <> 'DATE_ONLY'
     or page #>> '{records,0,published_at}' is not null
     or page #>> '{records,1,publication_precision}' <> 'EXACT' then
    raise exception 'Archive offset or precision failed: %', page;
  end if;
  cursor_page := public.gpir_m40_repository_cursor_v1('announcements',null,null,null,null,'Fixture',null,null,1,
    (timestamptz '2026-10-01 00:00:00+00' - 1000 * interval '1 day'), 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  after_date := public.gpir_m40_repository_cursor_v1('announcements',null,null,null,null,'Fixture',null,null,1,
    (cursor_page #>> '{nextCursor,sortAt}')::timestamptz,(cursor_page #>> '{nextCursor,id}')::uuid);
  if cursor_page #>> '{records,0,title}' <> 'Fixture 1001'
     or after_date #>> '{records,0,title}' <> 'Fixture 1002'
     or has_function_privilege('anon','public.gpir_m40_repository_records_v1(text,text[],text[],text[],text,text,timestamptz,timestamptz,integer,integer)','EXECUTE') then
    raise exception 'Archive cursor or access failed';
  end if;
end $$;
rollback;
