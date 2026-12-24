import { filterVacancies, sortVacancies, vacancyAggregates, vacancyExpiryReason } from './open-positions-model.mjs';

const atlas = document.querySelector('#op-atlas');
const form = document.querySelector('#op-filters');
const status = document.querySelector('#op-status');
const countryFilter = form.elements.countryCode;
const labels = {
    REMOTE: 'Remote', HYBRID: 'Hybrid', ONSITE: 'On-site', NOT_STATED: 'Not stated',
    FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACT: 'Contract', FREELANCE: 'Freelancer',
    INTERNSHIP: 'Internship', TEMPORARY: 'Temporary', BUSINESS_LEADERSHIP: 'Business / leadership',
    IT_FRONTEND: 'IT · frontend', IT_BACKEND: 'IT · backend', IT_FULL_STACK: 'IT · full-stack',
    IT_OTHER: 'IT · other', BANKING_PAYMENTS: 'Banking / payments', PRODUCT_OPERATIONS: 'Product / operations',
    AML_RISK_COMPLIANCE: 'AML / risk / compliance', FINANCE_TREASURY: 'Finance / treasury',
    CYBER_AI_DATA: 'Cyber / AI / data', OTHER: 'Other'
};
const workIcons = { REMOTE: '⌂', HYBRID: '◫', ONSITE: '⌖', NOT_STATED: '?' };
let countries = [];
let records = [];
let configured = false;
let expiryTimer;

function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function flag(code) {
    if (!/^[A-Z]{2}$/.test(code || '')) return '';
    return String.fromCodePoint(...[...code].map(char => char.charCodeAt(0) + 127397));
}

function addFlag(parent, country) {
    const image = node('img', 'op-flag-art');
    image.src = `/assets/icons/flags/${country.countryCode.toLowerCase()}.svg`;
    image.alt = '';
    image.width = 24;
    image.height = 16;
    image.loading = 'lazy';
    image.addEventListener('error', () => {
        image.replaceWith(node('span', 'op-flag-fallback', flag(country.countryCode)));
    }, { once: true });
    parent.append(image);
}

function countryHue(code) {
    let value = 0;
    for (const char of code) value = (value * 31 + char.charCodeAt(0)) % 360;
    return String(value);
}

function setCount(id, count) {
    document.getElementById(id).textContent = String(count);
}

function option(select, value, text) {
    const item = node('option', '', text);
    item.value = value;
    select.append(item);
}

function configureFilters() {
    const regionNames = [...new Set(countries.map(country => country.region))].sort();
    const requested = new URLSearchParams(location.search);
    for (const region of regionNames) option(form.elements.region, region, region.replaceAll('_', ' '));
    if (regionNames.includes(requested.get('region'))) form.elements.region.value = requested.get('region');
    populateCountries(requested.get('countryCode') || '');
    if (requested.has('q')) form.elements.q.value = requested.get('q').slice(0, 120);
}

function populateCountries(selected = '') {
    const region = form.elements.region.value;
    const available = countries.filter(country => !region || country.region === region);
    countryFilter.replaceChildren(new Option('All countries', ''));
    for (const country of available) option(countryFilter, country.countryCode, country.country);
    countryFilter.disabled = available.length === 0;
    if (available.some(country => country.countryCode === selected)) countryFilter.value = selected;
}

function addCount(parent, value, label) {
    const item = node('span', 'op-country-count', `${value} ${label}`);
    parent.append(item);
}

