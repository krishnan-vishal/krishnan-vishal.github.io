begin;

insert into public.source_registry (
    source_id, source_name, country_iso3, country,
    region_tags, category, trust_tier, official_url,
    acquisition_method, feed_or_index_url,
    poll_minutes, parser_profile, source_status
) values
(
    'CB-GBR-BOE', 'Bank of England', 'GBR',
    'United Kingdom', null, 'Central Bank', 'T1',
    'https://www.bankofengland.co.uk/', 'A',
    'https://www.bankofengland.co.uk/rss/news',
    30, 'universal-finance', 'GREEN'
),
(
    'CB-USA-FED', 'Federal Reserve', 'USA',
    'United States', null, 'Central Bank', 'T1',
    'https://www.federalreserve.gov/', 'A',
    'https://www.federalreserve.gov/feeds/press_all.xml',
    30, 'universal-finance', 'GREEN'
),
(
    'CB-CAN-BOC', 'Bank of Canada', 'CAN',
    'Canada', null, 'Central Bank', 'T1',
    'https://www.bankofcanada.ca/', 'A',
    'https://www.bankofcanada.ca/content_type/press-releases/feed/',
    30, 'universal-finance', 'GREEN'
),
(
    'CB-BRA-BCB', 'Banco Central do Brasil', 'BRA',
    'Brazil', null, 'Central Bank', 'T1',
    'https://www.bcb.gov.br/', 'A',
    'https://www.bcb.gov.br/api/feed/sitebcb/sitefeeds/noticias',
    30, 'universal-finance', 'GREEN'
),
(
    'CB-ZAF-SARB', 'South African Reserve Bank', 'ZAF',
    'South Africa', null, 'Central Bank', 'T1',
    'https://www.resbank.co.za/', 'A',
    'https://www.resbank.co.za/bin/sarb/solr/publications/rss',
    30, 'universal-finance', 'GREEN'
),
(
    'CB-KAZ-NBK', 'National Bank of Kazakhstan', 'KAZ',
    'Kazakhstan', null, 'Central Bank', 'T1',
    'https://nationalbank.kz/', 'A',
    'https://nationalbank.kz/rss_news_english.xml',
    30, 'universal-finance', 'AMBER'
)
on conflict (source_id) do nothing;

commit;