import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { reconcile } from '../scripts/m44/reconcile-payload-bcp.mjs';

const workflow = readFileSync(new URL('../.github/workflows/m40-contentful-editorial-draft-handoff.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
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
    const graph = readFileSync(new URL('../supabase/functions/_shared/gpir-operational-graph.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    assert.match(graph, /"x-gpir-operational-mode", "deterministic-no-llm"/);
    assert.match(graph, /pipeline\.validateAndPublish\(/);
    assert.match(graph, /"INTERPRET_NO_LLM"/);
    assert.doesNotMatch(graph, /(?:OPENAI|CHATGPT|GEMINI|OPENROUTER|ANTHROPIC|COPILOT|GROQ)[_A-Z]*_(?:KEY|TOKEN)|ChatOpenAI|ChatGoogleGenerativeAI|ChatGroq/);
});


// Credential-free synthetic corpus; no production articles are read or republished.
function deltaFixture({count = 43, changed = [], missing = [], refused = [], tampered = [], unavailableStatus = null, invalid = false, staleReceipt = false} = {}) {
    const current = new Map();
    const mirrored = new Map();
    const calls = [];
    for (let n=1;n<=count;n++) {
        const publicationId = 'VK-GPIR-P-' + String(n).padStart(12,'0') + '-1';
        const supabaseRecordId = '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
        const publication = {
            publicationId, supabaseRecordId, fingerprint: 'b'.repeat(64),
            updatedAt:'2026-12-23T00:00:00Z',
            record:{ fields:{gpirPublicationId:publicationId,supabaseRecordId,
                validationStatus:'PASS',publicationStatus:'CURRENT',title:'Synthetic fixture '+n} },
        };
        current.set(publicationId,{ n, publication, descriptor: { publicationId,supabaseRecordId,
            bcpFingerprint:publication.fingerprint, editorialState:'PUBLISHED_EVIDENCED',
            expectedDigest:invalid && n===1 ? 'invalid' : hash(publication),
            releasePolicy:refused.includes(n)?'REFUSED':'ACTIVE_EVIDENCED' } });
        if (!missing.includes(n)) {
            // Same source fingerprint and timestamp, but different reader
            // content: digest comparison must still detect the change.
            const prior=structuredClone(publication);
            if(changed.includes(n))prior.record.fields.title='Earlier synthetic edition';
            mirrored.set(publicationId, prior);
        }
    }
    const fetchImpl=async (url, request)=>{
        const target=new URL(url), input=JSON.parse(request.body);
        calls.push({action:input.action||'readback',id:input.publicationId});
        if(target.hostname==='gpir-payload-cms.fixture.workers.dev'){
            assert.equal(request.headers.authorization,'users API-Key '+env.PAYLOAD_RELEASE_API_KEY);
            if(input.action==='candidates'){
                assert.equal(input.projection,'bcp-delta-v1');
                return Response.json({status:'CANDIDATES',projection:'bcp-delta-v1',
                    count:current.size,publications:[...current.values()].map(x=>x.descriptor)});
            }
            assert.equal(input.action,'reconcile-payload-bcp');
            const item=current.get(input.publicationId);
            assert.ok(item);
            if(item.descriptor.releasePolicy!=='ACTIVE_EVIDENCED')throw Error('unauthorized relay');
            mirrored.set(input.publicationId, item.publication);
            return Response.json({status:'BCP_SECONDARY_VERIFIED',publicationId:input.publicationId,
                fingerprint:item.publication.fingerprint,secondary:{outcome:'PAYLOAD_SECONDARY_VERIFIED',
                    digest:staleReceipt?'c'.repeat(64):hash(item.publication)}});
        }
        assert.equal(target.hostname,'gpir-payload-bcp.fixture.workers.dev');
        assert.equal(request.headers.authorization,'Bearer '+env.GPIR_BCP_READ_SECRET);
        if (unavailableStatus !== null) {
            if (unavailableStatus === 'transport') throw Error('fixture outage');
            return Response.json({error:'FIXTURE_UNAVAILABLE'}, {status:unavailableStatus});
        }
        const item=current.get(input.publicationId), publication=mirrored.get(input.publicationId);
        if(!publication)return Response.json({error:'BCP_RECORD_UNAVAILABLE'},{status:404});
        assert.equal(input.supabaseRecordId,publication.supabaseRecordId);
        const signature=createHmac('sha256',env.GPIR_BCP_READ_SECRET).update(body(publication)).digest('hex');
        return Response.json({publication,integrity:{sha256:hash(publication),
            signature:tampered.includes(item.n)?'0'.repeat(64):signature}});
    };
    return {calls,fetchImpl};
}

test('43 unchanged synthetic approved editions incur zero Primary release or mutation calls',async()=>{
    const f=deltaFixture();
    const r=await reconcile(env,f.fetchImpl);
    assert.deepEqual([r.mode,r.eligible,r.verified,r.attempted,r.retained,r.relayed,r.relayAttempts],
        ['DELTA',43,43,43,43,0,0]);
    assert.equal(r.canary,'VERIFIED');
    assert.ok(r.receipts.every(x=>x.status==='VERIFIED' && x.independentReadback===true && x.disposition==='RETAINED_UNCHANGED'));
    assert.equal(f.calls.filter(x=>x.action==='reconcile-payload-bcp').length,0);
});

test('changed or missing editions alone traverse the existing Primary relay and signed readback',async()=>{
    const f=deltaFixture({changed:[2],missing:[43]});
    const r=await reconcile(env,f.fetchImpl);
    assert.deepEqual([r.eligible,r.verified,r.retained,r.relayed,r.relayAttempts],[43,43,41,2,2]);
    assert.deepEqual(f.calls.filter(x=>x.action==='reconcile-payload-bcp').map(x=>x.id),
        ['VK-GPIR-P-000000000002-1','VK-GPIR-P-000000000043-1']);
});

test('delta retains neither denied authority nor tampered signature nor stale relay receipt',async()=>{
    const denied=deltaFixture({count:2,refused:[1]});
    const rd=await reconcile(env,denied.fetchImpl);
    assert.equal(rd.verified,0);
    assert.equal(rd.receipts[0].reason,'RELEASE_AUTHORITY_REFUSED');
    assert.equal(denied.calls.length,1);
    const tampered=deltaFixture({count:1,tampered:[1]});
    const rt=await reconcile(env,tampered.fetchImpl);
    assert.equal(rt.retained,0);
    assert.equal(rt.verified,0);
    assert.equal(rt.relayAttempts,0);
    assert.equal(rt.receipts[0].reason,'BCP_INDEPENDENT_READBACK_INVALID');
    const stale=deltaFixture({count:1,changed:[1],staleReceipt:true});
    const rs=await reconcile(env,stale.fetchImpl);
    assert.equal(rs.verified,0);
    assert.equal(rs.receipts[0].reason,'BCP_RECEIPT_MISMATCH');
});

test('malformed delta manifest fails closed before any mirror read or release call',async()=>{
    const f=deltaFixture({count:1,invalid:true});
    await assert.rejects(reconcile(env,f.fetchImpl),/BCP_DELTA_CATALOGUE_INVALID/);
    assert.deepEqual(f.calls.map(x=>x.action),['candidates']);
});

test('unavailable or untrusted Secondary reads are not delta writes', async () => {
    for (const unavailableStatus of [401,403,404,409,429,503,'transport']) {
        const f=deltaFixture({ count: 43, unavailableStatus });
        const r=await reconcile(env,f.fetchImpl);
        assert.equal(r.canary,'FAILED');
        assert.equal(r.relayAttempts,0);
        assert.equal(r.verified,0);
        assert.equal(r.deferred,42);
        assert.equal(r.receipts[0].reason, unavailableStatus === 409 ?
            'BCP_INDEPENDENT_READBACK_INVALID' : 'BCP_INDEPENDENT_READBACK_UNAVAILABLE');
        assert.deepEqual(f.calls.map(x=>x.action), ['candidates','readback']);
    }
});
