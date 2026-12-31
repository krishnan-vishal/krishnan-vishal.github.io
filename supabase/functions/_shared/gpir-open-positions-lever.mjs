// Official employer posting inventory, never submit applications or collect applicant data.
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const MAX_RESPONSE_BYTES = 5_000_000;
const cleanText = (value, limit = 180) => typeof value === 'string'
    ? value.trim().replace(/\s+/g, ' ').slice(0, limit)
    : '';

function countryFromRegistry(code, registry) {
    if (typeof code !== 'string' || !/^[A-Z]{2}$/.test(code)) return null;
    return registry.find(country => country?.countryCode === code) || null;
}

function countryInLabel(label, registry) {
    const parts = label.toLowerCase().split(/[,/|;()·—]/).map(part => part.trim()).filter(Boolean);
    const matches = new Set();
    for (const part of parts) {
        for (const country of registry) {
            if (part === country?.country?.toLowerCase() || part === country?.countryCode?.toLowerCase()) {
                matches.add(country.countryCode);
            }
        }
    }
    return matches.size === 1 ? registry.find(country => country.countryCode === [...matches][0]) : null;
}

function vacancyCountry(explicitCode, labels, registry) {
    const labelCountries = labels.map(label => countryInLabel(label, registry));
    const identifiedCodes = new Set(labelCountries.filter(Boolean).map(country => country.countryCode));
    if (identifiedCodes.size > 1) return null;

    const explicitCountry = countryFromRegistry(explicitCode, registry);
    if (explicitCountry) {
        if (identifiedCodes.size === 1 && !identifiedCodes.has(explicitCountry.countryCode)) return null;
        return explicitCountry;
    }

    if (labels.length && labelCountries.every(Boolean) && identifiedCodes.size === 1) {
        return labelCountries[0];
    }
    return null;
}

export function roleFor(title, team) {
    const value = `${title} ${team}`.toLowerCase();
    for (const [pattern, role] of [
        [/\b(front[- ]?end|ui engineer)\b/, 'IT_FRONTEND'],
        [/\b(back[- ]?end|server[- ]side)\b/, 'IT_BACKEND'],
        [/\bfull[- ]?stack\b/, 'IT_FULL_STACK'],
        [/\b(cyber|data scientist|data engineer|machine learning)\b/, 'CYBER_AI_DATA'],
        [/\b(software|developer|engineer|devops|technology|technical|qa)\b/, 'IT_OTHER'],
        [/\b(compliance|aml|risk|fraud|kyc|sanctions)\b/, 'AML_RISK_COMPLIANCE'],
        [/\b(treasury|finance|accounting|accountant)\b/, 'FINANCE_TREASURY'],
        [/\b(payments|remittance|banking|settlement)\b/, 'BANKING_PAYMENTS'],
        [/\b(product|operations|customer success|support)\b/, 'PRODUCT_OPERATIONS'],
        [/\b(business|sales|marketing|partnership|director|executive|manager)\b/, 'BUSINESS_LEADERSHIP']
    ]) {
        if (pattern.test(value)) return role;
    }
    return 'OTHER';
}

export function experienceFor(value) {
    if (/\b\d{1,2}\s*(?:\+|[-–]\s*\d{1,2})\s+years?\s+(?:of\s+)?(?:(?:relevant|professional|work)\s+)?experience\b/i.test(value)) {
        return null;
    }
    const matches = [...value.matchAll(/\b(\d{1,2})\s+years?\s+(?:of\s+)?(?:(?:relevant|professional|work)\s+)?experience\b/gi)]
        .map(match => Number(match[1]))
        .filter(years => years <= 60);
    if (matches.length && new Set(matches).size === 1) return matches[0];
    if (!matches.length && /\b(fresh graduates? welcome|freshers? welcome|no (?:prior |previous )?experience required)\b/i.test(value)) {
        return 0;
    }
    return null;
}

function postingLink(value, source, requisitionId, application = false) {
    try {
        const url = new URL(value);
        const pathname = `/${source.site}/${requisitionId}${application ? '/apply' : ''}`;
        return url.protocol === 'https:' &&
            url.hostname === 'jobs.lever.co' &&
            !url.port &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash &&
            url.pathname === pathname;
    } catch {
        return false;
    }
}

export function isLeverPostingLink(record, source) {
    return source?.adapter === 'lever-postings-v0' &&
        postingLink(record.source?.url, source, record.requisitionId) &&
        postingLink(record.applicationUrl, source, record.requisitionId, true);
}

function responseMatchesRequest(responseUrl, requestedUrl) {
    if (!responseUrl) return true;
    try {
        const response = new URL(responseUrl);
        const requested = new URL(requestedUrl);
        return response.href === requested.href;
    } catch {
        return false;
    }
}

async function boundedJson(response, requestedUrl) {
    if (!response.ok ||
        !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '') ||
        !responseMatchesRequest(response.url, requestedUrl)) {
        throw new Error('LEVER_FEED_UNAVAILABLE');
    }
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > MAX_RESPONSE_BYTES) throw new Error('LEVER_FEED_TOO_LARGE');

    const reader = response.body?.getReader();
    if (!reader) throw new Error('LEVER_FEED_BODY_MISSING');
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) {
            await reader.cancel();
            throw new Error('LEVER_FEED_TOO_LARGE');
        }
        chunks.push(value);
    }

    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    try {
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        throw new Error('LEVER_FEED_JSON_INVALID');
    }
}

function locationLabels(posting, categories) {
    return [...new Set([
        categories.location,
        ...(Array.isArray(categories.allLocations) ? categories.allLocations : []),
        ...(Array.isArray(posting.allLocations) ? posting.allLocations : [])
    ].filter(value => typeof value === 'string').map(value => cleanText(value, 180)).filter(Boolean))];
}

