import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import { getRotationInstallationToken, rotateReaderCredential } from '../scripts/rotate-reader-credential.mjs';

const token = 'fixture-replacement';
const now = Date.parse('2026-12-23T10:00:00Z');
const website = 'krishnan-vishal/krishnan-vishal.github.io';
const gateway = 'krishnan-vishal/gpir-mcp-gateway';

function fixture({ consumerPasses = true, updateStatus = 204, repository = website, initialSecret = true } = {}) {
    const events = [];
    const endpoint = `https://api.github.com/repos/${repository}/agents/secrets`;
    const rotation = { id: 'operation', repository, predecessorId: repository === gateway ? null : 'old',
        replacementId: 'new', stage: 'ISSUED', expiresAt: '2026-12-23T10:30:00Z' };
    const runtime = {
        withLease: async run => run(),
        resumeOrIssue: async target => {
            assert.equal(target, repository);
            return rotation;
        },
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
            assert.equal(predecessorId, rotation.predecessorId);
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
        if (!options.method) {
            if (!initialSecret && writes === 0) return new Response(null, { status: 404 });
            return Response.json({
                name: 'COPILOT_MCP_GPIR_READER_TOKEN',
                updated_at: writes ? '2026-12-23T10:01:00Z' : '2026-12-23T09:00:00Z'
            });
        }
        assert.equal(options.method, 'PUT');
        assert.equal(JSON.parse(options.body).key_id, 'key');
        assert.ok(!options.body.includes(token));
        events.push('encrypted-write');
        return new Response(null, { status: updateStatus });
    };
    let writes = 0;
    const originalFetch = fetchImpl;
    const trackedFetch = async (...args) => {
        if (args[1]?.method === 'PUT') writes++;
        return originalFetch(...args);
    };
    return { events, rotation, run: () => rotateReaderCredential(runtime, trackedFetch, () => now, repository) };
}

test('rotation revokes only after encrypted replacement and consumer audit', async () => {
    const f = fixture();
    assert.deepEqual(await f.run(), {
        repository: website, status: 'ROTATED',
        secret: { name: 'COPILOT_MCP_GPIR_READER_TOKEN', updatedAt: '2026-12-23T10:01:00Z' }
    });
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
    for (const repository of [website, gateway]) {
        const installationToken = await getRotationInstallationToken(pem, async (url, options) => {
            assert.equal(url, 'https://api.github.com/app/installations/196422459/access_tokens');
            const target = repository.split('/')[1];
            assert.deepEqual(JSON.parse(options.body), {
                repositories: [target], permissions: { agent_secrets: 'write' }
            });
            const [header, payload, signature] = options.headers.authorization.slice(7).split('.');
            assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, '6357743');
            assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url')));
            return Response.json({
                token: 'fixture-installation', expires_at: new Date(now + 3600000).toISOString(),
                repositories: [{ full_name: repository }],
                permissions: { agent_secrets: 'write' }
            }, { status: 201 });
        }, () => now, repository);
        assert.equal(installationToken, 'fixture-installation');
    }
    await assert.rejects(getRotationInstallationToken(pem, async () => Response.json({
        token: 'fixture-installation', expires_at: new Date(now + 3600000).toISOString(),
        repositories: [{ full_name: website }], permissions: { agent_secrets: 'write' }
    }, { status: 201 }), () => now, gateway), /INSTALLATION_PERMISSION_UNVERIFIED/);
    for (const response of [
        {
            token: 'fixture-installation', expires_at: new Date(now + 7200000).toISOString(),
            repositories: [{ full_name: gateway }], permissions: { agent_secrets: 'write' }
        },
        {
            token: 'fixture-installation', expires_at: new Date(now + 3600000).toISOString(),
            repositories: [{ full_name: gateway }], permissions: { agent_secrets: 'write', contents: 'read' }
        },
        {
            token: 'fixture-installation', expires_at: new Date(now + 3600000).toISOString(),
            repositories: [{ full_name: gateway }, { full_name: website }],
            permissions: { agent_secrets: 'write' }
        }
    ]) {
        await assert.rejects(getRotationInstallationToken(pem, async () => Response.json(response, { status: 201 }),
            () => now, gateway), /INSTALLATION_PERMISSION_UNVERIFIED/);
    }
});

test('first gateway issuance is isolated and accepts an absent destination secret', async () => {
    const f = fixture({ repository: gateway, initialSecret: false });
    assert.deepEqual(await f.run(), {
        repository: gateway, status: 'ROTATED',
        secret: { name: 'COPILOT_MCP_GPIR_READER_TOKEN', updatedAt: '2026-12-23T10:01:00Z' }
    });
    assert.deepEqual(f.events, ['VERIFIED', 'encrypted-write', 'REPLACED', 'CONSUMER_VERIFIED', 'revoked', 'REVOKED']);
});

test('rotation cannot target an unapproved repository', async () => {
    await assert.rejects(rotateReaderCredential({
        withLease: async run => run(), resumeOrIssue: async () => assert.fail('must not issue')
    }, fetch, () => now, 'krishnan-vishal/other-repository'), /REPOSITORY_NOT_AUTHORIZED/);
});
