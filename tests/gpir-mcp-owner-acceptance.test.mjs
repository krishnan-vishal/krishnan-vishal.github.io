import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import { gpirMcpOAuthClientId, isGpirMcpOAuthRequest, isGpirMcpOAuthToken } from '../supabase/functions/_shared/gpir-mcp-oauth.mjs';

const base = 'https://test.supabase.co';
const publicPath = '/functions/v1/gpir-mcp';
const resource = base + publicPath + '/protected';
const owner = 'test-owner';
const nodeSource = stripTypeScriptTypes(fs.readFileSync(new URL(
    '../supabase/functions/gpir-mcp/index.ts', import.meta.url), 'utf8')).replace(/^import .*;\r?\n/gm, '');

function token(overrides = {}) {
    const payload = {
        sub: owner,
        client_id: gpirMcpOAuthClientId,
        iss: base + '/auth/v1',
        aud: resource,
        role: 'authenticated',
        exp: Math.floor(Date.now() / 1000) + 120,
        ...overrides
    };
    return 'header.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.signature';
}

function fixture({ auth = true, subject = owner, ownerLimit = Infinity } = {}) {
    const buckets = [];
    const tools = [];
    const values = {
        SUPABASE_URL: base,
        GPIR_ADMIN_READER_ID: owner,
        SUPABASE_ANON_KEY: 'public-fixture',
        SUPABASE_SERVICE_ROLE_KEY: 'service-fixture'
    };
    let handle;
    vm.runInNewContext(nodeSource, {
        Deno: { env: {get: key => values[key]}, serve: callback => { handle = callback; } },
        gpirMcpOAuthClientId, isGpirMcpOAuthRequest, isGpirMcpOAuthToken, atob, URL, Headers, Request, Response, TextDecoder, Uint8Array, AbortSignal,
        z: { string: () => ({ trim() { return this; }, min() { return this; }, max() { return this; } }) },
        McpServer: class {
            registerTool(name) { tools.push(name); }
            async connect() {}
        },
        WebStandardStreamableHTTPServerTransport: class {
            async handleRequest() { return Response.json({ tools: [...tools] }); }
        },
        fetch: async (url, options) => {
            const { pathname } = new URL(url);
            if (pathname === '/auth/v1/user') return Response.json({id: subject}, {status: auth ? 200 : 401});
            assert.equal(pathname, '/rest/v1/rpc/gpir_mcp_consume_quota');
            const bucket = JSON.parse(options.body).p_bucket;
            buckets.push(bucket);
            const allowed = bucket !== 'owner' || buckets.filter(value => value === 'owner').length <= ownerLimit;
            return Response.json(allowed);
        }
    });
    return { buckets, tools, call: (path = '/protected', bearer, method = 'POST', headers = {}) => handle(new Request(base + publicPath + path, {
        method, ...(method === "POST" ? {body: "{}"} : {}), headers: { ...headers, ...(bearer ? {authorization: 'Bearer ' + bearer} : {}) }
    })) };
}

test('direct Edge guard detects the MCP client without changing ordinary reader authentication', () => {
    assert.equal(isGpirMcpOAuthToken(token()), true);
    assert.equal(isGpirMcpOAuthToken(token({client_id: undefined})), false);
    assert.equal(isGpirMcpOAuthToken('damaged'), false);
    assert.equal(isGpirMcpOAuthRequest(new Request(resource, {headers:{authorization:'Bearer ' + token()}})), true);
});

test('only a verified owner token with the exact protected audience reaches owner quota', async () => {
    const app = fixture();
    assert.equal((await app.call()).status, 401);
    for (const overrides of [
        {aud:'authenticated'}, {aud:[resource,'authenticated']}, {client_id:'other'},
        {iss:'https://other.supabase.co/auth/v1'}, {exp:1}, {nbf:Date.now()/1000+180}, {sub:'other'}
    ]) {
        assert.equal((await app.call('/protected',token(overrides))).status, 403);
    }
    assert.deepEqual(app.buckets, []);
    const unverified = fixture({auth:false});
    assert.equal((await unverified.call('/protected',token())).status, 401);
    const differentIdentity = fixture({subject:'another-user'});
    assert.equal((await differentIdentity.call('/protected',token())).status, 403);
    const response = await app.call('/protected',token());
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).tools, ['get_gpir_operational_status']);
    assert.deepEqual(app.buckets, ['owner']);
});

test('owner quota can return 429 while the public connector remains available', async () => {
    const app = fixture({ownerLimit:1});
    assert.equal((await app.call('/protected',token())).status, 200);
    assert.equal((await app.call('/protected',token())).status, 429);
    assert.equal((await app.call('',token())).status, 403);
    assert.equal((await app.call('')).status, 200);
    assert.deepEqual(app.buckets, ['owner','owner','public']);
    const metadata = await app.call('/protected/.well-known/oauth-protected-resource', undefined, 'GET');
    assert.equal((await metadata.json()).resource, resource);
});

test('consent preflight accepts the owner browser session and rejects connector tokens', async () => {
    const app = fixture();
    const headers = {origin:'https://fintechoisis.com'};
    assert.equal((await app.call('/consent-owner', undefined, 'GET', headers)).status, 401);
    assert.equal((await app.call('/consent-owner', token(), 'GET', headers)).status, 401);
    const response = await app.call('/consent-owner', token({client_id:undefined}), 'GET', headers);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).code, 'OWNER_VERIFIED');
    assert.deepEqual(app.buckets, []);
});
