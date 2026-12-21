import { legacyRecord, releaseDecision, currentDashboardBcpFingerprint } from './release'
import { signArtifact } from './signing'
import { getCloudflareContext } from '@opennextjs/cloudflare'

type RelayTransport = (request: Request) => Promise<Response>
async function boundRelay(request: Request): Promise<Response> {
  const { env } = await getCloudflareContext({ async: true })
  const binding = (env as typeof env & { GPIR_PAYLOAD_SECONDARY?: { fetch(request: Request): Promise<Response> } }).GPIR_PAYLOAD_SECONDARY
  if (!binding) throw new Error('BCP_SERVICE_BINDING_UNAVAILABLE')
  return binding.fetch(request)
}

type Env = Record<string, string | undefined>
const SHA = /^[a-f0-9]{64}$/

export async function relayPayloadSecondary(doc: any, fingerprint: string, env: Env, fetchImpl: typeof fetch = fetch, transport: RelayTransport = boundRelay) {
  const secret = env.GPIR_BCP_RELAY_SECRET || ''
  const endpoint = env.GPIR_BCP_RELAY_URL || ''
  if (secret.length < 32 || !endpoint) throw new Error('BCP_CONFIGURATION_PENDING')
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/api/bcp/relay') throw new Error('BCP_INVALID_ENDPOINT')
  if (!SHA.test(fingerprint) || doc?._status !== 'published' ||
      doc.validationStatus !== 'PASS' || doc.publicationStatus !== 'CURRENT' ||
      doc.migrationStatus === 'MIGRATION_BLOCKED' ||
      currentDashboardBcpFingerprint(doc) !== fingerprint)
    throw new Error('BCP_SOURCE_NOT_APPROVED')
  const originalOnly = doc.sourceLineage?.m44Editorial?.state !== 'PUBLISHED_EVIDENCED'
  if (originalOnly && (typeof doc.dashboardAsset !== 'object' ||
      doc.dashboardAsset?.sourceSha256?.toLowerCase() !== doc.sourceHash.toLowerCase()))
    throw new Error('BCP_SOURCE_NOT_APPROVED')
  const decision = await releaseDecision(doc, env, fetchImpl)
  if (!decision.releaseEligible || decision.reviewState !== 'EVIDENCED' ||
      decision.policyStatus !== 'ACTIVE' || decision.accessClass !== doc.accessClass)
    throw new Error('BCP_RELEASE_AUTHORITY_REFUSED')
  const publication = JSON.parse(JSON.stringify({
    publicationId: doc.gpirPublicationId, supabaseRecordId: doc.supabaseRecordId,
    fingerprint, updatedAt: doc.updatedAt, record: legacyRecord(doc),
  }))
  const integrity = signArtifact(publication, secret)
  const response = await transport(new Request(url.href, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20000),
    headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
    body: JSON.stringify({ publication, integrity }),
  }))
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as any
    const code = typeof detail?.error === 'string' &&
      /^BCP_(?:INVALID_PACKAGE|SIGNATURE_INVALID|AUTH_REQUIRED|NOT_CONFIGURED|IDENTITY_CONFLICT|STALE_SOURCE|VERSION_CONFLICT|PERSISTENCE_UNAVAILABLE|PERSISTENCE_LOOKUP_FAILED|PERSISTENCE_WRITE_FAILED|PERSISTENCE_READBACK_FAILED|PERSISTENCE_FAILED|CONCURRENT_RETRY|INTEGRITY_ERROR|READBACK_MISMATCH)$/.test(detail.error)
      ? detail.error : [401,403].includes(response.status) ? 'BCP_AUTHORIZATION_DENIED' : 'BCP_SECONDARY_RELAY_FAILED'
    const error = new Error(code) as Error & { httpStatus: number }
    error.httpStatus = response.status
    throw error
  }
  const result = await response.json() as any
  if (result.status !== 'BCP_SECONDARY_VERIFIED' ||
      result.publicationId !== publication.publicationId ||
      result.fingerprint !== fingerprint || result.digest !== integrity.sha256)
    throw new Error('BCP_READBACK_MISMATCH')
  return { entryId: publication.publicationId, digest: integrity.sha256, outcome: 'PAYLOAD_SECONDARY_VERIFIED' }
}


export type ExpertRecoveryPackage = {
  kind: 'gpir-domain-expert'; id: string; state: 'PUBLIC'|'ARCHIVED';
  revision: string; releaseThrough: string|null; accessClass: 'ENTITLED';
  profile: Record<string, unknown>|null;
}
export async function relayExpertSecondary(expert: ExpertRecoveryPackage, env: Env, transport: RelayTransport = boundRelay) {
  const secret = env.GPIR_BCP_RELAY_SECRET || ''
  const endpoint = env.GPIR_BCP_RELAY_URL || ''
  if (secret.length < 32 || !endpoint) throw new Error('BCP_CONFIGURATION_PENDING')
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/api/bcp/relay') throw new Error('BCP_INVALID_ENDPOINT')
  if (expert.accessClass !== 'ENTITLED' || !/^gpir-expert:[0-9a-f]{32}$/.test(expert.id) ||
      !['PUBLIC','ARCHIVED'].includes(expert.state) ||
      (expert.state === 'PUBLIC' ? !expert.profile || !expert.releaseThrough : expert.profile !== null || expert.releaseThrough !== null))
    throw new Error('BCP_EXPERT_NOT_APPROVED')
  const publication = JSON.parse(JSON.stringify(expert))
  const integrity = signArtifact(publication, secret)
  const response = await transport(new Request(url.href, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20000),
    headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
    body: JSON.stringify({ publication, integrity }),
  }))
  if (!response.ok) throw new Error('BCP_SECONDARY_EXPERT_RELAY_FAILED')
  const result = await response.json() as any
  if (result.status !== 'BCP_SECONDARY_EXPERT_VERIFIED' || result.id !== expert.id ||
      result.revision !== expert.revision || result.digest !== integrity.sha256)
    throw new Error('BCP_EXPERT_READBACK_MISMATCH')
  return { outcome: result.status, digest: integrity.sha256 }
}
