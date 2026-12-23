const workModes = new Set(['REMOTE', 'HYBRID', 'ONSITE', 'NOT_STATED']);
const employmentTypes = new Set(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'FREELANCE', 'INTERNSHIP', 'TEMPORARY', 'NOT_STATED']);
const roleFamilies = new Set(['BUSINESS_LEADERSHIP', 'IT_FRONTEND', 'IT_BACKEND', 'IT_FULL_STACK', 'IT_OTHER', 'BANKING_PAYMENTS', 'PRODUCT_OPERATIONS', 'AML_RISK_COMPLIANCE', 'FINANCE_TREASURY', 'CYBER_AI_DATA', 'OTHER']);
const cleanText = (value, max = 500) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '';
export function vacancyExpiryReason(record, now = new Date(), retiredKeys = new Set()) {
    if (!record || record.status !== 'ACTIVE') return 'not-active';
    if (retiredKeys.has(record.dedupeKey)) return 'retired';
    const time = now instanceof Date ? now.getTime() : Date.parse(now);
    if (!Number.isFinite(time) || !Number.isFinite(Date.parse(record.expiresAt)) || Date.parse(record.expiresAt) <= time) return 'expired';
    if (record.lastVerifiedAt && (!Number.isFinite(Date.parse(record.lastVerifiedAt)) || Date.parse(record.lastVerifiedAt) > time || Date.parse(record.lastVerifiedAt) < time - 86400000)) return 'stale';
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

