import test from 'node:test';
import assert from 'node:assert/strict';
import { governedTerms, retrieveGovernedCountryEvidence, retrieveGovernedEvidence, contextualAskQuery, summarizeGovernedAsk } from '../../assets/js/gpir-governed-ask.mjs';

test('extracts bounded meaningful keywords from natural language',()=>{
  assert.deepEqual(governedTerms('Show recent money movement and remittances'),['money','movement','remittance']);
  assert.deepEqual(governedTerms('Frauds Report card'),['fraud']); 
});
test('queries the governed ASK API with exact phrase then bounded keyword fallback',async()=>{
  const queries=[];
  const fetchImpl=async url=>{
    const params = new URL(url).searchParams;
    assert.equal(params.get('view'), 'ask');
    const term = params.get('q');
    queries.push(term);
    return {ok:true,json:async()=>({status:'OK',access:'preview',records:term==='movement'?[{id:'a',title:'Money movement compliance'}]:[]})};
  };
  const records=await retrieveGovernedEvidence('https://example.supabase.co','money movement',{fetchImpl});
  assert.equal(records.length,1);
  assert.deepEqual(queries,['money movement','money','movement']);
});
test('does not invent records when governed endpoint fails',async()=>{
  await assert.rejects(()=>retrieveGovernedEvidence('https://example.supabase.co','fraud',{fetchImpl:async()=>({ok:false})}),/GOVERNED_HISTORY_UNAVAILABLE/);
});

test('ranked ASK completes exact and keyword retrieval in one request', async () => {
  let requests = 0;
  const results = await retrieveGovernedEvidence('https://example.supabase.co', 'money movement', {
    fetchImpl: async url => {
      requests += 1;
      const params = new URL(url).searchParams;
      assert.equal(params.get('match'), 'ranked');
      assert.deepEqual(params.getAll('term'), ['money', 'movement']);
      return { ok: true, json: async () => ({
        status: 'OK', access: 'preview', match: 'ranked', records: [{ id: 'a' }]
      }) };
    }
  });
  assert.equal(requests, 1);
  assert.deepEqual(results, [{ id: 'a' }]);
});

test('layered ASK preserves the structured response and renders the four ordered sections', async () => {
  const titles = ['Live Pulse (0-12h)', 'Practicable Execution',
    'Theoretical & Historical Basis', 'Source Citations'];
  const askResponse = {
    status: 'complete',
    citations: [{ citationId: 'RT-001', recordId: 'a', layer: 'real_time', title: 'Current FX update',
      sourceUrl: 'https://authority.example/fx', publishedAt: '2027-01-02T11:00:00Z', citationComplete: true }],
    sections: [
      { title: titles[0], status: 'available', notice: null, items: [{ citationId: 'RT-001', recordId: 'a',
        layer: 'real_time', title: 'Current FX update', evidence: 'USD/INR market update.',
        sourceUrl: 'https://authority.example/fx', publishedAt: '2027-01-02T11:00:00Z' }] },
      { title: titles[1], status: 'empty', notice: 'No eligible evidence was retrieved.', items: [] },
      { title: titles[2], status: 'empty', notice: 'No eligible evidence was retrieved.', items: [] },
      { title: titles[3], items: [{ citationId: 'RT-001', recordId: 'a', layer: 'real_time',
        title: 'Current FX update', sourceUrl: 'https://authority.example/fx',
        publishedAt: '2027-01-02T11:00:00Z', citationComplete: true }] }
    ]
  };
  const records = await retrieveGovernedEvidence('https://example.supabase.co', 'USD INR FX', {
    corridor: 'GCC to South Asia',
    fetchImpl: async url => {
      assert.equal(new URL(url).searchParams.get('corridor'), 'GCC to South Asia');
      return { ok: true, json: async () => ({ status: 'OK', access: 'preview', match: 'ranked',
        records: [{ id: 'a' }], askResponse }) };
    }
  });
  const answer = summarizeGovernedAsk('USD INR FX', records);
  assert.deepEqual(answer.sections.map(section => section.title), titles);
  assert.match(answer.answer, /Live Pulse \(0-12h\)/);
  assert.match(answer.answer, /\[RT-001\]/);
  assert.deepEqual(answer.citations.map(item => item.citationId), ['RT-001']);
});

