-- P1: owner-approved commercial discovery, no GREEN promotion or trust changes.
-- Reapply safely. Existing matching identity/domain rows are retained.
insert into public.source_registry
 (source_id,source_name,country_iso3,country,region_tags,category,trust_tier,official_url,acquisition_method,feed_or_index_url,parser_profile,source_status)
select v.source_id,v.source_name,v.country_iso3,v.country,array[v.region],v.category,v.trust_tier,v.official_url,v.acquisition_method,v.feed_or_index_url,v.parser_profile,v.source_status
from (values
 ('COMM-WU-026','The Western Union Company','USA','United States','North America','Money Transfer Operator','T3','https://westernunion.com','C','https://www.westernunion.com/global/en/corporate/newsroom.html','standard-html','AMBER'),
 ('COMM-REMITLY-026','Remitly Global, Inc','USA','United States','North America','Money Transfer Operator','T3','https://ir.remitly.com','C','https://ir.remitly.com/news-and-events/news-releases','standard-html','AMBER'),
 ('COMM-VISA-026','Visa Inc.','USA','United States','North America','Card Network','T3','https://corporate.visa.com','C','https://corporate.visa.com/en/sites/visa-perspectives/newsroom.html','standard-html','AMBER'),
 ('COMM-MASTERCARD-026','Mastercard','XGL','Global','Global','Payment Network','T3','https://mastercard.com','C','https://www.mastercard.com/global/en/news-and-trends/press.html','standard-html','AMBER')
) as v(source_id,source_name,country_iso3,country,region,category,trust_tier,official_url,acquisition_method,feed_or_index_url,parser_profile,source_status)
where not exists (
 select 1 from public.source_registry s
 where lower(s.source_name)=lower(v.source_name)
 or split_part(regexp_replace(lower(s.official_url),'^https?://(www[.])?',''), '/',1)
    =split_part(regexp_replace(lower(v.official_url),'^https?://(www[.])?',''), '/',1)
)
on conflict (source_id) do nothing;
