import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { initializeReaderDashboard, readerDashboardStatus, cleanLibraryPublicationTitle, approvedLibraryPreview, attachAuthorizedPublicationRoutes, publicationRouteIndex }
  from '../../assets/js/gpir-reader-dashboard.mjs';
import { initializeMyGpirNavigation } from '../../assets/js/my-gpir-navigation.mjs';
import { publicCatalogItems, catalogDisplayTitle, catalogPreview } from '../../assets/js/gpir-publication-catalog.mjs';
import { approvedDirectMenuItems, directMenuMatches } from '../../assets/js/gpir-dashboard-direct-menu.mjs';

const authScript = await readFile(new URL(
  '../../assets/js/gpir-reader-auth.js', import.meta.url), 'utf8');

class MockElement {
  constructor(tagName = 'div') {
    this.tagName = tagName; this.dataset = {}; this.children = [];
    this.listeners = new Map(); this.textContent = ''; this.className = '';
  }
  addEventListener(name, listener) {
    const values = this.listeners.get(name) || []; values.push(listener);
    this.listeners.set(name, values);
  }
  replaceChildren(...children) { this.children = children; }
  querySelectorAll(selector) {
    if (selector !== '[data-reader-auth-action]') return [];
    return this.children.filter(child => child.dataset?.readerAuthAction);
  }
}

