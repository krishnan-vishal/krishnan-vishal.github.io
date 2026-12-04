import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createProtectedPublicationHandler, approvedEditorialSources, protectedReaderSources, normalizedPayload, editorialSummaryQualityHold } from '../../supabase/functions/gpir-protected-publication/handler.mjs';
import { hydrateProtectedPublication, requestProtectedPublication, requestProtectedMedia } from '../../assets/js/gpir-protected-publication.mjs';

test('publication source cards render uniform article-level citations rather than implied dashboard sources', async()=>{
 const { publishedDashboardSources }=await import('../../assets/js/gpir-protected-publication.mjs')
 const references=[
  {name:'European Central Bank', title:'SEPA payments assessment',url:'https://www.ecb.europa.eu/example'},
  {name:'Central Bank of the UAE',title:'UAE remittance overview',url:'https://www.centralbank.ae/example'},
  {name:'Older publication',url:'https://example.org/older'},
 ]
 const sources=publishedDashboardSources({hasProtectedDashboard:true,researchSources:references})
 assert.equal(sources.length,2,'unknown-title sources cannot appear as article citations')
 assert.equal(sources[0].name,'SEPA payments assessment')
 assert.equal(sources[0].context,'Publisher: European Central Bank')
 assert.equal(sources[1].name,'UAE remittance overview')
 assert.equal(sources[1].context,'Publisher: Central Bank of the UAE')
 const js=fs.readFileSync(new URL('../../assets/js/gpir-protected-publication.mjs',import.meta.url),'utf8')
 const css=fs.readFileSync(new URL('../../assets/css/contentful-publication.css',import.meta.url),'utf8')
 assert.ok(js.includes("heading.textContent = verifiedSources.length ? 'Editorial research citations'"))
 assert.ok(js.includes('Institutional background links, where present'))
 assert.match(css,/\.gpir-publication \.gpir-publication-source-strip \.gpir-source-chips\s*\{\s*display: grid;/)
 assert.match(css,/\.gpir-publication \.gpir-publication-source-strip \.gpir-source-chip--research,\s*\.gpir-publication \.gpir-publication-source-strip \.gpir-source-chip--research-context\s*\{\s*display: flex;\s*flex-direction: column;/)
})
test('protected sources retain only authored publication-specific article titles',()=>{
 const record={m44Editorial:{state:'PUBLISHED_EVIDENCED',
  claimEvidence:[{evidenceIds:['SRC:OFFICIAL:0123456789']}],
  sourceReferences:[{id:'SRC:OFFICIAL:0123456789',
   url:'https://www.bis.org/example',sourceSha256:'a'.repeat(64),
   publisher:'Official publisher',title:'Specific UAE remittance policy'}]}}
 const approved=approvedEditorialSources(record)
 assert.equal(approved[0].title,'Specific UAE remittance policy')
 const projected=protectedReaderSources(approved.map(ref=>({...ref,sourceSha256:'a'.repeat(64)})))
 assert.equal(projected[0].title,'Specific UAE remittance policy')
})
test('legacy protected shells initialize the shared reader and keep a missing session gated', async () => {
  const keys = ['GPIRReaderAuth', 'GPIR_SUPABASE_CLIENT', 'GPIR_SUPABASE_PUBLIC_CONFIG', 'GPIR_M34', 'supabase'];
  const original = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const loaded = [];
  const state = { gpirAuthState: 'denied' };
  let sessionRequests = 0;
  const document = {
    createElement: () => ({}),
    querySelector: selector => selector === '#gpir-protected-content'
      ? { dataset: state } : { dataset: { gpirEdgeEndpoint: 'https://project.supabase.co/functions/v1/gpir-protected-publication' } },
    head: { append(script) {
      loaded.push(script.src);
      if (script.src === '/assets/js/gpir-reader-auth.js') {
        globalThis.GPIRReaderAuth = { sessionReady: Promise.resolve(null) };
        globalThis.GPIR_SUPABASE_CLIENT = { auth: { async getSession() {
          sessionRequests++;
          return { data: { session: null } };
        } } };
      }
      script.onload();
    } }
  };
  try {
    for (const key of keys) delete globalThis[key];
    assert.equal(await hydrateProtectedPublication({ document }), false);
    assert.equal(state.gpirAuthState, 'denied');
    assert.equal(sessionRequests, 1);
    assert.deepEqual(loaded, ['/assets/js/gpir-supabase-public-config.js',
      'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.1/dist/umd/supabase.min.js',
      '/scripts/m34/supabase-browser-client.js', '/assets/js/gpir-reader-auth.js']);
  } finally {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
import { resolveSubscriberAccess } from '../../supabase/functions/_shared/gpir-reader-entitlement.mjs';

const require = createRequire(import.meta.url);
const { adaptPublication } = require('../../scripts/m35/contentful-publication-adapter');
const { renderPublicationPage } = require('../../scripts/m35/contentful-publication-renderer');
const { buildPublicationSite } = require('../../scripts/m35/render-contentful-publications');

const publicationId = 'VK-GPIR-P-000000000001-8';
const supabaseRecordId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const env = Object.freeze({
  SUPABASE_URL: 'https://qlnvhfapctcpzqyuhhth.supabase.co',
  GPIR_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  GPIR_SUPABASE_SECRET_KEY: 'fixture-service-role-jwt',
  CONTENTFUL_SPACE_ID: 'space-fixture',
  CONTENTFUL_ENVIRONMENT: 'master',
  CONTENTFUL_DELIVERY_TOKEN: 'contentful-server-secret'
});

function contentfulEntry(overrides = {}) {
  return { sys: { id: 'entry-1', contentType: { sys: { id: 'gpirPublication' } } }, fields: {
    gpirPublicationId: publicationId, supabaseRecordId,
    publicationTitle: 'Protected publication', publicationType: 'Research Chapter',
    executiveSummary: 'Protected summary',
    editorialBody: { nodeType: 'document', content: [{ nodeType: 'paragraph', content: [
      { nodeType: 'text', value: 'Protected body fixture.', marks: [] }
    ] }] }, sourceValidationSummary: 'Governed provenance.', ...overrides
  } };
}

function fetchPlan(options = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('/auth/v1/user')) {
      if (options.authThrow) throw new Error('auth unavailable');
      return new Response(options.authBody === undefined ? JSON.stringify({ id: userId }) : options.authBody,
        { status: options.authStatus ?? 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('/rpc/resolve_publication_entitlement')) {
      if (options.rpcThrow) throw new Error('rpc unavailable');
      const body = options.rpcBody === undefined ? [{ decision: options.decision || 'ALLOW' }] : options.rpcBody;
      return new Response(typeof body === 'string' ? body : JSON.stringify(body),
        { status: options.rpcStatus ?? 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('/gpir_publication_access_policies?')) {
      return Response.json(options.policies || [{ supabase_record_id: supabaseRecordId,
        publication_id: publicationId, access_class: 'ENTITLED', status: 'ACTIVE', review_state: 'EVIDENCED' }]);
    }
    if (String(url).includes('/gpir_paypal_subscriptions?')) {
      return Response.json(options.subscriptions || []);
    }
    if (String(url).includes('cdn.contentful.com')) {
      if (options.contentfulThrow) throw new Error('content unavailable');
      const body = options.contentfulBody || { items: options.items || [contentfulEntry()] };
      return new Response(JSON.stringify(body), { status: options.contentfulStatus ?? 200,
        headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  return { fetchImpl, calls };
}

function edgeRequest({ token = 'fixture.session.token', origin = 'https://fintechoisis.com',
  body = { publicationId, supabaseRecordId }, method = 'POST' } = {}) {
  const headers = { origin, 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request('https://project.supabase.co/functions/v1/gpir-protected-publication', {
    method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined
  });
}

async function invoke(options = {}, requestOptions = {}) {
  const plan = fetchPlan(options);
  const handler = createProtectedPublicationHandler({ env, fetchImpl: plan.fetchImpl });
  const response = await handler(edgeRequest(requestOptions));
  const text = await response.text();
  return { response, body: text ? JSON.parse(text) : null, calls: plan.calls };
}

test('01 missing bearer returns no protected body', async () => {
  const result = await invoke({}, { token: null });
  assert.equal(result.response.status, 401); assert.equal(result.calls.length, 0);
});
test('02 malformed token returns no protected body', async () => {
  const result = await invoke({ authStatus: 401 }, { token: 'malformed' });
  assert.equal(result.body.status, 'DENY'); assert.equal(result.calls.length, 1);
});
test('03 expired token returns no protected body', async () => {
  const result = await invoke({ authStatus: 401 }, { token: 'expired.token.value' });
  assert.equal(result.response.status, 401); assert.equal(result.calls.length, 1);
});
test('04 unauthorized authenticated user returns no protected body', async () => {
  const result = await invoke({ decision: 'DENY' });
  assert.equal(result.response.status, 403); assert.equal(result.calls.length, 4);
});
test('Subscriber fallback reuses one server-verified Auth identity and preserves deny', async () => {
  const denied = await invoke({decision:'DENY'});
  assert.equal(denied.body.status,'DENY');
  assert.equal(denied.calls.filter(call => String(call.url).includes('/auth/v1/user')).length,1);
  const entitled = await invoke({ decision:'DENY', authBody:JSON.stringify({
    id:userId, email_confirmed_at:'2026-01-01T00:00:00Z'
  }), subscriptions:[{status:'ACTIVE',effective_from:'2026-01-01T00:00:00Z',effective_until:null}] });
  assert.equal(entitled.response.status,200);
  assert.equal(entitled.calls.filter(call => String(call.url).includes('/auth/v1/user')).length,1);
});

test('OWNER_REVIEW chapters distinguish publication release gate from account entitlement', async () => {
  const pending = await invoke({
    decision: 'DENY', policies: [{
      supabase_record_id: supabaseRecordId, publication_id: publicationId,
      access_class: 'ENTITLED', status: 'ACTIVE', review_state: 'OWNER_REVIEW'
    }],
    authBody: JSON.stringify({ id: userId, confirmed_at: '2026-11-30T00:00:00Z',
      app_metadata: { gpir_admin_reader: true } })
  });
  assert.equal(pending.response.status, 403);
  assert.equal(pending.body.status, 'DENY');
  assert.equal(pending.body.reason, 'PUBLICATION_REVIEW_PENDING');
  assert.equal(pending.body.publication, undefined);
  assert.equal(pending.calls.some(call => String(call.url).includes('cdn.contentful.com')), false);
  const evidenced = await invoke({
    decision: 'DENY', authBody: JSON.stringify({ id: userId, confirmed_at: '2026-11-30T00:00:00Z',
      app_metadata: { gpir_admin_reader: true } })
  });
  assert.equal(evidenced.response.status, 200);
  assert.equal(evidenced.body.status, 'ALLOW');
});

test('05 entitled authenticated user receives minimum protected payload', async () => {
  const result = await invoke();
  assert.equal(result.body.status, 'ALLOW'); assert.equal(result.body.publication.identity, publicationId);
  assert.equal(result.calls.length, 3); assert.equal(result.body.publication.body.content[0].content[0].value, 'Protected body fixture.');
  assert.equal(result.body.publication.entryId, undefined);
});

test('05a active subscriber and authorized admin retain complete protected access when the legacy profile RPC denies', async () => {
  const subscriber = await invoke({ decision: 'DENY', authBody: JSON.stringify({ id: userId, email_confirmed_at: '2026-01-01T00:00:00Z' }),
    subscriptions: [{ status: 'ACTIVE', effective_from: '2026-01-01T00:00:00Z', effective_until: null }] });
  assert.equal(subscriber.response.status, 200);
  assert.equal(subscriber.body.publication.body.content[0].content[0].value, 'Protected body fixture.');
  const admin = await invoke({ decision: 'DENY', authBody: JSON.stringify({ id: userId, email_confirmed_at: '2026-01-01T00:00:00Z',
    app_metadata: { gpir_admin_reader: true } }) });
  assert.equal(admin.response.status, 200);
  assert.equal(admin.body.publication.body.content[0].content[0].value, 'Protected body fixture.');
});

test('05b controlled owner preview may use the Contentful Preview API host', async () => {
  let contentfulUrl = null;
  const handler = createProtectedPublicationHandler({ env: {
    ...env, CONTENTFUL_HOST: 'preview.contentful.com'
  }, fetchImpl: async (url, options) => {
    if (String(url).includes('/auth/v1/user')) return new Response(JSON.stringify({ id: userId }));
    if (String(url).includes('/rpc/resolve_publication_entitlement'))
      return new Response(JSON.stringify([{ decision: 'ALLOW' }]));
    contentfulUrl = String(url);
    return new Response(JSON.stringify({ items: [contentfulEntry()] }));
  } });
  const response = await handler(edgeRequest());
  assert.equal(response.status, 200);
  assert.match(contentfulUrl, /^https:\/\/preview\.contentful\.com\//);
});

test('05c arbitrary Contentful hosts fail closed', async () => {
  const handler = createProtectedPublicationHandler({ env: {
    ...env, CONTENTFUL_HOST: 'attacker.example'
  }, fetchImpl: async () => { throw new Error('provider should not be called'); } });
  const response = await handler(edgeRequest());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).reason, 'PROVIDER_CONFIGURATION_ERROR');
});
test('06 entitlement RPC error returns no protected body', async () => {
  const result = await invoke({ rpcStatus: 500 });
  assert.equal(result.body.status, 'ERROR'); assert.equal(result.calls.length, 2);
});
test('07 malformed entitlement decision returns no protected body', async () => {
  const result = await invoke({ rpcBody: [{ decision: 'MAYBE' }] });
  assert.equal(result.body.status, 'DENY'); assert.equal(result.calls.length, 2);
});
test('08 unknown publication returns no protected body', async () => {
  const result = await invoke({ items: [] });
  assert.equal(result.body.reason, 'UNKNOWN_PUBLICATION');
});
test('09 publicationId mismatch returns no protected body', async () => {
  const result = await invoke({ items: [contentfulEntry({ gpirPublicationId: 'VK-GPIR-P-000000000002-6' })] });
  assert.equal(result.body.reason, 'CONTENT_IDENTITY_MISMATCH');
});
test('10 supabaseRecordId mismatch returns no protected body', async () => {
  const result = await invoke({ items: [contentfulEntry({ supabaseRecordId: '33333333-3333-4333-8333-333333333333' })] });
  assert.equal(result.body.reason, 'CONTENT_IDENTITY_MISMATCH');
});
test('11 Contentful zero result returns no protected body', async () => {
  const result = await invoke({ contentfulBody: { items: [] } });
  assert.equal(result.body.status, 'DENY');
});
test('12 Contentful duplicate result returns no protected body', async () => {
  const result = await invoke({ items: [contentfulEntry(), contentfulEntry()] });
  assert.equal(result.body.reason, 'DUPLICATE_PUBLICATION');
});
test('13 Contentful identity mismatch cannot leak body', async () => {
  const result = await invoke({ items: [contentfulEntry({ supabaseRecordId: '33333333-3333-4333-8333-333333333333' })] });
  assert.doesNotMatch(JSON.stringify(result.body), /Protected body fixture/);
});
test('14 Contentful API failure returns no protected body', async () => {
  const result = await invoke({ contentfulStatus: 500 });
  assert.equal(result.body.status, 'ERROR'); assert.doesNotMatch(JSON.stringify(result.body), /Protected body fixture/);
});

function staticRecord(index = 1) {
  const digits = String(index).padStart(12, '0');
  return { entryId: `entry-${index}`, fields: {
    gpirPublicationId: `VK-GPIR-P-${digits}-0`, editionLineageId: `VK-GPIR-L-${digits}-0`,
    supabaseRecordId: `00000000-0000-4000-8000-${digits}`,
    publicationTitle: `Publication ${index}`, publicationType: index % 2 ? 'Country Intelligence' : 'Research Chapter',
    canonicalUrlCandidate: `/publication-${index}/`, executiveSummary: `Summary ${index}`,
    editorialBody: { nodeType: 'document', content: [{ nodeType: 'paragraph', content: [
      { nodeType: 'text', value: `PROTECTED-${index}`, marks: [] }] }] }, sourceValidationSummary: `Provenance ${index}`
  } };
}

test('15 browser cannot retrieve protected content directly from static artifact', () => {
  assert.doesNotMatch(renderPublicationPage(adaptPublication(staticRecord())), /PROTECTED-1/);
});
test('16 routes.json contains no protected body', () => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gpir-edge-routes-'));
  try {
    buildPublicationSite({ source: { contentType: 'gpirPublication' }, records: [staticRecord()] },
      { output, expected: 1, controlledValidation: false });
    assert.doesNotMatch(fs.readFileSync(path.join(output, 'routes.json'), 'utf8'), /PROTECTED-1/);
  } finally { fs.rmSync(output, { recursive: true, force: true }); }
});
test('17 static HTML contains no protected body', () => {
  assert.doesNotMatch(renderPublicationPage(adaptPublication(staticRecord())), /PROTECTED-1/);
});
test('18 JavaScript-disabled static request contains no protected body', () => {
  const html = renderPublicationPage(adaptPublication(staticRecord()));
  assert.match(html, /gpir-protected-content/); assert.doesNotMatch(html, /PROTECTED-1/);
  assert.match(html, /data-gpir-edge-endpoint="https:\/\/qlnvhfapctcpzqyuhhth\.supabase\.co\/functions\/v1\/gpir-protected-publication"/);
});
test('19 renderer cannot bypass authorization with a manufactured ALLOW', () => {
  const publication = adaptPublication(staticRecord());
  const html = renderPublicationPage(publication, { authorization: { authority: 'supabase', decision: 'ALLOW',
    publicationId: publication.identity, supabaseRecordId: publication.supabaseRecordId } });
  assert.doesNotMatch(html, /PROTECTED-1/);
});
test('regional reader presentation hides internal audit provenance and retains entitlement gate', async () => {
  const { readerDescription, isInternalAuditProvenance } = require('../../scripts/m35/contentful-publication-renderer');
  const { readerText, internalAuditSummary } = await import('../../assets/js/gpir-protected-publication.mjs');
  assert.equal(readerDescription('GCC &amp;mdash; rest of region'), 'GCC — rest of region');
  assert.equal(readerText('GCC &amp;mdash; rest of region'), 'GCC — rest of region');
  assert.equal(isInternalAuditProvenance('SHA-256: 123; Validation: WARN'), true);
  assert.equal(internalAuditSummary('Source: pages/regions/middle-east.html'), true);
  const entry = staticRecord();
  entry.fields.sourceValidationSummary = 'Source: pages/regions/middle-east.html; SHA-256: 123; Validation: WARN; Warnings: IDENTITY_DERIVED';
  entry.fields.executiveSummary = 'Bahrain &amp;mdash; coming soon';
  const html = renderPublicationPage(adaptPublication(entry));
  assert.doesNotMatch(html,/SHA-256: 123|Source: pages\/regions\/middle-east.html/);
  assert.match(html,/data-gpir-entitlement="gpir-publication"/);
  assert.match(html,/gpir-protected-content/);
  assert.doesNotMatch(html,/PROTECTED-1/);
});
test('20 protected response is private and no-store', async () => {
  const result = await invoke();
  assert.match(result.response.headers.get('cache-control'), /private/);
  assert.match(result.response.headers.get('cache-control'), /no-store/);
});
test('21 server-held Contentful secret is absent from frontend artifact', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'assets/js/gpir-protected-publication.mjs'), 'utf8');
  assert.doesNotMatch(source, /contentful-server-secret|CONTENTFUL_DELIVERY_TOKEN/);
});
test('22 service-role secret is absent from frontend artifact', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'assets/js/gpir-protected-publication.mjs'), 'utf8');
  assert.doesNotMatch(source, /service[_-]?role|sb_secret_/i);
});
test('23 raw session token is absent from rendered output', async () => {
  const supabase = { auth: { async getSession() { return { data: { session: {
    user: { id: userId }, expires_at: 2000000000, access_token: 'raw-session-secret' } } }; } } };
  const publication = await requestProtectedPublication({ supabase,
    endpoint: 'https://project.supabase.co/functions/v1/gpir-protected-publication', publicationId,
    supabaseRecordId, nowSeconds: 1000000000, fetchImpl: async () => new Response(JSON.stringify({
      status: 'ALLOW', publication: { identity: publicationId, supabaseRecordId, body: null }
    }), { status: 200 }) });
  assert.doesNotMatch(JSON.stringify(publication), /raw-session-secret/);
});
test('24 invalid origin gains no protected access', async () => {
  const result = await invoke({}, { origin: 'https://attacker.example' });
  assert.equal(result.response.status, 403); assert.equal(result.calls.length, 0);
  assert.equal(result.response.headers.get('access-control-allow-origin'), null);
});
test('25 all 32 governed shells remain unique and contain zero protected static bodies', () => {
  const publications = Array.from({ length: 32 }, (_, index) => adaptPublication(staticRecord(index + 1)));
  assert.equal(new Set(publications.map(item => item.route)).size, 32);
  assert.equal(new Set(publications.map(item => `${item.identity}|${item.supabaseRecordId}`)).size, 32);
  for (const publication of publications)
    assert.doesNotMatch(renderPublicationPage(publication), /PROTECTED-[0-9]+/);
});
test('26 production-origin preflight is bounded and contains no response body', async () => {
  const result = await invoke({}, { token: null, method: 'OPTIONS' });
  assert.equal(result.response.status, 204);
  assert.equal(result.response.headers.get('access-control-allow-origin'), 'https://fintechoisis.com');
  assert.equal(result.calls.length, 0);
});

test('Payload primary content is fetched only after the existing Supabase entitlement ALLOW', async () => {
  const selected = { ...env, GPIR_EDITORIAL_SOURCE: 'payload', PAYLOAD_PUBLIC_SERVER_URL: 'https://cms.example', PAYLOAD_RELEASE_API_KEY: 'fixture-api-key' };
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes('/auth/v1/user')) return Response.json({ id: userId });
    if (url.includes('resolve_publication_entitlement')) return Response.json([{ decision: 'ALLOW' }]);
    assert.equal(url, 'https://cms.example/api/release/editorial-entries');
    assert.equal(init.headers.authorization, 'users API-Key fixture-api-key');
    assert.equal(init.redirect, 'error');
    return Response.json({ items: [contentfulEntry()] });
  };
  const result = await createProtectedPublicationHandler({ env: selected, fetchImpl })(edgeRequest());
  assert.equal(result.status, 200);
  assert.equal(calls.length, 3);
  assert.equal(result.headers.get('x-gpir-editorial-source'), 'payload');
  assert.ok(!calls.some(call => call.url.includes('contentful.com')));
  const deniedFetch = async (url) => {
    assert.ok(!url.includes('cms.example'));
    return url.includes('/auth/v1/user') ? Response.json({ id: userId }) : Response.json([{ decision: 'DENY' }]);
  };
  assert.equal((await createProtectedPublicationHandler({ env: selected, fetchImpl: deniedFetch })(edgeRequest())).status, 403);
});

test('server admin confirmation accepts confirmed_at in both protected and reader authorization paths', async () => {
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(String(url));
    if (String(url).includes('/auth/v1/user'))
      return Response.json({ id: userId, confirmed_at: '2026-11-28T00:00:00Z',
        app_metadata: { gpir_admin_reader: true } });
    throw Error('confirmed admin must not need a paid subscription lookup');
  };
  const result = await resolveSubscriberAccess({
    fetchImpl, supabaseUrl: env.SUPABASE_URL, serviceKey: env.GPIR_SUPABASE_SECRET_KEY,
    accessToken: 'signed-session', adminReaderId: userId
  });
  assert.equal(result.decision, 'ALLOW');
  assert.equal(requested.length, 1);
});

test('unconfirmed users cannot gain admin access from metadata alone', async () => {
  const fetchImpl = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: userId, app_metadata: { gpir_admin_reader: true } })
    : Response.json([]);
  const result = await resolveSubscriberAccess({
    fetchImpl, supabaseUrl: env.SUPABASE_URL, serviceKey: env.GPIR_SUPABASE_SECRET_KEY,
    accessToken: 'signed-session', adminReaderId: userId
  });
  assert.equal(result.decision, 'DENY');
});


