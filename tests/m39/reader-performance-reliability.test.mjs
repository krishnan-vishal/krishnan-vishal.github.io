import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { initializeReaderDashboard, readerDashboardStatus, cleanLibraryPublicationTitle, approvedLibraryPreview, attachAuthorizedPublicationRoutes, publicationRouteIndex }
  from '../../assets/js/gpir-reader-dashboard.mjs';
import { initializeMyGpirNavigation } from '../../assets/js/my-gpir-navigation.mjs';
import { publicCatalogItems, catalogDisplayTitle, catalogPreview, approvedMenuMapping } from '../../assets/js/gpir-publication-catalog.mjs';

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

test('all 43 governed source editions retain exact three-level approved matrix paths',async()=>{
  const catalog=JSON.parse(await readFile(new URL('../../assets/data/approved-dashboard-catalog.json',import.meta.url),'utf8'));
  const routes=JSON.parse(await readFile(new URL('../../routes.json',import.meta.url),'utf8'));
  const items=publicCatalogItems(routes,catalog);
  const personal=publicationRouteIndex(routes);
  const mapping=approvedMenuMapping(items);
  assert.equal(items.length,43);
  assert.equal(mapping.length,43);
  for(const {item,group} of mapping){
    assert.equal(item.route,personal.get(item.id)?.destination,item.id);
    assert.deepEqual(group.matrixPath,item.category);
    assert.ok(group.mega);
    assert.ok(group.subheader);
  }
  const indexed = id => mapping.find(row => row.item.id === id);
  assert.deepEqual(indexed('VK-GPIR-P-000000000092-7').group.matrixPath,
    ['Money Movement Markets','APAC','Inwards -C2C']);
  assert.deepEqual(indexed('VK-GPIR-P-000000000094-3').group.matrixPath,
    ['Money Movement Markets','APAC','Inwards -C2C']);
  assert.equal(indexed('VK-GPIR-P-000000000099-2').group.subheader,'Stable Coin & CBDC');
  assert.equal(indexed('VK-GPIR-P-000000000098-4').group.subheader,'Stable Coin & CBDC');
  assert.equal(indexed('VK-GPIR-P-000000000066-1').group.subheader,'Digital Finance');
  assert.deepEqual(indexed('VK-GPIR-P-000000000092-7').group.matrixPath.slice(0,2),
    ['Money Movement Markets','APAC']);
  assert.deepEqual(indexed('VK-GPIR-P-000000000094-3').group.matrixPath.slice(0,2),
    ['Money Movement Markets','APAC']);
  assert.equal(indexed('VK-GPIR-P-000000000098-4').group.domain,'Trade');
  assert.equal(indexed('VK-GPIR-P-000000000088-5').group.domain,'Emerging Tech');
  assert.deepEqual(indexed('VK-GPIR-P-000000000078-6').group.matrixPath,
    ['Paymenst Intelligence Library','Payment & acceptance','Stable Coin adoption']);
  const header=await readFile(new URL('../../index.html',import.meta.url),'utf8');
  assert.match(header,/Money Movement Markets/);
  assert.match(header,/Money Movement Ecosystem/);
  assert.match(header,/Payment Infrastructure &amp; Library/);
  assert.doesNotMatch(header,/Browse 43 published dashboards/);
  const section=header.slice(header.indexOf('<strong>Stable Coin &amp; CBDC</strong>'));
  assert.ok(section.length>0);
  assert.match(section,/href="\/vk-gpir-stbl-c2c-2026-001\/"[^>]*><strong>Stablecoins — Global Money Movements Intelligence/);
  assert.match(section,/href="\/stablecoins-cbdcs-tokenized-money-digital-asset-payments-gpir-research-fintechoisis\/"[^>]*><strong>Stable Coin &amp; CBDC Research Chapter/);
  const digitalFinance=header.slice(header.indexOf('<strong>Digital Finance</strong>'),
    header.indexOf('<strong>Stable Coin &amp; CBDC</strong>'));
  assert.doesNotMatch(digitalFinance,/href="\/vk-gpir-stbl-c2c-2026-001\//);
  assert.doesNotMatch(digitalFinance,/Stable Coin &amp; CBDC Research Chapter/);

});

test('country profiles are only linked where source country pages already exist',async()=>{
  const routes=JSON.parse(await readFile(new URL('../../routes.json',import.meta.url),'utf8'));
  const approved=JSON.parse(await readFile(new URL('../../assets/data/approved-dashboard-catalog.json',import.meta.url),'utf8'));
  const {countryProfileHref}=await import('../../assets/js/gpir-publication-catalog.mjs');
  const all=publicCatalogItems(routes,approved);
  for(const item of all){
    const href=countryProfileHref(item);
    if(href) {
      const page=await readFile(new URL('../..'+href,import.meta.url),'utf8');
      assert.ok(page.includes('Executive Snapshot'),href);
      assert.ok(page.includes('Country Intelligence Dashboard'),href);
    }
  }
  const au=all.find(item=>item.id==='VK-GPIR-P-000000000092-7');
  assert.equal(countryProfileHref(au),''); // empty Australia placeholder is not a published profile
});

test('public header never injects internal publication references or duplicate Stable Coin headings',async()=>{
  const header=await readFile(new URL('../../index.html',import.meta.url),'utf8');
  const catalog=await readFile(new URL('../../assets/js/gpir-publication-catalog.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(header,/data-gpir-header-mapping|gpir-dashboard-direct-menu/);
  assert.doesNotMatch(catalog,/if \(document\.querySelector\('#main-nav'\)\) void initializeApprovedHeaderMapping/);
  const matches=header.match(/<strong>Stable Coin &amp; CBDC<\/strong>/g)||[];
  assert.equal(matches.length,1,'Single native Stable Coin & CBDC subheader');
  const part=header.slice(header.indexOf('<strong>Stable Coin &amp; CBDC</strong>'));
  const end=part.indexOf('</ul>');
  const subheader=part.slice(0,end);
  assert.match(subheader,/href="\/vk-gpir-stbl-c2c-2026-001\//);
  assert.match(subheader,/Stable Coin &amp; CBDC Research Chapter/);
  assert.doesNotMatch(subheader,/VK-GPIR-BLOOM-STBL-2026-001/);
});

test('original GPIR menu has exactly one readable canonical link for each of the 43 approved editions',async()=>{
  const homepage=await readFile(new URL('../../index.html',import.meta.url),'utf8');
  const routeData=JSON.parse(await readFile(new URL('../../routes.json',import.meta.url),'utf8'));
  const catalog=JSON.parse(await readFile(new URL('../../assets/data/approved-dashboard-catalog.json',import.meta.url),'utf8'));
  const nav=homepage.slice(homepage.indexOf('<nav class="main-nav"'),homepage.indexOf('</nav>',homepage.indexOf('<nav class="main-nav"'))+6);
  const items=publicCatalogItems(routeData,catalog);
  const myGpir=publicationRouteIndex(routeData);
  assert.equal(catalog.recordCount,43);
  assert.equal(items.length,43);
  assert.equal(myGpir.size,43);
  assert.equal((nav.match(/class="nav-item-mega"/g)||[]).length,8,
    'No additional top-level menu or browsing system');
  for (const item of items) {
    assert.equal(item.route,myGpir.get(item.id)?.destination,item.id);
    const escaped=item.route.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const matches=nav.match(new RegExp('href="'+escaped+'"','g'))||[];
    assert.equal(matches.length,1,'Exactly one original-menu route for '+item.id);
  }
  assert.doesNotMatch(nav,/<strong>\\s*VK-(?:GPI|GPIR)-/i,
    'Internal manifest keys must never appear as public menu titles');
  assert.equal((nav.match(/<strong>Stable Coin &amp; CBDC<\/strong>/g)||[]).length,1);
  assert.doesNotMatch(homepage,/data-gpir-header-mapping|gpir-dashboard-direct-menu/);
  const apac=nav.slice(nav.indexOf('<strong>APAC</strong>'));
  assert.ok(apac.includes('href="/australia-p2p-c2c-remittances-overview-fy2025-in-out-flows/"'));
  assert.ok(apac.includes('href="/cambodia-p2p-inflows-and-outflows-fy24-25-08-07-2025/"'));
  assert.ok(apac.includes('Inwards -C2C'));
  const stable=nav.slice(nav.indexOf('<strong>Stable Coin &amp; CBDC</strong>'));
  assert.ok(stable.includes('href="/vk-gpir-stbl-c2c-2026-001/"'));
  assert.ok(stable.includes('href="/vk-gpir-bloom-stbl-2026-001/"'));
  assert.ok(stable.includes('href="/vk-gpir-stbl-nonc2c-2026-001/"'));
  assert.ok(stable.includes('Trade'));
});