test('country evidence refuses an Edge revision without explicit geography matching', async () => {
  await assert.rejects(() => retrieveGovernedCountryEvidence('https://example.supabase.co',
    { countryCode2: 'JP', countryCode: 'JPN', countryName: 'Japan' }, async url => {
      assert.deepEqual(new URL(url).searchParams.getAll('geo'), ['JP', 'JPN', 'Japan']);
      return { ok: true, json: async () => ({ status: 'OK', access: 'preview', records: [{ id: 'a' }] }) };
    }), /GOVERNED_COUNTRY_EVIDENCE_UNAVAILABLE/);
});

test('technical research questions request the canonical technical archive via ranked ASK', async () => {
  const results = await retrieveGovernedEvidence('https://example.supabase.co', 'Mojaloop release', {
    fetchImpl: async url => {
      const params = new URL(url).searchParams;
      assert.equal(params.get('match'), 'ranked');
      assert.equal(params.get('collection'), 'technical');
      return { ok: true, json: async () => ({ status: 'OK', access: 'preview', match: 'ranked', records: [{ id: 'release' }] }) };
    }
  });
  assert.deepEqual(results, [{ id: 'release' }]);
});

test('BIS policy-rate questions read the statistical collection with explicit country matching', async () => {
  const records = await retrieveGovernedEvidence('https://example.supabase.co',
    'Bank for International Settlements central bank policy rates Japan', {
      fetchImpl: async url => {
        const params = new URL(url).searchParams;
        assert.equal(params.get('collection'), 'statistics');
        assert.equal(params.get('category'), 'Monetary policy');
        assert.deepEqual(params.getAll('geo'), ['JP']);
        assert.deepEqual(params.getAll('term'), ['policy']);
        return { ok: true, json: async () => ({ status: 'OK', access: 'full',
          match: 'ranked', collection: 'statistics', records: [{ id: 'bis-jp' }] }) };
      }
    });
  assert.deepEqual(records, [{ id: 'bis-jp' }]);
});

test('statistical ASK limits the preview before matching jurisdiction and keeps the relay separate', async () => {
  const { createPublicIntelligenceHandler } = await import('../../supabase/functions/gpir-public-intelligence/handler.mjs');
  const source = { source_id: 'BIS-GLOBAL-001', source_name: 'Bank for International Settlements',
    source_status: 'GREEN', official_url: 'https://data.bis.org/' };
  const rows = Array.from({ length: 10 }, (_, index) => {
    const country = index === 0 ? 'JP' : 'US';
    const date = `2026-11-${index + 10}`;
    return { id: date, source_id: source.source_id, raw_title: 'Central bank policy rates',
      ingestion_status: 'PROCESSED', metadata: { provider: 'BIS', data_class: 'STATISTICAL_REFERENCE',
        observation_date: date, observation_period: date, value: 1, country_code: country,
        topic: 'Monetary policy', publication_eligible: false, alert_eligible: false,
        source_url: 'https://stats.bis.org/example' } };
  });
  const handler = createPublicIntelligenceHandler({ env: {}, now: () => Date.parse('2026-11-20T00:00:00Z'),
    entitlement: async ({ accessToken }) => ({ decision: accessToken === 'allowed' ? 'ALLOW' : 'DENY' }),
    loadRows: async () => ({ sources: [source], statisticalObservations: rows }) });
  const url = 'https://example.test/?view=ask&match=ranked&collection=statistics&geo=JP';
  const preview = await (await handler(new Request(url))).json();
  const full = await (await handler(new Request(url, { headers: { authorization: 'Bearer allowed' } }))).json();
  assert.equal(preview.total, 0);
  assert.equal(full.total, 1);
  assert.equal(full.records[0].tickerEligible, false);
  const relay = await (await handler(new Request('https://example.test/?view=relay'))).json();
  assert.equal(relay.total, 0);
});

