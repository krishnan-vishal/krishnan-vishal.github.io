import assert from 'node:assert/strict';
import test from 'node:test';
import {
    fetchStructuredSource,
    filterVacancies,
    mergeVacancy,
    normalizeVacancy,
    readVacanciesThroughReader,
    vacancyAggregates,
    vacancyExpiryReason
} from '../supabase/functions/_shared/gpir-open-positions.mjs';

const now = new Date('2026-12-23T12:00:00.000Z');
const source = {
    approved: true,
    enabled: true,
    sourceId: 'fixture-employer',
    publisher: 'Synthetic fixture only',
    feedUrl: 'https://jobs.example.test/feed.json',
    sourceHosts: ['jobs.example.test'],
    applicationHosts: ['apply.example.test'],
    region: 'EUROPE',
    countries: ['GB']
};
const raw = {
    requisitionId: 'ROLE-42',
    title: 'Payments Engineer',
    employer: 'Fixture Bank',
    location: 'London',
    region: 'EUROPE',
    countryCode: 'GB',
    hiringCountryCode: 'GB',
    experienceYears: 3,
    roleFamily: 'IT_BACKEND',
    vertical: 'Payments',
    workMode: 'HYBRID',
    employmentType: 'FULL_TIME',
    summary: 'Synthetic test role; never published.',
    skills: ['SQL'],
    compensation: '',
    visa: '',
    relocation: '',
    deadline: null,
    sourceUrl: 'https://jobs.example.test/roles/ROLE-42',
    applicationUrl: 'https://apply.example.test/roles/ROLE-42',
    evidence: 'Synthetic fixture evidence',
    validatedAt: '2026-12-23',
    status: 'ACTIVE'
};

test('Vacancy validation requires approved source identity and original application host', () => {
    const listing = normalizeVacancy(raw, { source, now });
    assert.equal(listing.id, 'fixture-employer:ROLE-42');
    assert.equal(listing.hiringCountryCode, 'GB');
    assert.equal(listing.expiresAt, '2027-01-06T12:00:00.000Z');
    assert.throws(() => normalizeVacancy(raw, { source: { ...source, approved: false }, now }), /SOURCE_INVALID/);
    assert.throws(() => normalizeVacancy({ ...raw, applicationUrl: 'https://unapproved.example.test/apply' }, { source, now }), /SOURCE_INVALID/);
    assert.throws(() => normalizeVacancy({ ...raw, applicationUrl: 'javascript:alert(1)' }, { source, now }), /SOURCE_INVALID/);
    assert.throws(() => normalizeVacancy({ ...raw, status: 'CLOSED' }, { source, now }), /NOT_ACTIVE/);
    assert.throws(() => normalizeVacancy({ ...raw, countryCode: 'US' }, { source, now }), /SOURCE_SCOPE_INVALID/);
});

test('Duplicate updates preserve the first publication clock and retired keys never restore', () => {
    const original = normalizeVacancy(raw, { source, now });
    const updated = mergeVacancy(original, { ...original, summary: 'Updated explicitly.' }, {
        now: new Date('2026-12-27T12:00:00.000Z')
    });
    assert.equal(updated.firstPublishedAt, original.firstPublishedAt);
    assert.equal(updated.expiresAt, original.expiresAt);
    assert.equal(mergeVacancy(null, original, { now, retiredKeys: new Set([original.dedupeKey]) }), null);
});

test('Vacancies retire at the fourteen-day cap or explicit deadline and do not resurface', () => {
    const listing = normalizeVacancy(raw, { source, now });
    assert.equal(vacancyExpiryReason(listing, new Date('2027-01-06T11:59:59.999Z')), null);
    assert.equal(vacancyExpiryReason(listing, new Date('2027-01-06T12:00:00.000Z')), 'expired');
    const deadline = normalizeVacancy({ ...raw, deadline: '2026-12-25' }, { source, now });
    assert.equal(deadline.expiresAt, '2026-12-26T00:00:00.000Z');
    assert.equal(vacancyExpiryReason(deadline, new Date('2026-12-26T00:00:00Z')), 'expired');
});

