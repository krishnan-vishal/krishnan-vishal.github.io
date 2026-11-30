// Presentation-only directory of published route metadata.
// Supabase's protected-publication endpoint remains the sole body-content authority.
// Reader-facing catalog labels share the established My GPIR conventions.
// Immutable publication titles, dates and IDs remain untouched in Payload.
export function catalogDisplayTitle(value, identity = '') {
  if (identity === 'VK-GPIR-P-000000000099-2')
    return 'Stablecoins — Global Money Movements Intelligence';
  const title = String(value || '').replace(/\s+/g, ' ').trim();
  return title.replace(/\s*[-–—|:,]?\s*(?:\(?\d{1,2}[\s./-]\d{1,2}[\s./-]20\d{2}\)?|\(?20\d{2}[./-]\d{1,2}[./-]\d{1,2}\)?)\s*$/, '').trim() || title;
}
export function catalogPreview(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim().slice(0, 280);
  if (!text || /^Approved GPIR research dashboard covering .+\.?$/i.test(text)) return '';
  return text;
}

export function publicCatalogItems(manifest, approved) {
  if (!manifest || !Array.isArray(manifest.routes) || !Array.isArray(approved?.identities)) return [];
  const permitted = new Set(approved.identities);
  if (permitted.size !== approved.recordCount || permitted.size === 0) return [];
  const seen = new Set();
  return manifest.routes.flatMap(item => {
    const id = item?.identity;
    const route = item?.route;
    if (!permitted.has(id) || item?.accessClass !== 'ENTITLED' || item?.authAuthority !== 'supabase' ||
        typeof id !== 'string' || seen.has(id) || typeof route !== 'string' ||
        !/^\/[a-z0-9][a-z0-9-]*\/$/.test(route)) return [];
    seen.add(id);
    const title = catalogDisplayTitle(String(item.title || id).slice(0,180), id);
    const summary = catalogPreview(item.summary);
    const category = Array.isArray(item.categoryPath) ?
      item.categoryPath.map(x => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean) : [];
    return [{ id, route, title, summary, category }];
  });
}
// The owner's approved header/subheader tree is authoritative. These entries
// only attach existing Supabase-governed editions beneath an EXISTING group.
// They never introduce new top-level navigation, a second catalog, or routes.
export function approvedPublicationMenuGroup(item) {
  const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const [top, sub] = (item.category || []).map(normalize);
  if (!top || !sub) return null;
  if (top.includes('money movement markets')) {
    if (/apac|middle east|sepa europe/.test(sub)) return ['Money Movement Markets', 'Country-Dashboards'];
    if (sub.includes('global b2b')) return ['Money Movement Markets', 'Global B2B Payments (SME & Trade)'];
    if (sub.includes('digital currency') || sub.includes('payment acceptance')) return ['Money Movement Markets', 'Digital Currency'];
    if (sub.includes('paymnet flows')) return ['Money Movement Markets', 'Payment Flows'];
    if (sub.includes('use cases')) return ['Money Movement Markets', 'Use cases - Global flows'];
    return null;
  }
  if (top.includes('money movement ecosystem')) return [
    'Money Movement Ecosystem', sub.includes('banking') ? 'Global Banking' : 'Digital Finance'
  ];
  if (top.includes('global risk')) return ['Regulation, Risk & Licensing',
    sub.includes('emerging') ? 'Emerging Tech adoption' :
    sub.includes('regulatory') ? 'Regulatory' : 'RISK'];
  if (top.includes('strategic intelligence')) return ['Payments Intelligence Library', 'Strategic Intelligence'];
  if (top.includes('paymenst intelligence')) {
    if (sub.includes('fraud')) return ['Payments Intelligence Library', 'Global alerts'];
    if (sub.includes('competitions')) return ['Payments Intelligence Library', 'Market Intelligence'];
    if (sub.includes('payment acceptance')) return ['Payments Intelligence Library', 'Payments & Acceptance'];
    return null;
  }
  return null;
}

export function approvedMenuMapping(items) {
  if (!Array.isArray(items) || !items.length) return [];
  const mapping = items.map(item => ({ item, group: approvedPublicationMenuGroup(item) }));
  // A new category is an explicit exception, not an invitation to invent a header.
  return mapping.every(row => row.group) ? mapping : [];
}

export function installApprovedHeaderPublicationLinks(document, items) {
  const nav = document?.querySelector?.('#main-nav');
  const mapping = approvedMenuMapping(items);
  if (!nav || !mapping.length) return false;
  const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const nodes = [];
  for (const { item, group } of mapping) {
    const mega = [...nav.querySelectorAll('li.nav-item-mega')].find(node =>
      normalize(node.querySelector('a.nav-mega-trigger span')?.textContent) === normalize(group[0]));
    const header = mega && [...mega.querySelectorAll('.mega-col-header')].find(node =>
      normalize(node.querySelector('.mega-col-heading')?.textContent) === normalize(group[1]));
    const list = header?.nextElementSibling;
    if (!list?.classList?.contains('mega-col-desc-list')) return false;
    nodes.push({ item, list });
  }
  // Resolve every existing group before mutating anything (fail closed).
  for (const { item, list } of nodes) {
    if ([...list.querySelectorAll('a')].some(link => link.getAttribute('href') === item.route)) continue;
    const li = document.createElement('li');
    li.className = 'gpir-approved-menu-publication';
    const link = document.createElement('a');
    link.href = item.route;
    const title = document.createElement('strong');
    title.textContent = item.title;
    const scope = document.createElement('small');
    scope.textContent = item.category.slice(-2).join(' / ') || 'Approved publication';
    link.append(title, scope);
    li.append(link);
    list.append(li);
  }
  return true;
}

