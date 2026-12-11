'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scopedPublicationIds, selectScopedEditorialRecords } = require('../../scripts/m41/sync-site-bcp.cjs');
const a = 'VK-GPIR-P-000000000070-3';
const b = 'VK-GPIR-P-000000000071-1';
test('routine BCP defaults to existing full archive only outside editorial scope', () => {
  assert.equal(scopedPublicationIds({}), null);
});
test('scoped editorial BCP accepts only explicit bounded approved publication IDs', () => {
  assert.deepEqual([...scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true',GPIR_BCP_PUBLICATION_IDS:a+','+b})], [a,b]);
  assert.throws(()=>scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true'}), /bounded approved/);
  assert.throws(()=>scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true',GPIR_BCP_PUBLICATION_IDS:a+','+a}), /bounded approved/);
  assert.throws(()=>scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true',GPIR_BCP_PUBLICATION_IDS:'../../etc/passwd'}), /bounded approved/);
  assert.throws(()=>scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true',GPIR_BCP_PUBLICATION_IDS:Array.from({length:18},(_,i)=>'VK-GPIR-P-'+String(i).padStart(12,'0')+'-0').join(',')}), /bounded approved/);
});
test('scoped BCP excludes all unrelated editorial and archived site objects', () => {
  const records=[
    {sourceRecordKey:'m41:native:1',sourcePayload:{kind:'native-research',document:{gpirPublicationId:a}}},
    {sourceRecordKey:'m41:native:2',sourcePayload:{kind:'native-research',document:{gpirPublicationId:b}}},
    {sourceRecordKey:'m41:native:3',sourcePayload:{kind:'native-research',document:{gpirPublicationId:'VK-GPIR-P-000000000001-8'}}},
    {sourceRecordKey:'m41:editorial:1',sourcePayload:{kind:'editorial-entry',fields:{gpirPublicationId:a}}},
    {sourceRecordKey:'m41:adopted:1',sourcePayload:{kind:'native-adoption',publicationId:a}},
    {sourceRecordKey:'m41:reference:media:1',sourcePayload:{kind:'payload-reference',collection:'media'}},
    {sourceRecordKey:'m41:manifest:old',sourcePayload:{kind:'managed-site'}}
  ];
  assert.deepEqual(selectScopedEditorialRecords(records,new Set([a])).map(r=>r.sourceRecordKey),
    ['m41:native:1','m41:editorial:1','m41:adopted:1']);
  assert.throws(()=>selectScopedEditorialRecords(records,new Set(['VK-GPIR-P-000000000999-9'])), /missing/);
});


test('direct replication requires the existing published recovery model and stops on 403', async () => {
    const { sync } = require('../../scripts/m41/contentful-bcp.cjs');
    const env = {
        CONTENTFUL_SPACE_ID: 'fixture',
        CONTENTFUL_ENVIRONMENT: 'fixture',
        CONTENTFUL_MANAGEMENT_TOKEN: 'fixture',
        GPIR_CONTENTFUL_BCP_WRITES_AUTHORIZED: 'true',
    };
    const options = { existingModelOnly: true, sleep: async () => {} };
    const records = [{ sourceRecordKey: 'fixture', sourcePayload: { kind: 'native-research' } }];
    const optionsSeen = [];
    const optionsFetch = async (url, request) => {
        const pathname = new URL(url).pathname;
        optionsSeen.push(request.method);
        if (pathname.includes('/content_types/')) return new Response(null, { status: 404 });
        throw new Error('Unexpected Contentful request');
    };
    await assert.rejects(sync(records, 'a'.repeat(64), env, optionsFetch, options),
        /Published BCP model required/);
    assert.deepEqual(optionsSeen, ['GET']);

    let writes = 0;
    const denied = async (url, request) => {
        const pathname = new URL(url).pathname;
        if (pathname.includes('/content_types/')) return Response.json({
            sys: { publishedVersion: 1 },
            fields: [{ id: 'digest', type: 'Symbol' }, { id: 'body', type: 'Text' }],
        });
        if (pathname.endsWith('/locales')) return Response.json({ items: [{ code: 'en-US', default: true }] });
        if (request.method === 'GET') return Response.json({ total: 0, items: [] });
        writes++;
        return Response.json({ sys: { id: 'AccessDenied' } }, { status: 403 });
    };
    await assert.rejects(sync(records, 'a'.repeat(64), env, denied, options),
        /HTTP 403; PUT entries; code=AccessDenied/);
    assert.equal(writes, 1);
});

test('scoped Contentful sync applies the Worker decompression limit to verified readback', async () => {
    const { sync, analyzeRecoveryEntries, auditRecoveryCapacity } = require('../../scripts/m41/contentful-bcp.cjs');
    const entries = new Map();
    let entryCount = 9995;
    let assetCount = 5;
    const env = {
        CONTENTFUL_SPACE_ID: 'fixture', CONTENTFUL_ENVIRONMENT: 'fixture',
        CONTENTFUL_MANAGEMENT_TOKEN: 'fixture', GPIR_CONTENTFUL_BCP_WRITES_AUTHORIZED: 'true',
    };
    const records = [{ sourceRecordKey: 'fixture', sourcePayload: { kind: 'native-research' } }];
    const transport = async (url, request) => {
        const { pathname, searchParams } = new URL(url);
        if (pathname.includes('/content_types/')) return Response.json({
            sys: { publishedVersion: 1 },
            fields: [{ id: 'digest', type: 'Symbol' }, { id: 'body', type: 'Text' }],
        });
        if (pathname.endsWith('/locales')) return Response.json({ items: [{ code: 'en-US', default: true }] });
        if (pathname.endsWith('/assets')) {
            assert.equal(request.method, 'GET');
            return Response.json({ total: assetCount, items: [] });
        }
        if (pathname.endsWith('/entries')) {
            if (searchParams.has('content_type')) return Response.json({ total: entries.size, items: [...entries.values()] });
            if (!searchParams.has('sys.id[in]')) return Response.json({ total: entryCount, items: [] });
            const items = searchParams.get('sys.id[in]').split(',').map(id => entries.get(id)).filter(Boolean);
            return Response.json({ total: items.length, items });
        }
        const id = pathname.split('/').at(-1);
        if (request.method === 'GET') return entries.has(id)
            ? Response.json(entries.get(id)) : new Response(null, { status: 404 });
        assert.ok(!entries.has(id), 'readback and retry preserve immutable entries');
        const entry = {
            sys: { id, contentType: { sys: { id: 'gpirPayloadRecoveryV1' } } },
            ...JSON.parse(request.body),
        };
        entries.set(id, entry);
        return Response.json(entry);
    };
    const options = { existingModelOnly: true, sleep: async () => {} };
    const snapshot = 'a'.repeat(64);
    await assert.rejects(sync(records, snapshot, env, transport, { ...options, maxOutputLength: 1 }),
        { code: 'ERR_BUFFER_TOO_LARGE' });
    assert.deepEqual(await sync(records, snapshot, env, transport, {
        ...options, maxOutputLength: 128 * 1024 * 1024,
    }), records);

    const oldCount = entries.size;
    const scoped = { ...options, recordLimit: 10000 };
    const next = 'b'.repeat(64);
    await assert.rejects(sync(records, next, env, transport, scoped),
        /BCP_CAPACITY_EXHAUSTED used=10000 required=1 limit=10000 entries=9995 assets=5/);
    assert.equal(entries.size, oldCount);
    assetCount = undefined;
    await assert.rejects(sync(records, next, env, transport, scoped),
        /BCP combined record capacity unavailable/);
    assert.equal(entries.size, oldCount);
    assetCount = 5;
    entryCount = 9994;
    const revised = [{ sourceRecordKey: 'new-edition' }];
    // Match the planned digest and verify the full recovery format independently.
    assert.deepEqual(await sync(revised, next, env, transport, scoped), revised);
    assert.equal(entries.size, oldCount + 1);
    entryCount = 9995;
    assert.deepEqual(await sync(revised, next, env, transport, scoped), revised);
    const audit = analyzeRecoveryEntries([...entries.values()]);
    assert.equal(audit.preservedRoots, 2);
    assert.equal(audit.unresolvedReferences, 0);
    assert.equal(audit.unreferencedObjects, 0);
    const capacity = await auditRecoveryCapacity(env, transport);
    assert.deepEqual([capacity.entries, capacity.assets, capacity.used], [9995, 5, 10000]);
    const legacyChunk = [...entries.values()].find(entry =>
        Object.values(entry.fields.body)[0].startsWith('H4sI'));
    const incomplete = analyzeRecoveryEntries([...entries.values()].filter(entry => entry !== legacyChunk));
    assert.equal(incomplete.unresolvedReferences, 1);
    assert.equal(incomplete.unreferencedObjects, null);
});

test('direct Worker transport refuses redirects without following them or forwarding authorization', async () => {
    const { sync } = require('../../scripts/m41/contentful-bcp.cjs');
    const env = {
        CONTENTFUL_SPACE_ID: 'fixture', CONTENTFUL_ENVIRONMENT: 'fixture',
        CONTENTFUL_MANAGEMENT_TOKEN: 'fixture', GPIR_CONTENTFUL_BCP_WRITES_AUTHORIZED: 'true',
    };
    const calls = [];
    const fetchImpl = async (url, request) => {
        calls.push({ origin: new URL(url).origin, redirect: request.redirect });
        return Response.redirect('https://outside.invalid/', 302);
    };
    await assert.rejects(sync([], 'a'.repeat(64), env, fetchImpl, { redirect: 'manual' }),
        /HTTP 302; GET content_types; code=REDIRECT_REFUSED/);
    assert.deepEqual(calls, [{ origin: 'https://api.contentful.com', redirect: 'manual' }]);
});

test('current secondary relay updates only an existing approved identity and reuses it on retry', async () => {
    const { syncSecondarySummary } = require('../../scripts/m41/contentful-bcp.cjs');
    const env = {
        CONTENTFUL_SPACE_ID: 'fixture', CONTENTFUL_ENVIRONMENT: 'fixture',
        CONTENTFUL_MANAGEMENT_TOKEN: 'fixture', GPIR_CONTENTFUL_BCP_WRITES_AUTHORIZED: 'true',
    };
    const approved = {
        publicationId: 'VK-GPIR-P-000000000094-3', entryId: 'existing',
        canonicalUrl: 'https://fintechoisis.com/research/fixture/',
        supabaseRecordId: 'fixture-binding', summary: 'Approved public summary',
    };
    const fields = {
        gpirPublicationId: { 'en-US': approved.publicationId },
        canonicalUrlCandidate: { 'en-US': approved.canonicalUrl },
        supabaseRecordId: { 'en-US': approved.supabaseRecordId },
        publicationStatus: { 'en-US': 'CURRENT' }, validationStatus: { 'en-US': 'PASS' },
        executiveSummary: { 'en-US': 'Earlier public summary' }, editorialBody: { 'en-US': 'Preserved body' },
    };
    const metadata = { tags: [{ sys: { type: 'Link', linkType: 'Tag', id: 'fixture' } }] };
    let item = {
        sys: { id: 'existing', version: 8, publishedVersion: 7, contentType: { sys: { id: 'gpirPublication' } } },
        fields, metadata,
    };
    let writes = 0;
    const transport = async (url, options) => {
        const { pathname, searchParams } = new URL(url);
        if (pathname.endsWith('/entries')) {
            assert.equal(searchParams.get('fields.gpirPublicationId'), approved.publicationId);
            return Response.json({ total: 1, items: [item] });
        }
        if (options.method === 'GET') return Response.json(item);
        assert.equal(options.method, 'PUT');
        assert.equal(options.headers['x-contentful-version'], String(item.sys.version));
        writes++;
        if (pathname.endsWith('/published')) {
            item = { ...item, sys: { ...item.sys, publishedVersion: item.sys.version, version: item.sys.version + 1 } };
        } else {
            assert.ok(pathname.endsWith('/entries/existing'));
            item = { sys: { ...item.sys, version: item.sys.version + 1 }, ...JSON.parse(options.body) };
        }
        return Response.json(item);
    };
    const options = { redirect: 'manual', sleep: async () => {} };
    await assert.rejects(syncSecondarySummary(approved, env, transport, {
        ...options, beforeUpdate: async () => { throw new Error('SECONDARY_SOURCE_CHANGED'); },
    }), /SECONDARY_SOURCE_CHANGED/);
    assert.equal(writes, 0);
    const result = await syncSecondarySummary(approved, env, transport, options);
    assert.equal(result.outcome, 'UPDATED');
    assert.equal(writes, 2);
    assert.deepEqual(item.metadata, metadata);
    assert.deepEqual(item.fields, { ...fields, executiveSummary: { 'en-US': approved.summary } });
    assert.deepEqual(await syncSecondarySummary(approved, env, transport, options), { ...result, outcome: 'UNCHANGED' });
    assert.equal(writes, 2);
    item.sys.version++;
    await assert.rejects(syncSecondarySummary(approved, env, transport, options), /SECONDARY_DRAFT_OR_UNPUBLISHED/);
    await assert.rejects(syncSecondarySummary({ ...approved, entryId: 'different' }, env, transport, options), /SECONDARY_IDENTITY_CONFLICT/);
    assert.equal(writes, 2);
});

test('routine GitHub fallback uses a fresh signed, approved current projection and rejects tampering', async () => {
    const { createHmac } = require('node:crypto');
    const { canonical, sha256 } = require('../../scripts/m41/site-content.cjs');
    const { relayCurrentSecondary } = require('../../scripts/m41/sync-site-bcp.cjs');
    const publicationId = 'VK-GPIR-P-000000000094-3';
    const secret = 'fixture-secret-0123456789abcdefghijklmnop';
    const env = { GPIR_RELEASE_SIGNING_SECRET: secret };
    const route = 'https://fintechoisis.com/research/fixture/';
    const decision = { identity: publicationId, route, supabaseRecordId: 'fixture', accessClass: 'ENTITLED',
        policyStatus: 'ACTIVE', reviewState: 'EVIDENCED', releaseEligible: true };
    const record = {
        fields: { gpirPublicationId: publicationId, canonicalUrlCandidate: route, supabaseRecordId: 'fixture',
            publicationStatus: 'CURRENT', validationStatus: 'PASS', editorialBody: 'protected fixture' },
        presentation: { accessClass: 'ENTITLED', publicDescription: 'public fixture' },
    };
    const artifact = { records: [record] };
    const decisions = { decisions: [decision] };
    const body = canonical({ artifact, decisions });
    const signed = { artifact, decisions, integrity: { sha256: sha256(body),
        signature: createHmac('sha256', secret).update(body).digest('hex') } };
    let requests = 0;
    let writes = 0;
    const source = { request: async (endpoint, request) => {
        assert.equal(endpoint, '/api/release/research-publications');
        assert.deepEqual(JSON.parse(request.body), { mode: 'RELEASE', publicationIds: [publicationId] });
        requests++;
        return signed;
    } };
    const sync = async (payload, _env, _fetch, options) => {
        assert.deepEqual(payload, { publicationId, entryId: null, canonicalUrl: route,
            supabaseRecordId: 'fixture', summary: 'public fixture' });
        await options.beforeUpdate();
        writes++;
        return { entryId: 'fixture', digest: 'a'.repeat(64), outcome: 'UPDATED' };
    };
    const result = await relayCurrentSecondary(source, new Set([publicationId]), env, sync);
    assert.equal(result[0].status, 'BCP_SECONDARY_VERIFIED');
    assert.equal(requests, 2);
    assert.equal(writes, 1);
    record.presentation.publicDescription = 'tampered';
    await assert.rejects(relayCurrentSecondary(source, new Set([publicationId]), env, sync), /Invalid signed/);
    assert.equal(writes, 1);
});
