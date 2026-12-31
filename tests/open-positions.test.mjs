import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    fetchStructuredSource,
    filterVacancies,
    mergeVacancy,
    normalizeVacancy,
    readVacanciesThroughReader,
    sortVacancies,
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
    employerCountryHosts: ['jobs.example.test'],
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
    hiringCountryEvidenceUrl: 'https://jobs.example.test/about',
    hiringCountryValidatedAt: '2026-12-23',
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
    assert.equal(listing.firmCountryEvidence.url, 'https://jobs.example.test/about');
    assert.equal(listing.expiresAt, '2027-01-06T12:00:00.000Z');
    assert.throws(() => normalizeVacancy(raw, { source: { ...source, approved: false }, now }), /SOURCE_INVALID/);
    assert.throws(() => normalizeVacancy({ ...raw, applicationUrl: 'https://unapproved.example.test/apply' }, { source, now }), /SOURCE_INVALID/);
    assert.throws(() => normalizeVacancy({ ...raw, applicationUrl: 'javascript:alert(1)' }, { source, now }), /SOURCE_INVALID/);
    assert.throws(() => normalizeVacancy({ ...raw, status: 'CLOSED' }, { source, now }), /NOT_ACTIVE/);
    assert.throws(() => normalizeVacancy({ ...raw, countryCode: 'US' }, { source, now }), /SOURCE_SCOPE_INVALID/);
    assert.throws(() => normalizeVacancy({ ...raw, validatedAt: '2026-12-22' }, { source, now }), /EVIDENCE_STALE/);
    assert.throws(() => normalizeVacancy({ ...raw, validatedAt: '2026-12-24' }, { source, now }), /EVIDENCE_STALE/);
    const unverifiedFirm = normalizeVacancy({ ...raw, hiringCountryEvidenceUrl: 'https://unapproved.example.test/about' }, { source, now });
    assert.equal(unverifiedFirm.hiringCountryCode, null);
    assert.equal(unverifiedFirm.firmCountryEvidence, null);
});

