import { vacancyRegisters } from './gpir-open-positions-register-config.mjs';

function plain(value) {
    return value.replace(/<[^>]*>/g, ' ')
        .replace(/&amp;|&nbsp;|&#160;/gi, entity => entity.toLowerCase() === '&amp;' ? '&' : ' ')
        .replace(/\s+/g, ' ').trim();
}

export function regulatorIdentity(value) {
    return value.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// A deployment reviews the policy inputs (legal identity, register and exact
// acquisition contract). Weekly evidence may satisfy that policy but cannot
// introduce or modify outbound origins, trusted classes or employer aliases.
export function regulatorPromotionPolicy(source) {
    const rule = source?.regulatoryQualification;
    if (!rule || rule.autoPromote !== true || source.sourceType !== 'OFFICIAL_EMPLOYER' ||
        source.paymentScope !== 'PAYMENTS' ||
        !['lever-postings-v0', 'smartrecruiters-postings-v1', 'teamtailor-rss-v1',
            'workable-public-v1', 'greenhouse-job-board-v1', 'official-careers-jsonld-v1'].includes(source.adapter) ||
        typeof rule.legalName !== 'string' || !regulatorIdentity(rule.legalName) ||
        typeof rule.classification !== 'string' || !rule.classification.trim()) return null;
    const register = vacancyRegisters.find(profile => profile.id === rule.registerId);
    if (!register || !['cbk-html', 'mas-print', 'mas-entity-html', 'austrac-network-html'].includes(register.format)) return null;
    return { rule, register };
}

export function regulatorPromotionMatch(policy, reports) {
    return reports.some(report => report.id === policy.register.id &&
        report.register === policy.register.url && report.scope === policy.register.scope &&
        report.countryCode === policy.register.countryCode && report.status === 'DISCOVERED' &&
        report.employers?.some(entry => regulatorIdentity(entry.employer) === regulatorIdentity(policy.rule.legalName) &&
            entry.classification === policy.rule.classification));
}

function cbkRows(html) {
    const entries = [...html.matchAll(/<div class="list-item list-office">\s*<h4>\s*<span class="counter">(\d+)\.<\/span>([^<]+)<\/h4>\s*<ul\b[^>]*>([\s\S]*?)<\/ul>/g)];
    const markers = html.match(/<div class="list-item list-office">/g) || [];
    if (!entries.length || entries.length !== markers.length ||
        entries.some((match, index) => Number(match[1]) !== index + 1))
        throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
    return entries.map(([, , name]) => ({ employer: plain(name), classification: 'Licensed exchange company' }));
}

function tableRows(html) {
    return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(([, row]) =>
        [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(([, cell]) => plain(cell)));
}

function masRows(html) {
    const rows = tableRows(html);
    const header = rows.find(row => row.some(cell => /^(?:organisation|institution) name$/i.test(cell)) &&
        row.some(cell => /licen[cs]e (?:type|status)/i.test(cell)));
    if (!header) throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
    const name = header.findIndex(cell => /^(?:organisation|institution) name$/i.test(cell));
    const classification = header.findIndex(cell => /licen[cs]e (?:type|status)/i.test(cell));
    const activity = header.findIndex(cell => /^activity(?:\/business type)?$/i.test(cell));
    if (activity < 0) throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
    return rows.slice(rows.indexOf(header) + 1).filter(row =>
        /^(?:Major|Standard) Payment Institution$/.test(row[classification]) &&
        /^(?:Cross-border Money Transfer Service|Merchant Acquisition Service|E-money Issuance Service|Digital Payment Token Service)$/i.test(row[activity]))
        .map(row => ({ employer: row[name], classification: row[classification], activity: row[activity] }));
}

function masEntity(html) {
    const names = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(([, value]) => plain(value));
    const category = [...html.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi)].map(([, value]) => plain(value))
        .filter(value => /^(Major|Standard) Payment Institution$/.test(value));
    const remittance = [...html.matchAll(/<h4\b[^>]*>([\s\S]*?)<\/h4>/gi)].map(([, value]) => plain(value))
        .includes('Cross-border Money Transfer Service');
    if (names.length !== 1 || !names[0] || category.length !== 1 || !remittance)
        throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
    return [{ employer: names[0], classification: category[0], activity: 'Cross-border Money Transfer Service' }];
}

function austracRows(html) {
    const table = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].find(match =>
        /^Registered Remittance Network Providers$/i.test(tableRows(match[0])[0]?.join(' ').trim() || ''));
    if (!table) throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
    const rows = tableRows(table[0]).slice(1);
    if (rows.some(row => row.length !== 1 || !row[0])) throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
    return rows.map(([employer]) => ({ employer, classification: 'Registered remittance network provider' }));
}

export async function readCbuaeSnapshot(response, register, loadPdf = () => import('npm:unpdf@3.1.0')) {
    const reader = response.body?.getReader();
    if (!reader) throw Error('VACANCY_REGULATOR_UNAVAILABLE');
    const chunks = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > 2_000_000) {
                await reader.cancel();
                throw Error('VACANCY_REGULATOR_RESPONSE_LIMIT');
            }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw Error('VACANCY_REGULATOR_UNAVAILABLE');
    const { getDocumentProxy } = await loadPdf();
    const pdf = await getDocumentProxy(bytes, { maxImageSize: 1_000_000 });
    try {
        if (!Number.isInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > 50)
            throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
        const rows = [];
        for (let page = 1; page <= pdf.numPages; page++) {
            const content = await (await pdf.getPage(page)).getTextContent();
            const line = content.items.map(item => typeof item.str === 'string' ? item.str : '').join(' ').replace(/\s+/g, ' ');
            if (page === 1 && !line.toLowerCase().includes(register.edition.toLowerCase()))
                throw Error('VACANCY_REGULATOR_EDITION_MISMATCH');
            for (const match of line.matchAll(/(?:^|\s)\d{1,3}\s+([A-Za-z][A-Za-z0-9 .&'()/,-]{1,179}?)\s+(Exchange Business|Retail Payment Services|Stored Value Facility)\s+(?:(?:[ABC]|National Company|Foreign Company)\s+)?(?:Abu Dhabi|Dubai|Sharjah|Ajman|Ras Al Khaimah|Fujairah|Umm Al Quwain)\s+(\d{2}(?:\.\d{2}){2}\.\d{3}\.\d{4}\.\d{2})\b/gi))
                rows.push({ employer: match[1].trim(), classification: match[2], registrationId: match[3] });
        }
        return rows;
    } finally { await pdf.loadingTask.destroy(); }
}

async function fetchRegister(register, fetchImpl, readPdf) {
    if (register.format === 'official-reference') return { status: 'UNQUALIFIED_INTERFACE' };
    const pdf = register.format === 'pdf';
    const response = await fetchImpl(register.url, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { accept: pdf ? 'application/pdf' : 'text/html' }
    });
    if (!response.ok || (response.url && response.url !== register.url) ||
        !(pdf ? /^application\/pdf\b/i : /^text\/html\b/i).test(response.headers.get('content-type') || ''))
        throw Error('VACANCY_REGULATOR_UNAVAILABLE');
    if (pdf) {
        if (!readPdf) throw Error('VACANCY_REGULATOR_UNAVAILABLE');
        return { status: 'SNAPSHOT', rows: await readPdf(response, register) };
    }
    const reader = response.body?.getReader();
    if (!reader) throw Error('VACANCY_REGULATOR_UNAVAILABLE');
    const decoder = new TextDecoder();
    let length = 0;
    let document = '';
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > 2_000_000) {
                await reader.cancel();
                throw Error('VACANCY_REGULATOR_RESPONSE_LIMIT');
            }
            document += decoder.decode(value, { stream: true });
        }
        document += decoder.decode();
    } finally {
        reader.releaseLock();
    }
    const parse = { 'cbk-html': cbkRows, 'mas-print': masRows, 'mas-entity-html': masEntity,
        'austrac-network-html': austracRows }[register.format];
    return { status: 'DISCOVERED', rows: parse(document) };
}

