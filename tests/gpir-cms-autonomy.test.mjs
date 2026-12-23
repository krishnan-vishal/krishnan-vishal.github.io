import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { reconcile } from '../scripts/m44/reconcile-payload-bcp.mjs';

const workflow = readFileSync(new URL('../.github/workflows/m40-contentful-editorial-draft-handoff.yml', import.meta.url), 'utf8');
function job(name) {
    const start = workflow.indexOf('  ' + name + ':\n');
    assert.ok(start >= 0, 'missing independent CMS job: ' + name);
    const tail = workflow.slice(start);
    const next = tail.slice(1).search(/^  [a-z][\w-]*:\s*$/m);
    return next < 0 ? tail : tail.slice(0, next + 1);
}

test('existing CMS automation retains independent scheduled handoff and mirror jobs', () => {
    assert.match(workflow, /schedule:\s*\n\s*- cron: '17,47 \* \* \* \*'/);
    assert.match(workflow, /permissions:\s*\n\s+contents: read/);
    const draft = job('draft-handoff');
    const mirror = job('reconcile-bcp');
    for (const section of [draft, mirror]) {
        assert.doesNotMatch(section, /^\s+needs:/m, 'no prerequisite AI or editorial job');
        assert.doesNotMatch(section, /(?:OPENAI|CHATGPT|GEMINI|OPENROUTER|ANTHROPIC|COPILOT|GROQ)[_A-Z]*_(?:KEY|TOKEN)|editorial-agent\.mjs/i);
    }
    assert.match(draft, /GPIR_EDITORIAL_SOURCE: payload/);
    assert.match(draft, /GPIR_CONTENTFUL_READ_ONLY: 'true'/);
    assert.match(draft, /node scripts\/m40\/sync-contentful-editorial-drafts\.mjs/);
    assert.match(mirror, /github\.event_name == 'schedule'/);
    assert.match(mirror, /github\.ref == 'refs\/heads\/main'/);
    assert.match(mirror, /concurrency:\s*\n\s+group: gpir-payload-secondary-reconciliation/);
    assert.match(mirror, /node scripts\/m44\/reconcile-payload-bcp\.mjs/);
    assert.match(mirror, /GPIR_BCP_READ_SECRET:/);
    assert.doesNotMatch(mirror, /GPIR_BCP_RELAY_SECRET:|SUPABASE_SERVICE_ROLE_KEY:/);
});

const stable = value => Array.isArray(value) ? value.map(stable) :
    value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])])) : value;
const body = value => JSON.stringify(stable(value));
const hash = value => createHash('sha256').update(body(value)).digest('hex');
const env = {
    PAYLOAD_PUBLIC_SERVER_URL: 'https://gpir-payload-cms.fixture.workers.dev/',
    PAYLOAD_RELEASE_API_KEY: 'fixture-release-only',
    GPIR_BCP_READ_SECRET: 'fixture-read-only-' + '0'.repeat(32),
};
function fixture({tamper = false, deny = false, failures = [], validationStatus = 'PASS', publicationStatus = 'CURRENT', duplicate = false} = {}) {
    const original = {
        publicationId: 'VK-GPIR-P-000000000001-1',
        supabaseRecordId: '00000000-0000-4000-8000-000000000001',
        bcpFingerprint: 'a'.repeat(64), editorialState: null,
    };
    const publication = {
        publicationId: original.publicationId, supabaseRecordId: original.supabaseRecordId,
        fingerprint: original.bcpFingerprint, updatedAt: '2026-12-22T00:00:00.000Z',
        record: { fields: { gpirPublicationId: original.publicationId, supabaseRecordId: original.supabaseRecordId,
            publicationStatus, validationStatus, title: 'Synthetic approved original' } },
    };
    let calls = [];
    let relayAttempts = 0;
    const fetchImpl = async (url, request) => {
        const target = new URL(url);
        const input = JSON.parse(request.body);
        calls.push({host: target.hostname, action: input.action || 'readback'});
        assert.equal(request.method, 'POST');
        if (target.hostname === 'gpir-payload-cms.fixture.workers.dev') {
            assert.equal(target.pathname, '/api/release/m44-editorial');
            assert.equal(request.headers.authorization, 'users API-Key ' + env.PAYLOAD_RELEASE_API_KEY);
            if (input.action === 'candidates') {
                return Response.json({ status: 'CANDIDATES', count: 2, publications: [original,
                    duplicate ? original : { publicationId: 'VK-GPIR-P-000000000002-2', editorialState: null, bcpFingerprint: null }] });
            }
            assert.deepEqual(input, {action: 'reconcile-payload-bcp', publicationId: original.publicationId});
            if (deny) return Response.json({error:'RELEASE_AUTHORITY_REFUSED'}, {status:409});
            const failure = failures[relayAttempts++];
            if (failure) return Response.json({status:failure,publicationId:original.publicationId,stage:'PAYLOAD_SECONDARY_SYNC',httpStatus:409});
            return Response.json({status:'BCP_SECONDARY_VERIFIED', publicationId: original.publicationId,
                fingerprint: publication.fingerprint, secondary:{outcome:'PAYLOAD_SECONDARY_VERIFIED', digest:hash(publication)}});
        }
        assert.equal(target.hostname, 'gpir-payload-bcp.fixture.workers.dev');
        assert.equal(target.pathname, '/api/bcp/read');
        assert.equal(request.headers.authorization, 'Bearer ' + env.GPIR_BCP_READ_SECRET);
        assert.deepEqual(input, {publicationId: original.publicationId, supabaseRecordId: original.supabaseRecordId});
        const signature = createHmac('sha256', env.GPIR_BCP_READ_SECRET).update(body(publication)).digest('hex');
        return Response.json({publication, integrity:{sha256:hash(publication),signature:tamper?'0'.repeat(64):signature}});
    };
    return {calls, fetchImpl};
}

