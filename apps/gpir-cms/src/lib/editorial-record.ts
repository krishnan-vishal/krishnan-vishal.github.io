import { researchTypes } from '../release/editorial-source'
import { APIError } from 'payload'
import { expertError, expertPrefix } from './domain-expert.mjs'
import { roleOf } from './access'
import { sha256 } from '../migration/contentful'
import { stableJson } from '../release/release'

// Existing metadata JSON is versioned by Payload; no production schema changes.
// A published mirror is imported only from the actual Contentful Delivery API.
export function guardEditorialRecord({ data, originalDoc, req, operation }: any) {
  const next = { ...originalDoc, ...data }
  const oldKey = String(originalDoc?.sourceRecordKey || '')
  const newKey = String(next.sourceRecordKey || '')
  if ([oldKey,newKey].some(key=>key.startsWith('gpir-expert-master:')||key.startsWith('bcp:expert-master:')))
    throw new APIError('Expert master publication is managed by the signed release service.',403)
  if ([oldKey,newKey].some(key=>key.startsWith('gpir-vacancy:')||key.startsWith('bcp:vacancy:')))
    throw new APIError('Current vacancy catalogue is managed exclusively by Core and the signed release service.',403)
  if (oldKey.startsWith(expertPrefix) || newKey.startsWith(expertPrefix)) {
    // Payload may supply an empty originalDoc on create. Only persisted edits
    // are subject to key immutability; every creation still starts in REVIEW.
    const creating = operation === 'create' || (operation !== 'update' && !originalDoc?.id && !oldKey)
    if (!creating && oldKey !== newKey) throw new APIError('Expert identity is immutable.', 409)
    if (creating && next.sourcePayload?.state !== 'REVIEW') throw new APIError('New experts require editorial review.', 409)
    if (originalDoc?.sourcePayload?.state === 'PUBLIC' && roleOf(req.user) !== 'admin')
      throw new APIError('Only an admin can amend a published expert.', 403)
    if (originalDoc?.sourcePayload?.state === 'PUBLIC' && next.sourcePayload?.state === 'REVIEW')
      throw new APIError('Archive the public edition before returning to review.', 409)
    const error = expertError(newKey, next.sourcePayload, roleOf(req.user))
    if (error) throw new APIError(error, 409)
    return { ...data, sourceHash: sha256(stableJson(next.sourcePayload)) }
  }
  if (String(originalDoc?.sourceRecordKey || '').startsWith('m41:editorial:') && next.sourceRecordKey !== originalDoc.sourceRecordKey) throw new APIError('Editorial source key is immutable.', 409)
  if (!String(next.sourceRecordKey || '').startsWith('m41:editorial:')) return data
  const value = next.sourcePayload
  if (value?.kind !== 'editorial-entry' || !value.entryId || next.sourceRecordKey !== `m41:editorial:${value.entryId}` ||
      !value.fields || typeof value.fields !== 'object') throw new APIError('Invalid editorial identity.', 409)
  if (originalDoc?.sourcePayload?.entryId && originalDoc.sourcePayload.entryId !== value.entryId) throw new APIError('Editorial identity is immutable.', 409)
  for (const field of ['supabaseRecordId', 'gpirPublicationId', 'editionLineageId']) {
    const old = originalDoc?.sourcePayload?.fields?.[field]
    if (old && value.fields[field] !== old) throw new APIError('Editorial governed identity cannot be replaced.', 409)
  }
  if (originalDoc && researchTypes.has(originalDoc.sourcePayload?.fields?.publicationType) && req.user) throw new APIError('Research must be edited in Research Publications; this migrated edition is preserved read-only.', 409)
  if (originalDoc) value.sourceVersion = Number(originalDoc.sourcePayload?.sourceVersion || 1) + 1
  const trustedImport = req.context?.m41VerifiedDeliveryImport === true && !req.user
  if (value.published === true && !trustedImport) {
    if (!['admin', 'reviewer'].includes(roleOf(req.user) || '') || value.fields.validationStatus !== 'PASS') throw new APIError('Publishing requires a reviewer and existing PASS evidence.', 403)
    const oldId = originalDoc?.sourcePayload?.fields?.supabaseRecordId
    const oldGpir = originalDoc?.sourcePayload?.fields?.gpirPublicationId
    if ((oldId && oldId !== value.fields.supabaseRecordId) || (oldGpir && oldGpir !== value.fields.gpirPublicationId)) throw new APIError('Editorial governed identity cannot be replaced.', 409)
  }
  return { ...data, sourceHash: sha256(stableJson(value)) }
}


