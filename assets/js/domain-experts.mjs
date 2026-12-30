const get = id => document.getElementById('expert-' + id);
const form = get('filters');
const cards = get('regional-cards');
const detail = get('profile');
const heading = get('detail-title');
const status = get('status');
const regions = ['APAC','CIS','SEPA / Europe / UK','South Asia','Americas','LATAM','Africa','GCC / Middle East'];
const geography = {
  "APAC": "Australia|Brunei|Cambodia|China|Fiji|Hong Kong|Indonesia|Japan|Kiribati|Laos|Macau|Malaysia|Marshall Islands|Micronesia|Mongolia|Myanmar|Nauru|New Zealand|North Korea|Palau|Papua New Guinea|Philippines|Samoa|Singapore|Solomon Islands|South Korea|Taiwan|Thailand|Timor-Leste|Tonga|Tuvalu|Vanuatu|Vietnam",
  "CIS": "Armenia|Azerbaijan|Belarus|Georgia|Kazakhstan|Kyrgyzstan|Moldova|Russia|Tajikistan|Turkmenistan|Ukraine|Uzbekistan",
  "SEPA / Europe / UK": "Albania|Andorra|Austria|Belgium|Bosnia and Herzegovina|Bulgaria|Croatia|Cyprus|Czechia|Denmark|Estonia|Finland|France|Germany|Greece|Hungary|Iceland|Ireland|Italy|Kosovo|Latvia|Liechtenstein|Lithuania|Luxembourg|Malta|Monaco|Montenegro|Netherlands|North Macedonia|Norway|Poland|Portugal|Romania|San Marino|Serbia|Slovakia|Slovenia|Spain|Sweden|Switzerland|United Kingdom|Vatican City",
  "South Asia": "Afghanistan|Bangladesh|Bhutan|India|Maldives|Nepal|Pakistan|Sri Lanka",
  "Americas": "Canada|United States",
  "LATAM": "Antigua and Barbuda|Argentina|Bahamas|Barbados|Belize|Bolivia|Brazil|Chile|Colombia|Costa Rica|Cuba|Dominica|Dominican Republic|Ecuador|El Salvador|Grenada|Guatemala|Guyana|Haiti|Honduras|Jamaica|Mexico|Nicaragua|Panama|Paraguay|Peru|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Suriname|Trinidad and Tobago|Uruguay|Venezuela",
  "Africa": "Algeria|Angola|Benin|Botswana|Burkina Faso|Burundi|Cabo Verde|Cameroon|Central African Republic|Chad|Comoros|Democratic Republic of the Congo|Republic of the Congo|Djibouti|Egypt|Equatorial Guinea|Eritrea|Eswatini|Ethiopia|Gabon|Gambia|Ghana|Guinea|Guinea-Bissau|Ivory Coast|Kenya|Lesotho|Liberia|Libya|Madagascar|Malawi|Mali|Mauritania|Mauritius|Morocco|Mozambique|Namibia|Niger|Nigeria|Rwanda|Sao Tome and Principe|Senegal|Seychelles|Sierra Leone|Somalia|South Africa|South Sudan|Sudan|Tanzania|Togo|Tunisia|Uganda|Zambia|Zimbabwe",
  "GCC / Middle East": "Bahrain|Iran|Iraq|Israel|Jordan|Kuwait|Lebanon|Oman|Palestine|Qatar|Saudi Arabia|Syria|Turkey|United Arab Emirates|Yemen"
};
function countryOptions(published = []) {
    const region = filters.get('region');
    const names = region ? (geography[region] || '').split('|') : Object.values(geography).flatMap(value => value.split('|'));
    return [...new Set([...names, ...published].filter(Boolean))].sort((a,b) => a.localeCompare(b));
}
const profileId = new URLSearchParams(location.search).get('profile') || '';
let activeView = profileId ? 'alphabet' : 'profiles';
let filters = new URLSearchParams(profileId ? { profile: profileId } : {});
let selectedButton = null;
let pending = null;
let session;
const route = '/pages/intelligence/domain-experts.html';

function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
}

function safeUrl(raw) {
    try {
        const url = new URL(raw);
        if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
    } catch {}
    return null;
}

