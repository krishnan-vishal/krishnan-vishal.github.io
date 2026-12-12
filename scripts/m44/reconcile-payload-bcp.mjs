// Reuse the existing authenticated editorial catalogue and release service.
// No editorial generation, historical imports, or new scheduler.
import { pathToFileURL } from 'node:url'
const safeCode = value => typeof value === 'string' && /^(?:BCP_|RELEASE_AUTHORITY_|COMMITTED_BCP_|INVALID_|SECONDARY_|RELEASE_SERVICE_)[A-Z0-9_]{1,80}$/.test(value) ? value : null
export async function reconcile(env, fetchImpl = fetch) {
  const origin = new URL(env.PAYLOAD_PUBLIC_SERVER_URL || 'https://invalid.invalid')
  const key = env.PAYLOAD_RELEASE_API_KEY
  if (origin.protocol !== 'https:' || origin.username || origin.password ||
      origin.pathname !== '/' || origin.search || origin.hash || !key)
    throw Error('BCP_CONFIGURATION_PENDING')
  async function call(body) {
    const r = await fetchImpl(origin.origin + '/api/release/m44-editorial', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { authorization: 'users API-Key ' + key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const result = await r.json().catch(() => null)
    if (!r.ok) {
      const error = new Error('BCP_HTTP_' + r.status)
      error.httpStatus = r.status
      error.reason = safeCode(result?.error) || safeCode(result?.status) || 'BCP_HTTP_RESPONSE_UNCLASSIFIED'
      throw error
    }
    if (!result || typeof result !== 'object') throw Error('BCP_INVALID_RESPONSE')
    return result
  }
  const catalogue = await call({ action: 'candidates' })
  if (catalogue.status !== 'CANDIDATES' || !Array.isArray(catalogue.publications) ||
      catalogue.publications.length !== catalogue.count || catalogue.count > 600)
    throw Error('BCP_CATALOGUE_UNVERIFIED')
  const eligible = catalogue.publications.filter(p => p.editorialState === 'PUBLISHED_EVIDENCED' &&
    /^VK-GPIR-P-[0-9]{12}-[0-9]$/.test(p.publicationId) &&
    /^[a-f0-9]{64}$/.test(p.sourceFingerprint || ''))
  if (new Set(eligible.map(p => p.publicationId)).size !== eligible.length)
    throw Error('BCP_DUPLICATE_IDENTITY')
  const receipts = []
  // Bound each cycle; parallel requests concern distinct publication identities.
  for (let i = 0; i < eligible.length; i += 4) {
    const batch = await Promise.all(eligible.slice(i, i + 4).map(async p => {
      try {
        const r = await call({ action: 'reconcile-payload-bcp', publicationId: p.publicationId })
        const verified = r.status === 'BCP_SECONDARY_VERIFIED' &&
          r.publicationId === p.publicationId && r.fingerprint === p.sourceFingerprint &&
          r.secondary?.outcome === 'PAYLOAD_SECONDARY_VERIFIED' &&
          /^[a-f0-9]{64}$/.test(r.secondary?.digest || '')
        return verified
          ? { publicationId: p.publicationId, status: 'VERIFIED', fingerprint: p.sourceFingerprint, digest: r.secondary.digest }
          : { publicationId: p.publicationId, status: 'UNVERIFIED', reason: safeCode(r.status) || 'BCP_RECEIPT_MISMATCH',
              stage: ['AUDIT_LOOKUP','CONFIGURATION','COMMITTED_READ','PAYLOAD_SECONDARY_SYNC','READBACK_VERIFY','AUDIT_WRITE'].includes(r.stage) ? r.stage : null }
      } catch (error) {
        return { publicationId: p.publicationId, status: 'RETRY_NEXT_CYCLE',
          reason: safeCode(error?.reason) || safeCode(error?.message) || (error?.name === 'TimeoutError' ? 'BCP_TIMEOUT' : 'BCP_TRANSPORT_FAILURE'),
          httpStatus: Number.isInteger(error?.httpStatus) ? error.httpStatus : null }
      }
    }))
    receipts.push(...batch)
  }
  return { eligible: eligible.length, verified: receipts.filter(r => r.status === 'VERIFIED').length, receipts }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await reconcile(process.env)
    console.log(JSON.stringify(result))
    if (!result.eligible || result.verified !== result.eligible) process.exitCode = 1
  } catch (error) { console.error(JSON.stringify({status:'BCP_RECONCILIATION_FAILED',reason:safeCode(error?.reason)||safeCode(error?.message)||'BCP_TRANSPORT_FAILURE',httpStatus:Number.isInteger(error?.httpStatus)?error.httpStatus:null})); process.exitCode = 1 }
}
