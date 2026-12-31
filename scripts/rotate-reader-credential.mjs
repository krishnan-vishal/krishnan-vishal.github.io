import { pathToFileURL } from 'node:url';
import { sign } from 'node:crypto';

const appId = 6357743;
const installationId = 196422459;
const defaultRepository = 'krishnan-vishal/krishnan-vishal.github.io';
const repositories = new Set([defaultRepository, 'krishnan-vishal/gpir-mcp-gateway']);
const secretName = 'COPILOT_MCP_GPIR_READER_TOKEN';
const tools = ['get_relay_health', 'search_gpir', 'fetch_gpir_record'];
const stages = ['ISSUED', 'VERIFIED', 'REPLACED', 'CONSUMER_VERIFIED', 'REVOKED'];

function assertRepository(repository) {
    if (!repositories.has(repository)) throw Error('REPOSITORY_NOT_AUTHORIZED');
    return repository;
}

export async function getRotationInstallationToken(
    privateKey, fetchImpl = fetch, clock = Date.now, repository = defaultRepository
) {
    assertRepository(repository);
    if (typeof privateKey !== 'string' || !privateKey) throw Error('APP_AUTH_UNAVAILABLE');
    const now = Math.floor(clock() / 1000);
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const claims = encode({ alg: 'RS256', typ: 'JWT' }) + '.' +
        encode({ iat: now - 60, exp: now + 300, iss: String(appId) });
    const jwt = claims + '.' + sign('RSA-SHA256', Buffer.from(claims), privateKey).toString('base64url');
    const response = await fetchImpl(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: {
            authorization: 'Bearer ' + jwt,
            accept: 'application/vnd.github+json',
            'content-type': 'application/json',
            'x-github-api-version': '2026-03-10'
        },
        body: JSON.stringify({ repositories: [repository.split('/')[1]], permissions: { agent_secrets: 'write' } })
    });
    if (!response.ok) throw Error('INSTALLATION_AUTH_FAILED');
    const result = await response.json();
    const granted = result?.permissions;
    const expiresAt = Date.parse(result?.expires_at);
    if (typeof result?.token !== 'string' || !result.token ||
        !Number.isFinite(expiresAt) || expiresAt <= now * 1000 || expiresAt > now * 1000 + 3600000 ||
        granted?.agent_secrets !== 'write' ||
        Object.entries(granted).some(([name, permission]) =>
            (name === 'agent_secrets' && permission !== 'write') ||
            (name !== 'agent_secrets' && !(name === 'metadata' && permission === 'read'))) ||
        !Array.isArray(result.repositories) || result.repositories.length !== 1 ||
        result.repositories[0]?.full_name !== repository)
        throw Error('INSTALLATION_PERMISSION_UNVERIFIED');
    return result.token;
}

async function replacementTarget(runtime, fetchImpl, repository) {
    assertRepository(repository);
    const endpoint = `https://api.github.com/repos/${repository}/agents/secrets`;
    const installationToken = await runtime.getInstallationToken({ appId, installationId, repository });
    if (typeof installationToken !== 'string' || !installationToken) throw Error('APP_AUTH_UNAVAILABLE');
    const headers = {
        authorization: 'Bearer ' + installationToken,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2026-03-10'
    };
    const options = { headers, redirect: 'error', signal: AbortSignal.timeout(15000) };
    const response = await fetchImpl(endpoint + '/public-key', options);
    if (!response.ok) throw Error('AGENT_PUBLIC_KEY_UNAVAILABLE');
    const { key, key_id } = await response.json();
    if (typeof key !== 'string' || Buffer.from(key, 'base64').length !== 32 ||
        typeof key_id !== 'string' || !key_id) throw Error('AGENT_PUBLIC_KEY_INVALID');
    const target = await fetchImpl(endpoint + '/' + secretName, options);
    if (target.status === 404) return { key, key_id, options, endpoint, previousUpdatedAt: null };
    if (!target.ok) throw Error('AGENT_SECRET_TARGET_UNVERIFIED');
    const metadata = await target.json();
    if (metadata?.name !== secretName || !Number.isFinite(Date.parse(metadata.updated_at || '')))
        throw Error('AGENT_SECRET_TARGET_UNVERIFIED');
    return { key, key_id, options, endpoint, previousUpdatedAt: metadata.updated_at };
}