function link(raw, label) {
    const url = safeUrl(raw);
    if (!url) return element('span', label);
    const anchor = element('a', label);
    anchor.href = url;
    anchor.rel = 'noopener noreferrer';
    return anchor;
}

function claim(item) {
    const node = element('p', [item.period, item.text].filter(Boolean).join(' · '));
    if (item.source) {
        const citation = element('small');
        citation.append(link(item.source.url, item.source.publisher), ' · Checked ' + item.source.checkedAt);
        node.append(citation);
    }
    return node;
}

// A flag is a sourced nationality, never a guess from a name or workplace.
function nameWithFlag(node, card) {
    const nationality=card.nationality;
    if (nationality && /^[A-Z]{2}$/.test(nationality.code) && nationality.label &&
        safeUrl(nationality.source?.url) && nationality.source?.publisher) {
        const flag=element('img');
        flag.className='expert-nationality-flag';
        flag.src='/assets/icons/flags/'+nationality.code.toLowerCase()+'.svg';
        flag.alt=nationality.label+' nationality';
        flag.title=nationality.label+' nationality';
        flag.width=24; flag.height=16;
        flag.addEventListener('error',()=>flag.remove(),{once:true});
        node.append(flag);
    }
    node.append(element('span',card.name));
    node.classList.add('expert-name');
    return node;
}
function experienceYears(card) {
    const value=card.verifiedYears;
    const n=typeof value==='number' ? value : typeof value==='string' && /^\d{1,3}$/.test(value) ? Number(value) : NaN;
    return Number.isInteger(n) && n>=16 ? n : null;
}
function initials(name) {
    return name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('');
}

