const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validSession(session, nowSeconds = Math.floor(Date.now() / 1000)) {
  return session?.user && typeof session.user.id === 'string' && UUID.test(session.user.id) &&
    typeof session.access_token === 'string' && session.access_token.length > 0 &&
    Number.isFinite(session.expires_at) && session.expires_at > nowSeconds;
}

export async function requestProtectedPublication({ supabase, endpoint, publicationId,
  supabaseRecordId, fetchImpl = fetch, nowSeconds, onDecision, onSession } = {}) {
  if (!supabase?.auth || typeof supabase.auth.getSession !== 'function' ||
      typeof endpoint !== 'string' || !endpoint.startsWith('https://')) return null;
  let sessionResponse;
  try { sessionResponse = await supabase.auth.getSession(); }
  catch { return null; }
  if (sessionResponse?.error) return null;
  const session = sessionResponse?.data?.session;
  // Reuse the same session snapshot for the signed-in fallback. A second
  // getSession can race token refresh and is unnecessary for a denied read.
  if (typeof onSession === 'function') onSession(session);
  if (!validSession(session, nowSeconds)) return null;
  let response;
  try {
    response = await fetchImpl(endpoint, { method: 'POST', cache: 'no-store',
      credentials: 'omit', headers: { authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json' },
      body: JSON.stringify({ publicationId, supabaseRecordId }) });
  } catch { return null; }
  let result;
  try { result = await response.json(); }
  catch { return null; }
  // The server remains the sole entitlement authority. This callback updates
  // the public access message only; it must never unlock protected content.
  if (typeof onDecision === 'function') {
    onDecision({ status: result?.status === 'DENY' ? 'DENY' :
      result?.status === 'ALLOW' && response.ok ? 'ALLOW' : 'ERROR',
      reason: typeof result?.reason === 'string' ? result.reason : null });
  }
  if (!response.ok || result?.status !== 'ALLOW' ||
      result.publication?.identity !== publicationId ||
      result.publication?.supabaseRecordId !== supabaseRecordId) return null;
  return result.publication;
}

// Media bytes never use an anonymous browser request to the private CMS.
export async function requestProtectedMedia({ supabase, endpoint, publicationId,
  supabaseRecordId, fetchImpl = fetch, createObjectURL = URL.createObjectURL,
  nowSeconds, authorizedSession } = {}) {
  if (!supabase?.auth?.getSession || typeof endpoint !== 'string' || !endpoint.startsWith('https://'))
    return null;
  let session = authorizedSession;
  if (!session) {
    try {
      const result = await supabase.auth.getSession();
      if (result.error) return null;
      session = result.data?.session;
    } catch { return null; }
  }
  if (!validSession(session, nowSeconds)) return null;
  let result;
  try {
    result = await fetchImpl(endpoint, {
      method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: { authorization: `Bearer ${session.access_token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'media', publicationId, supabaseRecordId })
    });
  } catch { return null; }
  if (!result.ok) return null;
  const type = (result.headers?.get('content-type') || '').split(';')[0].toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) return null;
  let image;
  try { image = await result.blob(); }
  catch { return null; }
  if (!image.size || image.size > 16 * 1024 * 1024 || image.type !== type) return null;
  try { return createObjectURL(image); } catch { return null; }
}

function appendRichText(document, parent, node) {
  if (!node || typeof node !== 'object') return;
  if (node.nodeType === 'text') { parent.append(document.createTextNode(node.value || '')); return; }
  const tags = { paragraph: 'p', 'heading-1': 'h2', 'heading-2': 'h2', 'heading-3': 'h3',
    'heading-4': 'h4', 'heading-5': 'h5', 'heading-6': 'h6', 'unordered-list': 'ul',
    'ordered-list': 'ol', 'list-item': 'li', blockquote: 'blockquote' };
  const element = node.nodeType === 'document' ? parent : document.createElement(tags[node.nodeType] || 'div');
  for (const child of node.content || []) appendRichText(document, element, child);
  if (element !== parent && (node.nodeType !== 'paragraph' || element.textContent.trim())) parent.append(element);
}

export function publicationAskHref(labels, title = '') {
  const subject = [...(labels || []), title].map(value => String(value || '').trim()).filter(Boolean).join(' · ');
  const query = `Show published research and validated current and archived intelligence for ${subject || 'this GPIR topic'}`;
  return `/?ask=${encodeURIComponent(query)}#gpir-search`;
}

// Every protected edition shares the same two discovery entry points.
// The public catalog exposes titles/routes only; protected content still
// requires its existing per-edition Supabase ALLOW decision.
export function installPublicationAskLink(document = globalThis.document) {
  const main = document?.querySelector?.('.gpir-publication');
  const hero = main?.querySelector?.('.gpir-publication-hero .container');
  if (!main || !hero || hero.querySelector('.gpir-topic-ask')) return false;
  const labels = [...hero.querySelectorAll('.gpir-topic-context li')]
    .map(item => item.textContent.trim()).filter(Boolean);
  const title = hero.querySelector('h1')?.textContent.trim() || '';
  const link = document.createElement('a');
  link.className = 'gpir-topic-ask';
  link.href = publicationAskHref(labels, title);
  link.textContent = 'ASK GPIR about this topic';
  const topic = hero.querySelector('.gpir-topic-context');
  if (topic) topic.append(link); else hero.append(link);
  return true;
}

function richTextValue(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.nodeType === 'text') return String(node.value || '');
  return (node.content || []).map(richTextValue).join('');
}

export function modulesFromRichText(body) {
  if (!body || body.nodeType !== 'document' || !Array.isArray(body.content)) return [];
  const modules = [];
  let current = null;
  for (const node of body.content) {
    if (['heading-1', 'heading-2'].includes(node?.nodeType)) {
      const heading = richTextValue(node).trim();
      if (!heading) continue;
      const match = /^(?:module\s+)?(\d{1,3})(?:\s*[—–:\-.]\s*|\s+)(.+)$/i.exec(heading);
      current = { moduleNumber: match ? match[1].padStart(2, '0') : null,
        title: match ? match[2].trim() : heading, nodes: [] };
      modules.push(current);
    } else if (current) current.nodes.push(node);
  }
  return modules.map((module, index) => ({
    moduleNumber: module.moduleNumber || String(index + 1).padStart(2, '0'),
    title: module.title,
    sections: module.nodes.length ? [{ title: null, body: {
      nodeType: 'document', data: {}, content: module.nodes } }] : []
  }));
}

function safeMediaUrl(value) {
  return typeof value === 'string' && (value.startsWith('/') || /^https:\/\//i.test(value) ||
    /^blob:https:\/\/fintechoisis\.com\/[0-9a-f-]+$/i.test(value))
    ? value : null;
}

function appendDashboard(document, fragment, dashboard) {
  const src = safeMediaUrl(dashboard?.src);
  const href = safeMediaUrl(dashboard?.highResolutionHref || dashboard?.src);
  if (!src || !href || !dashboard.alt || dashboard.role !== 'PRIMARY_PUBLICATION_DASHBOARD') return;
  const section = document.createElement('section'); section.className = 'gpir-primary-dashboard';
  const header = document.createElement('header'); header.className = 'gpir-dashboard-heading';
  const headingGroup = document.createElement('div');
  const kicker = document.createElement('span'); kicker.textContent = 'Visual intelligence';
  const heading = document.createElement('h2'); heading.id = 'gpir-primary-dashboard-title';
  heading.textContent = 'Primary dashboard'; section.setAttribute('aria-labelledby', heading.id);
  const open = document.createElement('a'); open.href = href; open.className = 'gpir-dashboard-open';
  open.textContent = 'Open high-resolution view';
  headingGroup.append(kicker, heading); header.append(headingGroup, open);
  const figure = document.createElement('figure');
  const link = document.createElement('a'); link.href = href; link.className = 'gpir-dashboard-link';
  link.setAttribute('aria-label', `View high-resolution dashboard: ${dashboard.alt}`);
  const image = document.createElement('img'); image.src = src; image.alt = dashboard.alt;
  if (dashboard.width && dashboard.height) { image.width = dashboard.width; image.height = dashboard.height; }
  image.loading = 'eager';
  image.decoding = 'async';
  image.setAttribute('fetchpriority', 'high');
  link.append(image); figure.append(link); section.append(header, figure); fragment.append(section);
}

function appendModules(document, fragment, modules) {
  if (!modules.length) return false;
  const wrapper = document.createElement('div'); wrapper.className = 'gpir-research-modules';
  const nav = document.createElement('nav'); nav.className = 'gpir-research-module-nav';
  nav.setAttribute('aria-label', 'Research modules');
  const navHeading = document.createElement('h2'); navHeading.textContent = 'Research modules';
  const list = document.createElement('ol');
  for (const [index, module] of modules.entries()) {
    const number = module.moduleNumber || String(index + 1).padStart(2, '0');
    const id = `research-module-${number}`;
    const item = document.createElement('li'); const link = document.createElement('a');
    const navNumber = document.createElement('span'); navNumber.textContent = number;
    link.href = `#${id}`; link.append(navNumber,
      document.createTextNode(module.title || `Module ${index + 1}`));
    item.append(link); list.append(item);
    const section = document.createElement('section'); section.id = id; section.className = 'gpir-research-module';
    const header = document.createElement('header'); const label = document.createElement('span');
    label.textContent = `Module ${number}`; const heading = document.createElement('h2');
    heading.id = `${id}-title`; heading.textContent = module.title || `Module ${index + 1}`;
    section.setAttribute('aria-labelledby', heading.id); header.append(label, heading); section.append(header);
    const content = document.createElement('div'); content.className = 'gpir-research-module-content';
    for (const part of module.sections || []) {
      if (part.title) { const subheading = document.createElement('h3'); subheading.textContent = part.title; content.append(subheading); }
      if (part.body) appendRichText(document, content, part.body);
      else if (typeof part.text === 'string') { const paragraph = document.createElement('p'); paragraph.textContent = part.text; content.append(paragraph); }
    }
    section.append(content); wrapper.append(section);
  }
  nav.append(navHeading, list); wrapper.prepend(nav); fragment.append(wrapper); return true;
}

// Convert legacy filename-style dashboard headings only in the browser.
// Preserve the immutable publication identity and original CMS title.
export function readableDashboardHeading(raw) {
  const value = String(raw || '').trim();
  const match = /^(VK-GPI(?:R)?-[A-Z0-9-]+-\d{4}-\d{3})[_\s]+(.+)$/i.exec(value);
  if (!match || !match[2].includes('_')) return null;
  const title = match[2].replace(/_+/g, ' ').replace(/\bHighRes\b/gi, '')
    .replace(/\bCross Border\b/gi, 'Cross-Border').replace(/\s+/g, ' ').trim();
  return title ? { reference: match[1], title } : null;
}

// A dashboard with only the importer's generic summary should not display an
// empty-looking executive panel. Editorial narrative remains stored in Payload.
export function shouldRehydrateOnAuthChange({ event, allowed, authorizedReaderId, nextReaderId }) {
  if (event !== 'SIGNED_IN' && event !== 'TOKEN_REFRESHED') return false;
  // Revalidate on actual identity change or when no protected ALLOW exists.
  return !(allowed && authorizedReaderId && authorizedReaderId === nextReaderId);
}

export function displayReaderPublicationTitle(value) {
  const title = String(value || '').replace(/\s+/g, ' ').trim();
  // Only strip a *trailing* calendar date from descriptive titles, never
  // research-reference IDs, dates inside text, or publication metadata.
  return title.replace(/\s*[-–—|:,]?\s*(?:\(?\d{1,2}[\s./-]\d{1,2}[\s./-]20\d{2}\)?|\(?20\d{2}[./-]\d{1,2}[./-]\d{1,2}\)?)\s*$/, '').trim() || title;
}

export function hasSubstantiveExecutiveSummary(publication) {
  const summary = String(publication?.summary || '').replace(/\s+/g, ' ').trim();
  if (!summary) return false;
  if ((publication?.primaryDashboard || publication?.hasProtectedDashboard) && /^Approved GPIR research dashboard covering .+\.?$/i.test(summary)) return false;
  return true;
}

// Normalize only editorial typographic entities, never arbitrary HTML.
export function readerText(value) {
  return String(value ?? '').replace(/&(?:amp;)?(mdash|ndash|hellip|rsquo|lsquo|ldquo|rdquo);/gi,
    (_, name) => ({mdash:'—',ndash:'–',hellip:'…',rsquo:'’',lsquo:'‘',ldquo:'“',rdquo:'”'})[name.toLowerCase()]);
}
export function internalAuditSummary(value) {
  return /(?:SHA-256:|Structured candidates requiring review:|IDENTITY_DERIVED|STRUCTURED_REVIEW_REQUIRED|Source:\s*pages\/)/i.test(String(value || ''));
}
export function cleanLegacyReaderShell(document) {
  const main = document?.querySelector?.('[data-gpir-entitlement="gpir-publication"]');
  if (!main) return;
  // Earlier static editions embedded provenance outside the protected panel.
  // Hide only the identifiable migration-audit display, not cited sources.
  for (const aside of main.querySelectorAll?.('.gpir-publication-provenance') || []) {
    if (internalAuditSummary(aside.textContent)) aside.remove();
  }
  const description = main.querySelector?.('.gpir-publication-hero > .container > p');
  if (description) description.textContent = readerText(description.textContent);
}

export function showReaderProvenance(publication) {
  // Source hashes, matching receipts, and release authorization are retained
  // in governed records. Do not mistake those internal checks for reader research.
  return !publication?.primaryDashboard && !publication?.hasProtectedDashboard &&
    !internalAuditSummary(publication?.provenance?.validationSummary) && Boolean(
    publication?.provenance?.validationSummary || publication?.provenance?.legacySourceUrl);
}

// Keep legitimate research text. The original Drive importer sometimes wrote
// only two administrative metadata lines as its editorial body; those are not
// executive intelligence and belong to existing governed CMS records.
export function isImportOnlyEditorialBody(publication) {
  if (!publication?.primaryDashboard && !publication?.hasProtectedDashboard) return false;
  const paragraphs = [];
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.nodeType === 'paragraph' && Array.isArray(node.content)) {
      const text = node.content.filter(child => child?.nodeType === 'text')
        .map(child => child.value || '').join('').trim();
      if (text) paragraphs.push(text);
    }
    for (const child of node.content || []) visit(child);
  };
  visit(publication.body);
  return paragraphs.length > 0 && paragraphs.length <= 3 && paragraphs.every(text =>
    /^(?:Repository reference|Approved placement):\s+/i.test(text));
}

// Editorial citations are displayed as useful research links, never as
// publication authorization receipts. This catalog is intentionally bounded
// to a specific, approved dashboard; expand only from source-checked editions.
export function publishedDashboardSources(publication) {
  if (!(publication?.primaryDashboard || publication?.hasProtectedDashboard) ||
      !Array.isArray(publication.researchSources)) return [];
  const seen = new Set();
  return publication.researchSources.slice(0, 12).flatMap(source => {
    // A domain alone cannot substantiate a dashboard-specific claim. Only
    // independently revalidated article-level headlines are reader citations.
    if (!source || typeof source.name !== 'string' || !source.name.trim() ||
        typeof source.title !== 'string' || !source.title.trim() ||
        typeof source.url !== 'string') return [];
    let url;
    try { url = new URL(source.url); } catch { return []; }
    if (url.protocol !== 'https:' || url.username || url.password ||
        ['localhost','127.0.0.1','::1'].includes(url.hostname) || seen.has(url.href)) return [];
    seen.add(url.href);
    return [{ name: source.title.trim().slice(0,180),
      context: 'Publisher: ' + source.name.trim().slice(0,120),
      category: 'research', url: url.href }];
  }).slice(0,12);
}

// Edition-scoped official background literature. These are confirmed document
// destinations, NOT M44 claim-verified research citations or evidence for
// dashboard estimates. The owner-selected image SHA prevents stale editions
// from inheriting this bibliographic context.
const G2G_OWNER_IMAGE_SHA='496a0fd1781063a35ccbed867a4e18cef8d4f61e0fbd4afeca515d86bfa9ec3b';
const G2G_CONTEXT_REFERENCES=Object.freeze([
  {name:'FSB 2026 cross-border payments roadmap',context:'Financial Stability Board · institutional context',url:'https://www.fsb.org/2026/11/g20-roadmap-for-enhancing-cross-border-payments-consolidated-progress-report-for-2026/'},
  {name:'Cross-border payments monitoring survey',context:'Bank for International Settlements · CPMI',url:'https://www.bis.org/publications/cpmi-brief-13-enhancing-cross-border-payments-step-step-insights-2025-monitoring-survey'},
  {name:'Harmonised ISO 20022 data requirements',context:'Bank for International Settlements · CPMI',url:'https://www.bis.org/publications/harmonised-iso-20022-data-requirements-enhancing-cross-border-payments-updated-report'},
  {name:'IBRD commitments and disbursements',context:'World Bank · financial data scope',url:'https://financesone.worldbank.org/d/DS01556'},
  {name:'IBRD commitments and disbursements data catalog',context:'World Bank · dataset metadata',url:'https://datacatalog.worldbank.org/search/dataset/0066222/ibrd-commitments-and-disbursements-country-economy-summary'}
]);
export function institutionalContextReferences(publication) {
  // Institutional background is publication-specific, not verification of
  // numeric claims in any dashboard edition. Server entitlement remains the
  // prerequisite; temporary image hydration need not carry a media SHA.
  if (publication?.identity!=='VK-GPIR-P-000000000083-6' ||
      !(publication?.primaryDashboard||publication?.hasProtectedDashboard)) return [];
  return G2G_CONTEXT_REFERENCES.map(item=>({...item,category:'research-context'}));
}

// A previous G2G release put the full article into the summary AND body.
// Suppress only provably duplicated long-form text while retaining summary,
// image and separately projected institutional reference links.
function richTextPlain(value) {
  const pieces=[];
  const visit=node=>{
    if(!node||typeof node!=='object')return;
    if(node.nodeType==='text'&&typeof node.value==='string')pieces.push(node.value);
    for(const child of Array.isArray(node.content)?node.content:[])visit(child);
  };
  visit(value);
  return pieces.join(' ').replace(/\s+/g,' ').trim().toLowerCase();
}
export function repeatedExecutiveBody(publication) {
  if(!(publication?.primaryDashboard||publication?.hasProtectedDashboard) ||
     !hasSubstantiveExecutiveSummary(publication))return false;
  const summary=String(publication.summary||'').replace(/\s+/g,' ').trim().toLowerCase();
  const body=richTextPlain(publication.body);
  return summary.length>=400 && body.length>=summary.length &&
    body.includes(summary.slice(0,240)) &&
    body.includes(summary.slice(-240));
}

export function renderProtectedPublication({ document, container, publication }) {
  if (!document || !container || !publication) return false;
  const fragment = document.createDocumentFragment();
  // The protected visual is the primary intelligence on a dashboard edition.
  if (publication.primaryDashboard) appendDashboard(document, fragment, publication.primaryDashboard);
  else if (publication.hasProtectedDashboard) {
    // Display a dedicated layout-stable skeleton only AFTER server ALLOW.
    const loading = document.createElement('section');
    loading.className = 'gpir-primary-dashboard gpir-media-loading';
    loading.setAttribute('role', 'status');
    const label = document.createElement('p');
    label.className = 'gpir-media-loading-label';
    label.textContent = 'Loading verified dashboard image…';
    const skeleton = document.createElement('div');
    skeleton.className = 'gpir-media-loading-skeleton';
    skeleton.setAttribute('aria-hidden', 'true');
    loading.append(label, skeleton);
    fragment.append(loading);
  }
  if (hasSubstantiveExecutiveSummary(publication)) {
    const summary = document.createElement('section');
    summary.className = 'gpir-publication-summary';
    const heading = document.createElement('h2'); heading.textContent = 'Executive intelligence';
    const paragraph = document.createElement('p'); paragraph.textContent = readerText(publication.summary.trim());
    summary.append(heading, paragraph); fragment.append(summary);
  }
  const modules = Array.isArray(publication.researchModules) && publication.researchModules.length
    ? publication.researchModules : modulesFromRichText(publication.body);
  if (!repeatedExecutiveBody(publication) &&
      !appendModules(document, fragment, modules) && !isImportOnlyEditorialBody(publication)) {
    const body = document.createElement('article'); body.className = 'gpir-publication-body';
    appendRichText(document, body, publication.body);
    if (body.childNodes.length) fragment.append(body);
  }
  // Exact institutional research chapter; keep its approved CMS content and
  // canonical URL. This is a link to a separate entitled source-registry view.
  if (publication.identity === 'VK-GPIR-P-000000000020-8') {
    const directory = document.createElement('section');
    directory.className = 'gpir-publication-summary';
    const heading = document.createElement('h2'); heading.textContent = 'Industry Directory';
    const anchor = document.createElement('a');
    anchor.href = '/pages/intelligence/trusted-source-network.html?view=industry';
    anchor.textContent = 'Browse registry-qualified institutions A–Z';
    const people = document.createElement('a');
    people.href = '/pages/intelligence/domain-experts.html';
    people.textContent = 'Domain Experts & Global Leaders';
    const links = document.createElement('p'); links.append(anchor, ' · ', people);
    directory.append(heading, links); fragment.append(directory);
  }
  if (Array.isArray(publication.historicalEditions) && publication.historicalEditions.length) {
    const historical = document.createElement('section'); historical.className = 'gpir-historical-editions';
    const historicalHeading = document.createElement('h2'); historicalHeading.textContent = 'Historical editions';
    const historicalList = document.createElement('ul');
    for (const edition of publication.historicalEditions) {
      const item = document.createElement('li'); item.textContent = edition.title || edition.publicationId || '';
      historicalList.append(item);
    }
    historical.append(historicalHeading, historicalList); fragment.append(historical);
  }
  const verifiedSources = publishedDashboardSources(publication);
  const contextSources = institutionalContextReferences(publication);
  const sources = [...verifiedSources, ...contextSources.filter(item =>
    !verifiedSources.some(verified=>verified.url===item.url))].slice(0,12);
  // Always expose the provenance state for an entitled dashboard reader.
  // A missing approved citation set must not masquerade as a complete
  // bibliography or imply that image-footnote names were independently checked.
  if (publication.primaryDashboard || publication.hasProtectedDashboard) {
    const sourceStrip = document.createElement('section');
    sourceStrip.className = 'gpir-publication-source-strip';
    sourceStrip.setAttribute('aria-label', 'Research sources');
    const heading = document.createElement('span');
    heading.className = 'gpir-source-strip-label';
    heading.textContent = verifiedSources.length ? 'Editorial research citations' : contextSources.length ? 'Institutional research references' : 'Editorial research citations';
    const chips = document.createElement('div');
    chips.className = 'gpir-source-chips';
    if (!sources.length) {
      const pending = document.createElement('p');
      pending.className = 'gpir-source-caveat';
      pending.textContent = 'No independently verified article-level citations are currently available for this edition. Source names printed within the original dashboard image have not been automatically promoted into verified reader references.';
      chips.append(pending);
    }
    for (const source of sources) {
      const chip = document.createElement('a');
      chip.className = 'gpir-source-chip gpir-source-chip--' + source.category;
      chip.href = source.url;
      chip.target = '_blank';
      chip.rel = 'noopener noreferrer';
      const name = document.createElement('strong');
      name.textContent = source.name;
      const description = document.createElement('span');
      description.textContent = source.context;
      chip.append(name, description);
      chips.append(chip);
    }
    const note = document.createElement('p');
    note.className = 'gpir-source-caveat';
    note.textContent = verifiedSources.length
      ? `Showing ${verifiedSources.length} approved, claim-linked editorial citation${verifiedSources.length===1?'':'s'}. Institutional background links, where present, do not validate estimates or corridor rankings in the dashboard.`
      : contextSources.length
        ? 'Institutional background documents relevant to this research are linked here. They do not independently substantiate the dashboard’s G2G totals, estimates, corridor rankings or forecasts; claim-level editorial citation verification remains outstanding.'
        : 'Dashboard-image source references and independently verified executive-research citations are distinct. Source coverage is pending, not assumed complete.';
    sourceStrip.append(heading, chips, note);
    fragment.append(sourceStrip);
  }
  if (showReaderProvenance(publication)) {
    const provenance = document.createElement('aside'); provenance.className = 'gpir-publication-provenance';
    const provenanceHeading = document.createElement('h2'); provenanceHeading.textContent = 'Source and provenance';
    provenance.append(provenanceHeading);
    if (publication.provenance.validationSummary) {
      const validation = document.createElement('p');
      validation.textContent = publication.provenance.validationSummary; provenance.append(validation);
    }
    const legacyUrl = safeMediaUrl(publication.provenance.legacySourceUrl);
    if (legacyUrl) { const paragraph = document.createElement('p'); const link = document.createElement('a');
      link.href = legacyUrl; link.textContent = 'Legacy source reference'; paragraph.append(link); provenance.append(paragraph); }
    fragment.append(provenance);
  }
  container.replaceChildren(fragment);
  // Align approved visual and substantive editorial narrative. A dashboard
  // without an approved summary takes the full available width: no empty rail.
  const dashboardSection = container.querySelector(':scope > .gpir-primary-dashboard');
  const summarySection = container.querySelector(':scope > .gpir-publication-summary');
  if (dashboardSection) {
    const workspace = document.createElement('div');
    workspace.className = 'gpir-dashboard-workspace' + (summarySection ? ' gpir-dashboard-workspace--with-summary' : '');
    dashboardSection.before(workspace);
    workspace.append(dashboardSection);
    if (summarySection) {
      const rail = document.createElement('aside');
      rail.className = 'gpir-dashboard-intelligence-rail';
      rail.setAttribute('aria-label', 'Executive intelligence and research sources');
      rail.append(summarySection);
      // Show research-source categories beside the image when the published
      // executive analysis makes the right-hand column useful. Otherwise keep
      // sources directly below the full-width dashboard.
      const sources = container.querySelector(':scope > .gpir-publication-source-strip');
      if (sources) rail.append(sources);
      workspace.append(rail);
    }
  }
  const heroTitle = document.querySelector('.gpir-publication-hero h1');
  // Display the editorial title instead of the importer filename; keep the
  // immutable publication ID in the existing official metadata strip.
  if (publication.identity === 'VK-GPIR-P-000000000099-2' && heroTitle) {
    heroTitle.textContent = 'Stablecoins — Global Money Movements Intelligence';
  }
  // Display-only title hygiene; immutable title, publication date and route
  // remain unchanged in Payload and the GPIR registry.
  if (heroTitle) heroTitle.textContent = displayReaderPublicationTitle(heroTitle.textContent);
  const formatted = readableDashboardHeading(heroTitle?.textContent);
  if (formatted && heroTitle) {
    heroTitle.textContent = formatted.title;
    if (!heroTitle.parentNode.querySelector('.gpir-dashboard-reference-code')) {
      const ref = document.createElement('span');
      ref.className = 'gpir-dashboard-reference-code';
      ref.textContent = 'GPIR research reference: ' + formatted.reference;
      heroTitle.parentNode.insertBefore(ref, heroTitle);
    }
  }
  container.dataset.gpirAuthState = 'allowed';
  return true;
}

async function loadPublicationReader(document) {
  if (globalThis.GPIRReaderAuth || globalThis.GPIR_SUPABASE_CLIENT) return;
  const dependencies = [
    ['/assets/js/gpir-supabase-public-config.js', () => globalThis.GPIR_SUPABASE_PUBLIC_CONFIG],
    ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.1/dist/umd/supabase.min.js', () => globalThis.supabase],
    ['/scripts/m34/supabase-browser-client.js', () => globalThis.GPIR_M34?.createSupabaseBrowserClient],
    ['/assets/js/gpir-reader-auth.js', () => globalThis.GPIRReaderAuth]
  ];
  for (const [source, isReady] of dependencies) {
    if (isReady()) continue;
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = source;
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }
}

// Static HTML contains a safe discovery preview for anonymous visitors.
// If a session exists but the server does not authorize this publication,
// replace only the misleading account instructions, never the preview or gate.
// During a verified account session, static anonymous sign-in prompts should
// not flash for the duration of the server entitlement and media checks.
function showAuthenticatedLoadingState(container) {
  if (!container || container.dataset.gpirAuthState === 'allowed') return;
  container.dataset.gpirAuthState = 'verifying';
}

function showAuthenticatedAccessState(container, decision) {
  if (!container || container.dataset.gpirAuthState === 'allowed') return;
  const title = container.querySelector('h2');
  const message = container.querySelector(':scope > p');
  const actions = container.querySelector('.gpir-reader-entry-actions');
  const signIn = actions?.querySelector('a[href*="/reader/sign-in/"]');
  if (signIn) signIn.remove();
  const pendingPublication = decision?.status === 'DENY' &&
    decision.reason === 'PUBLICATION_REVIEW_PENDING';
  if (title) title.textContent = pendingPublication
    ? 'This research chapter is awaiting publication approval.'
    : 'Your GPIR account is signed in.';
  if (message) message.textContent = pendingPublication
    ? 'This research chapter has not passed its governed editorial release review. Your signed-in account and access to other approved GPIR publications are unaffected.'
    : decision?.status === 'DENY' && decision.reason === 'SUBSCRIPTION_REQUIRED'
      ? 'This publication requires an active subscription or authorized access. Your current session does not have that entitlement.'
      : 'Full publication access could not be verified for this session. Please review your GPIR account access or try again.';
  container.dataset.gpirAuthState = 'denied';
}

export async function hydrateProtectedPublication({ document = globalThis.document,
  config = globalThis.GPIR_PROTECTED_PUBLICATION_CONFIG } = {}) {
  const main = document?.querySelector?.('[data-gpir-entitlement="gpir-publication"]');
  const container = document?.querySelector?.('#gpir-protected-content');
  if (!main || !container) return false;
  cleanLegacyReaderShell(document);
  if (!config) {
    try { await loadPublicationReader(document); }
    catch { return false; }
  }
  // Reader auth initializes the shared Supabase client asynchronously. Wait
  // for the existing session handoff before deciding a signed-in reader is
  // unauthorized; never manufacture an ALLOW decision in the browser.
  if (!config && globalThis.GPIRReaderAuth?.sessionReady) {
    try { await globalThis.GPIRReaderAuth.sessionReady; } catch {}
  }
  const runtime = config || { supabase: globalThis.GPIR_SUPABASE_CLIENT,
    endpoint: main.dataset.gpirEdgeEndpoint };
  let decision = null;
  let session = null;
  let pendingMedia = null;
  const publication = await requestProtectedPublication({ supabase: runtime.supabase,
    endpoint: runtime.endpoint, publicationId: main.dataset.gpirPublicationId,
    supabaseRecordId: main.dataset.gpirSupabaseRecordId,
    onDecision: value => { decision = value; },
    onSession: value => {
      session = value;
      if (validSession(value)) {
        showAuthenticatedLoadingState(container);
        // Both endpoints independently enforce Supabase entitlement and source
        // hash integrity. Starting them concurrently saves the second full
        // backend round trip on explicitly marked image editions.
        if (main.dataset.gpirDashboardEdition === 'true') {
          pendingMedia = requestProtectedMedia({
            supabase: runtime.supabase, endpoint: runtime.endpoint,
            publicationId: main.dataset.gpirPublicationId,
            supabaseRecordId: main.dataset.gpirSupabaseRecordId,
            authorizedSession: value
          });
        }
      }
    } });
  if (!publication) {
    // A media response is never displayed without a matching publication
    // ALLOW. Revoke any independently authorized speculative blob promptly.
    if (pendingMedia) void pendingMedia.then(url => {
      if (url) URL.revokeObjectURL(url);
    });
    // Authentication does not confer publication entitlement. Use the session
    // already read above only for truthful denial messaging, never access.
    if (session?.user && UUID.test(session.user.id || ''))
      showAuthenticatedAccessState(container, decision);
    return false;
  }
  // The authorization check has ALLOWed this identity. Show the authorized
  // research promptly while the independently verified media bytes stream.
  // Keep CMS media URLs out of the DOM until the protected media endpoint
  // returns the validated image blob.
  if (!publication.primaryDashboard) {
    if (pendingMedia) void pendingMedia.then(url => {
      if (url) URL.revokeObjectURL(url);
    });
    const rendered = renderProtectedPublication({ document, container, publication });
    if (rendered && session?.user?.id) main.dataset.gpirAuthorizedReaderId = session.user.id;
    return rendered;
  }
  const authorizedBody = { ...publication, primaryDashboard: null,
    hasProtectedDashboard: true,
    authorizedDashboardSha256: publication.primaryDashboard.sha256 };
  renderProtectedPublication({ document, container, publication: authorizedBody });
  if (session?.user?.id) main.dataset.gpirAuthorizedReaderId = session.user.id;
  const loadingPanel = container.querySelector('.gpir-media-loading');
  const objectUrl = await (pendingMedia || requestProtectedMedia({
    supabase: runtime.supabase, endpoint: runtime.endpoint,
    publicationId: main.dataset.gpirPublicationId,
    supabaseRecordId: main.dataset.gpirSupabaseRecordId, authorizedSession: session
  }));
  if (!objectUrl) {
    const message = loadingPanel?.querySelector('.gpir-media-loading-label');
    if (message) message.textContent = 'The image is temporarily unavailable. Authorized research remains accessible.';
    return true;
  }
  const mediaFragment = document.createDocumentFragment();
  appendDashboard(document, mediaFragment, { ...publication.primaryDashboard,
    src: objectUrl, highResolutionHref: objectUrl });
  if (loadingPanel) loadingPanel.replaceWith(mediaFragment);
  else {
    // A refreshed authorization may have rendered a different shell.
    URL.revokeObjectURL(objectUrl);
    return false;
  }
  globalThis.addEventListener?.('pagehide', () => URL.revokeObjectURL(objectUrl), { once: true });
  return true;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let authSubscription = null;
  let hydration = null;
  let refreshPending = false;
  function hydrateOnce(afterAuthChange = false) {
    if (hydration) {
      if (afterAuthChange) refreshPending = true;
      return hydration;
    }
    hydration = hydrateProtectedPublication().catch(() => false).finally(() => {
      hydration = null;
      if (refreshPending) {
        refreshPending = false;
        const authorized = document.querySelector('#gpir-protected-content')?.dataset.gpirAuthState === 'allowed';
        // A session refresh that arrived during hydration does not justify a
        // second full protected publication/media request after an ALLOW.
        if (!authorized) void hydrateOnce();
      }
    });
    return hydration;
  }
  async function startPublicationReader() {
    const page = document.querySelector('[data-gpir-entitlement="gpir-publication"]');
    const header = document.querySelector('.gpir-publication-hero h1');
    if (page && header) {
      header.textContent = page.dataset.gpirPublicationId === 'VK-GPIR-P-000000000099-2'
        ? 'Stablecoins — Global Money Movements Intelligence'
        : displayReaderPublicationTitle(header.textContent);
    }
    installPublicationAskLink(document);
    await hydrateOnce();
    const auth = globalThis.GPIR_SUPABASE_CLIENT?.auth;
    if (!auth?.onAuthStateChange || authSubscription) return;
    // Supabase may refresh a JWT after its first getSession(). A stale DENY
    // is not final: retry only on a real session transition. The Edge function
    // remains the exclusive authority to return the protected publication.
    authSubscription = auth.onAuthStateChange((event, nextSession) => {
      if (event === 'SIGNED_OUT') {
        window.location.reload();
        return;
      }
      if (event !== 'SIGNED_IN' && event !== 'TOKEN_REFRESHED') return;
      const main = document.querySelector('[data-gpir-entitlement="gpir-publication"]');
      const container = document.querySelector('#gpir-protected-content');
      const shownReader = main?.dataset.gpirAuthorizedReaderId;
      const nextReader = nextSession?.user?.id;
      // JWT refresh does not change the edition or the reader. Do not
      // repeatedly destroy and reload already ALLOWed dashboards/media.
      if (!shouldRehydrateOnAuthChange({
        event, allowed:container?.dataset.gpirAuthState === 'allowed',
        authorizedReaderId:shownReader, nextReaderId:nextReader
      })) return;
      // A genuine account transition must never show the former account's
      // protected content while waiting for independent authorization.
      if (shownReader && nextReader && shownReader !== nextReader) {
        main.removeAttribute('data-gpir-authorized-reader-id');
        container.replaceChildren();
        container.dataset.gpirAuthState = 'verifying';
      }
      Promise.resolve().then(() => hydrateOnce(true));
    }).data?.subscription || null;
  }
  if (document.readyState === 'loading')
    window.addEventListener('DOMContentLoaded', () => { void startPublicationReader(); }, { once: true });
  else void startPublicationReader();
}

export { validSession };