test('revoked Hyperswitch requests are not auto-promoted to technical intelligence', async () => {
  await retrieveGovernedEvidence('https://example.supabase.co', 'Hyperswitch release', {
    fetchImpl: async url => {
      assert.equal(new URL(url).searchParams.get('collection'), null);
      return { ok: true, json: async () => ({ status: 'OK', access: 'preview', match: 'ranked', records: [] }) };
    }
  });
});

test('builds bounded context-aware queries for governed ASK retrieval', () => {
  assert.equal(contextualAskQuery('What changed?', { topic: 'FATF', country: 'Nepal' }),
    'What changed? FATF Nepal');
  assert.equal(contextualAskQuery('What is the trend?', { currencyPair: 'USD/JPY', period: '1M' }),
    'What is the trend? USD/JPY 1M');
  assert.throws(() => contextualAskQuery(''), /ASK_QUESTION_REQUIRED/);
});

test('returns cited evidence summaries without inventing regulatory conclusions', () => {
  const result = summarizeGovernedAsk('Latest changes?', [
    { id: 'a', title: 'Official update', source_url: 'https://example.org/a' },
    { id: 'a', title: 'Duplicate' },
    { id: 'b', title: 'Additional notice', canonical_url: 'https://example.org/b' },
    { id: 'c', title: 'Unapproved draft', canonical_url: 'https://example.org/c', publication_status: 'draft' }
  ], { topic: 'FATF', country: 'Nepal' });
  assert.equal(result.status, 'EVIDENCE_FOUND');
  assert.equal(result.citations.length, 2);
  assert.equal(result.citations[1].url, 'https://example.org/b');
  assert.match(result.answer, /approved intelligence reference/);
  assert.doesNotMatch(result.answer, /Nepal is sanctioned/);
  const empty = summarizeGovernedAsk('What changed?', [], { country: 'Nepal' });
  assert.equal(empty.status, 'NO_APPROVED_EVIDENCE');
  assert.deepEqual(empty.citations, []);
});

test('Smart Intelligence uses the shared ASK core in the existing in-page panel', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../../assets/js/smart-intelligence.mjs', import.meta.url), 'utf8');
  assert.match(source, /contextualAskQuery\(query, activeContext\)/);
  assert.match(source, /summarizeGovernedAsk\(query, intelligence \|\| \[\], activeContext\)/);
  assert.match(source, /askResults\.append\(answerHeading, answerText\)/);
  assert.match(source, /askPanel\.id='gpir-ask-panel'/);
  assert.match(source, /if\(request!==askRequest\)return/);
});