test('approved Payload dashboard media resolves by verified ID only after entitlement ALLOW', async () => {
  const hash = 'a'.repeat(64);
  const mediaId = '44444444-4444-4444-8444-444444444444';
  const worker = 'https://cms.example';
  const src = worker + '/api/media/file/' + hash + '.png';
  const selected = { ...env, GPIR_EDITORIAL_SOURCE: 'payload',
    PAYLOAD_PUBLIC_SERVER_URL: worker, PAYLOAD_RELEASE_API_KEY: 'fixture-api-key' };
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(String(url));
    if (url.includes('/auth/v1/user')) return Response.json({ id: userId });
    if (url.includes('resolve_publication_entitlement')) return Response.json([{ decision: 'ALLOW' }]);
    assert.equal(init.headers.authorization, 'users API-Key fixture-api-key');
    if (url === worker + '/api/release/editorial-entries') return Response.json({
      items: [{
        ...contentfulEntry({ dashboardAsset: { sys: { id: mediaId } } }),
        presentation: { researchSources: [{
          id: 'SRC:OFFICIAL:1234567890', url: 'https://centralbank.example/payments',
          name: 'Official Central Bank', sourceSha256: 'b'.repeat(64)
        }] }
      }]
    });
    assert.equal(url, worker + '/api/media/' + mediaId + '?depth=0');
    return Response.json({ id: mediaId, sourceSha256: hash, sourceUrl: src,
      sourceFilename: 'approved-dashboard.png', alt: 'Approved intelligence dashboard',
      width: 1200, height: 800 });
  };
  const result = await createProtectedPublicationHandler({ env: selected, fetchImpl })(edgeRequest());
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.publication.primaryDashboard.src, src);
  assert.equal(body.publication.primaryDashboard.sha256, hash, 'entitled reader receives verified media identity for edition-scoped source context');
  assert.equal(body.publication.primaryDashboard.width, 1200);
  // Media hydration must never replace the approved citation projection.
  assert.equal(body.publication.researchSources.length, 1);
  assert.equal(body.publication.researchSources[0].name, 'Official Central Bank');
  assert.equal(body.publication.researchSources[0].url, 'https://centralbank.example/payments');
  assert.equal(calls.length, 4);
  const denied = await createProtectedPublicationHandler({ env: selected,
    fetchImpl: async url => {
      assert.ok(!String(url).includes('/api/media/'), 'no media before entitlement ALLOW');
      return String(url).includes('/auth/v1/user') ? Response.json({ id: userId }) :
        Response.json([{ decision: 'DENY' }]);
    } })(edgeRequest());
  assert.equal(denied.status, 403);
  const bcpSrc = '//images.ctfassets.net/zym0dk277ju5/1QWh5s8fkW18vLB5m2ZgyR/ad902f4cd0d04323a635c7d8235b0fed/approved.jpeg';
  const bcp = await createProtectedPublicationHandler({ env: selected, fetchImpl: async url => {
    if (url.includes('/auth/v1/user')) return Response.json({ id: userId });
    if (url.includes('resolve_publication_entitlement')) return Response.json([{ decision: 'ALLOW' }]);
    if (url.includes('/api/release/editorial-entries')) return Response.json({
      items: [contentfulEntry({ dashboardAsset: { sys: { id: mediaId } } })]
    });
    return Response.json({ id: mediaId, sourceSha256: hash, sourceUrl: bcpSrc, alt: 'Bespoke approved dashboard' });
  } })(edgeRequest());
  // Two previously approved publications use a Contentful asset identity,
  // not the Payload UUID, so their metadata requires an exact indexed lookup.
  const contentfulId = '1QWh5s8fkW18vLB5m2ZgyR';
  const indexed = await createProtectedPublicationHandler({ env: selected, fetchImpl: async url => {
    if (url.includes('/auth/v1/user')) return Response.json({ id: userId });
    if (url.includes('resolve_publication_entitlement')) return Response.json([{ decision: 'ALLOW' }]);
    if (url.includes('/api/release/editorial-entries')) return Response.json({
      items: [contentfulEntry({ dashboardAsset: { sys: { id: contentfulId } } })]
    });
    assert.ok(url.includes('/api/media?'), 'use existing indexed Payload media lookup');
    assert.ok(url.includes('contentfulAssetId'), 'search exact original media identity');
    return Response.json({ docs: [{ id: mediaId, contentfulAssetId: contentfulId,
      sourceSha256: hash, sourceUrl: bcpSrc, alt: 'Approved BCP image' }] });
  } })(edgeRequest());
  assert.equal(indexed.status, 200);
  assert.equal((await indexed.json()).publication.primaryDashboard.src, 'https:' + bcpSrc);
  assert.equal(bcp.status, 200);
  assert.equal((await bcp.json()).publication.primaryDashboard.src, 'https:' + bcpSrc);
  for (const badSrc of ['https://drive.google.com/file/d/secret',
    worker + '/api/media/file/' + 'b'.repeat(64) + '.png']) {
    const bad = await createProtectedPublicationHandler({ env: selected, fetchImpl: async url => {
      if (url.includes('/auth/v1/user')) return Response.json({ id: userId });
      if (url.includes('resolve_publication_entitlement')) return Response.json([{ decision: 'ALLOW' }]);
      if (url.includes('/api/release/editorial-entries')) return Response.json({
        items: [contentfulEntry({ dashboardAsset: { sys: { id: mediaId } } })]
      });
      return Response.json({ id: mediaId, sourceSha256: hash, sourceUrl: badSrc, alt: 'Dashboard' });
    } })(edgeRequest());
    assert.equal(bad.status, 503);
    assert.equal((await bad.json()).reason, 'MEDIA_INTEGRITY_ERROR');
  }
});

