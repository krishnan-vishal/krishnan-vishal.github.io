import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('assessment vocabulary matches authoritative taxonomy', () => {
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/m44/sync-assessment-taxonomy.mjs',import.meta.url)),'--check']);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('topic matching uses normalized evidence and token boundaries, not title substrings', () => {
 const sql=readFileSync(new URL('../scripts/m44/assessment-topic-context.sql',import.meta.url),'utf8');
 const classifier=sql.split('CREATE OR REPLACE FUNCTION public.gpir_intelligence_assessment')[0];
 assert.ok(classifier.includes("regexp_replace(lower(left(coalesce(p_summary,''),12000))"));
 assert.ok(classifier.includes("|| 's '"));
 assert.ok(!classifier.includes("coalesce(p_title,''"));
});

test('registry RSS and Atom keep approved, deduplicated article links and exact date hints', async () => {
  const { discoverRegistryFeed } = await import('../supabase/functions/_shared/gpir-public-source-adapters.mjs');
  const { isRegistryGenericSource, isRegistrySourceUrl } = await import('../supabase/functions/_shared/gpir-adaptive-acquisition.mjs');
  const base = 'https://example.org/feed';
  const official = 'https://www.example.org';
  const source = { source_id: 'TEST', acquisition_method: 'A', source_status: 'GREEN',
    parser_profile: 'rss', feed_or_index_url: base, official_url: official };
  const approve = url => isRegistrySourceUrl(url, official);
  assert.ok(isRegistryGenericSource(source));
  assert.ok(!isRegistryGenericSource({ ...source, source_status: 'AMBER' }));
  const rss = '<rss><channel>' +
    '<item><title>Payment rail</title><link><![CDATA[/articles/rail?a=1&b=2]]></link><pubDate>Sun, 06 Dec 2026 10:00:00 GMT</pubDate></item>' +
    '<item><title>Duplicate</title><link>/articles/rail?a=1&amp;b=2#detail</link></item>' +
    '<item><title>Unapproved</title><link>https://other.example/articles/rail</link></item>' +
    '</channel></rss>';
  assert.deepEqual(discoverRegistryFeed(rss, base, approve, 8), [
    { title: 'Payment rail', url: 'https://example.org/articles/rail?a=1&b=2', indexPublishedAt: '2026-12-06T10:00:00.000Z' }
  ]);
  const atom = '<feed><entry><title>Settlement update</title><link rel="self" href="/feed/1" />' +
    '<link rel="alternate" href="/articles/settlement" /><published>2026-12-06</published></entry></feed>';
  assert.deepEqual(discoverRegistryFeed(atom, base, approve, 8), [
    { title: 'Settlement update', url: 'https://example.org/articles/settlement', indexPublishedAt: null }
  ]);
  assert.equal(discoverRegistryFeed('<html></html>', base, approve, 8), null);
});
