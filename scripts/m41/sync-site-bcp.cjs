'use strict';
const fs = require('node:fs');
const { createHmac, timingSafeEqual } = require('node:crypto');
const path = require('node:path');
const site = require('./site-content.cjs');
const { client } = require('./payload-site.cjs');
const bcp = require('./contentful-bcp.cjs');
function scopedPublicationIds(env) {
    if (env.GPIR_BCP_EDITORIAL_SCOPE !== 'true') return null;
    const ids = String(env.GPIR_BCP_PUBLICATION_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
    if (!ids.length || ids.length > 17 || new Set(ids).size !== ids.length ||
        ids.some(id => !/^VK-GPIR-P-[0-9]{12}-[0-9]$/.test(id)))
        throw new Error('A nonempty, unique, bounded approved publication scope is required.');
    return new Set(ids);
}
function selectScopedEditorialRecords(records, ids) {
    const selected = records.filter(record => {
        const payload = record?.sourcePayload;
        return (payload?.kind === 'native-research' &&
                 ids.has(payload.document?.gpirPublicationId)) ||
               (payload?.kind === 'editorial-entry' &&
                 ids.has(payload.fields?.gpirPublicationId)) ||
               (payload?.kind === 'native-adoption' &&
                 ids.has(payload.publicationId));
    });
    const found = new Set(selected.map(item => item.sourcePayload?.document?.gpirPublicationId ||
        item.sourcePayload?.fields?.gpirPublicationId || item.sourcePayload?.publicationId));
    if ([...ids].some(id => !found.has(id))) throw new Error('Scoped BCP publication missing from governed Payload export.');
    return selected;
}
async function scopedMain(source, ids) {
    // Editorial-only BCP uses existing immutable record hashing and Contentful
    // incremental readback. No site-blob enumeration, baseline replay or M43 mutation.
    const exported = await source.request('/api/release/editorial-entries', {
        method: 'POST', body: JSON.stringify({ action: 'export' })
    }, { timeoutMs: 120_000 });
    if (!Array.isArray(exported.records)) throw new Error('Payload editorial export incomplete.');
    const records = selectScopedEditorialRecords(exported.records, ids);
    const snapshot = site.sha256(site.canonical(records));
    const baseline = {
        snapshot: 'db0d9df1fbd0dac91e8562ec236ebbea088de357a5d6e8053619f9652ca58515',
        records: 1198,
        verifiedAt: '2026-11-25T08:12:53.739Z',
        runId: 45570803098,
    };
    const readback = await bcp.sync(records, snapshot, process.env);
    if (site.canonical(readback) !== site.canonical(records))
        throw new Error('Scoped editorial BCP readback differs from Payload.');
    const report = { status: 'BCP_SCOPED_READBACK_VERIFIED',
        publicationIds: [...ids], records: records.length, recoverySnapshot: snapshot,
        baselineRecoverySnapshot: baseline.snapshot,
        existingContentfulEntriesModified: 0, existingContentfulEntriesDeleted: 0 };
    console.log(JSON.stringify(report));
    return report;
}
async function relayCurrentSecondary(source, ids, env = process.env, sync = bcp.syncSecondarySummary) {
    async function approvedBundle(publicationIds) {
        const response = await source.request('/api/release/research-publications', {
            method: 'POST', body: JSON.stringify({ mode: 'RELEASE', publicationIds }),
        }, { timeoutMs: 120_000 });
        const { artifact, decisions, integrity } = response;
        const secret = env.GPIR_RELEASE_SIGNING_SECRET;
        if (!secret || !Array.isArray(artifact?.records) || !Array.isArray(decisions?.decisions) ||
            !/^[a-f0-9]{64}$/.test(integrity?.signature || ''))
            throw new Error('Invalid signed current Payload edition.');
        const body = site.canonical({ artifact, decisions });
        const expected = createHmac('sha256', secret).update(body).digest();
        if (integrity.sha256 !== site.sha256(body) ||
            !timingSafeEqual(Buffer.from(integrity.signature, 'hex'), expected))
            throw new Error('Invalid signed current Payload edition.');

        return { artifact, decisions };
    }
    const { artifact, decisions } = await approvedBundle([...ids]);
    const results = [];
    for (const publicationId of ids) {
        const records = artifact.records.filter(record => record.fields?.gpirPublicationId === publicationId);
        const authorities = decisions.decisions.filter(decision => decision.identity === publicationId);
        const fields = records[0]?.fields;
        const decision = authorities[0];
        if (records.length !== 1 || authorities.length !== 1 ||
            fields.publicationStatus !== 'CURRENT' || fields.validationStatus !== 'PASS' ||
            decision.releaseEligible !== true || decision.policyStatus !== 'ACTIVE' ||
            decision.reviewState !== 'EVIDENCED' ||
            decision.accessClass !== records[0].presentation?.accessClass ||
            decision.route !== fields.canonicalUrlCandidate || decision.supabaseRecordId !== fields.supabaseRecordId) {
            results.push({ publicationId, status: 'SECONDARY_RELEASE_REFUSED' });
            continue;
        }
        try {
            const verified = await sync({ publicationId, entryId: null, canonicalUrl: fields.canonicalUrlCandidate,
                supabaseRecordId: fields.supabaseRecordId, summary: records[0].presentation.publicDescription }, env, undefined, {
                beforeUpdate: async () => {
                    const live = await approvedBundle([publicationId]);
                    if (live.artifact.records.length !== 1 || live.decisions.decisions.length !== 1 ||
                        site.canonical(live.artifact.records[0]) !== site.canonical(records[0]) ||
                        site.canonical(live.decisions.decisions[0]) !== site.canonical(decision))
                        throw new Error('SECONDARY_SOURCE_CHANGED');
                },
            });
            results.push({ publicationId, status: 'BCP_SECONDARY_VERIFIED', ...verified });
        } catch (error) {
            const status = /^SECONDARY_[A-Z_]+$/.test(error.message) ? error.message :
                /HTTP (401|403);/.test(error.message) ? 'BCP_AUTHORIZATION_DENIED' : 'SECONDARY_SYNC_FAILED';
            results.push({ publicationId, status });
            if (status === 'BCP_AUTHORIZATION_DENIED') break;
        }
    }
    return results;
}

async function main() {
    const ids = scopedPublicationIds(process.env);
    const source = await client(process.env);
    if (ids && process.env.GPIR_BCP_CURRENT_RELAY === 'true') {
        const results = await relayCurrentSecondary(source, ids);
        console.log(JSON.stringify({ status: 'CURRENT_SECONDARY_FALLBACK', results }));
        if (results.length !== ids.size || results.some(item => item.status !== 'BCP_SECONDARY_VERIFIED'))
            process.exitCode = 1;
        return;
    }
    if (ids) return scopedMain(source, ids);
    const keys = new Set(source.manifest.files.map(item => `m41:blob:${item.sha256}`));
    keys.add(`m41:manifest:${source.manifest.snapshot}`);
    for (const name of ['manifest.json', 'entries.json', 'assets.json', 'locales.json', 'contentTypes.json', 'tags.json', 'editorInterfaces.json']) keys.add(`m41:archive:${source.manifest.contentfulArchiveSnapshot || source.manifest.snapshot}:${name}`);
    const orderedKeys = [...keys].sort();
    let completed = 0;
    console.log('BCP: retrieving Payload records=' + orderedKeys.length);
    const records = await bcp.boundedMap(orderedKeys, 6, async key => {
        const record = await source.record(key);
        completed++;
        if (completed % 50 === 0 || completed === orderedKeys.length) console.log('BCP: Payload records ' + completed + '/' + orderedKeys.length);
        return record;
    });
    if (source.manifest.nativeResearch?.length) records.push(await source.record(`m41:research-release:${source.manifest.snapshot}`));
    console.log('BCP: exporting editorial references');
    const editorial = await source.request('/api/release/editorial-entries', {
        method: 'POST', body: JSON.stringify({ action: 'export' })
    }, { timeoutMs: 120_000 });
    if (!Array.isArray(editorial.records)) throw new Error('Payload editorial backup is incomplete.');
    records.push(...editorial.records);
    for (const record of editorial.records.filter(item => item.sourcePayload?.kind === 'payload-reference' && item.sourcePayload.collection === 'media')) {
        const media = record.sourcePayload.document;
        const bytes = await source.mediaBytes(media);
        const sourcePayload = { kind: 'media-bytes', mediaId: media.id, sha256: site.sha256(bytes), body: bytes.toString('base64') };
        records.push({ sourceRecordKey: `m41:media:${media.id}`, sourcePayload, sourceHash: site.sha256(site.canonical(sourcePayload)) });
    }
    console.log('BCP: source records ready=' + records.length);
    const recoverySnapshot = site.sha256(site.canonical(records));
    // Authenticated full recovery and immutable baseline were established by
    // successful GitHub Actions run 45570803098. Do not re-upload that archive.
    const baseline = {
        snapshot: 'db0d9df1fbd0dac91e8562ec236ebbea088de357a5d6e8053619f9652ca58515',
        records: 1198,
        verifiedAt: '2026-11-25T08:12:53.739Z',
        runId: 45570803098,
    };
    const delta = await bcp.incrementalSync(records, recoverySnapshot, process.env, baseline);
    const report = { status: 'BCP_READBACK_VERIFIED', verifiedAt: new Date().toISOString(), snapshot: source.manifest.snapshot, recoverySnapshot, records: records.length,
        managedFiles: source.manifest.files.length, baselineRecoverySnapshot: baseline.snapshot,
        baselineVerifiedAt: baseline.verifiedAt, baselineRunId: baseline.runId,
        newOrRevisedRecords: delta.changed, unchangedBaselineRecords: delta.unchanged,
        reusedImmutableManifest: delta.reused,
        existingContentfulEntriesModified: 0, existingContentfulEntriesDeleted: 0 };
    const output = path.resolve(process.argv[2] || '.migration-data/m41-bcp-recovery.json');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT,
            `verified_records=${report.records}\nverified_at=${report.verifiedAt}\nverified_epoch=${Date.parse(report.verifiedAt)}\n`);
    }
    console.log(JSON.stringify(report));
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { relayCurrentSecondary, main, scopedPublicationIds, selectScopedEditorialRecords };
