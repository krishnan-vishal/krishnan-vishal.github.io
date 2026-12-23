const workModes = new Set(['REMOTE', 'HYBRID', 'ONSITE', 'NOT_STATED']);
const employmentTypes = new Set(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'FREELANCE', 'INTERNSHIP', 'TEMPORARY', 'NOT_STATED']);
const roleFamilies = new Set(['BUSINESS_LEADERSHIP', 'IT_FRONTEND', 'IT_BACKEND', 'IT_FULL_STACK', 'IT_OTHER', 'BANKING_PAYMENTS', 'PRODUCT_OPERATIONS', 'AML_RISK_COMPLIANCE', 'FINANCE_TREASURY', 'CYBER_AI_DATA', 'OTHER']);
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const cleanText = (value, max = 500) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '';
const validDate = value => {
    if (typeof value !== 'string' || !isoDate.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const safeHttps = value => {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    } catch { return null; }
};

function sourceAllowsHost(source, value, field) {
    const url = safeHttps(value);
    const hosts = source?.[field];
    return Boolean(url && Array.isArray(hosts) && hosts.includes(url.hostname.toLowerCase()));
}

export function normalizeVacancy(raw, { source, now = new Date(), existing = null } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('VACANCY_RECORD_INVALID');
    const sourceId = cleanText(source?.sourceId, 80);
    const requisitionId = cleanText(raw.requisitionId, 160);
    const title = cleanText(raw.title, 180);
    const employer = cleanText(raw.employer, 180);
    const sourceUrl = cleanText(raw.sourceUrl, 2048);
    const applicationUrl = cleanText(raw.applicationUrl, 2048);
    const location = cleanText(raw.location, 180);
    const evidence = cleanText(raw.evidence, 1000);
    const region = cleanText(raw.region, 80);
    const sourceHost = safeHttps(sourceUrl)?.hostname.toLowerCase();
    const applicationHost = safeHttps(applicationUrl)?.hostname.toLowerCase();
    if (source?.approved !== true || source.enabled !== true || !sourceId || !requisitionId || !title || !employer ||
        !location || !evidence || !validDate(raw.validatedAt) || !sourceHost ||
        !sourceAllowsHost(source, sourceUrl, 'sourceHosts') ||
        !applicationHost || !sourceAllowsHost(source, applicationUrl, 'applicationHosts')) {
        throw new Error('VACANCY_EVIDENCE_OR_SOURCE_INVALID');
    }
    if (raw.status !== 'ACTIVE') throw new Error('VACANCY_NOT_ACTIVE');
    if ((Array.isArray(source.regions) && region && !source.regions.includes(region)) ||
        (Array.isArray(source.countries) && raw.countryCode && !source.countries.includes(raw.countryCode))) {
        throw new Error('VACANCY_SOURCE_SCOPE_INVALID');
    }
    if (!workModes.has(raw.workMode) || !employmentTypes.has(raw.employmentType) ||
        !roleFamilies.has(raw.roleFamily)) throw new Error('VACANCY_CLASSIFICATION_INVALID');
    if (raw.experienceYears !== null && (!Number.isInteger(raw.experienceYears) || raw.experienceYears < 0 || raw.experienceYears > 60)) {
        throw new Error('VACANCY_EXPERIENCE_INVALID');
    }
    if (raw.countryCode !== null && !/^[A-Z]{2}$/.test(raw.countryCode)) throw new Error('VACANCY_COUNTRY_INVALID');
    if (raw.deadline !== null && !validDate(raw.deadline)) throw new Error('VACANCY_DEADLINE_INVALID');
    let hiringCountryCode = null;
    let firmCountryEvidence = null;
    if (typeof raw.hiringCountryCode === 'string' && /^[A-Z]{2}$/.test(raw.hiringCountryCode) &&
        validDate(raw.hiringCountryValidatedAt) &&
        sourceAllowsHost(source, raw.hiringCountryEvidenceUrl, 'employerCountryHosts')) {
        hiringCountryCode = raw.hiringCountryCode;
        firmCountryEvidence = {
            url: raw.hiringCountryEvidenceUrl,
            checkedAt: raw.hiringCountryValidatedAt
        };
    }
    const nowTime = now instanceof Date ? now.getTime() : Date.parse(now);
    const firstPublishedAt = existing?.firstPublishedAt || raw.firstPublishedAt || new Date(nowTime).toISOString();
    const firstTime = Date.parse(firstPublishedAt);
    if (!Number.isFinite(firstTime) || firstTime > nowTime) throw new Error('VACANCY_PUBLICATION_DATE_INVALID');
    const maximumExpiry = firstTime + 14 * 24 * 60 * 60 * 1000;
    const deadlineExpiry = raw.deadline ? Date.parse(`${raw.deadline}T00:00:00Z`) + 24 * 60 * 60 * 1000 : Infinity;
    const expiresAt = new Date(Math.min(maximumExpiry, deadlineExpiry)).toISOString();
    const id = `${sourceId}:${requisitionId}`;
    return {
        id,
        dedupeKey: id,
        requisitionId,
        title,
        employer,
        location,
        region,
        countryCode: raw.countryCode,
        hiringCountryCode,
        firmCountryEvidence,
        experienceYears: raw.experienceYears,
        roleFamily: raw.roleFamily,
        vertical: cleanText(raw.vertical, 100),
        workMode: raw.workMode,
        employmentType: raw.employmentType,
        summary: cleanText(raw.summary, 800),
        skills: Array.isArray(raw.skills) ? raw.skills.filter(value => typeof value === 'string').map(value => cleanText(value, 60)).filter(Boolean).slice(0, 20) : [],
        compensation: cleanText(raw.compensation, 180),
        visa: cleanText(raw.visa, 180),
        relocation: cleanText(raw.relocation, 180),
        deadline: raw.deadline,
        source: { sourceId, url: sourceUrl, publisher: cleanText(source.publisher, 180), evidence, validatedAt: raw.validatedAt },
        applicationUrl,
        status: 'ACTIVE',
        firstPublishedAt,
        expiresAt
    };
}

export function mergeVacancy(existing, candidate, { source, now = new Date(), retiredKeys = new Set() } = {}) {
    if (!candidate || !source || source.approved !== true || source.enabled !== true || candidate.source?.sourceId !== source.sourceId ||
        retiredKeys.has(candidate.dedupeKey)) return null;
    const merged = normalizeVacancy({
        ...candidate,
        sourceUrl: candidate.source?.url,
        evidence: candidate.source?.evidence,
        validatedAt: candidate.source?.validatedAt,
        hiringCountryEvidenceUrl: candidate.firmCountryEvidence?.url,
        hiringCountryValidatedAt: candidate.firmCountryEvidence?.checkedAt
    }, {
        source,
        now,
        existing
    });
    if (existing && Date.parse(existing.expiresAt) <= new Date(now).getTime()) return null;
    return merged;
}

export function vacancyExpiryReason(record, now = new Date(), retiredKeys = new Set()) {
    if (!record || record.status !== 'ACTIVE') return 'not-active';
    if (retiredKeys.has(record.dedupeKey)) return 'retired';
    const time = now instanceof Date ? now.getTime() : Date.parse(now);
    if (!Number.isFinite(time) || Date.parse(record.expiresAt) <= time) return 'expired';
    if (record.deadline && Date.parse(`${record.deadline}T00:00:00Z`) + 86400000 <= time) return 'deadline';
    return null;
}

export function filterVacancies(records, filters = {}, now = new Date()) {
    const query = cleanText(filters.q, 120).toLowerCase();
    return records.filter(record => !vacancyExpiryReason(record, now) &&
        (!query || `${record.title} ${record.employer} ${record.location} ${record.summary} ${record.skills.join(' ')}`.toLowerCase().includes(query)) &&
        (!filters.region || record.region === filters.region) &&
        (!filters.countryCode || record.countryCode === filters.countryCode) &&
        (!filters.roleFamily || record.roleFamily === filters.roleFamily) &&
        (filters.experience === undefined || (filters.experience === 'UNKNOWN' ? record.experienceYears === null :
            filters.experience === 'FRESHER' ? record.experienceYears === 0 :
                record.experienceYears !== null && record.experienceYears >= Number(filters.experience))) &&
        (!filters.workMode || record.workMode === filters.workMode) &&
        (!filters.employmentType || record.employmentType === filters.employmentType));
}

export function sortVacancies(records, sort = 'NEWEST') {
    const compareText = (a, b, field) => a[field].localeCompare(b[field], undefined, { sensitivity: 'base' });
    const copy = [...records];
    if (sort === 'OLDEST') return copy.sort((a, b) => Date.parse(a.firstPublishedAt) - Date.parse(b.firstPublishedAt) || a.id.localeCompare(b.id));
    if (sort === 'EMPLOYER') return copy.sort((a, b) => compareText(a, b, 'employer') || a.id.localeCompare(b.id));
    if (sort === 'ROLE') return copy.sort((a, b) => compareText(a, b, 'title') || a.id.localeCompare(b.id));
    if (sort === 'LOCATION') return copy.sort((a, b) => compareText(a, b, 'location') || a.id.localeCompare(b.id));
    return copy.sort((a, b) => Date.parse(b.firstPublishedAt) - Date.parse(a.firstPublishedAt) || a.id.localeCompare(b.id));
}

export function vacancyAggregates(records, now = new Date()) {
    const active = records.filter(record => !vacancyExpiryReason(record, now));
    const employers = new Set(active.map(record => record.employer.toLowerCase()));
    return {
        active: active.length,
        newThisWeek: active.filter(record => Date.parse(record.firstPublishedAt) >= new Date(now).getTime() - 7 * 86400000).length,
        employers: employers.size,
        roles: Object.fromEntries([...roleFamilies].map(role => [role, active.filter(record => record.roleFamily === role).length])),
        workModes: Object.fromEntries([...workModes].map(mode => [mode, active.filter(record => record.workMode === mode).length]))
    };
}

export function publicVacancy(record) {
    const { id, title, employer, location, region, countryCode, hiringCountryCode, experienceYears, roleFamily, vertical,
        firmCountryEvidence, workMode, employmentType, summary, skills, compensation, visa, relocation, deadline, source, applicationUrl,
        firstPublishedAt, expiresAt } = record;
    return { id, title, employer, location, region, countryCode, hiringCountryCode, firmCountryEvidence, experienceYears, roleFamily, vertical,
        workMode, employmentType, summary, skills, compensation, visa, relocation, deadline, source, applicationUrl,
        firstPublishedAt, expiresAt };
}

export function normalizeVacancyFilters(filters = {}) {
    const text = value => cleanText(value, 120);
    const region = text(filters.region);
    const countryCode = text(filters.countryCode);
    const roleFamily = text(filters.roleFamily);
    const workMode = text(filters.workMode);
    const employmentType = text(filters.employmentType);
    const experience = text(filters.experience);
    const sort = text(filters.sort) || 'NEWEST';
    if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) throw new Error('VACANCY_FILTER_INVALID');
    if (roleFamily && !roleFamilies.has(roleFamily)) throw new Error('VACANCY_FILTER_INVALID');
    if (workMode && !workModes.has(workMode)) throw new Error('VACANCY_FILTER_INVALID');
    if (employmentType && !employmentTypes.has(employmentType)) throw new Error('VACANCY_FILTER_INVALID');
    if (experience && !['FRESHER', 'UNKNOWN', '1', '3', '5', '10'].includes(experience)) throw new Error('VACANCY_FILTER_INVALID');
    if (!['NEWEST', 'OLDEST', 'EMPLOYER', 'ROLE', 'LOCATION'].includes(sort)) throw new Error('VACANCY_FILTER_INVALID');
    return { q: text(filters.q), region, countryCode, roleFamily, workMode, employmentType, experience, sort };
}