export async function initializeApprovedHeaderMapping(document = globalThis.document,
  fetchImpl = globalThis.fetch?.bind(globalThis)) {
  const nav = document?.querySelector?.('#main-nav');
  if (!nav || typeof fetchImpl !== 'function') return false;
  // Existing homepage headers remain untouched until a reader opens the
  // approved menu; no extra requests on initial page load.
  let load;
  const attach = async () => {
    if (load) return load;
    load = (async () => {
      const [routeResponse, approvedResponse] = await Promise.all([
        fetchImpl('/routes.json', { cache: 'no-store' }),
        fetchImpl('/assets/data/approved-dashboard-catalog.json', { cache: 'no-store' })
      ]);
      if (!routeResponse.ok || !approvedResponse.ok) throw Error('GPIR_APPROVED_MAPPING_UNAVAILABLE');
      const approved = await approvedResponse.json();
      const items = publicCatalogItems(await routeResponse.json(), approved);
      if (items.length !== approved.recordCount ||
          !installApprovedHeaderPublicationLinks(document, items))
        throw Error('GPIR_APPROVED_MENU_MAPPING_INCOMPLETE');
      return true;
    })().catch(() => { load = null; return false; });
    return load;
  };
  // A temporary catalog outage must not permanently disable the approved
  // menu. A successful load is memoized; failed loads can be retried.
  nav.addEventListener('pointerenter', () => { void attach(); });
  nav.addEventListener('focusin', () => { void attach(); });
  nav.addEventListener('click', () => { void attach(); });
  return true;
}

export function renderCatalog(document, items, search = '', categoryFilter = '') {
  const list = document.querySelector('#catalog-list');
  const status = document.querySelector('#catalog-status');
  if (!list || !status) return 0;
  const term = String(search).toLocaleLowerCase().trim();
  const filtered = items.filter(item => (!categoryFilter || item.category[0] === categoryFilter) &&
    (!term || (item.title + ' ' + item.summary + ' ' + item.category.join(' ')).toLocaleLowerCase().includes(term)));
  const fragment = document.createDocumentFragment();
  for (const item of filtered) {
    const li = document.createElement('li');
    const kicker = document.createElement('p'); kicker.className = 'gpir-catalog-kicker';
    kicker.textContent = item.category.join(' / ') || 'GPIR research';
    const heading = document.createElement('h2'); heading.textContent = item.title;
    const summary = document.createElement('p');
    summary.textContent = item.summary || 'Dashboard details and independently approved analysis are subject to GPIR reader authorization.';
    const link = document.createElement('a'); link.href = item.route;
    link.textContent = 'Open publication'; link.setAttribute('aria-label', 'Open ' + item.title);
    li.append(kicker, heading, summary, link); fragment.append(li);
  }
  list.replaceChildren(fragment);
  status.textContent = filtered.length + ' published intelligence dashboards' +
    (term || categoryFilter ? ' matching your filters.' : '.');
  return filtered.length;
}
export async function initializeCatalog(document = globalThis.document, fetchImpl = globalThis.fetch?.bind(globalThis)) {
  const status = document?.querySelector('#catalog-status');
  if (!status || !fetchImpl) return false;
  try {
    const [routesResponse, approvedResponse] = await Promise.all([
      fetchImpl('/routes.json', { cache: 'no-store' }),
      fetchImpl('/assets/data/approved-dashboard-catalog.json', { cache: 'no-store' })
    ]);
    if (!routesResponse.ok || !approvedResponse.ok) throw Error('CATALOG_UNAVAILABLE');
    const approved = await approvedResponse.json();
    const items = publicCatalogItems(await routesResponse.json(), approved);
    if (items.length !== approved.recordCount) throw Error('CATALOG_INCOMPLETE');
    const filter = document.querySelector('#catalog-region');
    const search = document.querySelector('#catalog-search');
    if (!filter || !search) return false;
    for (const category of [...new Set(items.map(item => item.category[0]).filter(Boolean))].sort()) {
      const option = document.createElement('option'); option.value = category;
      option.textContent = category; filter.append(option);
    }
    const update = () => renderCatalog(document, items, search.value, filter.value);
    search.addEventListener('input', update);
    filter.addEventListener('change', update);
    update(); return true;
  } catch {
    status.textContent = 'The publication catalog is temporarily unavailable. Existing GPIR pages remain accessible.';
    return false;
  }
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const initialize = () => {
    if (document.querySelector('#catalog-status')) void initializeCatalog();
    if (document.querySelector('#main-nav')) void initializeApprovedHeaderMapping();
  };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize);
  else initialize();
}
