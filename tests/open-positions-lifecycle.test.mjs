import assert from 'node:assert/strict';
import test from 'node:test';
import { runOpenPositionsCycle } from '../scripts/open-positions-lifecycle.mjs';
import { normalizeVacancy } from '../supabase/functions/_shared/gpir-open-positions.mjs';

const now = new Date('2026-12-23T12:00:00Z');
const source = {
    approved: true, enabled: true, completeSnapshot: true, sourceId: 'approved-employer',
    publisher: 'Synthetic test fixture', feedUrl: 'https://jobs.example.test/feed.json',
    sourceHosts: ['jobs.example.test'], applicationHosts: ['apply.example.test'],
    employerCountryHosts: ['jobs.example.test'],
    region: 'EUROPE', regions: ['EUROPE'], countries: ['GB']
};
const listing = normalizeVacancy({
    requisitionId: 'TEST-1', title: 'Fixture role', employer: 'Fixture employer', location: 'London',
    region: 'EUROPE', countryCode: 'GB', hiringCountryCode: null, experienceYears: null,
    roleFamily: 'BANKING_PAYMENTS', vertical: 'Payments', workMode: 'NOT_STATED',
    employmentType: 'NOT_STATED', summary: 'Synthetic; not a public vacancy.', skills: [],
    compensation: '', visa: '', relocation: '', deadline: null, sourceUrl: 'https://jobs.example.test/1',
    applicationUrl: 'https://apply.example.test/1', evidence: 'Synthetic source fixture',
    validatedAt: '2026-12-23', status: 'ACTIVE'
}, { source, now });

function harness({ records = [], discovered = [listing], discovery = false, validation = false, linkStatus = 204 } = {}) {
    const calls = [];
    const applicationLinksChecked = [];
    const rpc = async (name, payload) => {
        calls.push({ name, payload });
        if (name === 'gpir_open_positions_schedule_state') return { discoverDue: discovery, validateDue: validation };
        if (name === 'gpir_open_positions_active_records') return records;
        if (name === 'gpir_open_positions_retire_expired') return 0;
        if (name === 'gpir_open_positions_sync_source_registry' || name === 'gpir_open_positions_sync' ||
            name === 'gpir_open_positions_retire' || name === 'gpir_open_positions_mark_schedule') return true;
        throw new Error(`Unexpected RPC ${name}`);
    };
    const fetchImpl = async (url, options) => {
        if (String(url) === source.feedUrl) {
            return new Response(JSON.stringify({ jobPostings: discovered.map(record => ({
                '@type': 'JobPosting', active: true, requisitionId: record.requisitionId,
                title: record.title, employer: record.employer, location: record.location,
                region: record.region, countryCode: record.countryCode, hiringCountryCode: record.hiringCountryCode,
                experienceYears: record.experienceYears, roleFamily: record.roleFamily, vertical: record.vertical,
                workMode: record.workMode, employmentType: record.employmentType, summary: record.summary,
                skills: record.skills, sourceUrl: record.source.url, applicationUrl: record.applicationUrl,
                hiringCountryEvidenceUrl: record.firmCountryEvidence?.url,
                evidence: record.source.evidence, deadline: record.deadline
            })) }), { headers: { 'content-type': 'application/json' } });
        }
        assert.equal(options.method, 'HEAD');
        assert.equal(options.redirect, 'manual');
        applicationLinksChecked.push(String(url));
        return new Response(null, { status: linkStatus });
    };
    return { calls, rpc, fetchImpl, applicationLinksChecked };
}

test('Daily and weekly cadences share one snapshot; an accepted active key is not rediscovered', async () => {
    const activeRecord = { ...listing, lastVerifiedAt: listing.firstPublishedAt };
    const h = harness({ records: [activeRecord], discovery: true, validation: true });
    const result = await runOpenPositionsCycle({ sources: [source], rpc: h.rpc, fetchImpl: h.fetchImpl, now });
    assert.deepEqual(result, { discovery: 0, refreshed: 1, retired: 0, expired: 0 });
    assert.equal(h.calls.filter(call => call.name === 'gpir_open_positions_sync').length, 1);
    assert.equal(h.applicationLinksChecked.length, 1);
    assert.equal(h.calls.filter(call => call.name === 'gpir_open_positions_mark_schedule').length, 2);
});

