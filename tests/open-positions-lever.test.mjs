import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fetchStructuredSource, publicVacancy } from '../supabase/functions/_shared/gpir-open-positions.mjs';
import { runOpenPositionsCycle } from '../supabase/functions/_shared/gpir-open-positions-lifecycle.mjs';
import { filterVacancies, vacancyAggregates } from '../assets/js/open-positions-model.mjs';

const now = new Date('2026-12-23T12:00:00Z');
const config = JSON.parse(await readFile(new URL('../assets/data/open-positions-sources.json', import.meta.url)));
const source = config.sources.find(item => item.site === 'paytm');
const countryRegistry = [
    { country: 'India', countryCode: 'IN', region: 'SOUTH ASIA' },
    { country: 'United Kingdom', countryCode: 'GB', region: 'EUROPE' }
];
const posting = {
    id: 'fixture-1',
    text: 'Backend developer',
    categories: {
        location: 'Noida',
        allLocations: ['Noida'],
        commitment: 'Full-time',
        team: 'Technology'
    },
    country: 'IN',
    workplaceType: 'hybrid',
    openingPlain: 'Build reliable payments services for customers.',
    descriptionPlain: 'Requires 3 years of professional experience.',
    hostedUrl: 'https://jobs.lever.co/paytm/fixture-1',
    applyUrl: 'https://jobs.lever.co/paytm/fixture-1/apply'
};

const feed = rows => async (url, options) => {
    assert.equal(new URL(url).hostname, 'api.lever.co');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'GET');
    return Response.json(rows);
};

function postings(count, prefix = 'fixture') {
    return Array.from({ length: count }, (_, index) => {
        const id = `${prefix}-${index}`;
        return {
            ...posting,
            id,
            hostedUrl: `https://jobs.lever.co/paytm/${id}`,
            applyUrl: `https://jobs.lever.co/paytm/${id}/apply`
        };
    });
}

test('documented Lever fields normalize without inventing unspecified card data', async () => {
    const [row] = await fetchStructuredSource(source, { fetchImpl: feed([posting]), now, countryRegistry });

    assert.equal(row.countryCode, 'IN');
    assert.equal(row.region, 'SOUTH ASIA');
    assert.equal(row.hiringCountryCode, 'IN');
    assert.equal(row.roleFamily, 'IT_BACKEND');
    assert.equal(row.experienceYears, 3);
    assert.equal(row.workMode, 'HYBRID');
    assert.equal(row.employmentType, 'FULL_TIME');
    assert.match(row.summary, /Build reliable payments services/);
    assert.equal(row.skills.length, 0);
    assert.equal(row.compensation, '');
    assert.equal(row.visa, '');
    assert.equal(row.relocation, '');
    assert.equal(row.deadline, null);
    assert.equal(row.source.url, posting.hostedUrl);
    assert.equal(row.applicationUrl, posting.applyUrl);

    const publicRow = publicVacancy({ ...row, lastVerifiedAt: now.toISOString() });
    assert.equal(publicRow.status, 'ACTIVE');
    assert.equal(publicRow.dedupeKey, row.id);
    assert.equal(vacancyAggregates(
        filterVacancies([publicRow], { experience: '3', countryCode: 'IN', workMode: 'HYBRID' }, now),
        now
    ).active, 1);
    assert.equal(vacancyAggregates([publicRow], new Date(now.getTime() + 14 * 86400000)).active, 0);
});

test('country mapping uses explicit Lever country or country names, never a city guess', async () => {
    const [cityOnly] = await fetchStructuredSource(source, {
        fetchImpl: feed([{ ...posting, country: null, categories: { location: 'London' } }]),
        now,
        countryRegistry
    });
    assert.equal(cityOnly.countryCode, null);
    assert.equal(cityOnly.region, 'GLOBAL / UNSPECIFIED');

    const [namedCountry] = await fetchStructuredSource(source, {
        fetchImpl: feed([{ ...posting, country: null, categories: { location: 'London, United Kingdom' } }]),
        now,
        countryRegistry
    });
    assert.equal(namedCountry.countryCode, 'GB');

    const [multiCountry] = await fetchStructuredSource(source, {
        fetchImpl: feed([{
            ...posting,
            country: 'IN',
            categories: { ...posting.categories, allLocations: ['Noida, India', 'London, United Kingdom'] }
        }]),
        now,
        countryRegistry
    });
    assert.equal(multiCountry.countryCode, null);
    assert.equal(multiCountry.region, 'GLOBAL / UNSPECIFIED');
    assert.match(multiCountry.location, /London/);

    const [topLevelLocations] = await fetchStructuredSource(source, {
        fetchImpl: feed([{
            ...posting,
            country: 'IN',
            categories: { location: 'Noida', commitment: 'Full-time', team: 'Technology' },
            allLocations: ['Noida, India', 'London, United Kingdom']
        }]),
        now,
        countryRegistry
    });
    assert.equal(topLevelLocations.countryCode, null);
    assert.equal(topLevelLocations.region, 'GLOBAL / UNSPECIFIED');
    assert.match(topLevelLocations.location, /London/);
});