function loadAuth(client) {
  let sessionCalls = 0;
  const wrappedClient = { auth: { ...client.auth,
    getSession: async () => { sessionCalls += 1; return client.auth.getSession(); } } };
  const window = { GPIR_SUPABASE_CLIENT: wrappedClient,
    location: Object.assign(new URL('https://fintechoisis.com/reader/my-gpir/'), {
      reload() {} }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {}, dispatchEvent() {}, CustomEvent: class {} };
  const document = { readyState: 'loading', head: { append() {} },
    createElement: tag => new MockElement(tag), addEventListener() {}, querySelectorAll: () => [],
    querySelector: selector => selector.startsWith('link[') ? new MockElement('link') : null };
  vm.runInNewContext(authScript, { window, document, URL, URLSearchParams,
    FormData: class {} });
  return { api: window.GPIRReaderAuth, document, sessionCalls: () => sessionCalls };
}

test('initial HTML provides styled signed-out controls without identity or Supabase readiness', async () => {
  const [home, dashboard] = await Promise.all([
    readFile(new URL('../../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../../reader/my-gpir/index.html', import.meta.url), 'utf8')
  ]);
  for (const html of [home, dashboard]) {
    assert.match(html, /data-reader-auth-state="fallback"/);
    assert.match(html, /data-reader-auth-action="sign-in"[^>]*>Sign in</);
    assert.match(html, /data-reader-auth-action="create-account"[^>]*>Create account</);
    assert.doesNotMatch(html, /data-reader-auth-state="fallback"[^>]*>[\s\S]{0,500}(?:reader@example|access_token|user[_-]?id)/i);
  }
  assert.match(home, /reader-auth\.css\?v=3/);
  assert.match(home, /gpir-reader-auth\.js\?v=20261104a/);
  assert.match(dashboard, /gpir-reader-dashboard\.mjs\?v=20261107b/);
});

test('auth resolution is shared and replaces fallback controls without duplication', async () => {
  const session = { user: { id: 'private-reader-id' }, access_token: 'private-session-token' };
  const { api, document, sessionCalls } = loadAuth({ auth: {
    getSession: async () => ({ data: { session } }), signOut: async () => ({ error: null }) } });
  assert.equal(await api.sessionReady, session);
  assert.equal(sessionCalls(), 1);

  const container = new MockElement();
  const signIn = document.createElement('a'); signIn.dataset.readerAuthAction = 'sign-in';
  const create = document.createElement('a'); create.dataset.readerAuthAction = 'create-account';
  container.children = [signIn, create];
  api.renderGuestActions(container, '/reader/my-gpir/');
  assert.deepEqual(container.children, [signIn, create]);
  assert.equal(container.children.length, 2);
  api.renderAuthenticatedActions(container, { auth: { signOut: async () => ({ error: null }) } });
  assert.equal(container.children.length, 3);
  assert.deepEqual(container.children.map(child => child.textContent), ['Reader', 'My GPIR', 'Sign out']);
  assert.doesNotMatch(container.children.map(child => child.textContent).join(' '),
    /private-reader-id|private-session-token/);
});

function dashboardHarness() {
  const root = new MockElement(); root.dataset.state = 'loading';
  const status = new MockElement('p'); status.className = 'my-gpir-status';
  const refresh = new MockElement('button'); refresh.textContent = 'Refresh account';
  const protectedTargets = new Map(['profile', 'library', 'payments', 'plan']
    .map(name => [name, Object.assign(new MockElement(), { children: ['protected'] })]));
  const metrics = new Map(['library', 'payments', 'purchases', 'account']
    .map(name => [name, Object.assign(new MockElement(), { textContent: 'private' })]));
  const subscription = Object.assign(new MockElement(), { hidden: false });
  const onetime = Object.assign(new MockElement(), { hidden: false });
  const document = { querySelector(selector) {
    if (selector === '[data-reader-dashboard]') return root;
    if (selector === '[data-reader-dashboard-status]') return status;
    if (selector === '[data-reader-refresh]') return refresh;
    const protectedMatch = selector.match(/^\[data-reader-(profile|library|payments|plan)\]$/);
    if (protectedMatch) return protectedTargets.get(protectedMatch[1]);
    const metricMatch = selector.match(/^\[data-reader-metric="(library|payments|purchases|account)"\]$/);
    if (metricMatch) return metrics.get(metricMatch[1]);
    if (selector === '[data-gpir-paypal-subscription]') return subscription;
    if (selector === '[data-gpir-paypal-onetime]') return onetime;
    return null;
  } };
  const listeners = new Map(); let clientSessionCalls = 0;
  const global = { document, location: { pathname: '/reader/my-gpir/', search: '', hash: '',
    assign() {} }, GPIR_SUPABASE_CLIENT: { auth: { getSession: async () => {
      clientSessionCalls += 1; return { data: { session: null } };
    } } }, GPIRReaderAuth: { sessionReady: Promise.resolve({ user: { id: 'reader' },
    access_token: 'reader-session' }) },
  GPIR_READER_DASHBOARD_CONFIG: { endpoint: 'https://example.supabase.co/functions/v1/gpir-reader-summary' },
  addEventListener(name, listener) {
    const values = listeners.get(name) || []; values.push(listener); listeners.set(name, values);
  } };
  return { root, status, refresh, protectedTargets, metrics, subscription, onetime,
    document, global, listeners, clientSessionCalls: () => clientSessionCalls };
}

test('dashboard initialization and concurrent refresh are deduplicated with user-only retry', async () => {
  const harness = dashboardHarness(); let fetchCalls = 0; let releaseFirst;
  const fetchImpl = async () => {
    fetchCalls += 1;
    if (fetchCalls === 1) await new Promise(resolve => { releaseFirst = resolve; });
    return { ok: false, status: 503, json: async () => ({ code: 'DEPENDENCY_UNAVAILABLE' }) };
  };
  const first = initializeReaderDashboard({ global: harness.global,
    document: harness.document, fetchImpl });
  const duplicate = initializeReaderDashboard({ global: harness.global,
    document: harness.document, fetchImpl });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetchCalls, 1);
  releaseFirst();
  assert.deepEqual(await Promise.all([first, duplicate]), [false, false]);
  assert.equal(harness.clientSessionCalls(), 0);
  assert.equal(harness.root.dataset.state, 'unavailable');
  assert.equal(harness.refresh.textContent, 'Retry account load');
  assert.match(harness.status.textContent, /Protected information remains hidden/);
  assert.equal(harness.refresh.listeners.get('click').length, 1);
  for (const name of ['gpir:paypal-payment-verified', 'gpir:onetime-payment-verified',
    'gpir:paypal-sandbox-captured', 'gpir:reader-signed-out'])
    assert.equal(harness.listeners.get(name).length, 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetchCalls, 1);
  harness.refresh.listeners.get('click')[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetchCalls, 2);
});

