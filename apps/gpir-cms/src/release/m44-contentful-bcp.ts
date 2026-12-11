import { createHash, randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import type { PayloadRequest } from 'payload'
import { sync } from '../../../../scripts/m41/contentful-bcp.cjs'
import { nativeBackupRecords, nativeReady } from './editorial-source'
import { stableJson } from './release'

const sha = (value: string) => createHash('sha256').update(value).digest('hex')

function classify(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (/HTTP (401|403);/.test(message)) return 'BCP_AUTHORIZATION_DENIED'
  if (/immutable|integrity|digest|mismatch|conflict/i.test(message)) return 'BCP_INTEGRITY_ERROR'
  if (/timeout|aborted|retry budget|HTTP (408|429|5[0-9]{2});/i.test(message)) return 'BCP_RETRYABLE_FAILURE'
  return 'BCP_REPLICATION_FAILED'
}

export async function replicateM44Publication(req: PayloadRequest, doc: any, fingerprint: string) {
  const started = Date.now()
  const publicationId = doc.gpirPublicationId
  const key = sha('m44-contentful-bcp:' + publicationId + ':' + fingerprint)
  const receipt = (status: string, recoverySnapshot: string | null = null) => ({
    status, publicationId, fingerprint, recoverySnapshot, elapsedMs: Date.now() - started,
  })

  try {
    const existing = await req.payload.find({
      collection: 'release-events', req, overrideAccess: true, limit: 1, depth: 0,
      where: { artifactId: { equals: 'm44-bcp:' + key } },
    })
    const verified = existing.docs[0]?.summary as ReturnType<typeof receipt> | undefined
    if (verified?.status === 'BCP_READBACK_VERIFIED') return verified

    let result = receipt('BCP_CONFIGURATION_PENDING')
    if (process.env.GPIR_CONTENTFUL_BCP_WRITES_AUTHORIZED === 'true' &&
        process.env.CONTENTFUL_MANAGEMENT_TOKEN && process.env.CONTENTFUL_SPACE_ID &&
        process.env.CONTENTFUL_ENVIRONMENT) {
      try {
        const committed = await req.payload.findByID({
          collection: 'research-publications', id: doc.id, req, draft: false,
          overrideAccess: true, depth: 1,
        })
        const lineage = committed.sourceLineage as typeof doc.sourceLineage
        if (!nativeReady(committed) || committed.gpirPublicationId !== publicationId ||
            lineage?.m44Editorial?.sourceFingerprint !== fingerprint)
          throw new Error('Committed publication fingerprint mismatch')

        const records = nativeBackupRecords([committed], [committed])
        const contents = stableJson(records)
        const snapshot = sha(contents)
        const deadline = AbortSignal.timeout(20000)
        const boundedFetch: typeof fetch = (url, options) => fetch(url, {
          ...options, signal: AbortSignal.any([deadline, ...(options?.signal ? [options.signal] : [])]),
        })
        const recovered = await sync(records, snapshot, process.env, boundedFetch, {
          existingModelOnly: true,
          sleep: async ms => { await setTimeout(ms, undefined, { signal: deadline }) },
        })
        if (stableJson(recovered) !== contents) throw new Error('Contentful readback mismatch')
        result = receipt('BCP_READBACK_VERIFIED', snapshot)
      } catch (error) {
        result = receipt(classify(error))
      }
    }
    const artifactId = 'm44-bcp:' + key +
      (result.status === 'BCP_READBACK_VERIFIED' ? '' : ':' + randomUUID())
    await req.payload.create({
      collection: 'release-events', req, overrideAccess: true,
      data: {
        artifactId, mode: 'ARCHIVE', recordCount: 1,
        artifactSha256: sha(stableJson({ artifactId, ...result })),
        signingKeyId: 'm44-contentful-bcp', actorId: String(req.user?.id || ''),
        summary: result,
      },
    })
    return result
  } catch {
    // Keep the primary receipt intact when backup status could not be stored.
    return receipt('BCP_AUDIT_WRITE_UNCONFIRMED')
  }
}
