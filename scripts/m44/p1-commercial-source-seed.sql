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

-- P1 additional commercial publisher cohort: candidates only; no trust or GREEN changes.
insert into public.source_registry
(source_id,source_name,country_iso3,country,region_tags,category,trust_tier,official_url,acquisition_method,feed_or_index_url,parser_profile,source_status)
select v.source_id,v.source_name,v.country_iso3,v.country,array[v.region],v.category,v.trust_tier,v.official_url,v.acquisition_method,v.feed_or_index_url,v.parser_profile,v.source_status
from (values
('COMM-THUNES-026','Thunes','XGL','Global','Global','Payment Service Provider','T3','https://www.thunes.com','C','https://www.thunes.com/newsroom/','standard-html','AMBER'),
('COMM-TERRAPAY-026','TerraPay','XGL','Global','Global','Payment Service Provider','T3','https://www.terrapay.com','C','https://www.terrapay.com/newsroom/','standard-html','AMBER'),
('COMM-NIUM-026','Nium','XGL','Global','Global','Payment Service Provider','T3','https://www.nium.com','C','https://www.nium.com/newsroom','standard-html','AMBER'),
('COMM-DLOCAL-026','dLocal','URY','Uruguay','LATAM','Payment Service Provider','T3','https://www.dlocal.com','C','https://www.dlocal.com/press-releases/','standard-html','AMBER'),
('COMM-EBANX-026','EBANX','BRA','Brazil','LATAM','Payment Service Provider','T3','https://business.ebanx.com','C','https://business.ebanx.com/en/press-room/press-releases','standard-html','AMBER'),
('COMM-PAYONEER-026','Payoneer Global Inc.','USA','United States','North America','Payment Service Provider','T3','https://www.payoneer.com','C','https://www.payoneer.com/newsroom/','standard-html','AMBER'),
('COMM-WISE-026','Wise','XGL','Global','Global','Money Transfer Operator','T3','https://newsroom.wise.com','C','https://newsroom.wise.com/releases/','standard-html','AMBER'),
('COMM-MONEYGRAM-026','MoneyGram','USA','United States','North America','Money Transfer Operator','T3','https://corporate.moneygram.com','C','https://corporate.moneygram.com/news','standard-html','AMBER'),
('COMM-DBS-026','DBS Bank','SGP','Singapore','APAC','Commercial Bank','T3','https://www.dbs.com','C','https://www.dbs.com/media/news-list.page','standard-html','AMBER'),
('COMM-SC-026','Standard Chartered','GBR','United Kingdom','Global','Commercial Bank','T3','https://www.sc.com','C','https://www.sc.com/en/media/press-releases/','standard-html','AMBER'),
('COMM-JPM-026','J.P. Morgan Payments','USA','United States','North America','Commercial Bank','T3','https://www.jpmorgan.com','C','https://www.jpmorgan.com/payments/newsroom','standard-html','AMBER'),
('COMM-REVOLUT-026','Revolut','XGL','Global','Global','Digital Bank / Neobank','T3','https://www.revolut.com','C','https://www.revolut.com/news/','standard-html','AMBER'),
('COMM-ADYEN-026','Adyen','NLD','Netherlands','SEPA','Payment Service Provider','T3','https://www.adyen.com','C','https://www.adyen.com/press-and-media/newsroom','standard-html','AMBER'),
('COMM-CHECKOUT-026','Checkout.com','GBR','United Kingdom','SEPA & UK','Payment Service Provider','T3','https://www.checkout.com','C','https://www.checkout.com/newsroom','standard-html','AMBER'),
('COMM-STRIPE-026','Stripe','XGL','Global','Global','Payment Service Provider','T3','https://stripe.com','C','https://stripe.com/newsroom/news','standard-html','AMBER'),
('COMM-PPRO-026','PPRO','XGL','Global','Global','Payment Service Provider','T3','https://www.ppro.com','C','https://www.ppro.com/news/','standard-html','AMBER'),
('COMM-BOKU-026','Boku','XGL','Global','Global','Payment Service Provider','T3','https://investors.boku.com','C','https://investors.boku.com/news/','standard-html','AMBER'),
('COMM-COMPLYADV-026','ComplyAdvantage','XGL','Global','Global','AML / Compliance Technology','T3','https://complyadvantage.com','C','https://complyadvantage.com/press-media/','standard-html','AMBER'),
('COMM-SUMSUB-026','Sumsub','XGL','Global','Global','AML / Compliance Technology','T3','https://sumsub.com','C','https://sumsub.com/newsroom/news/','standard-html','AMBER'),
('COMM-FSCOM-026','fscom','GBR','United Kingdom','SEPA & UK','Licensing / Compliance Consultancy','T3','https://fscom.co','C','https://fscom.co/insights/','standard-html','AMBER'),
('COMM-PAYMENTGENES-026','PaymentGenes','NLD','Netherlands','SEPA','Payments Consultancy','T3','https://www.paymentgenes.com','C','https://www.paymentgenes.com/blog','standard-html','AMBER')
) as v(source_id,source_name,country_iso3,country,region,category,trust_tier,official_url,acquisition_method,feed_or_index_url,parser_profile,source_status)
where not exists (select 1 from public.source_registry s where lower(s.source_name)=lower(v.source_name) or split_part(regexp_replace(lower(s.official_url),'^https?://(www[.])?',''), '/',1)=split_part(regexp_replace(lower(v.official_url),'^https?://(www[.])?',''), '/',1))
on conflict (source_id) do nothing;

