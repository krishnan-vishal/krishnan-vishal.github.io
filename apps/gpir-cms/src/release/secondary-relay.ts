import type { Endpoint } from 'payload'
import { timingSafeEqual } from 'node:crypto'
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
    const find = () => req.payload.find({ collection: 'editorial-metadata', where: { sourceRecordKey: { equals: key } }, limit: 2, depth: 0, req, overrideAccess: true })
    try {
      const current = await find()
      if (current.docs.length > 1) return reply({ error: 'BCP_IDENTITY_CONFLICT' }, 409)
      const existing = current.docs[0]
      const prior: any = existing?.sourcePayload
      if (existing && (prior?.supabaseRecordId !== p.supabaseRecordId ||
          prior?.record?.fields?.canonicalUrlCandidate !== p.record.fields.canonicalUrlCandidate ||
          prior?.record?.presentation?.accessClass !== p.record.presentation.accessClass))
        return reply({ error: 'BCP_IDENTITY_CONFLICT' }, 409)
      if (existing && Date.parse(prior?.updatedAt) > Date.parse(p.updatedAt)) return reply({ error: 'BCP_STALE_SOURCE' }, 409)
      if (existing && Date.parse(prior?.updatedAt) === Date.parse(p.updatedAt) && existing.sourceHash !== integrity.sha256)
        return reply({ error: 'BCP_VERSION_CONFLICT' }, 409)
      const data = { sourceRecordKey: key, sourcePayload: p, sourceHash: integrity.sha256,
        sourceValidationSummary: 'Signed current primary publication package.', migrationStatus: 'RECONCILED' }
      if (!existing) await req.payload.create({ collection: 'editorial-metadata', req, overrideAccess: true, data })
      else if (existing.sourceHash !== integrity.sha256)
        await req.payload.update({ collection: 'editorial-metadata', id: existing.id, req, overrideAccess: true, data })
      const readback = await find()
      if (readback.docs.length !== 1 || signArtifact(readback.docs[0].sourcePayload, secret).sha256 !== integrity.sha256 ||
          readback.docs[0].sourceHash !== integrity.sha256) return reply({ error: 'BCP_READBACK_MISMATCH' }, 503)
      return reply({ status: 'BCP_SECONDARY_VERIFIED', publicationId: p.publicationId,
        fingerprint: p.fingerprint, digest: integrity.sha256 })
    } catch { return reply({ error: 'BCP_PERSISTENCE_FAILED' }, 503) }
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
      const found = await req.payload.find({ collection: 'editorial-metadata',
        where: { sourceRecordKey: { equals: 'bcp:current:' + input.publicationId } },
        limit: 2, depth: 0, req, overrideAccess: true })
      if (found.docs.length !== 1) return reply({ error: 'BCP_RECORD_UNAVAILABLE' }, 404)
      const doc = found.docs[0]
      const p: any = doc.sourcePayload
      if (!validSecondaryPackage(p) || p.publicationId !== input.publicationId ||
          p.supabaseRecordId !== input.supabaseRecordId ||
          signArtifact(p, relaySecret).sha256 !== doc.sourceHash)
        return reply({ error: 'BCP_INTEGRITY_ERROR' }, 409)
      return reply({ publication: p, integrity: signArtifact(p, secret) })
    } catch { return reply({ error: 'BCP_READ_FAILED' }, 503) }
  },
}