test('authorized image bytes stream only after full GPIR policy and content identity checks', async () => {
  const bytes = new TextEncoder().encode('approved-test-image-bytes');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(value => value.toString(16).padStart(2, '0')).join('');
  const mediaId = '44444444-4444-4444-8444-444444444444';
  const worker = 'https://cms.example';
  const url = worker + '/api/media/file/' + hash + '.png';
  const selected = { ...env, GPIR_EDITORIAL_SOURCE: 'payload',
    PAYLOAD_PUBLIC_SERVER_URL: worker, PAYLOAD_RELEASE_API_KEY: 'fixture-api-key' };
  const requests = [];
  const provider = async (target) => {
    requests.push(String(target));
    if (target.includes('/auth/v1/user')) return Response.json({ id: userId });
    if (target.includes('resolve_publication_entitlement')) return Response.json([{ decision: 'ALLOW' }]);
    if (target.includes('/api/release/editorial-entries')) return Response.json({
      items: [contentfulEntry({ dashboardAsset: { sys: { id: mediaId } } })]
    });
    if (target.includes('/api/media/' + mediaId)) return Response.json({
      id: mediaId, sourceSha256: hash, sourceUrl: url, alt: 'Approved media'
    });
    assert.equal(target, url);
    return new Response(bytes, { headers: { 'content-type': 'image/png' } });
  };
  const allowed = await createProtectedPublicationHandler({ env: selected, fetchImpl: provider })(
    edgeRequest({ body: { action: 'media', publicationId, supabaseRecordId } }));
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('content-type'), 'image/png');
  assert.equal(allowed.headers.get('cache-control').includes('no-store'), true);
  assert.deepEqual(new Uint8Array(await allowed.arrayBuffer()), bytes);
  assert.equal(requests.length, 5);
  const denied = await createProtectedPublicationHandler({ env: selected, fetchImpl: async target => {
    assert.ok(!String(target).includes('/api/media'), 'a denied session cannot request source media');
    return target.includes('/auth/v1/user') ? Response.json({ id: userId }) : Response.json([{ decision: 'DENY' }]);
  } })(edgeRequest({body: {action:'media', publicationId, supabaseRecordId}}));
  assert.equal(denied.status, 403);
  const tampered = await createProtectedPublicationHandler({ env: selected, fetchImpl: async target => {
    const result = await provider(target);
    if (target === url) return new Response('altered', {headers: {'content-type':'image/png'}});
    return result;
  } })(edgeRequest({body: {action:'media', publicationId, supabaseRecordId}}));
  assert.equal(tampered.status, 503);
  assert.equal((await tampered.json()).reason, 'MEDIA_INTEGRITY_ERROR');
});

