import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createProtectedPublicationHandler } from
  '../../supabase/functions/gpir-protected-publication/handler.mjs';

const secret = 'fixture-only-secondary-reader-secret';
const publicationId = 'VK-GPIR-P-000000000094-3';
const supabaseRecordId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';

const env = {
  GPIR_EDITORIAL_SOURCE: 'payload',
  PAYLOAD_PUBLIC_SERVER_URL: 'https://primary.example',
  PAYLOAD_RELEASE_API_KEY: 'fixture-primary-key',
  SUPABASE_URL: 'https://authority.example',
  GPIR_SUPABASE_PUBLISHABLE_KEY: 'fixture-public-key',
  GPIR_SUPABASE_SECRET_KEY: 'sb_secret_fixture',
  GPIR_BCP_READER_ENABLED: 'true',
  GPIR_BCP_READ_URL: 'https://secondary.example/api/bcp/read',
  GPIR_BCP_READ_SECRET: secret
};

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value).sort().map(k => [k, stable(value[k])])
  );
}

const record = {
  fields: {
    gpirPublicationId: publicationId,
    supabaseRecordId,
    publicationTitle: 'Fixture publication',
    publicationStatus: 'CURRENT',
    validationStatus: 'PASS',
    executiveSummary: 'Verified secondary content'
  },
  presentation: { accessClass: 'ENTITLED' }
};

const publication = {
  publicationId,
  supabaseRecordId,
  fingerprint: 'a'.repeat(64),
  updatedAt: new Date().toISOString(),
  record
};

const body = JSON.stringify(stable(publication));

const signed = {
  publication,
  integrity: {
    sha256: createHash('sha256').update(body).digest('hex'),
    signature: createHmac('sha256', secret)
      .update(body).digest('hex')
  }
};

async function scenario(options = {}) {
  const calls = [];

  const fetchImpl = async (url) => {
    const uri = String(url);
    calls.push(uri);

    if (uri.includes('/auth/v1/user'))
      return options.invalidSession
        ? new Response(null, { status: 401 })
        : Response.json({ id: userId });

    if (uri.includes('/rpc/resolve_publication_entitlement'))
      return options.entitlementUnavailable
        ? new Response(null, { status: 503 })
        : Response.json([{ decision: 'ALLOW' }]);

    if (uri.startsWith('https://primary.example/')) {
      if (options.networkFailure) throw new Error('Unavailable');

      const status = options.primaryStatus ?? 503;
      return status === 200
        ? Response.json({ items: [record] })
        : new Response(null, { status });
    }

    if (uri.startsWith('https://secondary.example/'))
      return Response.json(signed);

    if (uri.includes('/gpir_publication_access_policies'))
      return Response.json([{
        publication_id: publicationId,
        supabase_record_id: supabaseRecordId,
        access_class: 'ENTITLED',
        status: options.revoked ? 'REVOKED' : 'ACTIVE',
        review_state: 'EVIDENCED'
      }]);

    throw new Error('Unexpected provider');
  };

  const handler = createProtectedPublicationHandler({
    env, fetchImpl
  });

  const request = new Request('https://authority.example', {
    method: 'POST',
    headers: {
      origin: 'https://fintechoisis.com',
      authorization: 'Bearer fixture-session',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      publicationId, supabaseRecordId
    })
  });

  const response = await handler(request);
  const secondaryCalls = calls.filter(
    value => value.startsWith('https://secondary.example/')
  ).length;

  return { response, secondaryCalls };
}

test('primary success never invokes secondary', async () => {
  const r = await scenario({ primaryStatus: 200 });
  assert.equal(r.response.status, 200);
  assert.equal(r.secondaryCalls, 0);
});

for (const status of [401, 403, 404, 409]) {
  test(`primary HTTP ${status} prohibits failover`, async () => {
    const r = await scenario({ primaryStatus: status });
    assert.notEqual(r.response.status, 200);
    assert.equal(r.secondaryCalls, 0);
  });
}

for (const status of [502, 503, 504]) {
  test(`primary HTTP ${status} permits governed failover`, async () => {
    const r = await scenario({ primaryStatus: status });
    assert.equal(r.response.status, 200);
    assert.equal(r.secondaryCalls, 1);
    assert.equal(
      r.response.headers.get('x-gpir-editorial-source'),
      'payload-secondary'
    );
  });
}

test('network outage permits governed failover', async () => {
  const r = await scenario({ networkFailure: true });
  assert.equal(r.response.status, 200);
  assert.equal(r.secondaryCalls, 1);
});

test('invalid reader session prevents secondary access', async () => {
  const r = await scenario({ invalidSession: true });
  assert.equal(r.response.status, 401);
  assert.equal(r.secondaryCalls, 0);
});

test('unavailable entitlement authority prevents failover', async () => {
  const r = await scenario({ entitlementUnavailable: true });
  assert.notEqual(r.response.status, 200);
  assert.equal(r.secondaryCalls, 0);
});

test('revoked publication cannot be delivered from secondary', async () => {
  const r = await scenario({ revoked: true });
  assert.equal(r.response.status, 403);
  const result = await r.response.json();
  assert.equal(result.publication, undefined);
});
