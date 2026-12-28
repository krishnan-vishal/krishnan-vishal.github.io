// Read-only discovery of GREEN, institution-classified sources from the existing
// authoritative registry. A source qualification is not an institutional endorsement.
const LIMIT = 20;
const MAX_ROWS = 2000;
const identity = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const clean = (value, max = 180) => typeof value === 'string' && value.trim().length <= max ? value.trim() : '';
const categoryPattern = /^(?:central bank|central banking|monetary authority|regulator|regulatory authority|financial regulator|banking regulator|payment regulator|payment association|payments association|fintech association|banking association|regional payment-system operator|statutory payment-system organisation|payment system operator|payment infrastructure|financial market infrastructure|clearing|settlement|scheme|money transfer operator|payment service provider|electronic money institution|card network|payment network|commercial bank|digital bank \/ neobank|aml \/ compliance technology|licensing \/ compliance consultancy|payments consultancy|exchange house|stablecoin issuer|wallet provider|international financial institution)(?:$|\s*[:–—-]\s*[^\r\n]+$)/i;

function officialUrl(value) {
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password || url.port ||
            !/^[a-z][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) ||
            /\.(local|internal|localhost|test|invalid)$/i.test(url.hostname) ||
            url.hostname === 'localhost') return null;
        return url.href;
    } catch { return null; }
}

export function initial(value) {
    const first = String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').trim()[0]?.toUpperCase();
    return /^[A-Z]$/.test(first || '') ? first : '#';
}

export function industryProjection(rows) {
    if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw Error('Industry registry bound exceeded');
    const groups = new Map();
    for (const row of rows) {
        if (row?.source_status !== 'GREEN' || !['T1', 'T1.5', 'T2', 'T3'].includes(row.trust_tier)) continue;
        const name = clean(row.source_name);
        const category = clean(row.category);
        const country = clean(row.country);
        const url = officialUrl(row.official_url);
        const sourceId = clean(row.source_id, 100);
        if (!name || !country || !categoryPattern.test(category) || !url || !/^[A-Za-z0-9_-]+$/.test(sourceId)) continue;
        const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
        const key = identity(name) + '\u0000' + identity(country);
        const card = { id: sourceId, name, country, category, officialUrl: url,
            regions: Array.isArray(row.region_tags) ? [...new Set(row.region_tags.map(v => clean(v, 80)).filter(Boolean))].sort() : [],
            initial: initial(name) };
        const old = groups.get(key);
        if (old && (old.host !== host || identity(old.card.category) !== identity(category))) {
            // Ambiguous identities cannot be silently combined or counted twice.
            old.conflict = true;
            continue;
        }
        if (!old) groups.set(key, { host, card, conflict: false });
        else {
            const regions = [...new Set([...old.card.regions, ...card.regions])].sort();
            if (card.id < old.card.id) old.card = card;
            old.card.regions = regions;
        }
    }
    return [...groups.values()].filter(x => !x.conflict).map(x => x.card)
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
            a.country.localeCompare(b.country, 'en') || a.id.localeCompare(b.id, 'en'));
}

export async function industryDirectory(params, access, load) {
    if (access !== 'ALLOW') return { access };
    const read = name => clean(params.get(name), 100);
    const letter = read('letter').toUpperCase();
    const region = read('region'), country = read('country'), category = read('category');
    const query = identity(read('q'));
    const page = Math.max(1, Math.min(100, Number.parseInt(read('page'), 10) || 1));
    const cards = industryProjection(await load());
    const matches = cards.filter(row => (!letter || row.initial === letter) &&
        (!region || row.regions.includes(region)) && (!country || row.country === country) &&
        (!category || row.category === category) &&
        (!query || identity([row.name, row.category, row.country, ...row.regions].join(' ')).includes(query)));
    const values = key => [...new Set(cards.flatMap(row => row[key] || []))].sort((a,b) => a.localeCompare(b, 'en'));
    return { access, total: matches.length, page, pageSize: LIMIT,
        regions: values('regions'), countries: values('country'), categories: values('category'),
        cards: matches.slice((page-1)*LIMIT, page*LIMIT) };
}
