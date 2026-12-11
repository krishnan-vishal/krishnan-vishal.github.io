import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import {
  canFailover,
  readSecondary
} from '../../supabase/functions/gpir-protected-publication/secondary-reader.mjs';

const secret = 'fixture-only-secondary-reader-secret';
const input = {
  publicationId: 'VK-GPIR-P-000000000094-3',
  supabaseRecordId: '11111111-1111-4111-8111-111111111111'
};
const env = {
  GPIR_BCP_READER_ENABLED: 'true',
  GPIR_BCP_READ_SECRET: secret,
  GPIR_BCP_READ_URL: 'https://secondary.example/api/bcp/read'
};

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value).sort().map(k => [k, stable(value[k])])
  );
}

function fixture(overrides = {}) {
  const publication = {
    ...input,
    fingerprint: 'a'.repeat(64),
    updatedAt: '2026-12-11T08:00:00.000Z',
    record: {
      fields: {
        gpirPublicationId: input.publicationId,
        supabaseRecordId: input.supabaseRecordId,
        publicationStatus: 'CURRENT',
        validationStatus: 'PASS'
      },
      presentation: { accessClass: 'ENTITLED' }
    },
    ...overrides
  };
  const body = JSON.stringify(stable(publication));
  return {
    publication,
    integrity: {
      sha256: createHash('sha256').update(body).digest('hex'),
      signature: createHmac('sha256', secret)
        .update(body).digest('hex')
    }
  };
}

const reply = value => async () => Response.json(value);

test('availability failures permit failover', () => {
  for (const status of [502, 503, 504])
    assert.equal(canFailover(status), true);
});

test('access denial and missing content prohibit failover', () => {
  for (const status of [400, 401, 403, 404, 409, 429])
    assert.equal(canFailover(status), false);
});

test('disabled secondary performs no request', async () => {
  const result = await readSecondary(
    { ...env, GPIR_BCP_READER_ENABLED: 'false' },
    input,
    async () => assert.fail('Unexpected secondary request')
  );
  assert.equal(result, null);
});

test('valid signed publication passes readback', async () => {
  const value = fixture();
  assert.deepEqual(
    await readSecondary(env, input, reply(value)),
    value.publication
  );
});

test('altered signature is rejected', async () => {
  const value = fixture();
  value.integrity.signature = '0'.repeat(64);
  assert.equal(await readSecondary(env, input, reply(value)), null);
});

test('altered publication body is rejected', async () => {
  const value = fixture();
  value.publication.record.fields.executiveSummary = 'altered';
  assert.equal(await readSecondary(env, input, reply(value)), null);
});

test('wrong publication identity is rejected', async () => {
  const value = fixture({
    publicationId: 'VK-GPIR-P-000000000076-0'
  });
  assert.equal(await readSecondary(env, input, reply(value)), null);
});

test('wrong authority identity is rejected', async () => {
  const value = fixture({
    supabaseRecordId: '22222222-2222-4222-8222-222222222222'
  });
  assert.equal(await readSecondary(env, input, reply(value)), null);
});

test('secondary authorization denial fails closed', async () => {
  const result = await readSecondary(env, input,
    async () => new Response(null, { status: 403 }));
  assert.equal(result, null);
});

test('secondary outage fails closed', async () => {
  const result = await readSecondary(env, input,
    async () => { throw new Error('Unavailable'); });
  assert.equal(result, null);
});

test('insecure secondary endpoint is refused', async () => {
  const result = await readSecondary(
    { ...env, GPIR_BCP_READ_URL: 'http://secondary.example/api/bcp/read' },
    input,
    async () => assert.fail('Insecure request attempted')
  );
  assert.equal(result, null);
});