function portraitNode(card) {
    const fallback = element('span', initials(card.name));
    fallback.className = 'expert-initials';
    fallback.setAttribute('aria-hidden','true');
    const url = safeUrl(card.portrait?.url);
    if (!url || !card.portrait.identityConfirmed || !card.portrait.reuseLicense) return fallback;
    const image = element('img');
    image.className = 'expert-portrait';
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => image.replaceWith(fallback), {once:true});
    image.src = url;
    return image;
}
// Identical visual badge for regional, alphabetical and selected profile views.
function badgeCopy(card, nameNode) {
    const info = element(nameNode.tagName === 'H2' ? 'div' : 'span');
    info.className = 'expert-badge-copy';
    nameNode.replaceChildren();
    nameWithFlag(nameNode, card);
    const employer = card.employer === 'Bank for International Settlements' ? 'BIS' : card.employer;
    const role = element('span', [card.title, employer].filter(Boolean).join(' · '));
    role.className = 'expert-badge-role';
    if (card.employer) role.title = card.employer;
    info.append(nameNode, role);
    const years = experienceYears(card);
    if (years !== null) {
        const experience = element('span', years + ' years of verified experience');
        experience.className = 'expert-badge-experience';
        info.append(experience);
    }
    const keywords = element('span');
    keywords.className = 'expert-badge-tags';
    for (const topic of (card.topics || []).slice(0, 3)) keywords.append(element('span', topic));
    if (keywords.childElementCount) info.append(keywords);
    return info;
}
function showProfile(card, button, focus = true) {
    selectedButton?.removeAttribute('aria-current');
    selectedButton = button;
    button.setAttribute('aria-current', 'true');
    get('placeholder').hidden = true;
    get('browser').classList.add('has-profile');
    detail.replaceChildren();
    const identity = element('div');
    identity.className = 'expert-reference-badge expert-selected-badge';
    identity.append(portraitNode(card), badgeCopy(card, heading));
    const tabs = element('div');
    tabs.className = 'expert-profile-tabs';
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','Profile details');
    const panels = element('div');
    panels.className = 'expert-profile-panels';
    const all = [];
    function panel(title, render) {
        const tab = element('button',title);
        tab.type='button';
        tab.setAttribute('aria-pressed','false');
        const section = element('section');
        section.className='expert-profile-panel';
        section.hidden=true;
        render(section);
        tabs.append(tab);
        panels.append(section);
        all.push([tab,section]);
        tab.addEventListener('click',()=>activate(tab));
    }
    function activate(target) {
        for (const [tab,section] of all) {
            tab.setAttribute('aria-pressed',String(tab===target));
            section.hidden=tab!==target;
        }
    }
    function block(label,items,container) {
        if (!items?.length) return;
        const group=element('section');
        group.className='expert-claim-panel';
        group.append(element('h3',label),...items.map(claim));
        container.append(group);
    }
    function expertise(container) {
        const group=element('section');
        group.className='expert-claim-panel';
        group.append(element('h3','Key expertise'));
        const tags = element('div');
        tags.className='expert-tags';
        for (const topic of card.topics || []) tags.append(element('span',topic));
        group.append(tags);
        container.append(group);
    }
    function sourcePanel(container) {
        const official = element('p');
        official.append(link(card.officialBio.url,'Official biography · '+card.officialBio.publisher),
            ' · Checked '+card.officialBio.checkedAt);
        const group=element('section');
        group.className='expert-claim-panel';
        group.append(element('h3','Verification & official sources'),official,element('p','Last reviewed '+card.checkedAt));
        if (card.linkedin?.identityConfirmed) group.append(link(card.linkedin.url,'LinkedIn profile'));
        if (card.nationality?.source && safeUrl(card.nationality.source.url)) {
            const nationality=element('p',card.nationality.label+' nationality · ');
            nationality.append(link(card.nationality.source.url,card.nationality.source.publisher),
                ' · Checked '+card.nationality.source.checkedAt);
            group.append(nationality);
        }
        if (card.tenureEvidence) group.append(claim(card.tenureEvidence));
        if (card.portrait?.identityConfirmed && card.portrait.reuseLicense && safeUrl(card.portrait.url)) {
            const credit = element('p', 'Portrait · ' + card.portrait.reuseLicense + ' · ');
            credit.append(link(card.portrait.url, 'Image source'));
            group.append(credit);
        }
        container.append(group);
    }
    panel('Overview', section => {
        block('Professional summary',[card.summary],section);
        expertise(section);
        block('Industry contribution',[card.contribution],section);
    });
    panel('Highlights',section=>block('Career highlights', (card.career || []).slice(-3).reverse(),section));
    panel('Credentials',section=>{block('Qualifications',card.qualifications,section); if(!card.qualifications?.length) section.append(element('p','No additional qualifications published.'));});
    panel('Recognition',section=>{block('Significant contribution',[card.contribution],section);block('Public recognition',card.recognition,section);});
    panel('Sources',section=>{sourcePanel(section);block('Correction history',card.corrections,section);});
    activate(all[0][0]);
    const back = element('button','Back to selected result');
    back.type='button';back.className='expert-back';
    back.addEventListener('click',()=>selectedButton?.focus());
    detail.append(identity,tabs,panels,back);
    if (/^gpir-expert:[0-9a-f]{32}$/.test(card.id || '')) {
        const permalink = element('a','Permanent profile link');
        permalink.href = route + '?profile=' + encodeURIComponent(card.id);
        permalink.className = 'expert-permalink';
        detail.append(permalink);
    }
    if (focus) {
        heading.focus({preventScroll:true});
        heading.scrollIntoView({block:'nearest'});
    }
}

function resetProfile() {
    selectedButton = null;
    get('browser').classList.remove('has-profile');
    // Restore the heading before clearing the selected badge that owns it.
    detail.parentElement.insertBefore(heading, get('placeholder'));
    heading.classList.remove('expert-name');
    heading.textContent = 'Expert profile';
    get('placeholder').hidden = false;
    detail.replaceChildren();
}
/**
 * @param {string} name
 * @param {string[]} values
 */
function options(name, values) {
    const control = form.elements.namedItem(name);
    const selected = filters.get(name) || '';
    control.replaceChildren(control.options[0], ...values.map(value => new Option(value, value)));
    control.value = selected;
}

function showView(view) {
    activeView = view;
    const byDomain = view === 'domain';
    get('show-domain').setAttribute('aria-pressed', String(byDomain));
    get('show-profiles').setAttribute('aria-pressed', String(view === 'profiles'));
    get('show-alphabet').setAttribute('aria-pressed', String(view === 'alphabet'));
    get('alphabet').hidden = view !== 'alphabet';
    get('domains').hidden = !byDomain;
    get('browser').hidden = byDomain;
}