test('Joint filters and aggregate counts use the same active dataset', () => {
    const roles = [
        normalizeVacancy(raw, { source, now }),
        normalizeVacancy({ ...raw, requisitionId: 'ROLE-43', employer: 'Fixture Bank', roleFamily: 'IT_BACKEND', workMode: 'REMOTE' }, { source, now })
    ];
    const filtered = filterVacancies(roles, { countryCode: 'GB', roleFamily: 'IT_BACKEND', workMode: 'REMOTE', experience: '3' }, now);
    assert.equal(filtered.length, 1);
    const totals = vacancyAggregates(filtered, now);
    assert.deepEqual({ active: totals.active, employers: totals.employers, remote: totals.workModes.REMOTE }, { active: 1, employers: 1, remote: 1 });
    assert.equal(filterVacancies(roles, { experience: 'UNKNOWN' }, now).length, 0);
});

test('Structured feed adapter is allowlisted, bounded to JSON and quarantines unverified records', async () => {
    const body = JSON.stringify({ jobPostings: [
        { '@type': 'JobPosting', active: true, ...raw },
        { '@type': 'JobPosting', active: false, ...raw, requisitionId: 'CLOSED' },
        { '@type': 'JobPosting', active: true, ...raw, requisitionId: 'BAD-HOST', applicationUrl: 'https://other.example.test/apply' }
    ] });
    const fetchImpl = async (url, options) => {
        assert.equal(url, source.feedUrl);
        assert.equal(options.redirect, 'error');
        return new Response(body, { headers: { 'content-type': 'application/json' } });
    };
    const found = await fetchStructuredSource(source, { fetchImpl, now });
    assert.equal(found.length, 1);
    assert.equal(found[0].id, 'fixture-employer:ROLE-42');
    await assert.rejects(() => fetchStructuredSource({ ...source, approved: false }, { fetchImpl, now }), /NOT_AUTHORIZED/);
    await assert.rejects(() => fetchStructuredSource({ ...source, feedUrl: 'https://unapproved.example.test/feed' }, { fetchImpl, now }), /NOT_AUTHORIZED/);
});

test('Scoped Reader read verifies identity, audience, role, client, expiry, quota and audit before release', async () => {
    const listing = normalizeVacancy(raw, { source, now });
    const policy = { readerId: 'reader-1', clientId: 'approved-reader', audience: 'gpir-reader', role: 'reader' };
    let quotaCalls = 0;
    let reads = 0;
    const audits = [];
    const params = {
        bearerToken: 'opaque-test-token',
        authenticate: async () => ({
            verified: true, userId: 'reader-1', clientId: 'approved-reader', audience: 'gpir-reader',
            role: 'reader', expiresAt: '2026-12-24T00:00:00Z'
        }),
        policy,
        consumeQuota: async () => { quotaCalls++; return true; },
        writeAudit: async entry => audits.push(entry),
        readActive: async filters => { reads++; assert.equal(filters.countryCode, 'GB'); return [listing]; },
        filters: { countryCode: 'GB' },
        now
    };
    const allowed = await readVacanciesThroughReader(params);
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.records.length, 1);
    assert.equal(reads, 1);
    assert.equal(quotaCalls, 1);
    assert.equal(audits[0].outcome, 'ALLOWED');

    for (const identity of [
        { ...await params.authenticate(), userId: 'other' },
        { ...await params.authenticate(), clientId: 'unapproved' },
        { ...await params.authenticate(), audience: 'other' },
        { ...await params.authenticate(), role: 'anonymous' },
        { ...await params.authenticate(), verified: false },
        { ...await params.authenticate(), expiresAt: '2026-12-23T11:59:59Z' }
    ]) {
        const denied = await readVacanciesThroughReader({ ...params, authenticate: async () => identity });
        assert.equal(denied.status, 403);
    }
    const throttled = await readVacanciesThroughReader({ ...params, consumeQuota: async () => false });
    assert.equal(throttled.status, 429);
    assert.equal(reads, 1);
    assert.ok(audits.some(entry => entry.outcome === 'RATE_LIMITED'));
    const badFilters = await readVacanciesThroughReader({ ...params, filters: { roleFamily: 'SQL-INJECTION' } });
    assert.equal(badFilters.status, 400);
    assert.equal(reads, 1);
});