test('approved original reconciles through the existing relay with no model credentials or enrichment', async () => {
    const f = fixture();
    const result = await reconcile(env, f.fetchImpl);
    assert.deepEqual([result.eligible, result.verified, result.attempted, result.deferred], [1,1,1,0]);
    assert.equal(result.receipts[0].deliveryStage, 'APPROVED_ORIGINAL');
    assert.equal(result.receipts[0].independentReadback, true);
    assert.deepEqual(f.calls.map(c => c.action), ['candidates','reconcile-payload-bcp','readback']);
});

test('missing authority or tampered mirror never produces a successful delivery receipt', async () => {
    const denied = fixture({deny:true});
    const deniedResult = await reconcile(env, denied.fetchImpl);
    assert.equal(deniedResult.verified, 0);
    assert.equal(deniedResult.canary, 'FAILED');
    assert.deepEqual(denied.calls.map(c => c.action), ['candidates', 'reconcile-payload-bcp']);
    const tampered = fixture({tamper:true});
    const tamperedResult = await reconcile(env, tampered.fetchImpl);
    assert.equal(tamperedResult.verified, 0);
    assert.equal(tamperedResult.canary, 'FAILED');
    assert.equal(tamperedResult.receipts[0].reason,'BCP_INDEPENDENT_READBACK_MISMATCH');
});

test('a compare-and-swap conflict is retried once via Primary; the mirror is read only', async () => {
    const f = fixture({failures:['BCP_CONCURRENT_RETRY']});
    const result = await reconcile(env, f.fetchImpl);
    assert.equal(result.canary,'VERIFIED');
    assert.equal(result.verified,1);
    assert.deepEqual(f.calls.map(c=>c.action),['candidates','reconcile-payload-bcp','reconcile-payload-bcp','readback']);
    assert.ok(f.calls.filter(c=>c.host.includes('bcp')).every(c=>c.action==='readback'));
});

test('persistent concurrent conflicts are bounded and stale revisions are never retried', async () => {
    for (const [failures, expectedAttempts] of [
        [['BCP_CONCURRENT_RETRY','BCP_CONCURRENT_RETRY','BCP_CONCURRENT_RETRY'],2],
        [['BCP_STALE_SOURCE'],1],
        [['BCP_VERSION_CONFLICT'],1],
        [['BCP_IDENTITY_CONFLICT'],1],
        [['BCP_SIGNATURE_INVALID'],1],
    ]) {
        const f=fixture({failures});
        const result=await reconcile(env, f.fetchImpl);
        assert.equal(result.verified,0,failures[0]);
        assert.equal(result.canary,'FAILED');
        assert.deepEqual(f.calls.map(c=>c.action),['candidates',...Array(expectedAttempts).fill('reconcile-payload-bcp')]);
    }
});

test('validly signed non-current or non-PASS Secondary records cannot be accepted', async () => {
    for (const options of [{publicationStatus:'DRAFT'},{publicationStatus:'HISTORICAL'},{validationStatus:'PENDING'},{validationStatus:'FAIL'}]) {
        const f=fixture(options);
        const result=await reconcile(env,f.fetchImpl);
        assert.equal(result.verified,0);
        assert.equal(result.receipts[0].reason,'BCP_INDEPENDENT_READBACK_MISMATCH');
    }
});

test('duplicate Primary publication identities fail closed before any relay attempt', async () => {
    const f=fixture({duplicate:true});
    await assert.rejects(reconcile(env,f.fetchImpl),/BCP_DUPLICATE_IDENTITY/);
    assert.deepEqual(f.calls.map(c=>c.action),['candidates']);
});

test('GPIR operational graph retains deterministic orchestration without model credentials', () => {
    const graph = readFileSync(new URL('../supabase/functions/_shared/gpir-operational-graph.ts', import.meta.url), 'utf8');
    assert.match(graph, /"x-gpir-operational-mode", "deterministic-no-llm"/);
    assert.match(graph, /pipeline\.validateAndPublish\(/);
    assert.match(graph, /"INTERPRET_NO_LLM"/);
    assert.doesNotMatch(graph, /(?:OPENAI|CHATGPT|GEMINI|OPENROUTER|ANTHROPIC|COPILOT|GROQ)[_A-Z]*_(?:KEY|TOKEN)|ChatOpenAI|ChatGoogleGenerativeAI|ChatGroq/);
});