test('experience normalization rejects ranges and minimums instead of presenting them as exact years', async () => {
    const [minimum, range, conflicting, fresher] = await fetchStructuredSource(source, {
        fetchImpl: feed([
            { ...posting, id: 'minimum', hostedUrl: 'https://jobs.lever.co/paytm/minimum', applyUrl: 'https://jobs.lever.co/paytm/minimum/apply', descriptionPlain: 'Requires 3+ years of experience.' },
            { ...posting, id: 'range', hostedUrl: 'https://jobs.lever.co/paytm/range', applyUrl: 'https://jobs.lever.co/paytm/range/apply', descriptionPlain: 'Requires 3-5 years of experience.' },
            { ...posting, id: 'conflict', hostedUrl: 'https://jobs.lever.co/paytm/conflict', applyUrl: 'https://jobs.lever.co/paytm/conflict/apply', descriptionPlain: 'Requires 3 years of experience; 5 years of relevant experience preferred.' },
            { ...posting, id: 'fresher', hostedUrl: 'https://jobs.lever.co/paytm/fresher', applyUrl: 'https://jobs.lever.co/paytm/fresher/apply', descriptionPlain: 'Freshers welcome.' }
        ]),
        now,
        countryRegistry
    });

    assert.equal(minimum.experienceYears, null);
    assert.equal(range.experienceYears, null);
    assert.equal(conflicting.experienceYears, null);
    assert.equal(fresher.experienceYears, 0);
});

test('foreign, noncanonical and credential-bearing posting links fail the whole snapshot', async () => {
    for (const applyUrl of [
        'https://example.com/apply',
        'https://jobs.lever.co.evil.example/paytm/fixture-1/apply',
        '******jobs.lever.co/paytm/fixture-1/apply',
        'https://jobs.lever.co/paytm/fixture-1/apply?next=https://example.com',
        'https://jobs.lever.co/paytm/fixture-1/apply/'
    ]) {
        await assert.rejects(
            () => fetchStructuredSource(source, { fetchImpl: feed([{ ...posting, applyUrl }]), now, countryRegistry }),
            /LEVER_INVALID_INVENTORY/
        );
    }
});

test('redirect responses are rejected even when a fetch implementation ignores redirect:error', async () => {
    const fetchImpl = async (url, options) => {
        assert.equal(options.redirect, 'error');
        const response = Response.json([posting]);
        return {
            ok: response.ok,
            headers: response.headers,
            body: response.body,
            url: 'https://evil.example/redirected'
        };
    };
    await assert.rejects(
        () => fetchStructuredSource(source, { fetchImpl, now, countryRegistry }),
        /LEVER_FEED_UNAVAILABLE/
    );
});

test('pagination collects every page and does not publish a partial snapshot after later failure', async () => {
    const requests = [];
    const fetchImpl = async (url, options) => {
        assert.equal(options.redirect, 'error');
        requests.push(new URL(url));
        const skip = Number(new URL(url).searchParams.get('skip'));
        return Response.json(skip === 0 ? postings(100) : postings(1, 'last'));
    };
    const result = await fetchStructuredSource(source, { fetchImpl, now, countryRegistry });
    assert.equal(result.length, 101);
    assert.deepEqual(requests.map(url => [url.searchParams.get('limit'), url.searchParams.get('skip')]), [
        ['100', '0'],
        ['100', '100']
    ]);

    let calls = 0;
    await assert.rejects(
        () => fetchStructuredSource(source, {
            fetchImpl: async () => {
                calls++;
                if (calls === 1) return Response.json(postings(100));
                return new Response('unavailable', { status: 503, headers: { 'content-type': 'text/plain' } });
            },
            now,
            countryRegistry
        }),
        /LEVER_FEED_UNAVAILABLE/
    );
    assert.equal(calls, 2);
});

test('the configured pagination ceiling fails closed instead of treating a full final page as complete', async () => {
    let calls = 0;
    await assert.rejects(
        () => fetchStructuredSource(source, {
            fetchImpl: async url => {
                calls++;
                const skip = Number(new URL(url).searchParams.get('skip'));
                return Response.json(postings(100, `page-${skip}`));
            },
            now,
            countryRegistry
        }),
        /LEVER_INVENTORY_LIMIT_EXCEEDED/
    );
    assert.equal(calls, 20);
});

test('oversized and invalid source configurations fail closed', async () => {
    const oversized = async () => new Response('[]', {
        headers: { 'content-type': 'application/json', 'content-length': '5000001' }
    });
    await assert.rejects(
        () => fetchStructuredSource(source, { fetchImpl: oversized, now, countryRegistry }),
        /LEVER_FEED_TOO_LARGE/
    );
    await assert.rejects(
        () => fetchStructuredSource({ ...source, site: 'paytm?redirect=evil' }, { fetchImpl: feed([]), now, countryRegistry }),
        /LEVER_SOURCE_NOT_AUTHORIZED/
    );
});

test('discovery and confirmed absence share the complete approved inventory', async () => {
    const rows = [];
    let discover = true;
    let validate = false;
    const rpc = async (name, args) => {
        if (name === 'gpir_open_positions_schedule_state') return { discoverDue: discover, validateDue: validate };
        if (name === 'gpir_open_positions_active_records') return [...rows];
        if (name === 'gpir_open_positions_sync') {
            rows.push(args.p_listing);
            return true;
        }
        if (name === 'gpir_open_positions_retire') {
            rows.splice(0);
            return true;
        }
        if (name === 'gpir_open_positions_retire_expired') return 0;
        return true;
    };
    const result = await runOpenPositionsCycle({
        sources: [source],
        rpc,
        fetchImpl: feed([posting]),
        now,
        countryRegistry
    });
    assert.equal(result.discovery, 1);
    assert.equal(rows.length, 1);

    discover = false;
    validate = true;
    const close = await runOpenPositionsCycle({
        sources: [source],
        rpc,
        fetchImpl: feed([]),
        now,
        countryRegistry
    });
    assert.equal(close.retired, 1);
    assert.equal(rows.length, 0);
});