function personButton(p) {
    const button = element('button');
    button.className = 'expert-person-card expert-reference-badge';
    button.append(portraitNode(p), badgeCopy(p, element('strong')));
    button.type = 'button';
    button.addEventListener('click', () => showProfile(p, button));
    return button;
}

function renderAlphabeticalCards(profiles) {
    cards.replaceChildren();
    // SQL already sorted by canonical sort key and ID across page boundaries.
    let selected = null;
    const requested = filters.get('profile');
    for (const p of profiles) {
        const panel=element('div');
        panel.className='region-card has-people expert-alphabet-card';
        const button=personButton(p);
        panel.append(button); cards.append(panel);
        if (requested === p.id || (!requested && !selected)) selected = [p,button];
    }
    if (selected) showProfile(selected[0],selected[1],false);
    if (!profiles.length) cards.append(element('p',requested ? 'This profile is not currently published or available.' : 'No published profiles match these selections.'));
}

function buildAlphabet() {
    for (const letter of ['', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']) {
        const button=element('button',letter || 'All');
        button.type='button';
        button.dataset.letter=letter;
        button.setAttribute('aria-pressed','false');
        button.addEventListener('click',()=>{
            filters.delete('profile'); filters.delete('page');
            if (letter) filters.set('letter',letter); else filters.delete('letter');
            load();
        });
        get('alphabet').append(button);
    }
}

function renderRegionalCards(profiles, jurisdictions) {
    cards.replaceChildren();
    const grouped = new Map((filters.get('region') ? [filters.get('region')] : regions).map(region => [region, []]));
    for (const p of profiles) {
        const region = filters.get('region') || p.regions?.[0] || 'Global';
        if (!grouped.has(region)) grouped.set(region, []);
        grouped.get(region).push(p);
    }
    const regionOrder = regions;
    let first = null;
    const sorted = [...grouped.entries()].sort((a, b) => {
        const ia = regionOrder.indexOf(a[0]);
        const ib = regionOrder.indexOf(b[0]);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    for (const [region, people] of sorted) {
        people.sort((a, b) => (a.sortKey || a.name || '').localeCompare(b.sortKey || b.name || ''));
        const card = element('div');
        card.className = 'region-card' + (people.length ? ' has-people' : ' is-empty');
        card.append(element('h3', region));
        card.append(element('p', people.length ? people.length + (people.length===1?' profile':' profiles') : 'No profiles yet'));
        const list = element('ul');
        for (const p of people) {
            const row = element('li');
            const button = personButton(p);
            if (!first) first=[p,button];
            row.append(button);
            list.append(row);
        }
        if(people.length) card.append(list);
        cards.append(card);
    }
    if (first) showProfile(first[0], first[1], false);
}

function renderDomains(topics) {
    const list = get('domain-list');
    list.replaceChildren();
    get('domains-empty').hidden = topics.length > 0;
    for (const topic of topics) {
        const row = element('li');
        const button = element('button', topic);
        button.type = 'button';
        button.addEventListener('click', () => {
            form.reset();
            filters = new URLSearchParams({ topic });
            showView('profiles');
            get('results-title').focus();
            load();
        });
        row.append(button);
        list.append(row);
    }
}

async function load() {
    pending?.abort();
    const request = new AbortController();
    pending = request;
    const params = new URLSearchParams(filters);
    params.set('catalog', 'experts');
    get('metrics').hidden = true;
    status.textContent = 'Loading directory…';
    cards.replaceChildren();
    get('pagination').hidden = true;
    resetProfile();
    get('browser').setAttribute('aria-busy', 'true');
    const config = window.GPIR_SUPABASE_PUBLIC_CONFIG;
    try {
        if (!config?.url || !config.publishableKey) throw Error('Unavailable');
        const headers = new Headers();
        headers.set('apikey', config.publishableKey);
        if (session?.access_token) headers.set('authorization', 'Bearer ' + session.access_token);
        const response = await fetch(config.url + '/functions/v1/gpir-source-directory?' + params, {
            headers, cache: 'no-store', signal: request.signal
        });
        if (!response.ok) throw Error('Unavailable');
        const data = await response.json();
        if (request.signal.aborted) return;
        if (data.access === 'DENY' || data.access === 'UNAUTHENTICATED') {
            get('metrics').hidden = get('browser').hidden = get('domains').hidden = get('views').hidden = true;
            const access = get('access');
            const action = access.querySelector('a');
            if (data.access === 'DENY') {
                action.textContent = 'Manage subscription in My GPIR';
                action.href = '/reader/my-gpir/';
            } else {
                action.textContent = 'Sign in to access the subscriber directory';
                action.href = '/reader/sign-in/?returnTo=' + encodeURIComponent(route + (filters.has('profile') ? '?profile=' + encodeURIComponent(filters.get('profile')) : ''));
            }
            access.hidden = false;
            status.textContent = 'The expert directory requires a GPIR subscription.';
            return;
        }
        if (data.access !== 'ALLOW' || !Array.isArray(data.cards)) throw Error('Unavailable');
        get('access').hidden = true;
        get('views').hidden = false;
        get('metrics').hidden = false;
        get('metrics-total').textContent = String(data.total);
        get('metrics-regions').textContent = String(regions.length);
        get('metrics-domains').textContent = String((data.topics || []).length);
        showView(activeView);
        renderDomains(data.topics || []);
        options('region', [...new Set([...regions, ...(data.regions || [])])]);
        options('jurisdiction', countryOptions(data.jurisdictions || []));
        get('results-title').textContent = activeView === 'alphabet' ? 'Published professionals · A–Z' : "Who's Who · Global and Regional";
        for (const button of get('alphabet').children) button.setAttribute('aria-pressed',
            String(!filters.has('profile') && button.dataset.letter === (filters.get('letter') || '')));
        if (activeView === 'alphabet') renderAlphabeticalCards(data.cards);
        else renderRegionalCards(data.cards, data.jurisdictions || []);
        const page = Number(filters.get('page') || 1);
        const total = data.total;
        status.textContent = total + ' matching published expert profiles.';
        get('page-label').textContent = total ? 'Page ' + page + ' of ' + Math.ceil(total / 20) : 'No results';
        get('previous').disabled = page <= 1;
        get('next').disabled = page * 20 >= total || page >= 1000;
        get('pagination').hidden = total <= 20;
    } catch {
        if (!request.signal.aborted) status.textContent = 'The directory is temporarily unavailable. Reload the page to try again.';
    } finally {
        if (!request.signal.aborted) get('browser').removeAttribute('aria-busy');
    }
}

form.elements.namedItem('region').addEventListener('change', () => {
    form.elements.namedItem('jurisdiction').value = '';
    const letter = filters.get('letter');
    filters = new URLSearchParams([...new FormData(form)].filter(([, value]) => value.trim()));
    if (activeView === 'alphabet' && letter) filters.set('letter',letter);
    options('jurisdiction', countryOptions());
    load();
});
form.addEventListener('submit', event => {
    event.preventDefault();
    const letter = filters.get('letter');
    filters = new URLSearchParams([...new FormData(form)].filter(([, value]) => value.trim()));
    if (activeView === 'alphabet' && letter) filters.set('letter',letter);
    load();
});
form.addEventListener('reset', () => {
    if (activeView === 'domain') return;
    filters = new URLSearchParams();
    queueMicrotask(() => load());
});
for (const [id, delta] of [['previous', -1], ['next', 1]]) {
    get(id).addEventListener('click', () => {
        filters.set('page', String(Math.max(1, Math.min(1000, Number(filters.get('page') || 1) + delta))));
        load();
    });
}
get('show-domain').addEventListener('click', () => showView('domain'));
get('show-profiles').addEventListener('click', () => {
    filters.delete('letter'); filters.delete('profile'); filters.delete('page');
    showView('profiles'); load();
});
get('show-alphabet').addEventListener('click', () => {
    filters.delete('page'); filters.delete('profile');
    showView('alphabet'); load();
});
buildAlphabet();
try {
    session = await window.GPIRReaderAuth?.sessionReady;
} catch {}
load();