async function replaceSecret(runtime, token, fetchImpl, { key, key_id, options, endpoint, previousUpdatedAt }) {
    const encrypted = await runtime.sealForGitHub(token, key);
    if (!(encrypted instanceof Uint8Array) || encrypted.length !== Buffer.byteLength(token) + 48)
        throw Error('AGENT_ENCRYPTION_FAILED');
    const write = await fetchImpl(endpoint + '/' + secretName, {
        ...options, method: 'PUT', headers: { ...options.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ key_id, encrypted_value: Buffer.from(encrypted).toString('base64') })
    });
    if (write.status !== 204) throw Error('AGENT_SECRET_UPDATE_UNCONFIRMED');
    const readback = await fetchImpl(endpoint + '/' + secretName, options);
    if (!readback.ok) throw Error('AGENT_SECRET_METADATA_UNAVAILABLE');
    const metadata = await readback.json();
    const changedAt = metadata.updated_at;
    if (metadata.name !== secretName || !Number.isFinite(Date.parse(changedAt || '')) ||
        (previousUpdatedAt && Date.parse(changedAt) <= Date.parse(previousUpdatedAt)))
        throw Error('AGENT_SECRET_METADATA_UNCONFIRMED');
    return { name: metadata.name, updatedAt: changedAt };
}

async function verify(runtime, replacementId, token) {
    const receipts = await runtime.verifyReader({ replacementId, token, tools });
    if (token === null && receipts === null) return null;
    if (!Array.isArray(receipts) || receipts.length !== tools.length ||
        !tools.every((tool, index) => receipts[index]?.tool === tool &&
            receipts[index]?.credentialId === replacementId && receipts[index]?.ok === true &&
            typeof receipts[index]?.auditId === 'string' && receipts[index].auditId.length > 0) ||
        new Set(receipts.map(receipt => receipt.auditId)).size !== tools.length)
        throw Error('READER_VERIFICATION_FAILED');
    return receipts.map(receipt => receipt.auditId);
}

// Private bindings provide an exclusive lease and monotonic durable state. The
// issuer must atomically retain a short-lived replacement in its protected store
// when it creates the ISSUED record. Revocation is idempotent for this rotation.
export async function rotateReaderCredential(
    runtime, fetchImpl = fetch, clock = Date.now, repository = defaultRepository
) {
    assertRepository(repository);
    return runtime.withLease(async () => {
        const rotation = await runtime.resumeOrIssue(repository);
        if (rotation === null) return { repository, status: 'NOT_DUE' };
        if (rotation.status === 'BUSY') return { status: 'BUSY' };
        const { id, predecessorId, replacementId, expiresAt } = rotation;
        let stage = rotation.stage;
        if (![id, replacementId].every(value => typeof value === 'string' && value.length > 0) ||
            (predecessorId !== null && (typeof predecessorId !== 'string' || !predecessorId)) ||
            (predecessorId && predecessorId === replacementId) || !stages.includes(stage) ||
            rotation.repository !== repository)
            throw Error('ROTATION_STATE_INVALID');
        if (stage === 'REVOKED') return { repository, status: 'ROTATED' };
        const resumeRevocation = stage === 'CONSUMER_VERIFIED';
        const ensureCurrent = () => {
            if (!(Date.parse(expiresAt) > clock())) throw Error('REPLACEMENT_EXPIRED');
        };
        const advance = async (next, auditIds = []) => {
            await runtime.advance({ id, expectedStage: stage, next, auditIds });
            stage = next;
        };
        ensureCurrent();
        let secret = null;
        if (stage === 'ISSUED' || stage === 'VERIFIED') {
            const target = await replacementTarget(runtime, fetchImpl, repository);
            const token = await runtime.loadReplacement(id);
            if (typeof token !== 'string' || !token || /[\r\n]/.test(token)) throw Error('REPLACEMENT_UNAVAILABLE');
            if (stage === 'ISSUED') await advance('VERIFIED', await verify(runtime, replacementId, token));
            ensureCurrent();
            secret = await replaceSecret(runtime, token, fetchImpl, target);
            await advance('REPLACED');
        }
        if (stage === 'REPLACED') {
            // A null token requires the verifier to use the actual consumer's
            // updated configuration and demonstrate the resulting identity.
            ensureCurrent();
            const consumer = await verify(runtime, replacementId, null);
            if (consumer === null) return { repository, status: 'WAITING_CONSUMER', secret };
            await advance('CONSUMER_VERIFIED', consumer);
        }
        if (resumeRevocation && await verify(runtime, replacementId, null) === null)
            return { repository, status: 'WAITING_CONSUMER', secret };
        ensureCurrent();
        await runtime.revokePredecessor({ id, predecessorId, replacementId });
        await advance('REVOKED');
        return { repository, status: 'ROTATED', secret };
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const { createRotationRuntime } = await import('./reader-rotation-runtime.mjs');
        const repository = process.env.GPIR_READER_ROTATION_REPOSITORY || defaultRepository;
        assertRepository(repository);
        const runtime = createRotationRuntime({ repository });
        runtime.getInstallationToken = ({ repository: target }) => getRotationInstallationToken(
            process.env.GPIR_CREDENTIAL_ROTATION_APP_PRIVATE_KEY, fetch, Date.now, target
        );
        console.log(JSON.stringify(await rotateReaderCredential(runtime, fetch, Date.now, repository)));
    } catch {
        // Binding errors and upstream bodies can contain confidential values.
        console.error(JSON.stringify({ status: 'ROTATION_FAILED' }));
        process.exitCode = 1;
    }
}

