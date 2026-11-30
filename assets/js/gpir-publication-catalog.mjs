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
// The original approval matrix is carried verbatim (apart from whitespace)
// in routes.json categoryPath. Keep all THREE dimensions; never collapse APAC,
// Middle East, Stable Coin & CBDC or the exact domain/use-case into new buckets.
// The one legacy top-level naming difference (Strategic Intelligence) uses the
// existing Payments Intelligence Library > Strategic Intelligence heading,
// while retaining its exact matrix path in the nested label.
export function approvedPublicationMatrixPath(item) {
  const raw = item?.category;
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 3) return null;
  const path = raw.map(v => String(v || '').replace(/\s+/g, ' ').trim());
  if (!path[0] || !path[1]) return null;
  return path;
}

export function approvedPublicationMenuGroup(item) {
  const path = approvedPublicationMatrixPath(item);
  if (!path) return null;
  const norm = value => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const top = norm(path[0]);
  const aliases = new Map([
    ['money movement markets', 'Money Movement Markets'],
    ['money movement ecosystem', 'Money Movement Ecosystem'],
    ['paymenst intelligence library', 'Payments Intelligence Library'],
    ['payments intelligence library', 'Payments Intelligence Library'],
    ['global risk regulation risk licensing', 'Regulation, Risk & Licensing'],
    ['home gpir', 'Home GPIR'],
    ['strategic intelligence', 'Payments Intelligence Library']
  ]);
  const mega = aliases.get(top);
  if (!mega) return null;
  return {
    mega,
    subheader: top === 'strategic intelligence' ? 'Strategic Intelligence' : path[1],
    domain: top === 'strategic intelligence' ? path.slice(1).join(' / ') : path[2] || '',
    matrixPath: path
  };
}

export function approvedMenuMapping(items) {
  if (!Array.isArray(items) || !items.length) return [];
  const mapping = items.map(item => ({ item, group: approvedPublicationMenuGroup(item) }));
  // An unknown header is an explicit owner exception, never a guessed route.
  return mapping.every(row => row.group) ? mapping : [];
}

const normalizedMenuLabel = text => String(text || '').toLowerCase()
  .replace(/&amp;/g, '&').replace(/[^a-z0-9]+/g, ' ').trim();

export function countryProfileHref(item) {
  // Only pages already published and bearing their own country intelligence.
  // Do not fabricate national profiles or misattribute a regional edition.
  const title = String(item?.title || '').toLowerCase();
  const reference = String(item?.id || '');
  const scope = (item?.category || []).join(' ').toLowerCase();
  if (!/apac|middle east|sepa|country/i.test(scope)) return '';
  const profiles = [
    [/\bindia\b|apac-ind-/, '/pages/countries/india.html'],
    [/\bsaudi arabia\b|mea-ksa/, '/pages/countries/saudi-arabia.html'],
    [/\bqatar\b|mea-qat/, '/pages/countries/qatar.html'],
    [/\bunited arab emirates\b|\buae\b|mea-uae/, '/pages/countries/uae.html'],
    [/\bsingapore\b|sgd-c2c/, '/pages/countries/singapore.html']
  ];
  const lookup = title + ' ' + reference + ' ' + String(item?.route || '').toLowerCase();
  return profiles.find(([pattern]) => pattern.test(lookup))?.[1] || '';
}

export function installApprovedHeaderPublicationLinks(document, items) {
  const nav = document?.querySelector?.('#main-nav');
  const mapping = approvedMenuMapping(items);
  if (!nav || !mapping.length) return false;
  const topMenus = [...nav.querySelectorAll('li.nav-item-mega')];
  const plan = [];
  for (const { item, group } of mapping) {
    const mega = topMenus.find(node => normalizedMenuLabel(
      node.querySelector('a.nav-mega-trigger span')?.textContent) === normalizedMenuLabel(group.mega));
    if (!mega) return false;
    const existing = [...mega.querySelectorAll('.mega-col-header')].find(node => {
      const heading = node.querySelector('.mega-col-heading');
      // Existing labels include a decorative <small> descriptor; compare
      // the approved actual subheader, not its combined accessibility prose.
      const label = heading?.querySelector('strong, a')?.textContent ||
        heading?.firstChild?.textContent;
      return normalizedMenuLabel(label) === normalizedMenuLabel(group.subheader);
    });
    const column = existing?.closest('.mega-col') || mega.querySelector('.mega-col');
    if (!column) return false;
    if (existing && !existing.nextElementSibling?.classList?.contains('mega-col-desc-list')) return false;
    plan.push({item, group, column, existing});
  }
  // Resolve all 43 source records and their existing top-level headers before
  // changing the DOM, so partial failed navigation never gets exposed.
  const lists = new Map();
  for (const {item, group, column, existing} of plan) {
    const key = group.mega + '\u0000' + group.subheader;
    let list = lists.get(key);
    if (!list) {
      if (existing) {
        list = existing.nextElementSibling;
      } else {
        const header = document.createElement('div');
        header.className = 'mega-col-header gpir-matrix-subheader';
        const heading = document.createElement('span');
        heading.className = 'mega-col-heading';
        const bold = document.createElement('strong');
        bold.textContent = group.subheader;
        heading.append(bold);
        header.append(heading);
        list = document.createElement('ul');
        list.className = 'mega-col-desc-list gpir-matrix-publications';
        column.append(header, list);
      }
      lists.set(key, list);
    }
    if ([...list.querySelectorAll('a')].some(link => link.getAttribute('href') === item.route)) continue;
    let destination = list;
    // Distinct approved Menu-Sub-Header-2 sections, not a flattened list.
    if (group.domain) {
      const domainKey = normalizedMenuLabel(group.domain);
      let section = [...list.children].find(node =>
        node.dataset?.gpirMatrixDomain === domainKey);
      if (!section) {
        section = document.createElement('li');
        section.className = 'gpir-matrix-domain';
        section.dataset.gpirMatrixDomain = domainKey;
        const label = document.createElement('strong');
        label.textContent = group.domain;
        section.append(label);
        const nested = document.createElement('ul');
        nested.className = 'gpir-matrix-domain-publications';
        section.append(nested);
        list.append(section);
      }
      destination = section.querySelector('ul');
    }
    const li = document.createElement('li');
    li.className = 'gpir-approved-menu-publication';
    const link = document.createElement('a');
    link.href = item.route;
    link.setAttribute('aria-label', 'Open approved ' + item.title);
    // Use the native mega-menu <strong>/<small> structure. Bare text
    // previously inherited the larger body font and mismatched the menu.
    const title = document.createElement('strong');
    title.textContent = item.title;
    const detail = document.createElement('small');
    detail.textContent = 'Approved GPIR publication';
    link.append(title, detail);
    li.append(link);
    const profile = countryProfileHref(item);
    if (profile) {
      const profileLink = document.createElement('a');
      profileLink.href = profile;
      profileLink.className = 'gpir-approved-country-profile-link';
      profileLink.textContent = 'Country profile';
      profileLink.setAttribute('aria-label', 'Open existing country intelligence profile for ' + item.title);
      li.append(profileLink);
    }
    destination.append(li);
  }
  return true;
}

export async function initializeApprovedHeaderMapping(document = globalThis.document,
  fetchImpl = globalThis.fetch?.bind(globalThis)) {
  const nav = document?.querySelector?.('#main-nav');
  if (!nav || typeof fetchImpl !== 'function') return false;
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
    // Navigation is authored in the approved header; never inject publication metadata into its menu.
  };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize);
  else initialize();
}
