import assert from 'node:assert/strict'
import test from 'node:test'
import { m44EditorialEndpoint } from '../src/release/m44-editorial-endpoint'

const validAuth = { user: { role: 'release-service' }, json: async () => ({ action: 'candidates' }) }
test('M44 editorial never discloses records without release service', async () => {
  const req = { user: null, json: async () => ({ action: 'candidates' }) }
  const response = await m44EditorialEndpoint.handler(req as any)
  assert.equal(response.status, 403)
  assert.deepEqual(await response.json(), { error: 'RELEASE_SERVICE_REQUIRED' })
})
test('M44 editorial rejects unspecified actions even for authenticated service', async () => {
  const response = await m44EditorialEndpoint.handler({ ...validAuth,
    json: async () => ({ action: 'unsafe-update', publicationId: 'unknown' }) } as any)
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: 'INVALID_ACTION' })
})
test('M44 editorial rejects incomplete publication writes before querying CMS', async () => {
  const response = await m44EditorialEndpoint.handler({
    ...validAuth, json: async () => ({ action: 'publish', publicationId: 'VK-GPIR-P-000000000099-2' }),
  } as any)
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: 'INVALID_INPUT' })
})