test('ASK preview applies a fixed 10% cap before search; entitled readers can retrieve the full set', async () => {
  const { createPublicIntelligenceHandler } = await import('../../supabase/functions/gpir-public-intelligence/handler.mjs');
  const handler = createPublicIntelligenceHandler({
    env: {},
    now: () => Date.parse('2026-11-23T00:00:00Z'),
    entitlement: async ({accessToken}) => ({decision: accessToken === 'allowed' ? 'ALLOW' : 'DENY'}),
    loadRows: async () => ({
      sources: [{source_id:'bank',source_name:'Bank',source_status:'GREEN',official_url:'https://bank.example',country:'Japan'}],
      topics: [{id:'topic-19',announcement_id:'19',geography:'Japan'}],
      announcements: Array.from({length: 20}, (_, i) => ({
        id:String(i).padStart(2,'0'),source_id:'bank',publication_status:'approved',
        title: 'Verified payment announcement ' + (i === 19 ? 'Bounded private example' : i),
        summary_narration:'Official evidence for verified payment changes, including the scope and timing.',
        canonical_url:'https://bank.example/actions/'+i,
        ticker_eligible: i === 0,
        published_at: i === 0 ? '2026-11-22T21:00:00Z' : '2026-11-20T08:00:00Z'
      }))
    })
  });
  const request = (query='', token) => handler(new Request('https://example.test?view=ask&limit=25'+query, {
    headers: token ? {authorization: 'Bearer '+token} : {}
  }));
  const preview = await request();
  assert.match(preview.headers.get('cache-control'), /no-store/);
  const previewData = await preview.json();
  assert.equal(previewData.total, 2);
  assert.deepEqual(previewData.records.map(record => record.displayLifecycleStatus), ['LIVE', 'ARCHIVED']);
  assert.equal((await (await request('&q=Bounded%20private')).json()).total, 0);
  assert.equal((await (await request('&q=Bounded%20private', 'allowed')).json()).total, 1);
  assert.equal((await (await request('&match=ranked&term=bounded')).json()).total, 0);
  assert.equal((await (await request('&match=ranked&geo=Japan')).json()).total, 0);
  const scoped = await (await request('&match=ranked&geo=Japan', 'allowed')).json();
  assert.equal(scoped.match, 'ranked');
  assert.deepEqual(scoped.records.map(record => record.id), ['19']);
  assert.equal((await request('&match=ranked&term=%3Cwrong%3E')).status, 400);
  assert.equal((await request('&topicContext=19')).status, 400);
});

test('historical evidence load coalesces across queries while access and expiry are reevaluated', async () => {
  const { createPublicIntelligenceHandler } = await import('../../supabase/functions/gpir-public-intelligence/handler.mjs');
  const cutoff = Date.parse('2026-11-28T12:00:00Z');
  let time = cutoff - 1000;
  let announcementLoads = 0;
  let fail = false;
  const handler = createPublicIntelligenceHandler({
    env: { SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'fixture' },
    now: () => time,
    entitlement: async ({ accessToken }) => ({ decision: accessToken === 'allowed' ? 'ALLOW' : 'DENY' }),
    fetchImpl: async url => {
      const path = new URL(url).pathname;
      if (path.endsWith('/source_registry')) {
        return Response.json([{ source_id: 'bank', source_name: 'Bank',
          source_status: 'GREEN', official_url: 'https://bank.example' }]);
      }
      if (!path.endsWith('/global_announcements')) return Response.json([]);
      announcementLoads += 1;
      if (fail) return Response.json({}, { status: 503 });
      return Response.json(Array.from({ length: 10 }, (_, index) => ({
        id: String(index), source_id: 'bank', title: 'Verified payments notice ' + index,
        summary_narration: 'Official payment oversight documentation and evidence from the authority.',
        canonical_url: 'https://bank.example/notices/' + index, published_at: '2026-11-28T00:00:00Z',
        publication_status: 'approved', ticker_eligible: true
      })));
    }
  });
  const ask = token => handler(new Request('https://example.test?view=ask&match=ranked&term=payments', {
    headers: token ? { authorization: 'Bearer ' + token } : {}
  }));
  const [preview, full] = await Promise.all([ask(), ask('allowed')]);
  assert.equal(announcementLoads, 1);
  assert.equal((await preview.json()).total, 1);
  assert.equal((await full.json()).total, 10);
  time = cutoff + 1;
  assert.equal((await (await ask()).json()).records[0].displayLifecycleStatus, 'ARCHIVED');
  assert.equal(announcementLoads, 1);
  time += 30_000;
  fail = true;
  assert.equal((await ask()).status, 503);
  fail = false;
  assert.equal((await ask()).status, 200);
  assert.equal(announcementLoads, 3);
});

// M44 document retrieval acceptance uses the existing G1 targeted workflow.
import "../m44-research-document-ask.test.mjs";

import "../m44-document-evidence.test.mjs";