test('browser obtains protected dashboard blob with session bearer, not public media URL', async () => {
  const session = { user: {id:userId}, expires_at: 2000000000, access_token: 'session-secret' };
  const supabase = {auth:{getSession: async () => ({data:{session},error:null})}};
  const body = new Blob([new Uint8Array([1,2,3])], {type:'image/png'});
  let received;
  const url = await requestProtectedMedia({supabase,
    endpoint:'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-protected-publication',
    publicationId, supabaseRecordId, nowSeconds: 1000000000,
    fetchImpl:async (endpoint, init) => {
      received = {endpoint,init};
      return new Response(body, {headers:{'content-type':'image/png'}});
    },
    createObjectURL: blob => blob.size === 3 ? 'blob:https://fintechoisis.com/test-guid' : null
  });
  assert.equal(url,'blob:https://fintechoisis.com/test-guid');
  assert.equal(received.init.headers.authorization,'Bearer session-secret');
  assert.deepEqual(JSON.parse(received.init.body),
    {action:'media',publicationId,supabaseRecordId});
});

test('only independently published, actually cited source references are exposed',()=>{
  const good={
    m44Editorial:{
      state:'PUBLISHED_EVIDENCED',
      claimEvidence:[{evidenceIds:['DASHBOARD','SRC:ONE:abcdef1234']}],
      sourceReferences:[
        {id:'SRC:ONE:abcdef1234',url:'https://central-bank.example/evidence',
          publisher:'Official Central Bank',sourceSha256:'a'.repeat(64)},
        {id:'SRC:NOTCITED:abcdef1234',url:'https://unrelated.example/report',
          publisher:'Unrelated',sourceSha256:'b'.repeat(64)},
        {id:'SRC:ONE:abcdef1234',url:'https://central-bank.example/evidence',
          publisher:'Duplicate',sourceSha256:'a'.repeat(64)}
      ]
    }
  };
  const sources=approvedEditorialSources(good);
  assert.equal(sources.length,1);
  assert.equal(sources[0].name,'Official Central Bank');
  assert.equal(sources[0].url,'https://central-bank.example/evidence');
  assert.deepEqual(approvedEditorialSources({
    m44Editorial:{...good.m44Editorial,state:'VALIDATED_DRAFT'}}),[]);
  assert.deepEqual(approvedEditorialSources({
    m44Editorial:{...good.m44Editorial,sourceReferences:[
      {id:'SRC:ONE:abcdef1234',url:'http://insecure.example/',sourceSha256:'a'.repeat(64)}
    ]}}),[]);
});
test('existing five country pages and immutable pilot route remain separate',()=>{
  const routes=JSON.parse(fs.readFileSync(new URL('../../routes.json',import.meta.url),'utf8')).routes;
  const expected={
    'VK-GPIR-P-000000000099-2':'/vk-gpir-stbl-c2c-2026-001/',
    'VK-GPIR-P-000000000078-6':'/stable-coin-global-chain-09-07-2026/',
    'VK-GPIR-P-000000000018-2':'/stablecoins-cbdcs-tokenized-money-digital-asset-payments-gpir-research-fintechoisis/'
  };
  for(const [id,route] of Object.entries(expected))
    assert.equal(routes.find(item=>item.identity===id)?.route,route);
  const metadata=JSON.parse(fs.readFileSync(new URL('../../assets/data/dashboard-metadata.json',import.meta.url),'utf8'));
  const pages=['uae','saudi-arabia','qatar','india','singapore'];
  for (const country of pages) {
    const record=metadata.records.find(row=>row.pagePath===`pages/countries/${country}.html`);
    assert.ok(record?.imagePath);
    assert.ok(fs.existsSync(new URL('../../'+record.pagePath,import.meta.url)));
  }
  const homepage=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
  assert.match(homepage,/href="\/vk-gpir-stbl-c2c-2026-001\/"><strong>Stablecoins/);
  assert.match(homepage,/href="\/stablecoins-cbdcs-tokenized-money-digital-asset-payments-gpir-research-fintechoisis\/"><strong>Digitalised Assets &amp; Tokenised Payments/);
});

