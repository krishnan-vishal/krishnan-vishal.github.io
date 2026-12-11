import editions from '../../apps/gpir-cms/src/release/bcp/contentful-recovery-run-48703615396.json' with { type: 'json' }

const origin = new URL(process.env.PAYLOAD_PUBLIC_SERVER_URL)
const key = process.env.PAYLOAD_RELEASE_API_KEY
if (!key || origin.protocol !== 'https:' || origin.href !== origin.origin + '/')
  throw new Error('GOVERNED_PAYLOAD_CONFIGURATION_REQUIRED')

for (const [publicationId, fingerprint] of Object.entries(editions)) {
  const started = Date.now()
  let receipt = { status: 'BCP_REQUEST_UNAVAILABLE' }
  try {
    const response = await fetch(origin.origin + '/api/release/m44-editorial', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(40000),
      headers: { authorization: 'users API-Key ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'recover-bcp', publicationId, fingerprint }),
    })
    receipt = await response.json()
  } catch {
    // Continue independent recoveries within the fixed five-record scope.
  }
  const status = receipt.status || receipt.error
  const verified = status === 'BCP_READBACK_VERIFIED' &&
    publicationId === receipt.publicationId && fingerprint === receipt.fingerprint &&
    /^[a-f0-9]{64}$/.test(receipt.recoverySnapshot || '')
  console.log(JSON.stringify({
    publicationId, fingerprint,
    status: verified ? status : /^[A-Z_]{1,64}$/.test(status || '') && status !== 'BCP_READBACK_VERIFIED'
      ? status : 'BCP_RECEIPT_UNVERIFIED',
    recoverySnapshot: verified ? receipt.recoverySnapshot : null, elapsedMs: Date.now() - started,
  }))
  if (!verified) process.exitCode = 1
}
