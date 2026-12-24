// Reuse the existing authenticated editorial catalogue and release service.
// No editorial generation, historical imports, or new scheduler.
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { inspectSecondary, readSecondary } from '../../supabase/functions/gpir-protected-publication/secondary-reader.mjs'
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])])) : value
const digest = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex')
const safeCode = value => typeof value === 'string' && /^(?:BCP_|RELEASE_AUTHORITY_|COMMITTED_BCP_|INVALID_|SECONDARY_|RELEASE_SERVICE_)[A-Z0-9_]{1,80}$/.test(value) ? value : null
export async function reconcile(env, fetchImpl = fetch) {
  const origin = new URL(env.PAYLOAD_PUBLIC_SERVER_URL || 'https://invalid.invalid')
  const key = env.PAYLOAD_RELEASE_API_KEY
  if (origin.protocol !== 'https:' || origin.username || origin.password ||
      origin.pathname !== '/' || origin.search || origin.hash || !key)
    throw Error('BCP_CONFIGURATION_PENDING')
  if (!/^gpir-payload-cms\.[a-z0-9-]+\.workers\.dev$/.test(origin.hostname) ||
      (env.GPIR_BCP_READ_SECRET || '').length < 32) throw Error('BCP_READBACK_CONFIGURATION_PENDING')
  const readerEnv = {
    GPIR_BCP_READER_ENABLED: 'true',
    GPIR_BCP_READ_SECRET: env.GPIR_BCP_READ_SECRET,
    GPIR_BCP_READ_URL: 'https://' + origin.hostname.replace(/^gpir-payload-cms\./, 'gpir-payload-bcp.') + '/api/bcp/read',
  }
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
  const catalogue = await call({ action: 'candidates', projection: 'bcp-delta-v1' })
  if (catalogue.status !== 'CANDIDATES' || !Array.isArray(catalogue.publications) ||
      catalogue.publications.length !== catalogue.count || catalogue.count > 600)
    throw Error('BCP_CATALOGUE_UNVERIFIED')
  const eligible = catalogue.publications.map(p => ({
    ...p,
    sourceFingerprint: p.bcpFingerprint || (p.editorialState === 'PUBLISHED_EVIDENCED' ? p.sourceFingerprint : null),
    deliveryStage: p.editorialState === 'PUBLISHED_EVIDENCED' ? 'EDITORIAL_ENRICHED' : 'APPROVED_ORIGINAL',
  })).filter(p => /^VK-GPIR-P-[0-9]{12}-[0-9]$/.test(p.publicationId) &&
    /^[a-f0-9]{64}$/.test(p.sourceFingerprint || ''))
  if (new Set(eligible.map(p => p.publicationId)).size !== eligible.length)
    throw Error('BCP_DUPLICATE_IDENTITY')
  // During a coordinated Worker rollout, an older Primary may ignore the
  // projection argument. Explicitly report legacy compatibility, preserving
  // the previously accepted recovery path until the new contract is deployed.
  const delta = catalogue.projection === 'bcp-delta-v1'
  if (catalogue.projection !== undefined && !delta)
    throw Error('BCP_DELTA_CATALOGUE_INVALID')
  if (delta && (eligible.length !== catalogue.count || eligible.some(p =>
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.supabaseRecordId || '') ||
      !/^[a-f0-9]{64}$/.test(p.expectedDigest || '') ||
      !['ACTIVE_EVIDENCED','REFUSED','UNAVAILABLE'].includes(p.releasePolicy))))
    throw Error('BCP_DELTA_CATALOGUE_INVALID')
  const receipts = []
  let relayAttempts = 0
  const retained = async p => {
    if (!delta) return null
    // Signed, read-only integrity monitoring is not editorial revalidation.
    // Exact digest includes the full committed reader projection, not merely
    // the source fingerprint (which can survive an editorial correction).
    const readback = await inspectSecondary(readerEnv, p, fetchImpl)
    // Only an explicit absence or a verified changed edition is a delta.
    // Auth failure, transport outage, invalid signature or identity mismatch
    // are independent exceptions, not permission to rewrite accepted content.
    if (readback.status === 'MISSING') return null
    if (readback.status !== 'VERIFIED')
      return { publicationId: p.publicationId, status: 'UNVERIFIED',
        reason: readback.status === 'INVALID' ? 'BCP_INDEPENDENT_READBACK_INVALID' : 'BCP_INDEPENDENT_READBACK_UNAVAILABLE' }
    const replica = readback.publication
    if (replica.fingerprint !== p.sourceFingerprint || digest(replica) !== p.expectedDigest) return null
    return { publicationId: p.publicationId, status: 'VERIFIED',
      fingerprint: p.sourceFingerprint, digest: p.expectedDigest,
      independentReadback: true, deliveryStage: p.deliveryStage,
      disposition: 'RETAINED_UNCHANGED' }
  }
  const attempt = async p => {
    relayAttempts++
    try {
      const r = await call({ action: 'reconcile-payload-bcp', publicationId: p.publicationId })
      const verified = r.status === 'BCP_SECONDARY_VERIFIED' &&
        r.publicationId === p.publicationId && r.fingerprint === p.sourceFingerprint &&
        r.secondary?.outcome === 'PAYLOAD_SECONDARY_VERIFIED' &&
        /^[a-f0-9]{64}$/.test(r.secondary?.digest || '') &&
        (!delta || r.secondary.digest === p.expectedDigest)
      if (!verified) return {
        publicationId: p.publicationId, status: 'UNVERIFIED',
        reason: r.status === 'BCP_SECONDARY_VERIFIED' ? 'BCP_RECEIPT_MISMATCH' : safeCode(r.status) || 'BCP_RECEIPT_MISMATCH',
        stage: ['AUDIT_LOOKUP','CONFIGURATION','COMMITTED_READ','PAYLOAD_SECONDARY_SYNC','READBACK_VERIFY','AUDIT_WRITE'].includes(r.stage) ? r.stage : null,
        httpStatus: Number.isInteger(r.httpStatus) ? r.httpStatus : null,
      }
      // The separate read credential must independently retrieve the exact
      // signed edition and match the primary relay receipt before acceptance.
      const replica = await readSecondary(readerEnv, p, fetchImpl)
      if (!replica || replica.fingerprint !== p.sourceFingerprint || digest(replica) !== r.secondary.digest)
        return { publicationId: p.publicationId, status: 'UNVERIFIED', reason: 'BCP_INDEPENDENT_READBACK_MISMATCH' }
      return { publicationId: p.publicationId, status: 'VERIFIED',
        fingerprint: p.sourceFingerprint, digest: r.secondary.digest, independentReadback: true,
        deliveryStage: p.deliveryStage, disposition: delta ? 'RELAYED_DELTA' : 'RELAYED_LEGACY' }
    } catch (error) {
      return { publicationId: p.publicationId, status: 'RETRY_NEXT_CYCLE',
        reason: safeCode(error?.reason) || safeCode(error?.message) || (error?.name === 'TimeoutError' ? 'BCP_TIMEOUT' : 'BCP_TRANSPORT_FAILURE'),
        httpStatus: Number.isInteger(error?.httpStatus) ? error.httpStatus : null }
    }
  }
  const evaluate = async p => {
    if (delta && p.releasePolicy !== 'ACTIVE_EVIDENCED')
      return { publicationId: p.publicationId, status: 'UNVERIFIED',
        reason: p.releasePolicy === 'REFUSED' ? 'RELEASE_AUTHORITY_REFUSED' : 'RELEASE_AUTHORITY_UNAVAILABLE' }
    return (await retained(p)) || attempt(p)
  }
  const summary = (canary, deferred = 0) => ({
    eligible: eligible.length, verified: receipts.filter(r => r.status === 'VERIFIED').length,
    // Preserve the existing M31/M43 attempted/eligible receipt contract:
    // attempted counts evaluated records, not calls to the Primary writer.
    attempted: receipts.length, deferred, canary, receipts,
    mode: delta ? 'DELTA' : 'LEGACY_COMPATIBILITY',
    retained: receipts.filter(r => r.disposition === 'RETAINED_UNCHANGED').length,
    relayed: receipts.filter(r => ['RELAYED_DELTA','RELAYED_LEGACY'].includes(r.disposition)).length,
    relayAttempts,
  })
  // Explicit transient failures only: each retry returns to the Primary
  // release service to re-read the committed edition and recheck Core authority.
  // A Secondary compare-and-swap conflict never permits a direct mirror write;
  // all identity, signature, revision and independent readback gates still apply.
  const retryable = receipt => receipt.status !== 'VERIFIED' &&
    ['RELEASE_AUTHORITY_UNAVAILABLE', 'BCP_CONCURRENT_RETRY'].includes(receipt.reason)
  // Prove a real current, approved publication end-to-end before attempting
  // the batch. Do not treat malformed-request probes as persistence evidence.
  if (eligible.length) {
    const canary = eligible.find(p => p.publicationId === 'VK-GPIR-P-000000000094-3') || eligible[0]
    let first = await evaluate(canary)
    if (retryable(first)) first = await attempt(canary)
    receipts.push(first)
    if (first.status !== 'VERIFIED')
      return summary('FAILED', eligible.length - 1)
    const remaining = eligible.filter(p => p.publicationId !== canary.publicationId)
    for (let i = 0; i < remaining.length; i += 4) {
      receipts.push(...await Promise.all(remaining.slice(i, i + 4).map(evaluate)))
    }
    // Retry transient authority outages or compare-and-swap conflicts once
    // after processing the remaining approved publications. Never retry a
    // stale version, policy denial, identity conflict or integrity failure.
    for (let i = 1; i < receipts.length; i++) {
      if (retryable(receipts[i]))
        receipts[i] = await attempt(remaining.find(p => p.publicationId === receipts[i].publicationId))
    }
  }
  return summary(eligible.length ? 'VERIFIED' : 'NO_ELIGIBLE_PUBLICATIONS')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await reconcile(process.env)
    console.log(JSON.stringify(result))
    if (!result.eligible || result.verified !== result.eligible) process.exitCode = 1
  } catch (error) { console.error(JSON.stringify({status:'BCP_RECONCILIATION_FAILED',reason:safeCode(error?.reason)||safeCode(error?.message)||'BCP_TRANSPORT_FAILURE',httpStatus:Number.isInteger(error?.httpStatus)?error.httpStatus:null})); process.exitCode = 1 }
}