export async function fetchStructuredSource(source, { fetchImpl = fetch, now = new Date() } = {}) {
    const feed = safeHttps(source?.feedUrl);
    const sourceHosts = Array.isArray(source?.sourceHosts) ? source.sourceHosts.map(host => host.toLowerCase()) : [];
    if (source?.approved !== true || source.enabled !== true || !feed ||
        !sourceHosts.includes(feed.hostname.toLowerCase()) || feed.username || feed.password) {
        throw new Error('VACANCY_SOURCE_NOT_AUTHORIZED');
    }
    const response = await fetchImpl(feed.href, {
        method: 'GET',
        headers: { accept: 'application/json, application/ld+json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('VACANCY_SOURCE_UNAVAILABLE');
    const contentType = response.headers.get('content-type') || '';
    if (!/^(application\/json|application\/ld\+json)(?:\s*;|$)/i.test(contentType)) throw new Error('VACANCY_SOURCE_FORMAT_INVALID');
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > 1_000_000) throw new Error('VACANCY_SOURCE_TOO_LARGE');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('VACANCY_SOURCE_BODY_INVALID');
    const chunks = [];
    let length = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 1_000_000) {
            await reader.cancel();
            throw new Error('VACANCY_SOURCE_TOO_LARGE');
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const body = new TextDecoder().decode(bytes);
    let payload;
    try { payload = JSON.parse(body); } catch { throw new Error('VACANCY_SOURCE_JSON_INVALID'); }
    if (!Array.isArray(payload) && payload?.jobPostings !== undefined && !Array.isArray(payload.jobPostings)) {
        throw new Error('VACANCY_SOURCE_RECORDS_INVALID');
    }
    if (!Array.isArray(payload) && !Array.isArray(payload?.jobPostings) && !Array.isArray(payload?.['@graph'])) {
    throw new Error('VACANCY_SOURCE_RECORDS_INVALID');
    }
    const records = Array.isArray(payload) ? payload : Array.isArray(payload?.jobPostings) ? payload.jobPostings :
    Array.isArray(payload?.['@graph']) ? payload['@graph'] : [];
    const checkedAt = (now instanceof Date ? now : new Date(now)).toISOString().slice(0, 10);
    const accepted = [];
    for (const item of records) {
        if (!item || (item['@type'] !== 'JobPosting' && !(Array.isArray(item['@type']) && item['@type'].includes('JobPosting')) && item.kind !== 'JobPosting') ||
            item.active === false || item.status === 'CLOSED' || (item.active !== true && item.status !== 'ACTIVE')) continue;
        const mapped = {
            requisitionId: item.requisitionId || item.identifier?.value,
            title: item.title,
            employer: item.hiringOrganization?.name || item.employer,
            location: item.locationLabel || item.jobLocation?.address?.addressLocality || item.location,
            region: item.gpirRegion || item.region || source.region || '',
            countryCode: item.gpirCountryCode || item.countryCode || null,
            hiringCountryCode: item.hiringCountryCode || null,
            hiringCountryEvidenceUrl: item.hiringCountryEvidenceUrl,
            hiringCountryValidatedAt: checkedAt,
            experienceYears: Number.isInteger(item.experienceYears) ? item.experienceYears : null,
            roleFamily: item.gpirRoleFamily || item.roleFamily,
            vertical: item.gpirVertical || '',
            workMode: item.gpirWorkMode || item.workMode || (item.jobLocationType === 'TELECOMMUTE' ? 'REMOTE' : 'NOT_STATED'),
            employmentType: item.gpirEmploymentType || item.employmentType || 'NOT_STATED',
            summary: item.description || '',
            skills: Array.isArray(item.skills) ? item.skills : [],
            compensation: item.compensation || '',
            visa: item.visa || '',
            relocation: item.relocation || '',
            deadline: item.deadline || (item.validThrough ? String(item.validThrough).slice(0, 10) : null),
            sourceUrl: item.sourceUrl || item.url,
            applicationUrl: item.applicationUrl || item.directApplyUrl,
            evidence: item.evidence,
            validatedAt: item.validatedAt || checkedAt,
            status: 'ACTIVE'
        };
        try { accepted.push(normalizeVacancy(mapped, { source, now })); } catch { /* Invalid or unverifiable source records stay quarantined. */ }
    }
    return accepted;
}

export async function readVacanciesThroughReader({
    bearerToken, authenticate, policy, consumeQuota, writeAudit, readActive, now = new Date(), filters = {}
}) {
    if (!bearerToken || typeof authenticate !== 'function') return { status: 401, code: 'AUTHENTICATION_REQUIRED' };
    let identity;
    try { identity = await authenticate(bearerToken); } catch { return { status: 503, code: 'AUTHENTICATION_UNAVAILABLE' }; }
    const time = now instanceof Date ? now.getTime() : Date.parse(now);
    if (!identity || identity.verified !== true || identity.userId !== policy.readerId ||
        identity.clientId !== policy.clientId || identity.audience !== policy.audience ||
        identity.role !== policy.role || !Number.isFinite(Date.parse(identity.expiresAt)) ||
        Date.parse(identity.expiresAt) <= time) return { status: 403, code: 'READER_ACCESS_DENIED' };
    if (await consumeQuota(identity.userId) !== true) {
        await writeAudit({ readerId: identity.userId, audience: identity.audience, count: 0, outcome: 'RATE_LIMITED', at: new Date(time).toISOString() });
        return { status: 429, code: 'RATE_LIMITED' };
    }
    await writeAudit({ readerId: identity.userId, audience: identity.audience, count: null, outcome: 'ALLOWED', at: new Date(time).toISOString() });
    let scopedFilters;
    try { scopedFilters = normalizeVacancyFilters(filters); } catch { return { status: 400, code: 'INVALID_FILTER' }; }
    const rows = await readActive(scopedFilters);
    if (!Array.isArray(rows)) return { status: 503, code: 'VACANCY_READ_UNAVAILABLE' };
    const records = rows.filter(row => !vacancyExpiryReason(row, now)).map(publicVacancy);
    return { status: 200, body: { access: 'reader', records } };
}