test('sign-out clears all protected fields and disables subsequent refreshes', async () => {
  const harness = dashboardHarness(); let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    return { ok: false, status: 503, json: async () => ({}) };
  };
  await initializeReaderDashboard({ global: harness.global,
    document: harness.document, fetchImpl });
  harness.listeners.get('gpir:reader-signed-out')[0]();
  assert.equal(harness.root.dataset.state, 'signed-out');
  assert.ok([...harness.protectedTargets.values()].every(target => target.children.length === 0));
  assert.ok([...harness.metrics.values()].every(target => target.textContent === '—'));
  assert.equal(harness.subscription.hidden, true);
  assert.equal(harness.onetime.hidden, true);
  harness.refresh.listeners.get('click')[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetchCalls, 1);
});

test('partial availability messaging is explicit and does not infer protected data', () => {
  const presentation = readerDashboardStatus({ availability: { profile: 'AVAILABLE',
    library: 'UNAVAILABLE', payments: 'AVAILABLE', plan: 'AVAILABLE',
    libraryPass: 'AVAILABLE' } });
  assert.match(presentation.message, /temporarily unavailable/);
  assert.match(presentation.message, /Unverified information remains hidden/);
  assert.equal(presentation.className, 'my-gpir-status my-gpir-warning');
});

test('navigation initialization is idempotent and hash changes never request account data', () => {
  const links = ['overview', 'profile', 'library', 'payments', 'plan'].map(section => ({
    dataset: { gpirSection: section }, setAttribute() {}, removeAttribute() {}, focus() {} }));
  const navigation = { dataset: {}, listeners: new Map(), querySelectorAll: () => links,
    addEventListener(name, listener) { this.listeners.set(name, listener); } };
  const grid = { dataset: {} }; const root = { dataset: {} };
  const document = { querySelector(selector) {
    if (selector === '[data-my-gpir-navigation]') return navigation;
    if (selector === '[data-reader-view]') return grid;
    if (selector === '[data-reader-dashboard]') return root;
    return null;
  } };
  const listeners = new Map(); let summaryRequests = 0;
  const global = { location: { hash: '' }, addEventListener(name, listener) {
    const values = listeners.get(name) || []; values.push(listener); listeners.set(name, values);
  }, fetch() { summaryRequests += 1; } };
  assert.equal(initializeMyGpirNavigation(global, document), true);
  assert.equal(initializeMyGpirNavigation(global, document), false);
  assert.equal(listeners.get('hashchange').length, 1);
  global.location.hash = '#library'; listeners.get('hashchange')[0]();
  assert.equal(grid.dataset.readerView, 'library');
  assert.equal(summaryRequests, 0);
});

test('My GPIR uses substantive authorized summary instead of importer route placeholder',()=>{
  const doc={library:[{
    publicationId:'VK-GPIR-P-000000000099-2',
    supabaseRecordId:'11111111-1111-4111-8111-111111111111',
    title:'VK-GPIR-STBL-C2C-2026-001',
    summary:'Approved source-backed settlement findings for registered GPIR readers.'
  }]};
  const routes={routes:[{identity:doc.library[0].publicationId,accessClass:'ENTITLED',
    authAuthority:'supabase',route:'/vk-gpir-stbl-c2c-2026-001/',
    title:'VK-GPIR-STBL-C2C-2026-001',
    summary:'Approved GPIR research dashboard covering C2C.'}]};
  const result=attachAuthorizedPublicationRoutes(doc,routes);
  assert.equal(result.library[0].summary,doc.library[0].summary);
  assert.equal(result.library[0].title,'Stablecoins — Global Money Movements Intelligence');
  assert.equal(result.library[0].destination,'/vk-gpir-stbl-c2c-2026-001/');
  assert.equal(approvedLibraryPreview('Approved GPIR research dashboard covering Stable Coins.'),null);
})
test('My GPIR strips date suffixes from display titles but leaves metadata untouched',()=>{
  assert.equal(cleanLibraryPublicationTitle('Stable Coin Global Chain 09 07 2026',
    'VK-GPIR-P-000000000078-6'),'Stable Coin Global Chain');
  assert.equal(cleanLibraryPublicationTitle('Payments 2026 trends and risks'),'Payments 2026 trends and risks');
  assert.equal(cleanLibraryPublicationTitle('VK-GPIR-STBL-C2C-2026-001',
    'VK-GPIR-P-000000000099-2'),'Stablecoins — Global Money Movements Intelligence');
})