function descriptionText(posting) {
    const listText = Array.isArray(posting.lists)
        ? posting.lists.map(list => typeof list?.content === 'string' ? list.content.replace(/<[^>]*>/g, ' ') : '')
        : [];
    return cleanText([
        posting.openingPlain,
        posting.descriptionPlain,
        posting.descriptionBodyPlain,
        posting.additionalPlain,
        ...listText
    ].filter(value => typeof value === 'string' && value).join(' '), 20000);
}

function summaryFor(posting, team, location) {
    const excerpt = cleanText(posting.openingPlain || posting.descriptionPlain || '', 240);
    return cleanText([
        excerpt,
        team ? `Team: ${team}` : '',
        location
    ].filter(Boolean).join(' · '), 800);
}

export function employmentTypeFor(commitment) {
    const normalized = String(commitment || '').toLowerCase().replace(/[\s-]+/g, '');
    return ({
        fulltime: 'FULL_TIME',
        parttime: 'PART_TIME',
        contract: 'CONTRACT',
        contractor: 'CONTRACT',
        freelance: 'FREELANCE',
        intern: 'INTERNSHIP',
        internship: 'INTERNSHIP',
        temporary: 'TEMPORARY'
    })[normalized] || 'NOT_STATED';
}

export async function fetchLeverPostings(source, { fetchImpl = fetch, now = new Date(), countryRegistry = [] } = {}) {
    if (source?.approved !== true ||
        source.enabled !== true ||
        source.completeSnapshot !== true ||
        !/^[a-zA-Z0-9-]+$/.test(source.site || '') ||
        source.feedUrl !== `https://api.lever.co/v0/postings/${source.site}?mode=json`) {
        throw new Error('LEVER_SOURCE_NOT_AUTHORIZED');
    }

    const records = [];
    const seen = new Set();
    // One transport retry across the entire inventory, not per page. A failed
    // second attempt still aborts the complete snapshot. No response/identity
    // validation error, redirect, or partial inventory is accepted.
    let transportRetryAvailable = true;
    for (let page = 0; page < MAX_PAGES; page++) {
        const url = new URL(source.feedUrl);
        url.searchParams.set('limit', String(PAGE_SIZE));
        url.searchParams.set('skip', String(page * PAGE_SIZE));
        const requestedUrl = url.href;
        const requestPage = () => fetchImpl(requestedUrl, {
            method: 'GET',
            headers: { accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(12000)
        });
        let response;
        try {
            response = await requestPage();
        } catch (error) {
            if (!transportRetryAvailable || !['AbortError', 'TimeoutError', 'TypeError'].includes(error?.name)) throw error;
            transportRetryAvailable = false;
            response = await requestPage();
        }
        const batch = await boundedJson(response, requestedUrl);
        if (!Array.isArray(batch) || batch.length > PAGE_SIZE) throw new Error('LEVER_INCOMPLETE_INVENTORY');

        for (const posting of batch) {
            const requisitionId = cleanText(posting?.id, 160);
            const title = cleanText(posting?.text);
            const categories = posting?.categories && typeof posting.categories === 'object'
                ? posting.categories
                : {};
            if (!/^[a-zA-Z0-9-]+$/.test(requisitionId) ||
                seen.has(requisitionId) ||
                !title ||
                !postingLink(posting.hostedUrl, source, requisitionId) ||
                !postingLink(posting.applyUrl, source, requisitionId, true)) {
                throw new Error('LEVER_INVALID_INVENTORY');
            }
            seen.add(requisitionId);

            const labels = locationLabels(posting, categories);
            const country = vacancyCountry(posting.country, labels, countryRegistry);
            const workplace = String(posting.workplaceType || '').trim().toLowerCase();
            const workMode = ({
                remote: 'REMOTE',
                hybrid: 'HYBRID',
                onsite: 'ONSITE',
                'on-site': 'ONSITE',
                offsite: 'OFFSITE',
                'off-site': 'OFFSITE',
                off_site: 'OFFSITE'
            })[workplace] || 'NOT_STATED';
            const location = labels.join(' / ') ||
                (workMode === 'REMOTE' ? 'Remote; location not stated' : 'Location not stated');
            const team = cleanText(categories.team || categories.department, 100);
            const description = descriptionText(posting);

            records.push({
                requisitionId,
                title,
                employer: source.publisher,
                location,
                region: country?.region || 'GLOBAL / UNSPECIFIED',
                countryCode: country?.countryCode || null,
                hiringCountryCode: source.hiringCountryCode || null,
                hiringCountryEvidenceUrl: source.hiringCountryEvidenceUrl || null,
                hiringCountryValidatedAt: source.hiringCountryCode ? source.verifiedAt : null,
                experienceYears: experienceFor(description),
                roleFamily: roleFor(title, team),
                vertical: team,
                workMode,
                employmentType: employmentTypeFor(categories.commitment),
                summary: summaryFor(posting, team, location),
                skills: [],
                compensation: '',
                visa: '',
                relocation: '',
                datePosted: posting.datePosted,
                sourceLookupCreatedAt: Number.isSafeInteger(posting.createdAt) ? posting.createdAt : null,
                deadline: null,
                sourceUrl: posting.hostedUrl,
                applicationUrl: posting.applyUrl,
                evidence: 'Active listing in the complete official Lever Postings API inventory; canonical employer listing and matching application link.',
                validatedAt: now.toISOString().slice(0, 10),
                status: 'ACTIVE'
            });
        }

        if (batch.length < PAGE_SIZE) return records;
    }
    throw new Error('LEVER_INVENTORY_LIMIT_EXCEEDED');
}

