const editions = [
  ['VK-GPIR-P-000000000094-3', '6a8a8e9cd07de7c102993194a8cb0b385d9203df5ac6bfb6e03992f082a216de'],
  ['VK-GPIR-P-000000000102-4', '8595bc9586d2d942a1a253050d075afc6f88fa0d4922972e195b5f1caebc9328'],
  ['VK-GPIR-P-000000000084-4', 'ed3f81ef6dae1c2b59af488eeef9374eface0e938fd93b7f47dc9130070671fc'],
  ['VK-GPIR-P-000000000081-0', '6bedda409791e5d9a1fe9a478200a2a1557476283bc93ef8b1aecf0085f4e904'],
  ['VK-GPIR-P-000000000098-4', '5577b554c30868634a240a8b11a9e6deca2559dea433d388a3bf392dfa9333e7'],
]
const origin = new URL(process.env.PAYLOAD_PUBLIC_SERVER_URL)
const key = process.env.PAYLOAD_RELEASE_API_KEY
if (!key || origin.protocol !== 'https:' || origin.href !== origin.origin + '/')
  throw new Error('GOVERNED_PAYLOAD_CONFIGURATION_REQUIRED')

for (const [publicationId, fingerprint] of editions) {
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
