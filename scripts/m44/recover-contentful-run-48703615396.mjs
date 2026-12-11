import editions from '../../apps/gpir-cms/src/release/bcp/contentful-recovery-run-48703615396.json' with { type: 'json' }

const origin = new URL(process.env.PAYLOAD_PUBLIC_SERVER_URL)
const sharedFailure = new Set(['BCP_AUTHORIZATION_DENIED', 'BCP_CAPACITY_EXHAUSTED', 'BCP_CAPACITY_UNAVAILABLE',
  'BCP_CONFIGURATION_PENDING', 'BCP_MODEL_UNAVAILABLE', 'BCP_REDIRECT_REFUSED'])
let blockedBy = null
const key = process.env.PAYLOAD_RELEASE_API_KEY
if (!key || origin.protocol !== 'https:' || origin.href !== origin.origin + '/')
  throw new Error('GOVERNED_PAYLOAD_CONFIGURATION_REQUIRED')

for (const [publicationId, fingerprint] of Object.entries(editions)) {
  if (blockedBy) {
    console.log(JSON.stringify({ publicationId, fingerprint, status: 'BCP_SHARED_FAILURE_DEFERRED', blockedBy }))
    continue
  }
  const started = Date.now()
  let workerHttpStatus = null
  let receipt = { status: 'BCP_REQUEST_UNAVAILABLE' }
  try {
    const response = await fetch(origin.origin + '/api/release/m44-editorial', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(40000),
      headers: { authorization: 'users API-Key ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'recover-bcp', publicationId, fingerprint }),
    })
    workerHttpStatus = response.status
    receipt = await response.json()
  } catch {
    // Continue independent recoveries within the fixed five-record scope.
  }
  const status = receipt.status || receipt.error
  const verified = status === 'BCP_SECONDARY_VERIFIED' &&
    publicationId === receipt.publicationId && fingerprint === receipt.fingerprint &&
    /^[a-f0-9]{64}$/.test(receipt.secondary?.digest || '') &&
    /^[A-Za-z0-9_-]{1,64}$/.test(receipt.secondary?.entryId || '') &&
    ['UNCHANGED', 'UPDATED'].includes(receipt.secondary?.outcome)
  const allowed = (value, values) => values.includes(value) ? value : null
  const { stage, operation, httpStatus, errorClass, elapsedMs, capacity } = receipt
  const capacityCounts = capacity && ['used','required','limit','entries','assets'].every(key =>
    Number.isSafeInteger(capacity[key]) && capacity[key] >= 0)
    ? { used: capacity.used, required: capacity.required, limit: capacity.limit, entries: capacity.entries, assets: capacity.assets } : null
  console.log(JSON.stringify({
    publicationId, fingerprint,
    status: verified ? status : /^[A-Z_]{1,64}$/.test(status || '') && status !== 'BCP_SECONDARY_VERIFIED'
      ? status : 'BCP_RECEIPT_UNVERIFIED',
    secondary: verified ? { entryId: receipt.secondary.entryId, digest: receipt.secondary.digest, outcome: receipt.secondary.outcome } : null,
    elapsedMs: Date.now() - started,
    workerElapsedMs: Number.isSafeInteger(elapsedMs) && elapsedMs >= 0 ? elapsedMs : null,
    workerHttpStatus, capacity: capacityCounts,
    contentfulHttpStatus: Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : null,
    stage: allowed(stage, ['AUDIT_LOOKUP', 'AUDIT_WRITE', 'CONFIGURATION', 'COMMITTED_READ', 'RECOVERY_PACKAGE',
      'CONTENTFUL_SYNC', 'READBACK_DECOMPRESSION', 'READBACK_VERIFY']),
    operation: allowed(operation, ['GET_CONTENT_TYPES', 'GET_LOCALES', 'GET_ENTRIES', 'GET_ASSETS', 'PUT_ENTRIES']),
    errorClass: allowed(errorClass, ['Error', 'RangeError', 'TypeError', 'SyntaxError', 'TimeoutError', 'AbortError', 'UnknownError']),
  }))
  if (!verified) process.exitCode = 1
  if (sharedFailure.has(status) || workerHttpStatus === 401 || workerHttpStatus === 403)
    blockedBy = sharedFailure.has(status) ? status : 'PAYLOAD_AUTHORIZATION_DENIED'
}