insert into public.gpir_fintech_source_catalog (id,record) select b.base_id + row_number() over(order by x.record->>'name'),x.record from (values ('{"name":"Thunes","sets":["P1 commercial acquisition"],"site":"https://www.thunes.com","target":"https://www.thunes.com/newsroom/","trust":"T3","regions":["Global"],"summary":"Direct publisher; external identity corroboration available for AA review.","approved":false,"category":"Global aggregator","verificationUrl":"https://www.jpmorgan.com/payments/newsroom/cross-border-payments-thunes-expansion"}'::jsonb),
('{"name":"TerraPay","sets":["P1 commercial acquisition"],"site":"https://www.terrapay.com","target":"https://www.terrapay.com/newsroom/","trust":"T3","regions":["Global"],"summary":"Direct publisher; external identity corroboration available for AA review.","approved":false,"category":"Global aggregator","verificationUrl":"https://www.mastercard.com/news/eemea/en/newsroom/press-releases/en/2025-1/december/mastercard-collaborates-with-terrapay-to-unlock-acceptance-for-digital-wallet-users-globally/"}'::jsonb),
('{"name":"Nium","sets":["P1 commercial acquisition"],"site":"https://www.nium.com","target":"https://www.nium.com/newsroom","trust":"T3","regions":["Global"],"summary":"Direct publisher; external identity corroboration available for AA review.","approved":false,"category":"Global aggregator","verificationUrl":"https://relayfi.com/hc/en-us/articles/50681982805007-international-wire-document-requests/"}'::jsonb),
('{"name":"dLocal","sets":["P1 commercial acquisition"],"site":"https://www.dlocal.com","target":"https://www.dlocal.com/press-releases/","trust":"T3","regions":["LATAM"],"summary":"Direct publisher; external identity corroboration available for AA review.","approved":false,"category":"Regional aggregator","verificationUrl":"https://investor.aciworldwide.com/news-releases/news-release-details/aci-worldwide-and-dlocal-bring-latin-americas-leading-local"}'::jsonb),
('{"name":"EBANX","sets":["P1 commercial acquisition"],"site":"https://business.ebanx.com","target":"https://business.ebanx.com/en/press-room/press-releases","trust":"T3","regions":["LATAM"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Regional aggregator"}'::jsonb),
('{"name":"Payoneer Global Inc.","sets":["P1 commercial acquisition"],"site":"https://www.payoneer.com","target":"https://www.payoneer.com/newsroom/","trust":"T3","regions":["North America"],"summary":"Direct publisher; external identity corroboration available for AA review.","approved":false,"category":"PSP / cross-border payments","verificationUrl":"https://www.sec.gov/Archives/edgar/data/1845815/000110465926020487/payo-20251231x10k.htm"}'::jsonb),
('{"name":"Wise","sets":["P1 commercial acquisition"],"site":"https://newsroom.wise.com","target":"https://newsroom.wise.com/releases/","trust":"T3","regions":["Global"],"summary":"Direct publisher; external identity corroboration available for AA review.","approved":false,"category":"MTO / MSB (US entity)","verificationUrl":"https://www.sec.gov/Archives/edgar/data/2099039/000119312526282911/d17323d20f.htm"}'::jsonb),
('{"name":"MoneyGram","sets":["P1 commercial acquisition"],"site":"https://corporate.moneygram.com","target":"https://corporate.moneygram.com/news","trust":"T3","regions":["North America"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"MTO / remittances"}'::jsonb),
('{"name":"DBS Bank","sets":["P1 commercial acquisition"],"site":"https://www.dbs.com","target":"https://www.dbs.com/media/news-list.page","trust":"T3","regions":["APAC"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Commercial bank"}'::jsonb),
('{"name":"Standard Chartered","sets":["P1 commercial acquisition"],"site":"https://www.sc.com","target":"https://www.sc.com/en/media/press-releases/","trust":"T3","regions":["Global"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Commercial bank"}'::jsonb),
('{"name":"J.P. Morgan Payments","sets":["P1 commercial acquisition"],"site":"https://www.jpmorgan.com","target":"https://www.jpmorgan.com/payments/newsroom","trust":"T3","regions":["North America"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Commercial bank / payments"}'::jsonb),
('{"name":"Revolut","sets":["P1 commercial acquisition"],"site":"https://www.revolut.com","target":"https://www.revolut.com/news/","trust":"T3","regions":["Global"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Neobank / fintech"}'::jsonb),
('{"name":"Adyen","sets":["P1 commercial acquisition"],"site":"https://www.adyen.com","target":"https://www.adyen.com/press-and-media/newsroom","trust":"T3","regions":["SEPA"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"PSP / payment gateway"}'::jsonb),
('{"name":"Checkout.com","sets":["P1 commercial acquisition"],"site":"https://www.checkout.com","target":"https://www.checkout.com/newsroom","trust":"T3","regions":["SEPA & UK"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Payment gateway"}'::jsonb),
('{"name":"Stripe","sets":["P1 commercial acquisition"],"site":"https://stripe.com","target":"https://stripe.com/newsroom/news","trust":"T3","regions":["Global"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Fintech / payment gateway"}'::jsonb),
('{"name":"PPRO","sets":["P1 commercial acquisition"],"site":"https://www.ppro.com","target":"https://www.ppro.com/news/","trust":"T3","regions":["Global"],"summary":"Direct publisher; external identity corroboration available for AA review.","approved":false,"category":"APM aggregator","verificationUrl":"https://www.paypal.com/ie/legalhub/paypal/third-parties-list"}'::jsonb),
('{"name":"Boku","sets":["P1 commercial acquisition"],"site":"https://investors.boku.com","target":"https://investors.boku.com/news/","trust":"T3","regions":["Global"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"APM aggregator"}'::jsonb),
('{"name":"ComplyAdvantage","sets":["P1 commercial acquisition"],"site":"https://complyadvantage.com","target":"https://complyadvantage.com/press-media/","trust":"T3","regions":["Global"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"AML aggregator"}'::jsonb),
('{"name":"Sumsub","sets":["P1 commercial acquisition"],"site":"https://sumsub.com","target":"https://sumsub.com/newsroom/news/","trust":"T3","regions":["Global"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"AML / KYC aggregator"}'::jsonb),
('{"name":"fscom","sets":["P1 commercial acquisition"],"site":"https://fscom.co","target":"https://fscom.co/insights/","trust":"T3","regions":["SEPA & UK"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Licensing consultant"}'::jsonb),
('{"name":"PaymentGenes","sets":["P1 commercial acquisition"],"site":"https://www.paymentgenes.com","target":"https://www.paymentgenes.com/blog","trust":"T3","regions":["SEPA"],"summary":"Direct publisher; independent corroboration pending.","approved":false,"category":"Partnership / payments consultant"}'::jsonb)) x(record) cross join (select coalesce(max(id),0) base_id from public.gpir_fintech_source_catalog) b where not exists (select 1 from public.gpir_fintech_source_catalog c where lower(c.record->>'name')=lower(x.record->>'name') or split_part(regexp_replace(lower(c.record->>'site'),'^https?://(www[.])?',''), '/',1)=split_part(regexp_replace(lower(x.record->>'site'),'^https?://(www[.])?',''), '/',1)) on conflict (id) do nothing;

