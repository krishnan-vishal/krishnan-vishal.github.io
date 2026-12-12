import type { Endpoint } from 'payload'
import { timingSafeEqual, randomUUID } from 'node:crypto'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { signArtifact } from './signing'

const ID = /^VK-GPIR-P-[0-9]{12}-[0-9]$/
const SHA = /^[a-f0-9]{64}$/
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const equal = (a: string, b: string) => {
  const left = Buffer.from(a), right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'private, no-store' } })

export function validSecondaryPackage(p: any) {
  return p && ID.test(p.publicationId || '') && SHA.test(p.fingerprint || '') &&
    UUID.test(p.supabaseRecordId || '') && typeof p.updatedAt === 'string' &&
    Number.isFinite(Date.parse(p.updatedAt)) && Date.parse(p.updatedAt) <= Date.now() + 60000 && p.record?.fields?.gpirPublicationId === p.publicationId &&
    p.record.fields.supabaseRecordId === p.supabaseRecordId &&
    p.record.fields.validationStatus === 'PASS' && p.record.fields.publicationStatus === 'CURRENT' &&
    ['PUBLIC', 'AUTHENTICATED', 'ENTITLED'].includes(p.record.presentation?.accessClass) &&
    typeof p.record.fields.canonicalUrlCandidate === 'string' &&
    /^\/(?!\/)[^?#]*$/.test(p.record.fields.canonicalUrlCandidate)
}

type ReplicaRow = { id: string; source_hash: string | null; source_payload: string | null }
type ReplicaDB = {
  prepare(query: string): {
    bind(...values: (string | number | null)[]): {
      all<T>(): Promise<{ results: T[]; success: boolean }>
      run(): Promise<{ success: boolean; meta: { changes: number } }>
    }
  }
}
async function replicaDB(): Promise<ReplicaDB> {
  const { env } = await getCloudflareContext({ async: true })
  const db = (env as typeof env & { GPIR_PAYLOAD_BCP?: ReplicaDB }).GPIR_PAYLOAD_BCP
  if (!db) throw new Error('BCP_PERSISTENCE_UNAVAILABLE')
  return db
}
async function readReplica(db: ReplicaDB, key: string) {
  const r = await db.prepare('SELECT id, source_hash, source_payload FROM editorial_metadata WHERE source_record_key = ? LIMIT 2').bind(key).all<ReplicaRow>()
  if (!r.success || !Array.isArray(r.results)) throw new Error('BCP_PERSISTENCE_FAILED')
  return r.results
}
function decodeReplica(row: ReplicaRow) {
  if (typeof row.source_payload !== 'string' || !SHA.test(row.source_hash || '')) throw new Error('BCP_INTEGRITY_ERROR')
  const p = JSON.parse(row.source_payload)
  if (!validSecondaryPackage(p)) throw new Error('BCP_INTEGRITY_ERROR')
  return p
}

// Only the authenticated primary release service may submit signed current
// reader packages. Store them by stable identity; do not import draft history.
export const secondaryRelayEndpoint: Endpoint = {
  path: '/bcp/relay', method: 'post',
  handler: async req => {
    const secret = process.env.GPIR_BCP_RELAY_SECRET || ''
    if (secret.length < 32) return reply({ error: 'BCP_NOT_CONFIGURED' }, 503)
    const token = req.headers.get('authorization') || ''
    if (!equal(token, 'Bearer ' + secret)) return reply({ error: 'BCP_AUTH_REQUIRED' }, 401)
    let input: any
    try { input = await req.json!() } catch { return reply({ error: 'INVALID_JSON' }, 400) }
    const p = input?.publication
    if (!validSecondaryPackage(p)) return reply({ error: 'BCP_INVALID_PACKAGE' }, 400)
    const integrity = signArtifact(p, secret)
    if (!SHA.test(input?.integrity?.signature || '') || !equal(input.integrity.signature, integrity.signature) ||
        input.integrity.sha256 !== integrity.sha256) return reply({ error: 'BCP_SIGNATURE_INVALID' }, 403)
    const key = 'bcp:current:' + p.publicationId
    let stage = 'BCP_PERSISTENCE_UNAVAILABLE'
    try {
      const db = await replicaDB()
      stage = 'BCP_PERSISTENCE_LOOKUP_FAILED'
      const current = await readReplica(db, key)
      if (current.length > 1) return reply({ error: 'BCP_IDENTITY_CONFLICT' }, 409)
      const existing = current[0]
      stage = 'BCP_INTEGRITY_ERROR'
      const prior = existing ? decodeReplica(existing) : null
      if (existing && signArtifact(prior, secret).sha256 !== existing.source_hash)
        return reply({ error: 'BCP_INTEGRITY_ERROR' }, 409)
      if (existing && (prior.supabaseRecordId !== p.supabaseRecordId ||
          prior.record.fields.canonicalUrlCandidate !== p.record.fields.canonicalUrlCandidate ||
          prior.record.presentation.accessClass !== p.record.presentation.accessClass))
        return reply({ error: 'BCP_IDENTITY_CONFLICT' }, 409)
      if (existing && Date.parse(prior.updatedAt) > Date.parse(p.updatedAt)) return reply({ error: 'BCP_STALE_SOURCE' }, 409)
      if (existing && Date.parse(prior.updatedAt) === Date.parse(p.updatedAt) && existing.source_hash !== integrity.sha256)
        return reply({ error: 'BCP_VERSION_CONFLICT' }, 409)
      // Read and write the exact same Payload-generated collection table,
      // with an atomic compare-and-swap and no ORM draft/version ambiguity.
      stage = 'BCP_PERSISTENCE_WRITE_FAILED'
      if (!existing) {
        const result = await db.prepare(
          'INSERT INTO editorial_metadata (id, source_record_key, source_payload, source_hash, source_validation_summary, migration_status) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(source_record_key) DO NOTHING'
        ).bind(randomUUID(), key, JSON.stringify(p), integrity.sha256,
          'Signed current primary publication package.', 'RECONCILED').run()
        if (!result.success || result.meta.changes !== 1) return reply({ error: 'BCP_CONCURRENT_RETRY' }, 409)
      } else if (existing.source_hash !== integrity.sha256) {
        if (!SHA.test(existing.source_hash || '')) return reply({ error: 'BCP_INTEGRITY_ERROR' }, 409)
        const result = await db.prepare(
          "UPDATE editorial_metadata SET source_payload = ?, source_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND source_record_key = ? AND source_hash = ?"
        ).bind(JSON.stringify(p), integrity.sha256, existing.id, key, existing.source_hash).run()
        if (!result.success || result.meta.changes !== 1) return reply({ error: 'BCP_CONCURRENT_RETRY' }, 409)
      }
      stage = 'BCP_PERSISTENCE_READBACK_FAILED'
      const readback = await readReplica(db, key)
      if (readback.length !== 1 || signArtifact(decodeReplica(readback[0]), secret).sha256 !== integrity.sha256 ||
          readback[0].source_hash !== integrity.sha256) return reply({ error: 'BCP_READBACK_MISMATCH' }, 503)
      return reply({ status: 'BCP_SECONDARY_VERIFIED', publicationId: p.publicationId,
        fingerprint: p.fingerprint, digest: integrity.sha256 })
    } catch { return reply({ error: stage }, stage === 'BCP_INTEGRITY_ERROR' ? 409 : 503) }
  },
}

 // Server-to-server read only. The existing protected reader gateway must
 // authenticate the reader and resolve entitlement before requesting a copy.
export const secondaryReadEndpoint: Endpoint = {
  path: '/bcp/read', method: 'post',
  handler: async req => {
    const secret = process.env.GPIR_BCP_READ_SECRET || ''
    const relaySecret = process.env.GPIR_BCP_RELAY_SECRET || ''
    if (secret.length < 32 || relaySecret.length < 32 || secret === relaySecret)
      return reply({ error: 'BCP_NOT_CONFIGURED' }, 503)
    if (!equal(req.headers.get('authorization') || '', 'Bearer ' + secret))
      return reply({ error: 'BCP_AUTH_REQUIRED' }, 401)
    let input: any
    try { input = await req.json!() } catch { return reply({ error: 'INVALID_JSON' }, 400) }
    if (!ID.test(input?.publicationId || '') || !UUID.test(input?.supabaseRecordId || ''))
      return reply({ error: 'BCP_INVALID_IDENTITY' }, 400)
    try {
      const found = await readReplica(await replicaDB(), 'bcp:current:' + input.publicationId)
      if (found.length !== 1) return reply({ error: 'BCP_RECORD_UNAVAILABLE' }, 404)
      const doc = found[0]
      const p = decodeReplica(doc)
      if (p.publicationId !== input.publicationId || p.supabaseRecordId !== input.supabaseRecordId ||
          signArtifact(p, relaySecret).sha256 !== doc.source_hash)
        return reply({ error: 'BCP_INTEGRITY_ERROR' }, 409)
      return reply({ publication: p, integrity: signArtifact(p, secret) })
    } catch { return reply({ error: 'BCP_READ_FAILED' }, 503) }
  },
}
