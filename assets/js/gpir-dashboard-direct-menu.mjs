import { publicCatalogItems } from './gpir-publication-catalog.mjs';

// The published manifest is discovery metadata, never a reader entitlement.
// Opening an edition still goes through that edition's server-side Supabase gate.
let catalogPromise;
export async function approvedDirectMenuItems(fetchImpl = globalThis.fetch?.bind(globalThis)) {
  if (typeof fetchImpl !== 'function') return [];
  const [routes, approved] = await Promise.all([
    fetchImpl('/routes.json', { cache: 'no-store' }),
    fetchImpl('/assets/data/approved-dashboard-catalog.json', { cache: 'no-store' })
  ]);
  if (!routes.ok || !approved.ok) throw Error('DASHBOARD_MENU_CATALOG_UNAVAILABLE');
  const approvedData = await approved.json();
  const items = publicCatalogItems(await routes.json(), approvedData);
  if (items.length !== approvedData.recordCount || !items.length)
    throw Error('DASHBOARD_MENU_IDENTITY_MISMATCH');
  return items;
}

export function directMenuMatches(items, search = '') {
  const normalize = value => String(value || '').toLocaleLowerCase()
    .replace(/\s*&\s*/g, ' & ').replace(/\s+/g, ' ').trim();
  const query = normalize(search);
  if (!query) return items;
  return items.filter(item => normalize([item.title, ...item.category].join(' ')).includes(query));
}

export function renderDirectMenuItems(document, list, status, items, search = '') {
  const chosen = directMenuMatches(items, search);
  const fragment = document.createDocumentFragment();
  for (const item of chosen) {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.href = item.route;
    link.textContent = item.title;
    link.title = item.category.join(' / ') || 'GPIR intelligence';
    li.append(link);
    fragment.append(li);
  }
  list.replaceChildren(fragment);
  status.textContent = chosen.length + ' approved dashboards' +
    (search ? ' matching your search.' : ' — choose a publication.');
  return chosen.length;
}

// Publication pages have a compact header. The homepage has its existing
// Payments Intelligence Library mega menu. Both use the exact same edition links.
export function installDirectDashboardMenu(document = globalThis.document,
  fetchImpl = globalThis.fetch?.bind(globalThis)) {
  const nav = document?.querySelector?.('nav.main-nav');
  if (!nav) return false;
  if (document.head && !document.querySelector('link[href="/assets/css/gpir-dashboard-direct-menu.css"]')) {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/assets/css/gpir-dashboard-direct-menu.css';
    document.head.append(stylesheet);
  }
  let target = nav.querySelector('.gpir-direct-dashboard-menu');
  if (target) return true;
  const mega = [...nav.querySelectorAll('.nav-item-mega')].find(item =>
    item.querySelector('.nav-mega-trigger span')?.textContent?.trim() === 'Payments Intelligence Library');
  const host = mega?.querySelector('.mega-col-desc-list') || nav.querySelector('ul');
  if (!host) return false;
  const li = document.createElement('li');
  li.className = 'gpir-direct-dashboard-menu';
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Browse 43 published dashboards';
  summary.setAttribute('aria-label','Browse approved dashboard editions directly from this menu');
  const panel = document.createElement('div');
  panel.className = 'gpir-direct-dashboard-menu__panel';
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search country, corridor or topic';
  search.setAttribute('aria-label', 'Find an approved dashboard');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = 'Open to load published dashboard links';
  const list = document.createElement('ul');
  list.className = 'gpir-direct-dashboard-menu__items';
  const full = document.createElement('a');
  full.href = '/pages/research/approved-dashboards.html';
  full.textContent = 'View full dashboard catalog';
  panel.append(search, status, list, full);
  details.append(summary, panel);
  li.append(details);
  host.append(li);
  details.addEventListener('toggle', () => {
    if (!details.open || details.dataset.loaded === 'true') return;
    details.dataset.loaded = 'true';
    status.textContent = 'Loading approved publications…';
    const load = catalogPromise || (catalogPromise = approvedDirectMenuItems(fetchImpl));
    void load.then(items => {
      renderDirectMenuItems(document, list, status, items, search.value);
      search.addEventListener('input', () => {
        renderDirectMenuItems(document, list, status, items, search.value);
      });
    }).catch(() => {
      catalogPromise = null;
      details.dataset.loaded = 'false';
      status.textContent = 'Catalog unavailable. Use the full dashboard catalog link.';
    });
  });
  return true;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', () => installDirectDashboardMenu());
  else installDirectDashboardMenu();
}