-- 2026-12-19: P1 GA industry association and research publisher discovery.
-- Candidate identity only. The public newsletter is a lead, not independent
-- corroboration of the original; neither identity is approved for auto-publication.
insert into public.source_registry
(source_id,source_name,country_iso3,country,region_tags,category,trust_tier,official_url,acquisition_method,feed_or_index_url,parser_profile,source_status)
select v.source_id,v.source_name,v.country_iso3,v.country,array[v.region],v.category,'T3',v.official_url,'C',v.index_url,'standard-html','AMBER'
from (values
 ('COMM-MSBA-026','Money Services Business Association','USA','United States','Global','Industry Association','https://www.msbassociation.org/','https://www.msbassociation.org/news'),
 ('RES-RATHAGLOBAL-026','Ratha Global','XGL','Global','Global','Research / Advisory','https://www.rathaglobal.com/','https://www.rathaglobal.com/')
) as v(source_id,source_name,country_iso3,country,region,category,official_url,index_url)
where not exists (
 select 1 from public.source_registry s
 where lower(s.source_name)=lower(v.source_name)
 or split_part(regexp_replace(lower(s.official_url),'^https?://(www[.])?',''), '/',1)
    =split_part(regexp_replace(lower(v.official_url),'^https?://(www[.])?',''), '/',1)
)
on conflict (source_id) do nothing;