test('all approved publication identities share catalog and My GPIR canonical routes',async()=>{
  const catalog=JSON.parse(await readFile(new URL('../../assets/data/approved-dashboard-catalog.json',import.meta.url),'utf8'))
  const routes=JSON.parse(await readFile(new URL('../../routes.json',import.meta.url),'utf8'))
  const all=publicCatalogItems(routes,catalog)
  const personalized=publicationRouteIndex(routes)
  assert.equal(catalog.recordCount,43)
  assert.equal(all.length,catalog.recordCount)
  assert.equal(personalized.size,catalog.recordCount)
  for (const publication of all) {
    assert.equal(personalized.get(publication.id)?.destination,publication.route)
    assert.ok(publication.title.trim())
    assert.ok(publication.route.startsWith('/'))
    assert.doesNotMatch(publication.summary,/^Approved GPIR research dashboard covering/i)
  }
  const homepage=await readFile(new URL('../../index.html',import.meta.url),'utf8')
  const myGpir=await readFile(new URL('../../reader/my-gpir/index.html',import.meta.url),'utf8')
  assert.match(homepage,/All Published Intelligence Dashboards/)
  assert.match(homepage,/href="\/reader\/my-gpir\/#library"><strong>My GPIR Library/)
  assert.match(myGpir,/href="\/pages\/research\/approved-dashboards.html"/)
  assert.equal(catalogDisplayTitle('Stable Coin Global Chain 09 07 2026'),'Stable Coin Global Chain')
  assert.equal(catalogPreview('Approved GPIR research dashboard covering Stable Coins.'),'')
})

test('both header menu and My GPIR resolve all 43 approved editions to identical canonical routes',async()=>{
  const approved=JSON.parse(await readFile(new URL('../../assets/data/approved-dashboard-catalog.json',import.meta.url),'utf8'));
  const routes=JSON.parse(await readFile(new URL('../../routes.json',import.meta.url),'utf8'));
  const requested=[];
  const fetchImpl=async url=>{
    requested.push(url);
    return {ok:true,json:async()=>url==='/routes.json'?routes:approved};
  };
  const fromMenu=await approvedDirectMenuItems(fetchImpl);
  const fromLibrary=publicationRouteIndex(routes);
  assert.equal(fromMenu.length,43);
  assert.deepEqual(requested,['/routes.json','/assets/data/approved-dashboard-catalog.json']);
  for(const item of fromMenu){
    assert.equal(item.route,fromLibrary.get(item.id)?.destination,item.id);
    assert.match(item.route,/^\/[a-z0-9][a-z0-9-]*\/$/);
  }
  assert.ok(directMenuMatches(fromMenu,'australia').some(item=>item.id==='VK-GPIR-P-000000000092-7'));
  assert.ok(directMenuMatches(fromMenu,'cambodia').some(item=>item.id==='VK-GPIR-P-000000000094-3'));
  assert.ok(directMenuMatches(fromMenu,'ai & regulation').some(item=>item.id==='VK-GPIR-P-000000000088-5'));
  assert.equal(directMenuMatches(fromMenu,'unpublished-internal-chapter-xyz').length,0);
  const home=await readFile(new URL('../../index.html',import.meta.url),'utf8');
  const protectedReader=await readFile(new URL('../../assets/js/gpir-protected-publication.mjs',import.meta.url),'utf8');
  assert.match(home,/src="\/assets\/js\/gpir-dashboard-direct-menu.mjs"/);
  assert.match(protectedReader,/installDirectDashboardMenu\(document\)/);
});

test('direct menu fails closed when approved identity inventory does not match route evidence',async()=>{
  const catalog={identities:['VK-GPIR-P-FAKE-1'],recordCount:43};
  const fetchImpl=async url=>({ok:true,json:async()=>url==='/routes.json'?{routes:[]}:catalog});
  await assert.rejects(approvedDirectMenuItems(fetchImpl),/DASHBOARD_MENU_IDENTITY_MISMATCH/);
});
