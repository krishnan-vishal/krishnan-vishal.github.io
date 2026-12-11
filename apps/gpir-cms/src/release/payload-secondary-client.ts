import { legacyRecord, releaseDecision } from './release'
import { signArtifact } from './signing'

type Env = Record<string, string | undefined>
const SHA = /^[a-f0-9]{64}$/

export async function relayPayloadSecondary(doc: any, fingerprint: string, env: Env, fetchImpl: typeof fetch = fetch) {
  const secret = env.GPIR_BCP_RELAY_SECRET || ''
  const endpoint = env.GPIR_BCP_RELAY_URL || ''
  if (secret.length < 32 || !endpoint) throw new Error('BCP_CONFIGURATION_PENDING')
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/api/bcp/relay') throw new Error('BCP_INVALID_ENDPOINT')
  if (!SHA.test(fingerprint) || doc?._status !== 'published' ||
      doc.validationStatus !== 'PASS' || doc.publicationStatus !== 'CURRENT' ||
      doc.migrationStatus === 'MIGRATION_BLOCKED' ||
      doc.sourceLineage?.m44Editorial?.state !== 'PUBLISHED_EVIDENCED' ||
      doc.sourceLineage?.m44Editorial?.sourceFingerprint !== fingerprint)
    throw new Error('BCP_SOURCE_NOT_APPROVED')
  const decision = await releaseDecision(doc, env, fetchImpl)
  if (!decision.releaseEligible || decision.reviewState !== 'EVIDENCED' ||
      decision.policyStatus !== 'ACTIVE' || decision.accessClass !== doc.accessClass)
    throw new Error('BCP_RELEASE_AUTHORITY_REFUSED')
  const publication = {
    publicationId: doc.gpirPublicationId, supabaseRecordId: doc.supabaseRecordId,
    fingerprint, updatedAt: doc.updatedAt, record: legacyRecord(doc),
  }
  const integrity = signArtifact(publication, secret)
  const response = await fetchImpl(url.href, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20000),
    headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
    body: JSON.stringify({ publication, integrity }),
  })
  if (!response.ok) {
    if ([401, 403].includes(response.status)) throw new Error('BCP_AUTHORIZATION_DENIED')
    throw new Error('BCP_SECONDARY_RELAY_FAILED')
  }
  const result = await response.json() as any
  if (result.status !== 'BCP_SECONDARY_VERIFIED' ||
      result.publicationId !== publication.publicationId ||
      result.fingerprint !== fingerprint || result.digest !== integrity.sha256)
    throw new Error('BCP_READBACK_MISMATCH')
  return { entryId: publication.publicationId, digest: integrity.sha256, outcome: 'PAYLOAD_SECONDARY_VERIFIED' }
}
