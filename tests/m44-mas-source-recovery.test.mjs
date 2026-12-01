import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { canonicalMasDiscoveryUrl, isApprovedMasOfficialUrl }
  from '../supabase/functions/_shared/gpir-mas-source.mjs'

test('MAS registry recovery preserves the governed parser while canonicalizing the approved host', () => {
    assert.equal(
        canonicalMasDiscoveryUrl('https://mas.gov.sg/rss/news-and-publications'),
        'https://www.mas.gov.sg/rss/news-and-publications'
    )
    assert.equal(
        canonicalMasDiscoveryUrl('https://www.mas.gov.sg/news?category=payments'),
        'https://www.mas.gov.sg/news?category=payments'
    )
    assert.equal(isApprovedMasOfficialUrl('https://www.mas.gov.sg/'), true)
})

test('MAS recovery rejects redirects, credentials, lookalike hosts and non-HTTPS URLs', () => {
    for (const value of [
        'http://www.mas.gov.sg/news',
        'https://www.mas.gov.sg.evil.example/news',
        'https://user@example.com/news',
        'https://example.com/news',
        'not-a-url'
    ]) {
        assert.throws(() => canonicalMasDiscoveryUrl(value), /MAS_DISCOVERY_URL_INVALID/)
    }
    assert.equal(isApprovedMasOfficialUrl('https://mas.gov.sg/'), false)
})

test('existing fetch function applies recovery only to the MAS source path', async () => {
    const source = await readFile(new URL(
        '../supabase/functions/gpir-intelligence-fetch/index.ts', import.meta.url), 'utf8')
    assert.match(source, /source\.parser_profile !== "mas-rss"/)
    assert.match(source, /requestedSource === MAS_SOURCE_ID && indexUrl/)
    assert.match(source, /canonicalMasDiscoveryUrl\(indexUrl\)/)
    assert.match(source, /: governedIndexUrl;/)
})