test('native authorized reader contains only bounded M44 citations without raw provenance', () => {
  const approved = {
    sys:{id:'approved'},
    fields:{
      gpirPublicationId:publicationId, supabaseRecordId,
      publicationTitle:'Stablecoins', executiveSummary:'Evidence-based market research',
    },
    presentation:{researchSources:[
      {id:'SRC:OFFICIAL:1234567890',name:'Central Bank',
        url:'https://bank.example/research',sourceSha256:'a'.repeat(64)},
      {id:'SRC:OFFICIAL:1234567890',name:'Duplicate',
        url:'https://bank.example/research',sourceSha256:'a'.repeat(64)},
      {id:'SRC:BAD:1234567890',name:'Insecure',
        url:'http://insecure.example',sourceSha256:'b'.repeat(64)},
    ]}
  }
  const result=normalizedPayload(approved,publicationId,supabaseRecordId,null,'https://cms.example')
  assert.equal(result.summary,'Evidence-based market research')
  assert.equal(result.researchSources.length,1)
  assert.equal(result.researchSources[0].name,'Central Bank')
  assert.equal(result.provenance.sourceLineage,undefined)
  assert.deepEqual(protectedReaderSources(null),[])
  assert.deepEqual(protectedReaderSources([{id:'SRC:OFFICIAL:1234567890',
    name:'Unsafe',url:'https://localhost/source',sourceSha256:'a'.repeat(64)}]),[])
})

