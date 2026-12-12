import { createHash, randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import type { PayloadRequest } from 'payload'
import { syncSecondarySummary } from './bcp/contentful-bcp.cjs'
import { relayPayloadSecondary } from './payload-secondary-client'
import { nativeReady } from './editorial-source'
import { legacyRecord, stableJson } from './release'

const sha = (value: string) => createHash('sha256').update(value).digest('hex')

function classify(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (/^SECONDARY_(ENTRY_MISSING|IDENTITY_CONFLICT|DRAFT_OR_UNPUBLISHED|SOURCE_IDENTITY_INVALID|UPDATE_MISMATCH|READBACK_MISMATCH|SOURCE_CHANGED)$/.test(message)) return message
  if (/^BCP_CAPACITY_EXHAUSTED |code=(?:LimitExceeded|SpaceLimitExceeded|EnvironmentLimitExceeded)\b/.test(message))
    return 'BCP_CAPACITY_EXHAUSTED'
  if (/^BCP combined record capacity unavailable/.test(message)) return 'BCP_CAPACITY_UNAVAILABLE'
  if (/code=REDIRECT_REFUSED/.test(message)) return 'BCP_REDIRECT_REFUSED'
  if (/maxOutputLength|ERR_BUFFER_TOO_LARGE/.test(message)) return 'BCP_DECOMPRESSION_LIMIT'
  if (/Published BCP model required/.test(message)) return 'BCP_MODEL_UNAVAILABLE'
  if (/HTTP (401|403);/.test(message)) return 'BCP_AUTHORIZATION_DENIED'
  if (/immutable|integrity|digest|mismatch|conflict/i.test(message)) return 'BCP_INTEGRITY_ERROR'
  if (/timeout|aborted|retry budget|HTTP (408|429|5[0-9]{2});/i.test(message)) return 'BCP_RETRYABLE_FAILURE'
  return 'BCP_REPLICATION_FAILED'
}

export async function replicateM44Publication(req: PayloadRequest, doc: any, fingerprint: string) {
  const started = Date.now()
  const publicationId = doc.gpirPublicationId
  const target = process.env.GPIR_BCP_RELAY_ENABLED === 'true' ? 'payload' : 'contentful'
  const key = sha('m44-' + target + '-secondary:' + publicationId + ':' + fingerprint)
  let stage = 'AUDIT_LOOKUP'
  let operation: string | null = null
  let httpStatus: number | null = null
  let capacity: { used: number; required: number; limit: number; entries: number; assets: number } | null = null
  let secondary: { entryId: string; digest: string; outcome: string } | null = null
  const receipt = (status: string, recoverySnapshot: string | null = null, errorClass: string | null = null) => ({
    status, publicationId, fingerprint, recoverySnapshot, secondary, elapsedMs: Date.now() - started,
    stage, operation, httpStatus, errorClass, capacity,
  })

  try {
    const existing = await req.payload.find({
      collection: 'release-events', req, overrideAccess: true, limit: 1, depth: 0,
      where: { artifactId: { equals: 'm44-bcp:' + key } },
    })
    const verified = existing.docs[0]?.summary as ReturnType<typeof receipt> | undefined

    stage = 'CONFIGURATION'
    let result = receipt('BCP_CONFIGURATION_PENDING')
    if (process.env.GPIR_BCP_RELAY_ENABLED === 'true') {
      try {
        stage = 'COMMITTED_READ'
        const committed = await req.payload.findByID({
          collection: 'research-publications', id: doc.id, req, draft: false,
          overrideAccess: true, depth: 1,
        })
        if (committed.gpirPublicationId !== publicationId || committed.accessClass !== doc.accessClass)
          throw new Error('Committed publication identity mismatch')
        stage = 'PAYLOAD_SECONDARY_SYNC'
        secondary = await relayPayloadSecondary(committed, fingerprint, process.env)
        stage = 'READBACK_VERIFY'
        result = receipt('BCP_SECONDARY_VERIFIED')
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        const secondaryStatus = (error as { httpStatus?: number })?.httpStatus
        httpStatus = typeof secondaryStatus === 'number' && secondaryStatus >= 400 && secondaryStatus <= 599 ? secondaryStatus : null
        operation = 'POST_PAYLOAD_RELAY'
        const status = /^BCP_(CONFIGURATION_PENDING|SERVICE_BINDING_UNAVAILABLE|INVALID_ENDPOINT|SOURCE_NOT_APPROVED|RELEASE_AUTHORITY_REFUSED|AUTHORIZATION_DENIED|SECONDARY_RELAY_FAILED|READBACK_MISMATCH|INVALID_PACKAGE|SIGNATURE_INVALID|AUTH_REQUIRED|NOT_CONFIGURED|IDENTITY_CONFLICT|STALE_SOURCE|VERSION_CONFLICT|PERSISTENCE_UNAVAILABLE|PERSISTENCE_LOOKUP_FAILED|PERSISTENCE_WRITE_FAILED|PERSISTENCE_READBACK_FAILED|PERSISTENCE_FAILED|CONCURRENT_RETRY|INTEGRITY_ERROR)$/.test(message)
          ? message : classify(error)
        result = receipt(status, null, 'Error')
      }
    } else if (process.env.GPIR_CONTENTFUL_BCP_WRITES_AUTHORIZED === 'true' &&
        process.env.CONTENTFUL_MANAGEMENT_TOKEN && process.env.CONTENTFUL_SPACE_ID &&
        process.env.CONTENTFUL_ENVIRONMENT) {
      try {
        stage = 'COMMITTED_READ'
        const committed = await req.payload.findByID({
          collection: 'research-publications', id: doc.id, req, draft: false,
          overrideAccess: true, depth: 1,
        })
        const lineage = committed.sourceLineage as typeof doc.sourceLineage
        if (!nativeReady(committed) || committed.publicationStatus !== 'CURRENT' ||
            committed.accessClass !== doc.accessClass || committed.gpirPublicationId !== publicationId ||
            lineage?.m44Editorial?.sourceFingerprint !== fingerprint)
          throw new Error('Committed publication fingerprint mismatch')

        const publicSummary = legacyRecord(committed).presentation.publicDescription
        const deadline = AbortSignal.timeout(20000)
        const boundedFetch: typeof fetch = async (url, options) => {
          // Emit only a fixed method/resource label. URLs contain provider identifiers.
          const resource = /\/(content_types|locales|entries|assets)(?:\/|$)/.exec(new URL(String(url)).pathname)?.[1]
          const method = options?.method
          operation = resource && (method === 'GET' || method === 'PUT')
            ? method + '_' + resource.toUpperCase() : null
          httpStatus = null
          const response = await fetch(url, {
            ...options, signal: AbortSignal.any([deadline, ...(options?.signal ? [options.signal] : [])]),
          })
          httpStatus = response.status
          return response
        }
        stage = 'CONTENTFUL_SYNC'
        secondary = await syncSecondarySummary({
          publicationId, entryId: committed.contentfulEntryId || null,
          canonicalUrl: committed.canonicalUrlCandidate || '', supabaseRecordId: committed.supabaseRecordId || '',
          summary: publicSummary || '',
        }, process.env, boundedFetch, {
          redirect: 'manual',
          beforeUpdate: async () => {
            const latest = await req.payload.findByID({
              collection: 'research-publications', id: doc.id, req, draft: false,
              overrideAccess: true, depth: 0,
            })
            if (!nativeReady(latest) || latest.publicationStatus !== 'CURRENT' ||
                latest.updatedAt !== committed.updatedAt || latest.gpirPublicationId !== publicationId)
              throw new Error('SECONDARY_SOURCE_CHANGED')
          },
          sleep: async ms => { await setTimeout(ms, undefined, { signal: deadline }) },
        })
        stage = 'READBACK_VERIFY'
        result = receipt('BCP_SECONDARY_VERIFIED')
      } catch (error) {
        const status = classify(error)
        const limit = error instanceof Error
          ? /^BCP_CAPACITY_EXHAUSTED used=(\d+) required=(\d+) limit=(\d+) entries=(\d+) assets=(\d+)$/.exec(error.message)
          : null
        if (limit) capacity = { used: Number(limit[1]), required: Number(limit[2]), limit: Number(limit[3]),
          entries: Number(limit[4]), assets: Number(limit[5]) }
        if (status === 'BCP_DECOMPRESSION_LIMIT') stage = 'READBACK_DECOMPRESSION'
        const failure = error instanceof Error
          ? /^Contentful BCP request failed: HTTP ([1-5]\d{2}); (GET|PUT) (content_types|locales|entries|assets);/.exec(error.message)
          : null
        if (failure) {
          httpStatus = Number(failure[1])
          operation = failure[2] + '_' + failure[3].toUpperCase()
        }
        const name = error instanceof Error ? error.name : ''
        const errorClass = ['Error', 'RangeError', 'TypeError', 'SyntaxError', 'TimeoutError', 'AbortError'].includes(name)
          ? name : 'UnknownError'
        result = receipt(status, null, errorClass)
      }
    }
    if (result.status === 'BCP_SECONDARY_VERIFIED' && verified?.secondary?.digest === secondary?.digest) return result
    const artifactId = 'm44-bcp:' + key +
      (result.status === 'BCP_SECONDARY_VERIFIED' && !verified ? '' : ':' + randomUUID())
    stage = 'AUDIT_WRITE'
    await req.payload.create({
      collection: 'release-events', req, overrideAccess: true,
      data: {
        artifactId, mode: 'ARCHIVE', recordCount: 1,
        artifactSha256: sha(stableJson({ artifactId, ...result })),
        signingKeyId: 'm44-' + target + '-bcp', actorId: String(req.user?.id || ''),
        summary: result,
      },
    })
    return result
  } catch {
    // Keep the primary receipt intact when backup status could not be stored.
    return receipt('BCP_AUDIT_WRITE_UNCONFIRMED')
  }
}