test('Duplicate updates preserve the first publication clock and retired keys never restore', () => {
    const original = normalizeVacancy(raw, { source, now });
    const updated = mergeVacancy(original, { ...original, summary: 'Updated explicitly.', source: { ...original.source, validatedAt: '2026-12-27' } }, {
        source,
        now: new Date('2026-12-27T12:00:00.000Z')
    });
    assert.equal(updated.firstPublishedAt, original.firstPublishedAt);
    assert.equal(updated.expiresAt, original.expiresAt);
    assert.equal(mergeVacancy(null, original, { source, now, retiredKeys: new Set([original.dedupeKey]) }), null);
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
    assert.deepEqual(sortVacancies(roles, 'EMPLOYER').map(record => record.id), roles.map(record => record.id));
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
        readActive: async filters => {
            reads++;
            assert.equal(filters.countryCode, 'GB');
            assert.equal(filters.sort, 'NEWEST');
            return [listing, { ...listing, id: 'expired', dedupeKey: 'expired', expiresAt: '2026-12-23T11:00:00Z' }];
        },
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

test('Public route has documented employer adapters without invented listings', async () => {
    const [positions, sources, route, rootMenu, repositoryMenu] = await Promise.all([
        readFile(new URL('../assets/data/open-positions.json', import.meta.url), 'utf8').then(JSON.parse),
        readFile(new URL('../assets/data/open-positions-sources.json', import.meta.url), 'utf8').then(JSON.parse),
        readFile(new URL('../pages/repository/open-positions.html', import.meta.url), 'utf8'),
        readFile(new URL('../index.html', import.meta.url), 'utf8'),
        readFile(new URL('../pages/intelligence/index.html', import.meta.url), 'utf8')
    ]);
    assert.deepEqual(positions.records, []);
    assert.ok(sources.sources.length >= 3);
    for (const source of sources.sources) {
        assert.match(source.sourceId, /^[a-z0-9][a-z0-9-]{1,79}$/);
        assert.ok(['lever-postings-v0','smartrecruiters-postings-v1','teamtailor-rss-v1','workable-public-v1','greenhouse-job-board-v1','tranglo-wordpress-v1'].includes(source.adapter));
        assert.equal(source.sourceType, 'OFFICIAL_EMPLOYER');
        assert.equal(source.accessMethod, 'PERMITTED_API');
        assert.ok(source.approvalReference.includes(source.adapter==='lever-postings-v0'?'github.com/lever/postings-api':source.adapter==='teamtailor-rss-v1'?'support.teamtailor.com/en/articles/11171756':source.adapter==='workable-public-v1'?'workable.readme.io/reference/jobs-1':source.adapter==='greenhouse-job-board-v1'?'docs.greenhouse.io/job-board':source.adapter==='tranglo-wordpress-v1'?'developer.wordpress.org/rest-api/using-the-rest-api/pagination/':'developers.smartrecruiters.com/docs/endpoints'));
    }
    assert.match(route, /does not endorse employers or recruit/);
    for (const menu of [rootMenu, repositoryMenu]) {
        assert.match(menu, /href="\/pages\/repository\/open-positions\.html"><strong>Open Positions/);
        assert.match(menu, /href="\/pages\/intelligence\/domain-experts\.html"><strong>Domain Experts/);
    }
});

test('Vacancy Supabase projection remains isolated and fail-closed in the migration contract', async () => {
    const sql = await readFile(new URL('../supabase/migrations/20261223030000_gpir_open_positions.sql', import.meta.url), 'utf8');
    for (const table of ['gpir_open_positions_sources', 'gpir_open_positions_active', 'gpir_open_positions_retired', 'gpir_open_positions_audit']) {
        assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
    }
    assert.match(sql, /revoke all on public\.gpir_open_positions_sources,[\s\S]*?from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.gpir_open_positions_sync\(jsonb\),[\s\S]*?to service_role/);
    assert.doesNotMatch(sql, /to anon|to authenticated/);
    assert.match(sql, /previous\.first_published_at \+ interval '14 days'/);
    assert.match(sql, /last_verified_at >= now\(\) - interval '24 hours'/);
    assert.match(sql, /create or replace function public\.gpir_open_positions_active_records\(\)[\s\S]*?where expires_at > now\(\)\s+\$\$/);
    assert.match(sql, /approved_source\.source_id = active\.source_id and approved_source\.approved and[\s\S]*?approved_source\.enabled and approved_source\.complete_snapshot/);
    assert.match(sql, /coalesce\(role,''\) not in/);
    assert.match(sql, /gpir_open_positions_retired where dedupe_key = key/);
    assert.equal((sql.match(/pg_advisory_xact_lock\(pg_catalog\.hashtextextended/g) || []).length, 3);
    assert.match(sql, /validatedAt}'\)::date <> \(now\(\) at time zone 'UTC'\)::date/);
});

test('Vacancy publication and relay remain behind isolated Core and existing subscriber entitlement', async () => {
    const [fetchFunction, directory] = await Promise.all([
        readFile(new URL('../supabase/functions/gpir-intelligence-fetch/index.ts', import.meta.url), 'utf8'),
        readFile(new URL('../supabase/functions/gpir-source-directory/index.ts', import.meta.url), 'utf8')
    ]);
    assert.match(fetchFunction, /if \(payload\.open_positions_action !== undefined\)[\s\S]*?gpir_vacancy_private\.stage_cycle/);
    assert.match(fetchFunction, /auth: \["secret"\]/);
    assert.doesNotMatch(fetchFunction, /runOpenPositionsCycle/);
    assert.match(directory, /params\.get\('catalog'\) === 'open-positions'[\s\S]*?VACANCY_PUBLICATION_NOT_AUTHORIZED/);
    assert.match(directory, /access.decision !== "ALLOW"[\s\S]*?gpir_open_positions_catalogue/);
    assert.doesNotMatch(directory, /gpir_open_positions_candidate_reader/);
});