test('legacy unrelated BLOOM references are withheld only for affected G2G/fraud reader summaries',()=>{
 assert.equal(editorialSummaryQualityHold('VK-GPIR-P-000000000086-9',
  'The Monetary Authority of Singapore launched the BLOOM initiative.'),true)
 assert.equal(editorialSummaryQualityHold('VK-GPIR-P-000000000083-6',
  'Bank Negara Malaysia joined the BLOOM framework.'),true)
 assert.equal(editorialSummaryQualityHold('VK-GPIR-P-000000000086-9',
  'Payment fraud, account takeovers and scams require controls.'),false)
 assert.equal(editorialSummaryQualityHold('VK-GPIR-P-000000000099-2',
  'The BLOOM initiative advances stablecoin settlement.'),false)
})

test('M44 source cards show an explicit pending state and never turn dashboard footnotes into citations', async () => {
  const { renderProtectedPublication, publishedDashboardSources }=await import('../../assets/js/gpir-protected-publication.mjs')
  assert.deepEqual(publishedDashboardSources({hasProtectedDashboard:true,researchSources:[]}),[])
  const js=fs.readFileSync(new URL('../../assets/js/gpir-protected-publication.mjs',import.meta.url),'utf8')
  assert.match(js,/No independently verified article-level citations are currently available/)
  assert.match(js,/Source coverage is pending, not assumed complete/)
  assert.match(js,/verifiedSources\.length/)
  assert.match(js,/slice\(0,12\)/)
  assert.equal(typeof renderProtectedPublication,'function')
})

