// Isolated credential-management authorization; not an MCP or evidence-worker API.
const issuer = 'https://token.actions.githubusercontent.com';
const jwksUrl = issuer + '/.well-known/jwks';
const repo = 'krishnan-vishal/krishnan-vishal.github.io';
const ownerId = '305315560', repoId = '1301143646', environment = 'gpir-oidc-verification';
const ref = 'refs/heads/main';
const workflow = repo + '/.github/workflows/m40-contentful-editorial-draft-handoff.yml@' + ref;
const subjects = new Set([
    'repo:' + repo + ':environment:' + environment,
    'repo:krishnan-vishal@' + ownerId + '/krishnan-vishal.github.io@' + repoId + ':environment:' + environment
]);
export const rotationAudience = 'gpir-reader-rotation-v1';
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });
const denied = () => { throw Error('ROTATION_AUTH_DENIED'); };
const id = s => typeof s === 'string' && /^[1-9][0-9]{0,19}$/.test(s) ? s : null;
const b64 = s => {
    if (typeof s !== 'string' || !s || !/^[A-Za-z0-9_-]+$/.test(s)) denied();
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
};
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const sha = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))), b => b.toString(16).padStart(2,'0')).join('');
async function boundedJson(req, max = 16384) {
    const reader = req.body?.getReader();
    if (!reader) denied();
    const chunks = []; let count = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            count += value.byteLength;
            if (count > max) denied();
            chunks.push(value);
        }
    } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
    const bytes = new Uint8Array(count); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const result = JSON.parse(dec.decode(bytes));
    if (!object(result)) denied();
    return result;
}
let cached, expires = 0;
async function trustedKeys() {
    if (cached && Date.now() < expires) return cached;
    const response = await fetch(jwksUrl, { redirect:'error', signal:AbortSignal.timeout(5000) });
    if (!response.ok || response.url !== jwksUrl) denied();
    const value = await boundedJson(response, 64000);
    if (!Array.isArray(value.keys) || value.keys.length < 1 || value.keys.length > 20) denied();
    cached = value.keys; expires = Date.now() + 300000; return cached;
}
export async function verifyRotationOidc(token, { keys = trustedKeys, now = Date.now } = {}) {
    if (typeof token !== 'string' || token.length > 12000) denied();
    const parts = token.split('.');
    if (parts.length !== 3) denied();
    const h = JSON.parse(dec.decode(b64(parts[0]))), c = JSON.parse(dec.decode(b64(parts[1])));
    const t = Math.floor(now()/1000);
    if (!object(h) || !object(c) || h.alg !== 'RS256' || h.typ !== 'JWT' ||
        typeof h.kid !== 'string' || !/^[A-Za-z0-9._-]{1,180}$/.test(h.kid) ||
        Object.keys(h).some(k => !['alg','kid','typ','x5t','x5t#S256'].includes(k)) ||
        c.iss !== issuer || c.aud !== rotationAudience || !subjects.has(c.sub) ||
        c.repository !== repo || id(c.repository_id) !== repoId || id(c.repository_owner_id) !== ownerId ||
        c.repository_owner !== 'krishnan-vishal' || c.environment !== environment ||
        c.ref !== ref || c.ref_type !== 'branch' || c.workflow_ref !== workflow ||
        c.runner_environment !== 'github-hosted' || !['schedule','workflow_dispatch'].includes(c.event_name) ||
        (c.event_name === 'workflow_dispatch' && id(c.actor_id) !== ownerId) ||
        !/^[a-f0-9]{40}$/.test(c.workflow_sha || '') ||
        c.workflow_sha !== c.sha || !id(c.run_id) || !id(c.run_attempt) ||
        !/^[A-Za-z0-9._-]{16,180}$/.test(c.jti || '') ||
        ![c.iat,c.nbf,c.exp].every(Number.isSafeInteger) || c.iat > t+30 || c.iat < t-600 ||
        c.nbf > t+30 || c.exp <= t || c.exp-c.iat > 600 || c.exp <= c.iat || c.nbf > c.exp) denied();
    const found = (await keys()).filter(k => k.kid === h.kid && k.kty === 'RSA' &&
        (!k.alg || k.alg === 'RS256') && (!k.use || k.use === 'sig'));
    if (found.length !== 1) denied();
    const key = await crypto.subtle.importKey('jwk', found[0], {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'}, false, ['verify']);
    if (key.algorithm.modulusLength < 2048 || !await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,b64(parts[2]),enc.encode(parts[0]+'.'+parts[1]))) denied();
    return { run: c.run_id + ':' + c.run_attempt, replayHash: await sha(c.jti) };
}
const shapes = {
    begin: ['action','id','digest','repository'], receipts: ['action','id','phase','repository'],
    advance: ['action','id','expectedStage','next','auditIds','repository'],
    revoke: ['action','id','repository'], release: ['action','id','repository']
};
const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
const reply = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export function createRotationHandler({ perform, verify = verifyRotationOidc }) {
    return async req => {
        if (req.method !== 'POST') return reply({error:'METHOD_NOT_ALLOWED'},405);
        const bearer = req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{1,12000})$/);
        if (!bearer) return reply({error:'ROTATION_AUTH_DENIED'},401);
        let identity;
        try { identity = await verify(bearer[1]); } catch { return reply({error:'ROTATION_AUTH_DENIED'},401); }
        try {
            if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw Error();
            const body = await boundedJson(req,4096);
            const shape = shapes[body.action];
            if (!shape || !['krishnan-vishal/krishnan-vishal.github.io','krishnan-vishal/gpir-mcp-gateway'].includes(body.repository) ||
                Object.keys(body).length !== shape.length || Object.keys(body).some(k => !shape.includes(k)) ||
                !uuid(body.id) || (body.action === 'begin' && !/^[a-f0-9]{64}$/.test(body.digest || '')) ||
                (body.action === 'receipts' && !['direct','consumer'].includes(body.phase)) ||
                (body.action === 'advance' && (!Array.isArray(body.auditIds) || body.auditIds.length > 3 || body.auditIds.some(s => !uuid(s)) ||
                   !['ISSUED:VERIFIED','VERIFIED:REPLACED','REPLACED:CONSUMER_VERIFIED'].includes(body.expectedStage+':'+body.next))))
                return reply({error:'ROTATION_ACTION_DENIED'},400);
            const result = await perform({p_run:identity.run,p_replay:identity.replayHash,p_request:body});
            return reply(result);
        } catch { return reply({error:'ROTATION_WITHHELD'},409); }
    };
}