export async function discoverVacancyRegulators(fetchImpl = fetch, readPdf) {
    return Promise.all(vacancyRegisters.map(async register => {
        const { id, regulator, countryCode, scope = null } = register;
        const base = { id, regulator, countryCode, scope, register: register.url };
        try {
            const result = await fetchRegister(register, fetchImpl, readPdf);
            if (!result.rows) return { ...base, status: result.status };
            if (!result.rows.length) throw Error('VACANCY_REGULATOR_INVENTORY_INCOMPLETE');
            const employers = new Map();
            for (const row of result.rows) {
                if (typeof row.employer !== 'string' || !row.employer.trim() || row.employer.length > 220 ||
                    /[<>\r\n]/.test(row.employer)) throw Error('VACANCY_REGULATOR_INVENTORY_IDENTITY');
                const identity = row.registrationId || regulatorIdentity(row.employer);
                if (!identity) throw Error('VACANCY_REGULATOR_INVENTORY_IDENTITY');
                const previous = employers.get(identity);
                if (previous && regulatorIdentity(previous.employer) !== regulatorIdentity(row.employer))
                    throw Error('VACANCY_REGULATOR_INVENTORY_IDENTITY');
                if (!previous) employers.set(identity, { employer: row.employer, classification: row.classification,
                    activities: row.activity ? [row.activity] : [] });
                else if (row.activity && !previous.activities.includes(row.activity)) previous.activities.push(row.activity);
            }
            return { ...base, status: result.status, employers: [...employers.values()] };
        } catch {
            return { ...base, status: 'UNAVAILABLE' };
        }
    }));
}