test('reader excludes explicit generation stamps without censoring genuine AI/payments research',()=>{
  const id='VK-GPIR-P-000000000083-6'
  for(const summary of [
    'This dashboard was generated by ChatGPT.',
    'Prepared with AI for publication.',
    'AI-generated report on sovereign flows.',
    'Editorial hold: source review pending.',
    'An evidence-governed draft of this page.'
  ])assert.equal(editorialSummaryQualityHold(id,summary),true,summary)
  for(const summary of [
    'AI adoption can affect sanctions screening and payment reconciliation.',
    'BIS research discusses the use of artificial intelligence in financial services.',
    'Bilateral public financing requires audited authorisation.'
  ])assert.equal(editorialSummaryQualityHold('VK-GPIR-P-000000000099-2',summary),false,summary)
})

test('owner-selected G2G displays institutional background source cards without claiming figures are verified',async()=>{
 const {institutionalContextReferences,publishedDashboardSources}=await import('../../assets/js/gpir-protected-publication.mjs')
 const publication={identity:'VK-GPIR-P-000000000083-6',
   primaryDashboard:{sha256:'496a0fd1781063a35ccbed867a4e18cef8d4f61e0fbd4afeca515d86bfa9ec3b'},researchSources:[]}
 const refs=institutionalContextReferences(publication)
 assert.equal(refs.length,5)
 assert.ok(refs.every(x=>x.url.startsWith('https://')&&x.category==='research-context'))
 assert.deepEqual(publishedDashboardSources(publication),[],
   'institutional context must not be silently promoted into claim-verified M44 research')
 assert.deepEqual(institutionalContextReferences({...publication,identity:'VK-GPIR-P-000000000099-2'}),[])
 assert.equal(institutionalContextReferences({...publication,primaryDashboard:{sha256:'a'.repeat(64)}}).length,5)
})

