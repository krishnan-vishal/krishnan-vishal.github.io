import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSfaListingEvidence, recoverSfaPublicationDates, verifySfaPublicationDate }
  from '../supabase/functions/_shared/gpir-sfa-publication-recovery.mjs';
import { createPublicIntelligenceHandler, normalizeRepositoryRows }
  from '../supabase/functions/gpir-public-intelligence/handler.mjs';
import { normalizeM40Records, normalizeSmartRecords } from '../assets/js/smart-intelligence.mjs';

const now = Date.parse('2026-12-06T12:00:00Z');
const first = 'https://singaporefintech.org/news/payments-report/';
const second = 'https://singaporefintech.org/news/settlement-report/';
const html = value => new Response(value, { headers: { 'content-type': 'text/html' } });
const canonical = url => '<link rel="canonical" href="' + url + '">';
const card = (url, text) => '<div class="news-item"><a href="' + url + '">Official payments report</a>' + text + '</div>';

test('SFA recovery verifies publisher calendar dates and writes only dates and provenance once per row', async () => {
  const listing = await loadSfaListingEvidence(async () => html(card(first, 'December 5 2026') + card(second, 'December 4 2026')));
  const counts = new Map();
  const verify = url => verifySfaPublicationDate(url, { now: () => now, listing,
    fetchImpl: async () => {
      counts.set(url, (counts.get(url) || 0) + 1);
      return html(canonical(url === first ? url : first));
    } });
  const rows = [{ id: 'kept', canonical_url: first }, { id: 'kept', canonical_url: first }, { id: 'other', canonical_url: second }];
  const writes = [];
  const result = await recoverSfaPublicationDates({ rows, verify, apply: async (row, patch) => {
    if (writes.some(write => write.row.id === row.id)) return false;
    writes.push({ row, patch });
    return true;
  } });
  assert.equal(counts.get(first), 1);
  assert.deepEqual(result.map(row => row.status), ['RECOVERED', 'ALREADY_UPDATED', 'CANONICAL_NOT_VERIFIED']);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].patch.publication_date, '2026-12-05');
  assert.equal(writes[0].patch.published_at, null);
  assert.equal(writes[0].patch.ticker_eligible, false);
  assert.equal(writes[0].patch.publication_date_evidence.listing_url, 'https://singaporefintech.org/news/');
  const conflicting = await loadSfaListingEvidence(async () => html(card(first,'December 5 2026') + card(first,'December 4 2026')));
  assert.equal(conflicting.dates.has(first), false);
});

const source = { source_id: 'SFA', source_status: 'GREEN', source_name: 'SFA', official_url: 'https://singaporefintech.org' };
const announcement = (id, options = {}) => ({
  id: String(id), source_id: 'SFA', title: 'Official payments announcement',
  summary_narration: 'The official payments announcement includes a verified description for the repository.',
  canonical_url: 'https://singaporefintech.org/news/item-' + id + '/',
  published_at: '2026-12-06T10:00:00Z', ticker_eligible: true, publication_status: 'approved', ...options
});

test('date-only approved history stays out of the relay and has date precision on both reader paths', () => {
  const [exact, date] = normalizeRepositoryRows({ now, sources: [source], announcements: [
    announcement(1), announcement(2, { publication_date: '2026-12-06', published_at: null })
  ] });
  assert.equal(exact.tickerEligible, true);
  assert.equal(date.tickerEligible, false);
  assert.equal(date.publishedAt, null);
  assert.equal(normalizeSmartRecords({ status: 'OK', records: [date] })[0].publicationPrecision, 'DATE_ONLY');
  const m40 = normalizeM40Records({ status: 'OK', records: [
    { ...announcement(2), summary: announcement(2).summary_narration, published_at: null,
      publication_date: '2026-12-06', publication_precision: 'DATE_ONLY' }
  ] })[0];
  assert.equal(m40.publishedAt, '2026-12-06');
  assert.equal(m40.publicationPrecision, 'DATE_ONLY');
});

test('archive loads across the PostgREST cap and reader previews remain entitlement-limited', async () => {
  const rows = Array.from({ length: 1077 }, (_, index) => announcement(String(index).padStart(4,'0'),
    index === 1076 ? { summary_narration: null, ticker_eligible: false } : {}));
  const offsets = [];
  const handler = createPublicIntelligenceHandler({
    env: { SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-only' },
    now: () => now,
    entitlement: async ({ accessToken }) => ({ decision: accessToken === 'allowed' ? 'ALLOW' : 'DENY' }),
    fetchImpl: async input => {
      const url = new URL(input);
      if (url.pathname.endsWith('/source_registry')) return Response.json([source]);
      if (!url.pathname.endsWith('/global_announcements')) return Response.json([]);
      const offset = Number(url.searchParams.get('offset'));
      offsets.push(offset);
      return Response.json(rows.slice(offset, offset + Number(url.searchParams.get('limit'))));
    }
  });
  const request = (query, headers) => handler(new Request('https://example.test/?' + query, { headers }));
  const archive = await (await request('scope=history&collection=announcements&offset=1000&limit=77')).json();
  assert.equal(archive.total, 1077);
  assert.equal(archive.records.length, 77);
  assert.equal(new Set(archive.records.map(row => row.id)).size, 77);
  assert.equal(archive.records.at(-1).contentStatus, 'APPROVED_METADATA');
  assert.equal(archive.records.at(-1).summary, '');
  assert.deepEqual(offsets, [0, 1000]);
  const preview = await (await request('view=ask&offset=1000')).json();
  assert.equal(preview.access, 'preview');
  assert.equal(preview.records.length, 0);
  const entitled = await (await request('view=ask&offset=1000', { authorization: 'Bearer allowed' })).json();
  assert.equal(entitled.access, 'full');
  assert.equal(entitled.records.length, 50);
  assert.equal(entitled.total, 1076);
});