test('Daily complete-snapshot absence and unverified original links retire existing records', async () => {
    const activeRecord = { ...listing, lastVerifiedAt: listing.firstPublishedAt };
    const absent = harness({ records: [activeRecord], discovered: [], validation: true });
    const retiredByFeed = await runOpenPositionsCycle({ sources: [source], rpc: absent.rpc, fetchImpl: absent.fetchImpl, now });
    assert.equal(retiredByFeed.retired, 1);
    assert.equal(absent.calls.find(call => call.name === 'gpir_open_positions_retire').payload.p_reason, 'absent-from-authoritative-feed');

    const redirected = harness({ records: [activeRecord], validation: true, linkStatus: 302 });
    const retiredByLink = await runOpenPositionsCycle({ sources: [source], rpc: redirected.rpc, fetchImpl: redirected.fetchImpl, now });
    assert.equal(retiredByLink.retired, 1);
    assert.equal(redirected.calls.find(call => call.name === 'gpir_open_positions_retire').payload.p_reason, 'original-application-link-unverified');
});

test('Daily validation checks the refreshed candidate application link before publishing its update', async () => {
    const changed = { ...listing, applicationUrl: 'https://apply.example.test/updated-role' };
    const stale = { ...listing, applicationUrl: 'https://apply.example.test/old-role' };
    const h = harness({ records: [stale], discovered: [changed], validation: true });
    const result = await runOpenPositionsCycle({ sources: [source], rpc: h.rpc, fetchImpl: h.fetchImpl, now });
    assert.equal(result.refreshed, 1);
    assert.deepEqual(h.applicationLinksChecked, [changed.applicationUrl]);
    const update = h.calls.find(call => call.name === 'gpir_open_positions_sync');
    assert.equal(update.payload.p_listing.applicationUrl, changed.applicationUrl);
});

test('Source failure leaves schedule unmarked so stale records fail closed at the read boundary', async () => {
    const calls = [];
    const rpc = async (name) => {
        calls.push(name);
        if (name === 'gpir_open_positions_sync_source_registry') return 0;
        if (name === 'gpir_open_positions_retire_expired') return 0;
        if (name === 'gpir_open_positions_schedule_state') return { discoverDue: true, validateDue: true };
        if (name === 'gpir_open_positions_active_records') return [];
        throw new Error('unexpected RPC');
    };
    await assert.rejects(() => runOpenPositionsCycle({
        sources: [source], rpc, now,
        fetchImpl: async () => { throw new Error('fixture upstream unavailable'); }
    }));
    assert.equal(calls.includes('gpir_open_positions_mark_schedule'), false);
});

test('Weekly discovery processes only new keys, never accepted active keys', async () => {
    const second = { ...listing, requisitionId: 'TEST-2', id: 'approved-employer:TEST-2',
        dedupeKey: 'approved-employer:TEST-2', applicationUrl: 'https://apply.example.test/2' };
    const h = harness({ records: [listing], discovered: [listing, second], discovery: true });
    const result = await runOpenPositionsCycle({ sources: [source], rpc: h.rpc, fetchImpl: h.fetchImpl, now });
    assert.deepEqual(result, { discovery: 1, refreshed: 0, retired: 0, expired: 0 });
    assert.deepEqual(h.applicationLinksChecked, [second.applicationUrl]);
    assert.equal(h.calls.find(call => call.name === 'gpir_open_positions_sync').payload.p_listing.dedupeKey, second.dedupeKey);
});

test('An active key retired during validation cannot be rediscovered in the same cycle', async () => {
    const h = harness({ records: [listing], discovery: true, validation: true, linkStatus: 302 });
    const result = await runOpenPositionsCycle({ sources: [source], rpc: h.rpc, fetchImpl: h.fetchImpl, now });
    assert.equal(result.retired, 1);
    assert.equal(result.discovery, 0);
    assert.equal(h.applicationLinksChecked.length, 1);
    assert.equal(h.calls.filter(call => call.name === 'gpir_open_positions_sync').length, 0);
});

test('A duplicate key in the source inventory cannot trigger sync or retirement', async () => {
    const h = harness({ records: [listing], discovered: [listing, listing], validation: true, discovery: true });
    await assert.rejects(runOpenPositionsCycle({ sources: [source], rpc: h.rpc, fetchImpl: h.fetchImpl, now }), /VACANCY_DUPLICATE_INVENTORY/);
    assert.equal(h.calls.filter(call => ['gpir_open_positions_sync','gpir_open_positions_retire','gpir_open_positions_mark_schedule'].includes(call.name)).length, 0);
});