test('long summary repeated in rich-text body is rendered only once, distinct body is preserved',async()=>{
 const {repeatedExecutiveBody}=await import('../../assets/js/gpir-protected-publication.mjs')
 const summary='Sovereign payment evidence requires independent sources and treasury controls. '.repeat(11).trim()
 const paragraph=(value)=>({nodeType:'paragraph',content:[{nodeType:'text',value}]})
 const publication={primaryDashboard:{sha256:'496a0fd1781063a35ccbed867a4e18cef8d4f61e0fbd4afeca515d86bfa9ec3b'},
   summary,body:{nodeType:'document',content:[
      paragraph('# Global G2G Cross-Border Money Movement'),
      paragraph(summary),
      paragraph('Research references: https://www.fsb.org/...')]}}
 assert.equal(repeatedExecutiveBody(publication),true)
 assert.equal(repeatedExecutiveBody({...publication,body:{nodeType:'document',content:[paragraph('Unique in-depth research chapter, not the summary')]} }),false)
 assert.equal(repeatedExecutiveBody({...publication,summary:'Short'}),false)
})

test('G2G approved institutional cards survive authorized media hiding without exposing image URLs',async()=>{
 const {institutionalContextReferences}=await import('../../assets/js/gpir-protected-publication.mjs');
 const imageSha='496a0fd1781063a35ccbed867a4e18cef8d4f61e0fbd4afeca515d86bfa9ec3b';
 const approved={identity:'VK-GPIR-P-000000000083-6',
   primaryDashboard:{sha256:imageSha,src:'https://cms.example/api/media/file/'+imageSha+'.jpg'}};
 assert.equal(institutionalContextReferences(approved).length,5);
 const mediaHidden={...approved,primaryDashboard:null,hasProtectedDashboard:true,
   authorizedDashboardSha256:approved.primaryDashboard.sha256};
 assert.equal(institutionalContextReferences(mediaHidden).length,5);
 assert.equal(mediaHidden.primaryDashboard,null);
 assert.equal(institutionalContextReferences({...mediaHidden,authorizedDashboardSha256:'a'.repeat(64)}).length,5);
 assert.equal(institutionalContextReferences({...mediaHidden,identity:'VK-GPIR-P-000000000099-2'}).length,0);
 const src=fs.readFileSync(new URL('../../assets/js/gpir-protected-publication.mjs',import.meta.url),'utf8');
 assert.match(src,/authorizedDashboardSha256: publication\.primaryDashboard\.sha256/);
 assert.match(src,/primaryDashboard: null/);
 assert.match(src,/hasProtectedDashboard: true/);
})

test('authorized G2G source context survives absent SHA and G2G script is versioned',async()=>{
 const {institutionalContextReferences}=await import('../../assets/js/gpir-protected-publication.mjs');
 const record={identity:'VK-GPIR-P-000000000083-6',primaryDashboard:null,hasProtectedDashboard:true};
 assert.equal(institutionalContextReferences(record).length,5);
 assert.deepEqual(institutionalContextReferences({...record,hasProtectedDashboard:false}),[]);
 assert.deepEqual(institutionalContextReferences({...record,identity:'VK-GPIR-P-000000000099-2'}),[]);
 const html=fs.readFileSync(new URL('../../global-g2g-cross-border-money-movement-fiat-only-v3-14-07-2026/index.html',import.meta.url),'utf8');
 assert.match(html,/gpir-protected-publication\.mjs\?v=m44-g2g-links-20261203/);
})
