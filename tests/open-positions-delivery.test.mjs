import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { activeEmployers, countryFlagPath, currencyMiniature, employerKey, regionGroup } from '../assets/js/open-positions-identity.mjs';
import { runGovernedOpenPositionsCycle } from '../scripts/open-positions-lifecycle.mjs';

const now = new Date('2026-12-23T12:00:00Z');
const source = {
    approved: true, enabled: true, completeSnapshot: true, sourceId: 'fixture-source',
    publisher: 'Fixture', feedUrl: 'https://jobs.example.test/feed.json',
    sourceHosts: ['jobs.example.test'], applicationHosts: ['jobs.example.test'],
    regions: ['EUROPE'], countries: ['GB']
};
const listing = {
    '@type': 'JobPosting', active: true, requisitionId: 'TEST-1', title: 'Fixture role',
    employer: 'Fixture employer', location: 'London', region: 'EUROPE', countryCode: 'GB',
    roleFamily: 'BANKING_PAYMENTS', vertical: 'Payments', workMode: 'NOT_STATED',
    employmentType: 'NOT_STATED', summary: 'Synthetic fixture', skills: [],
    sourceUrl: 'https://jobs.example.test/1', applicationUrl: 'https://jobs.example.test/apply/1',
    evidence: 'Fixture source evidence'
};
const dedupeKey = 'fixture-source:TEST-1';
const sourceDigest = '1'.repeat(64);
const editionDigest = '2'.repeat(64);

function fixture({ decision = 'APPROVED', signatureMatches = true, active = [], accessClass = 'ENTITLED' } = {}) {
    const events = [];
    const authority = {
        retireExpired: async () => { events.push('expiry'); return 0; },
        retire: async key => { assert.equal(key, dedupeKey); events.push('withdrawal'); return true; },
        stageRaw: async item => {
            assert.equal(item.dedupeKey, dedupeKey);
            events.push('raw');
            return { id: 'raw-id', dedupeKey, digest: sourceDigest };
        },
        decide: async rawId => {
            assert.equal(rawId, 'raw-id');
            events.push('core');
            return { id: 'decision-id', rawId, dedupeKey, digest: sourceDigest, status: decision, accessClass };
        },
        commitPrimary: async decisionId => {
            events.push('primary');
            return { id: 'edition-id', decisionId, dedupeKey, sourceDigest, digest: editionDigest };
        },
        verifySecondary: async editionId => {
            events.push('secondary');
            return { status: 'VERIFIED', editionId, digest: signatureMatches ? editionDigest : sourceDigest };
        },
        activate: async receipt => {
            assert.deepEqual(receipt, { decisionId: 'decision-id', editionId: 'edition-id', digest: editionDigest });
            events.push('activate');
            return true;
        }
    };
    const rpc = async name => {
        if (name === 'gpir_open_positions_schedule_state') return { discoverDue: !active.length, validateDue: !!active.length };
        if (name === 'gpir_open_positions_active_records') return active;
        if (name === 'gpir_open_positions_mark_schedule') { events.push('schedule'); return true; }
        assert.equal(name, 'gpir_open_positions_sync_source_registry');
    };
    const fetchImpl = async url => url === source.feedUrl
        ? Response.json({ jobPostings: active.length ? [] : [listing] })
        : new Response(null, { status: 204 });
    return { events, run: () => runGovernedOpenPositionsCycle({ sources: [source], rpc, authority, fetchImpl, now }) };
}

test('visibility follows scoped RAW, Core approval, committed Primary and matching Secondary receipt', async () => {
    const f = fixture();
    assert.equal((await f.run()).discovery, 1);
    assert.deepEqual(f.events, ['expiry', 'raw', 'core', 'primary', 'secondary', 'activate', 'schedule']);
});

test('unchanged, refused and mismatched vacancies never activate', async () => {
    const unchanged = fixture({ decision: 'UNCHANGED' });
    assert.equal((await unchanged.run()).discovery, 0);
    assert.deepEqual(unchanged.events, ['expiry', 'raw', 'core', 'schedule']);
    const refused = fixture({ decision: 'REFUSED' });
    await assert.rejects(refused.run(), /VACANCY_CORE_APPROVAL_REQUIRED/);
    assert.deepEqual(refused.events, ['expiry', 'raw', 'core']);
    for (const decision of ['APPROVED', 'UNCHANGED']) {
        const publicDecision = fixture({ decision, accessClass: 'PUBLIC' });
        await assert.rejects(publicDecision.run(), /VACANCY_CORE_APPROVAL_REQUIRED/);
        assert.deepEqual(publicDecision.events, ['expiry', 'raw', 'core']);
    }
    const mismatched = fixture({ signatureMatches: false });
    await assert.rejects(mismatched.run(), /VACANCY_SIGNED_READBACK_REQUIRED/);
    assert.deepEqual(mismatched.events, ['expiry', 'raw', 'core', 'primary', 'secondary']);
});

test('confirmed source closure uses the governed retirement binding', async () => {
    const f = fixture({ active: [{ dedupeKey, source: { sourceId: source.sourceId } }] });
    assert.equal((await f.run()).retired, 1);
    assert.deepEqual(f.events, ['expiry', 'withdrawal', 'schedule']);
});

test('every Career Atlas country has a local flag, a currency miniature and one regional card',()=>{
    const countries=JSON.parse(readFileSync(new URL('../assets/data/fx/country-currency-registry.json',import.meta.url),'utf8')).countries;
    const groups=new Set(), codes=new Set();
    for (const country of countries) {
        assert.ok(!codes.has(country.countryCode),country.countryCode);
        codes.add(country.countryCode);
        const group=regionGroup(country);
        assert.ok(group,country.countryCode);
        groups.add(group);
        const asset=countryFlagPath(country.countryCode);
        assert.match(readFileSync(new URL('..'+asset,import.meta.url),'utf8'),/<svg\b/,asset);
        const currency=currencyMiniature(country.currencyCode);
        assert.ok(currency.endsWith(' '+country.currencyCode)&&currency.length>4,country.countryCode);
    }
    assert.deepEqual([...groups].sort(),['AF','APAC','CIS','GCC','LATAM','NA','SEPA','UK']);
    assert.equal(countryFlagPath('../AE'),'');
});

test('organization filter options derive only from eligible entitled vacancies',()=>{
    const now=new Date('2026-12-31T12:00:00Z');
    const live={accessClass:'ENTITLED',status:'ACTIVE',expiresAt:'2027-01-01T00:00:00Z',lastVerifiedAt:'2026-12-31T00:00:00Z'};
    const records=[
        {...live,employer:'Thunes'}, {...live,employer:' thunes '}, {...live,employer:'Nium'},
        {...live,employer:'Unentitled employer',accessClass:'PUBLIC'},
        {...live,employer:'Expired employer',expiresAt:'2026-12-31T11:00:00Z'}
    ];
    assert.deepEqual(activeEmployers(records,now),[['nium','Nium'],['thunes','Thunes']]);
    assert.equal(employerKey('Nium Labs'),'nium labs');
});
