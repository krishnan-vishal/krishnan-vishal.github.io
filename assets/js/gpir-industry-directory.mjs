const get = id => document.getElementById('industry-' + id);
const route = '/pages/intelligence/trusted-source-network.html?view=industry';
const form = get('filters'), letters = get('letters'), cards = get('cards');
let filters = new URLSearchParams(), pending, session;
document.body.classList.add('industry-mode');
document.getElementById('source-network-main').hidden = true;
get('directory').hidden = false;
document.title = 'Industry Directory · FINTECHOISIS GPIR';
document.querySelector('.mast h1').textContent = 'Global Industry Directory';
document.getElementById('entryContext').textContent = 'Registry-qualified institutions · A–Z';
for (const link of document.querySelectorAll('[data-reader-auth-action]')) {
    if (link instanceof HTMLAnchorElement && link.href.includes('returnTo='))
        link.href = link.href.split('?')[0] + '?returnTo=' + encodeURIComponent(route);
}
function node(tag, text) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    return element;
}
function options(name, values) {
    const select = form.elements.namedItem(name);
    select.replaceChildren(select.options[0], ...values.map(v => new Option(v, v)));
    select.value = filters.get(name) || '';
}
function buildLetters() {
    for (const letter of ['', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#']) {
        const button = node('button', letter || 'All');
        button.type = 'button';
        button.dataset.letter = letter;
        button.setAttribute('aria-pressed', String(letter === (filters.get('letter') || '')));
        button.addEventListener('click', () => {
            if (letter) filters.set('letter', letter); else filters.delete('letter');
            filters.delete('page');
            load();
        });
        letters.append(button);
    }
}
function officialUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url.href : null;
    } catch { return null; }
}
function renderCard(row) {
    const card = node('article');
    card.className = 'industry-card';
    card.append(node('h3', row.name), node('p', row.category), node('p', row.country),
        node('small', (row.regions || []).join(' · ')), node('small', 'GREEN source registry'));
    const url = officialUrl(row.officialUrl);
    if (url) {
        const link = node('a', 'Official source');
        link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        card.append(link);
    }
    return card;
}
async function load() {
    pending?.abort();
    const request = new AbortController(); pending = request;
    cards.replaceChildren(); get('browser').hidden = true;
    get('access').hidden = true; get('pagination').hidden = true;
    get('status').textContent = 'Loading current registry directory…';
    try {
        const config = window.GPIR_SUPABASE_PUBLIC_CONFIG;
        if (!config?.url || !config.publishableKey) throw Error('Unavailable');
        const params = new URLSearchParams(filters);
        params.set('catalog','industry');
        const headers = new Headers();
        headers.set('apikey', config.publishableKey);
        if (session?.access_token) headers.set('authorization','Bearer '+session.access_token);
        const response = await fetch(config.url+'/functions/v1/gpir-source-directory?'+params,
            { headers, cache:'no-store', signal:request.signal });
        if (!response.ok) throw Error('Unavailable');
        const data = await response.json();
        if (request.signal.aborted) return;
        if (data.access === 'DENY' || data.access === 'UNAUTHENTICATED') {
            get('access').hidden = false;
            const action = get('access').querySelector('a');
            action.textContent = data.access === 'DENY' ? 'Manage subscription in My GPIR' : 'Sign in to access the directory';
            action.href = data.access === 'DENY' ? '/reader/my-gpir/' : '/reader/sign-in/?returnTo='+encodeURIComponent(route);
            get('status').textContent = 'The full Industry Directory requires a GPIR subscription.';
            return;
        }
        if (data.access !== 'ALLOW' || !Array.isArray(data.cards) || !Number.isSafeInteger(data.total) ||
            !Number.isSafeInteger(data.page) || data.pageSize !== 20 ||
            ![data.regions,data.countries,data.categories].every(Array.isArray)) throw Error('Invalid response');
        options('region',data.regions); options('country',data.countries); options('category',data.categories);
        for (const button of letters.children) button.setAttribute('aria-pressed',String(button.dataset.letter === (filters.get('letter') || '')));
        cards.append(...data.cards.map(renderCard));
        if (!data.cards.length) cards.append(node('p','No registry-qualified institutions match these selections.'));
        get('status').textContent = data.total+' matching registry-qualified institution'+(data.total===1?'':'s')+'.';
        get('browser').hidden = false;
        get('page-label').textContent = 'Page '+data.page+' of '+Math.max(1,Math.ceil(data.total/20));
        get('previous').disabled = data.page<=1;
        get('next').disabled = data.page*20>=data.total || data.page>=100;
        get('pagination').hidden = data.total<=20;
    } catch {
        if (!request.signal.aborted) get('status').textContent = 'The Industry Directory is temporarily unavailable.';
    }
}
form.addEventListener('submit', event => {
    event.preventDefault();
    const letter = filters.get('letter');
    filters = new URLSearchParams([...new FormData(form)].filter(([,v])=>v.trim()));
    if (letter) filters.set('letter',letter);
    load();
});
form.addEventListener('reset',()=>{ filters = new URLSearchParams(); queueMicrotask(load); });
for (const [id, delta] of [['previous',-1],['next',1]])
    get(id).addEventListener('click',()=>{ filters.set('page',String(Math.max(1,Math.min(100,Number(filters.get('page')||1)+delta))));load(); });
buildLetters();
try { session = await window.GPIRReaderAuth?.sessionReady; } catch {}
load();
