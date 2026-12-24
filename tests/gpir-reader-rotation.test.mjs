import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { getRotationInstallationToken, rotateReaderCredential } from '../scripts/rotate-reader-credential.mjs';

const token = 'fixture-replacement';
const now = Date.parse('2026-12-23T10:00:00Z');
const endpoint = 'https://api.github.com/repos/krishnan-vishal/krishnan-vishal.github.io/agents/secrets';

function fixture({ consumerPasses = true, updateStatus = 204 } = {}) {
    const events = [];
    const rotation = { id: 'operation', predecessorId: 'old', replacementId: 'new',
        stage: 'ISSUED', expiresAt: '2026-12-23T10:30:00Z' };
    const runtime = {
        withLease: async run => run(),
        resumeOrIssue: async () => rotation,
        loadReplacement: async () => token,
        advance: async ({ expectedStage, next }) => {
            assert.equal(rotation.stage, expectedStage);
            rotation.stage = next;
            events.push(next);
        },
        verifyReader: async ({ token: supplied, tools }) => {
            if (supplied !== null) assert.equal(supplied, token);
            return tools.map((tool, index) => ({
                tool, credentialId: supplied === null && !consumerPasses ? 'old' : 'new',
                ok: true, auditId: String(index)
            }));
        },
        revokePredecessor: async ({ predecessorId }) => {
            assert.equal(predecessorId, 'old');
            events.push('revoked');
        },
        getInstallationToken: async ids => {
            assert.equal(ids.appId, 6357743);
            assert.equal(ids.installationId, 196422459);
            return 'fixture-installation';
        },
        sealForGitHub: async value => {
            assert.equal(value, token);
            return new Uint8Array(value.length + 48);
        }
    };
    const fetchImpl = async (url, options) => {
        assert.equal(options.redirect, 'error');
        if (url === endpoint + '/public-key') return Response.json({ key: Buffer.alloc(32).toString('base64'), key_id: 'key' });
        assert.equal(url, endpoint + '/COPILOT_MCP_GPIR_READER_TOKEN');
        if (!options.method) return Response.json({ name: 'COPILOT_MCP_GPIR_READER_TOKEN' });
        assert.equal(options.method, 'PUT');
        assert.equal(JSON.parse(options.body).key_id, 'key');
        assert.ok(!options.body.includes(token));
        events.push('encrypted-write');
        return new Response(null, { status: updateStatus });
    };
    return { events, rotation, run: () => rotateReaderCredential(runtime, fetchImpl, () => now) };
}

test('rotation revokes only after encrypted replacement and consumer audit', async () => {
    const f = fixture();
    assert.deepEqual(await f.run(), { status: 'ROTATED' });
    assert.deepEqual(f.events, ['VERIFIED', 'encrypted-write', 'REPLACED', 'CONSUMER_VERIFIED', 'revoked', 'REVOKED']);
});

test('an unverified consumer or unconfirmed write preserves the predecessor', async () => {
    const consumer = fixture({ consumerPasses: false });
    await assert.rejects(consumer.run, /READER_VERIFICATION_FAILED/);
    await assert.rejects(consumer.run, /READER_VERIFICATION_FAILED/);
    assert.deepEqual(consumer.events, ['VERIFIED', 'encrypted-write', 'REPLACED']);
    const write = fixture({ updateStatus: 403 });
    await assert.rejects(write.run, /AGENT_SECRET_UPDATE_UNCONFIRMED/);
    assert.deepEqual(write.events, ['VERIFIED', 'encrypted-write']);
});

test('expired replacement is never installed or used to revoke', async () => {
    const f = fixture();
    f.rotation.expiresAt = new Date(now).toISOString();
    await assert.rejects(f.run, /REPLACEMENT_EXPIRED/);
    assert.deepEqual(f.events, []);
});

test('App authentication requests a repository-scoped Agent secrets installation token', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const installationToken = await getRotationInstallationToken(pem, async (url, options) => {
        assert.equal(url, 'https://api.github.com/app/installations/196422459/access_tokens');
        assert.deepEqual(JSON.parse(options.body), {
            repositories: ['krishnan-vishal.github.io'], permissions: { agent_secrets: 'write' }
        });
        const [header, payload, signature] = options.headers.authorization.slice(7).split('.');
        assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, '6357743');
        assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url')));
        return Response.json({ token: 'fixture-installation', permissions: { agent_secrets: 'write' } }, { status: 201 });
    }, () => now);
    assert.equal(installationToken, 'fixture-installation');
});