function employerFlag(record) {
    if (!record.firmCountryEvidence?.url || !/^https:\/\//i.test(record.firmCountryEvidence.url) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(record.firmCountryEvidence.checkedAt || '')) return '';
    const country = countries.find(item => item.countryCode === record.hiringCountryCode);
    if (!country) return '';
    return country;
}

function renderJob(record) {
    const article = node('article', 'op-job');
    const title = node('h4', '', record.title);
    const employer = node('p', '', record.employer);
    article.append(node('span', 'op-work-mode', 'ENTITLED'), title, employer);
    const meta = node('div', 'op-job-meta');
    const firm = employerFlag(record);
    if (firm) {
        const firmLabel = node('span', 'op-firm-country');
        addFlag(firmLabel, firm);
        firmLabel.append(document.createTextNode(`Hiring organization · ${firm.country}`));
        meta.append(firmLabel);
    }
    meta.append(node('span', '', `Location · ${record.location}`));
    meta.append(node('span', '', `Experience · ${record.experienceYears === null ? 'Not stated' : record.experienceYears === 0 ? 'Fresher' : `${record.experienceYears}+ years`}`));
    meta.append(node('span', '', `Role · ${labels[record.roleFamily] || 'Other'}`));
    meta.append(node('span', '', `Employment · ${labels[record.employmentType] || 'Not stated'}`));
    const mode = node('span', 'op-work-mode', `${workIcons[record.workMode] || '?'} ${labels[record.workMode] || 'Not stated'}`);
    meta.append(mode);
    article.append(meta);
    if (record.summary) article.append(node('p', '', record.summary));
    const details = node('details');
    details.append(node('summary', '', 'Role details and evidence'));
    const detailList = document.createElement('dl');
    for (const [label, value] of [
        ['Skills', Array.isArray(record.skills) ? record.skills.join(', ') : ''],
        ['Compensation', record.compensation], ['Visa', record.visa], ['Relocation', record.relocation],
        ['Validated', record.source?.validatedAt], ['Source', record.source?.publisher],
        ['Evidence', record.source?.evidence]
    ]) {
        if (!value) continue;
        detailList.append(node('dt', '', label), node('dd', '', value));
    }
    const remaining = Math.max(0, Math.ceil((Date.parse(record.expiresAt) - Date.now()) / 86400000));
    detailList.append(node('dt', '', 'GPIR visibility remaining'), node('dd', '', `${remaining} day${remaining === 1 ? '' : 's'}`));
    details.append(detailList);
    article.append(details);
    const link = document.createElement('a');
    link.className = 'op-job-apply';
    link.href = record.applicationUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Apply at original listing';
    article.append(link);
    return article;
}

function renderCountry(country, countryRecords) {
    const section = node('details', 'op-country');
    section.style.setProperty('--country-hue', countryHue(country.countryCode));
    const summary = document.createElement('summary');
    const countryFlag = node('span', 'op-flag');
    if (country.countryCode) addFlag(countryFlag, country);
    summary.append(countryFlag, node('span', 'op-country-name', country.country));
    addCount(summary, countryRecords.length, 'active');
    section.append(summary);
    const body = node('div', 'op-country-body');
    const aggregate = vacancyAggregates(countryRecords);
    const roleMix = Object.entries(aggregate.roles).filter(([, count]) => count)
        .map(([role, count]) => `${labels[role] || role}: ${count}`).join(' · ') || 'None';
    const modeMix = Object.entries(aggregate.workModes).filter(([, count]) => count)
        .map(([mode, count]) => `${labels[mode] || mode}: ${count}`).join(' · ') || 'None';
    body.append(node('p', 'op-muted', `${aggregate.employers} hiring organizations · ${aggregate.newThisWeek} new this week`));
    body.append(node('p', 'op-distribution', `Roles · ${roleMix} | Work arrangements · ${modeMix}`));
    const scopedLink = document.createElement('a');
    scopedLink.href = `/pages/repository/open-positions.html?${new URLSearchParams({ region: country.region, countryCode: country.countryCode })}`;
    scopedLink.textContent = `View ${country.country} opportunity stream`;
    body.append(scopedLink);
    if (!countryRecords.length) body.append(node('p', 'op-empty', 'No verified active opportunities currently published for this country.'));
    else for (const record of countryRecords) body.append(renderJob(record));
    section.append(body);
    return section;
}

function renderAtlas() {
    clearTimeout(expiryTimer);
    const now = new Date();
    records = records.filter(record => !vacancyExpiryReason(record, now));
    let nextExpiry = Infinity;
    for (const record of records) {
        const deadline = record.deadline ? Date.parse(record.deadline + 'T00:00:00Z') + 86400000 : Infinity;
        nextExpiry = Math.min(nextExpiry, Date.parse(record.expiresAt),
            Date.parse(record.lastVerifiedAt) + 86400001, Number.isFinite(deadline) ? deadline : Infinity);
    }
    if (Number.isFinite(nextExpiry)) expiryTimer = setTimeout(renderAtlas, Math.max(0, nextExpiry - Date.now()));
    const filters = Object.fromEntries(new FormData(form).entries());
    const filtered = sortVacancies(filterVacancies(records, filters, now), filters.sort);
    const overall = vacancyAggregates(filtered, now);
    setCount('op-total', overall.active);
    setCount('op-new', overall.newThisWeek);
    setCount('op-employers', overall.employers);
    atlas.replaceChildren();
    const regionChoices = [...new Set(countries.map(country => country.region))].sort();
    for (const region of regionChoices) {
        if (form.elements.region.value && form.elements.region.value !== region) continue;
        const regionCountries = countries.filter(country => country.region === region &&
            (!countryFilter.value || country.countryCode === countryFilter.value));
        if (!regionCountries.length) continue;
        const regionRecords = filtered.filter(record => record.region === region);
        const regionAggregate = vacancyAggregates(regionRecords);
        const disclosure = node('details', 'op-region');
        if (region === form.elements.region.value || location.hash === `#${region.toLowerCase()}`) disclosure.open = true;
        const heading = document.createElement('summary');
        heading.append(node('h3', '', region.replaceAll('_', ' ')));
        heading.append(node('span', 'op-muted', `${regionAggregate.active} active · ${regionAggregate.newThisWeek} new this week · ${regionAggregate.employers} employers`));
        disclosure.append(heading);
        const body = node('div', 'op-region-body');
        const regionLink = document.createElement('a');
        regionLink.href = `/pages/repository/open-positions.html?${new URLSearchParams({ region })}`;
        regionLink.textContent = `View ${region.replaceAll('_', ' ')} opportunity stream`;
        body.append(regionLink);
        const grid = node('div', 'op-country-grid');
        for (const country of regionCountries) {
            const countryRecords = filtered.filter(record => record.region === country.region && (record.countryCode || '') === country.countryCode);
            grid.append(renderCountry(country, countryRecords));
        }
        body.append(grid);
        disclosure.append(body);
        atlas.append(disclosure);
    }
    status.textContent = overall.active
        ? `${overall.active} verified active opportunit${overall.active === 1 ? 'y' : 'ies'} match these filters.`
        : 'No verified active opportunities match these filters. Country and employer counts are based only on published active listings.';
}

function showEntitledGate(signedIn) {
    records = []; setCount('op-total',0); setCount('op-new',0); setCount('op-employers',0);
    status.textContent = 'ENTITLED · A GPIR subscription is required to view opportunities.';
    const action = node('a','op-empty',signedIn ? 'Manage subscription in My GPIR' : 'Sign in to GPIR');
    action.href = signedIn ? '/reader/my-gpir/' : '/reader/sign-in/?returnTo='+encodeURIComponent(location.pathname+location.search);
    atlas.replaceChildren(action);
}

async function loadData() {
    const config = window.GPIR_SUPABASE_PUBLIC_CONFIG;
    if (!config?.url || !config.publishableKey) throw Error('Vacancy relay unavailable');
    const endpoint = new URL('/functions/v1/gpir-source-directory?catalog=open-positions',config.url);
    if (endpoint.protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(endpoint.hostname)) throw Error('Vacancy relay unavailable');
    const session = await window.GPIRReaderAuth?.getSession?.();
    if (!session?.access_token) { showEntitledGate(false); return; }
    const headers = new Headers(); headers.set('apikey',config.publishableKey);
    headers.set('Authorization', 'Bearer '+session.access_token);
    const [positionsResponse, countriesResponse] = await Promise.all([
        fetch(endpoint, { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }),
        fetch('/assets/data/fx/country-currency-registry.json', { cache: 'force-cache' })
    ]);
    if (positionsResponse.status === 401 || positionsResponse.status === 403) {
        showEntitledGate(positionsResponse.status === 403); return;
    }
    if (!positionsResponse.ok || !countriesResponse.ok) throw new Error('Atlas data unavailable');
    const [positions, countryRegistry] = await Promise.all([positionsResponse.json(), countriesResponse.json()]);
    if (positions.schemaVersion !== '1.0' || positions.access !== 'ALLOW' || !Array.isArray(positions.records) ||
        !Array.isArray(countryRegistry.countries)) throw new Error('Atlas data invalid');
    countries = countryRegistry.countries
        .filter(country => /^[A-Z]{2}$/.test(country.countryCode || '') && country.country && country.region)
        .map(country => ({ country: country.country, countryCode: country.countryCode, region: country.region }));
    const safeHttps = value => {
        try {
            const url = new URL(value);
            return url.protocol === 'https:' && !url.username && !url.password;
        } catch { return false; }
    };
    const now = Date.now();
    countries.push({country:'Worldwide / location not confirmed',countryCode:'',region:'GLOBAL / UNSPECIFIED'});
    records = positions.records.filter(record => record?.accessClass === 'ENTITLED' && record?.status === 'ACTIVE' && record.id === record.dedupeKey &&
        record.source?.sourceId && record.source?.publisher && record.source?.evidence &&
        /^\d{4}-\d{2}-\d{2}$/.test(record.source?.validatedAt || '') &&
        safeHttps(record.source?.url) && safeHttps(record.applicationUrl) &&
        Number.isFinite(Date.parse(record.firstPublishedAt)) && Date.parse(record.firstPublishedAt) <= now &&
        Number.isFinite(Date.parse(record.expiresAt)) && Date.parse(record.expiresAt) > now &&
        Date.parse(record.expiresAt) <= Date.parse(record.firstPublishedAt) + 14 * 86400000 &&
        Number.isFinite(Date.parse(record.lastVerifiedAt)) && Date.parse(record.lastVerifiedAt) <= now && Date.parse(record.lastVerifiedAt) >= now - 86400000 && Array.isArray(record.skills));
    if (!configured) { configureFilters(); configured = true; }
    renderAtlas();
}

form.elements.region.addEventListener('change', () => { populateCountries(); renderAtlas(); });
countryFilter.addEventListener('change', renderAtlas);
form.addEventListener('input', renderAtlas);
form.addEventListener('reset', event => setTimeout(() => { populateCountries(); renderAtlas(); }, 0));
function refresh() { return loadData().catch(() => {
    clearTimeout(expiryTimer);
    records = []; setCount('op-total',0); setCount('op-new',0); setCount('op-employers',0);
    status.textContent = 'Verified opportunity data is temporarily unavailable; no estimated listings are shown.';
    atlas.replaceChildren(node('p', 'op-empty', 'The Career Atlas cannot load verified opportunity data right now.'));
}); }
refresh();
window.addEventListener('pageshow', event => { if (event.persisted && configured) renderAtlas(); });
setInterval(refresh,120000);

