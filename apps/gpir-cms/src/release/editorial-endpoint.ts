import type { Endpoint } from 'payload'
import { createHash } from 'node:crypto'
import { stableJson, legacyRecord } from './release'
import { allNative, nativeReady, nativeBackupRecords, referenceBackupRecords, resolvedEditorialRecords } from './editorial-source'
import { roleOf } from '../lib/access'
import { releaseVacancyCatalogue } from './vacancy-release'
import { contentfulToLexical } from '../lib/richText'

export const editorialEndpoint: Endpoint = {
  path: '/release/editorial-entries', method: 'post',
  handler: async req => {
    if (!['admin', 'release-service'].includes(roleOf(req.user) || '')) return Response.json({ error: 'SERVICE_ROLE_REQUIRED' }, { status: 403 })
    let input: any
    try { input = await req.json!() } catch { return Response.json({ error: 'INVALID_JSON' }, { status: 400 }) }
    const action = input.action || 'published'
    if(action==='vacancy-prepare'||action==='vacancy-activate')return releaseVacancyCatalogue(input)

    if (action === 'hydrate-existing-research-chapters') {
      // Fixed owner-authorized recovery scope. This action cannot approve or publish.
      if (typeof input.apply !== 'boolean') return Response.json({ error: 'INVALID_MODE' }, { status: 400 })
      const ids = ["VK-GPIR-P-000000000005-9","VK-GPIR-P-000000000006-7","VK-GPIR-P-000000000007-5","VK-GPIR-P-000000000010-9","VK-GPIR-P-000000000012-5","VK-GPIR-P-000000000013-3","VK-GPIR-P-000000000014-1","VK-GPIR-P-000000000015-8","VK-GPIR-P-000000000016-6","VK-GPIR-P-000000000017-4","VK-GPIR-P-000000000018-2","VK-GPIR-P-000000000019-0","VK-GPIR-P-000000000020-8","VK-GPIR-P-000000000021-6","VK-GPIR-P-000000000022-4","VK-GPIR-P-000000000023-2"]
      const client = req.payload
      const plan: any[] = []
      for (const id of ids) {
        const found = await client.find({ collection: 'research-publications', where: { gpirPublicationId: { equals: id } }, limit: 2, depth: 0, draft: true, req, overrideAccess: true })
        if (found.totalDocs !== 1) return Response.json({ error: 'CHAPTER_IDENTITY_UNRESOLVED', id }, { status: 409 })
        const doc: any = found.docs[0]
        if (doc.publicationType !== 'Research Chapter' || doc._status !== 'draft' || doc.validationStatus !== 'WARN' || doc.migrationStatus !== 'MIGRATION_BLOCKED' || doc.accessClass !== 'ENTITLED' || !doc.contentfulEntryId)
          return Response.json({ error: 'CHAPTER_STATE_CHANGED', id }, { status: 409 })
        const mirrors = await client.find({ collection: 'editorial-metadata', where: { sourceRecordKey: { equals: 'm41:editorial:' + doc.contentfulEntryId } }, limit: 2, depth: 0, req, overrideAccess: true })
        const mirror: any = mirrors.docs[0]
        const value = mirror?.sourcePayload
        const source = doc.contentfulSourceBody
        if (mirrors.totalDocs !== 1 || createHash('sha256').update(stableJson(value)).digest('hex') !== mirror.sourceHash ||
            value?.kind !== 'editorial-entry' || value.fields?.gpirPublicationId !== id ||
            value.fields?.supabaseRecordId !== doc.supabaseRecordId || value.fields?.canonicalUrlCandidate !== doc.canonicalUrlCandidate ||
            !source || stableJson(source) !== stableJson(value.fields?.editorialBody))
          return Response.json({ error: 'SOURCE_IDENTITY_OR_HASH_MISMATCH', id }, { status: 409 })
        // Only the verified paragraph/text source subset is accepted. No silent loss of tables or embedded records.
        if (source.nodeType !== 'document' || !Array.isArray(source.content) || !source.content.length ||
            source.content.some((p: any) => p.nodeType !== 'paragraph' || !Array.isArray(p.content) ||
              p.content.some((t: any) => t.nodeType !== 'text' || typeof t.value !== 'string' ||
                (t.marks || []).some((m: any) => !['bold', 'italic'].includes(m.type)))))
          return Response.json({ error: 'UNSUPPORTED_SOURCE_STRUCTURE', id }, { status: 409 })
        const body = contentfulToLexical(source)
        const textValues = (root: any): string[] => root?.type === 'text' ? [root.text] : (root?.children || []).flatMap(textValues)
        const original = source.content.flatMap((p: any) => p.content.map((t: any) => t.value))
        if (stableJson(textValues(body.root)) !== stableJson(original))
          return Response.json({ error: 'CONVERSION_TEXT_MISMATCH', id }, { status: 409 })
        const already = stableJson(doc.editorialBody) === stableJson(body)
        const placeholder = textValues(doc.editorialBody?.root).join('') === 'Migration draft awaiting source editorial hydration.'
        if (!already && !placeholder) return Response.json({ error: 'EXISTING_EDITORIAL_WORK_PRESERVED', id }, { status: 409 })
        plan.push({ id, doc, body, already, sourceHash: mirror.sourceHash, blocks: source.content.length })
      }
      const receipts: any[] = []
      for (const item of plan) {
        if (input.apply && !item.already) {
          // Use the native Payload update API, including collection hooks and version history.
          const current: any = await client.findByID({ collection: 'research-publications', id: item.doc.id, draft: true, depth: 0, req, overrideAccess: true })
          if (current.updatedAt !== item.doc.updatedAt || current._status !== 'draft') return Response.json({ error: 'CONCURRENT_EDITORIAL_CHANGE', id: item.id, receipts }, { status: 409 })
          const saved: any = await client.update({ collection: 'research-publications', id: item.doc.id, draft: true, req, overrideAccess: true, data: { editorialBody: item.body, _status: 'draft' } })
          const verified: any = await client.findByID({ collection: 'research-publications', id: saved.id, draft: true, depth: 0, req, overrideAccess: true })
          if (stableJson(verified.editorialBody) !== stableJson(item.body) || verified.gpirPublicationId !== item.id ||
              verified.validationStatus !== 'WARN' || verified.migrationStatus !== 'MIGRATION_BLOCKED' ||
              verified._status !== 'draft' || verified.accessClass !== 'ENTITLED') throw Error('CHAPTER_HYDRATION_READBACK_FAILED')
        }
        receipts.push({ publicationId: item.id, blocks: item.blocks, sourceHash: item.sourceHash, status: item.already ? 'ALREADY_HYDRATED' : input.apply ? 'HYDRATED_DRAFT' : 'READY' })
      }
      return Response.json({ status: input.apply ? 'CHAPTER_DRAFT_HYDRATION_VERIFIED' : 'CHAPTER_DRAFT_PREFLIGHT_VERIFIED', receipts }, { headers: { 'cache-control': 'no-store' } })
    }
    if (action === 'classify-money-movement-markets') {
      if (typeof input.apply !== 'boolean') return Response.json({ error: 'INVALID_MODE' }, { status: 400 })
      const groups = {
        'Global B2B Payments (SME & Trade)': ['trade-payments', 'education-payments'],
        'Global B2C & C2B Payments': ['marketplace-ecommerce', 'gig-economy-creator-payments', 'healthcare-payments'],
        'Bill Payments': ['bill-payments'],
        'High-Risk Payments': ['gaming-payments', 'betting-payments', 'adult-content-payments'],
        'Regional Structure': ['government-payments', 'travel-payments'],
      }
      const inventory: any[] = []
      for (let page = 1; ; page++) {
        const result = await req.payload.find({ collection: 'chapters', page, limit: 100, depth: 0, req, overrideAccess: true, sort: 'id' })
        inventory.push(...result.docs)
        if (!result.hasNextPage) break
        if (page >= 1000) return Response.json({ error: 'CHAPTER_INVENTORY_INCOMPLETE' }, { status: 409 })
      }
      const canonicalPath = (value: unknown) => {
        if (typeof value !== 'string') return ''
        try {
          const url = new URL(value, 'https://fintechoisis.com')
          if (url.origin !== 'https://fintechoisis.com') return ''
          return url.pathname.replace(/\/$/, '')
        } catch { return '' }
      }
      const snapshot = 'f2540980b555942c5807d56bc8370ee2ce48d13dd689bd91a29ca011e84fcfea'
      const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
      const lookup = async (key: string) => {
        const result = await req.payload.find({ collection: 'editorial-metadata', where: { sourceRecordKey: { equals: key } }, limit: 2, depth: 0, req, overrideAccess: true })
        const record = result.docs[0]
        if (result.docs.length !== 1 || hash(stableJson(record.sourcePayload)) !== record.sourceHash) throw Error('MANAGED_RECORD_INTEGRITY_FAILED')
        return record.sourcePayload as any
      }
      const manifest = await lookup('m41:manifest:' + snapshot)
      const { snapshot: manifestId, ...manifestBody } = manifest
      if (manifestId !== snapshot || manifest.schema !== 'gpir-managed-site/v1' || hash(stableJson(manifestBody)) !== snapshot)
        return Response.json({ error: 'MANAGED_SNAPSHOT_INTEGRITY_FAILED' }, { status: 409 })
      const managed: any[] = []
      const plan: any[] = [], missing: string[] = []
      for (const [category, slugs] of Object.entries(groups)) for (const slug of slugs) {
        const expectedPath = '/pages/chapters/' + slug + '.html'
        const candidates = inventory.filter(doc => doc.slug === slug || doc.canonicalId === slug || canonicalPath(doc.canonicalUrl) === expectedPath)
        if (candidates.length > 1) return Response.json({ error: 'AMBIGUOUS_CHAPTER', slug }, { status: 409 })
        const doc = candidates[0]
        if (doc && doc.canonicalUrl && canonicalPath(doc.canonicalUrl) !== expectedPath) return Response.json({ error: 'CHAPTER_CANONICAL_URL_MISMATCH', slug }, { status: 409 })
        if (!doc) {
          const files = manifest.files.filter((file: any) => file.path === expectedPath.slice(1))
          if (files.length === 1 && /^[a-f0-9]{64}$/.test(files[0].sha256)) {
            const file = files[0]
            const blob = await lookup('m41:blob:' + file.sha256)
            if (blob.kind !== 'site-bytes' || blob.encoding !== 'base64' || typeof blob.body !== 'string')
              return Response.json({ error: 'MANAGED_CHAPTER_BLOB_INVALID', slug }, { status: 409 })
            const bytes = Buffer.from(blob.body, 'base64')
            if (hash(bytes) !== file.sha256 || bytes.length !== file.bytes)
              return Response.json({ error: 'MANAGED_CHAPTER_HASH_MISMATCH', slug }, { status: 409 })
            if (slug !== 'adult-content-payments') {
              const reference = { slug, category, canonicalUrl: 'https://fintechoisis.com' + expectedPath, sha256: file.sha256 }
              managed.push(reference)
              plan.push({ slug, category, reference, sourceModel: { managedSnapshot: snapshot, managedPath: file.path, managedSha256: file.sha256, moneyMovementMarkets: { category, homepageResearchDesk: false } } })
              continue
            }
          }
          missing.push(slug); continue
        }
        const previous = doc.sourceModel
        if (previous != null && (typeof previous !== 'object' || Array.isArray(previous))) return Response.json({ error: 'INVALID_METADATA', slug }, { status: 409 })
        plan.push({ id: doc.id, slug, category, sourceModel: { ...(previous || {}), moneyMovementMarkets: { category, homepageResearchDesk: false } } })
      }
      const matched = plan.map(({ slug, category }) => ({ slug, category }))
      if (missing.some(slug => slug !== 'adult-content-payments') || plan.length < 10) return Response.json({ matched, missing, managed, error: 'UNRESOLVED_EXISTING_CHAPTERS' }, { status: 409 })
      if (!input.apply) return Response.json({ matched, missing, managed, status: 'PAYLOAD_CLASSIFICATION_DRY_RUN_VERIFIED' })
      // Only fixed server-owned slugs and metadata are writable by this action.
      for (const item of plan) {
        if (item.reference) {
          const existing = await req.payload.find({ collection: 'chapters', where: { or: [{ slug: { equals: item.slug } }, { canonicalId: { equals: item.slug } }, { canonicalUrl: { equals: item.reference.canonicalUrl } }] }, limit: 2, depth: 0, req, overrideAccess: true })
          if (existing.totalDocs !== 0) return Response.json({ error: 'CHAPTER_INVENTORY_CHANGED', slug: item.slug }, { status: 409 })
          const created = await req.payload.create({ collection: 'chapters', data: { canonicalId: item.slug, slug: item.slug, title: item.slug.split('-').map((part: string) => part.charAt(0).toUpperCase() + part.slice(1)).join(' '), canonicalUrl: item.reference.canonicalUrl, publicationState: 'DRAFT', sourceModel: item.sourceModel }, req, overrideAccess: true })
          item.id = created.id
        } else {
          await req.payload.update({ collection: 'chapters', id: item.id, data: { sourceModel: item.sourceModel }, req, overrideAccess: true })
        }
        const verified = await req.payload.findByID({ collection: 'chapters', id: item.id, depth: 0, req, overrideAccess: false })
        const actual = verified.sourceModel as any
        if (actual?.moneyMovementMarkets?.category !== item.category || actual.moneyMovementMarkets.homepageResearchDesk !== false) throw new Error('Chapter read-back failed')
      }
      return Response.json({ matched, missing, managed, status: 'PAYLOAD_CLASSIFICATION_VERIFIED' })
    }
    if (!['published', 'publication', 'export', 'identity-inventory', 'entry', 'search', 'create', 'update'].includes(action)) return Response.json({ error: 'INVALID_ACTION' }, { status: 400 })
    const client: any = req.payload
    // The authenticated, entitled single-publication reader must not enumerate
    // the full native/legacy estate on every page and media request.
    // Fall through to the established legacy resolution for non-native records.
    if (action === 'publication') {
      if (typeof input.publicationId !== 'string' ||
          typeof input.supabaseRecordId !== 'string')
        return Response.json({ error: 'INVALID_IDENTITY' }, { status: 400 })
      const native = await client.find({
        collection: 'research-publications',
        where: { gpirPublicationId: { equals: input.publicationId } },
        limit: 2, page: 1, depth: 1, req, overrideAccess: true,
      })
      if (native.totalDocs > 1 || native.docs.length > 1)
        return Response.json({ error: 'DUPLICATE_PUBLICATION' }, { status: 409 })
      if (native.docs.length === 1) {
        const doc = native.docs[0]
        if (doc.supabaseRecordId !== input.supabaseRecordId)
          return Response.json({ error: 'CONTENT_IDENTITY_MISMATCH' }, { status: 409 })
        if (nativeReady(doc)) {
          const record = legacyRecord(doc)
          return Response.json({
            items: [{ sys: { id: record.entryId }, fields: record.fields,
              presentation: record.presentation }],
            includes: { Asset: [] },
          }, { headers: { 'cache-control': 'private, no-store' } })
        }
      }
    }
    const namespace = { sourceRecordKey: { contains: 'm41:editorial:' } }
    // Payload JSON fields are not portable nested-query targets in SQL adapters.
    // Query the indexed namespace and filter the small paginated estate in memory.
    const docs: any[] = []
    let page = 1
    for (;;) {
      const result = await client.find({ collection: 'editorial-metadata', where: namespace, limit: 100, page, depth: 0, req, overrideAccess: false, sort: 'sourceRecordKey' })
      docs.push(...result.docs)
      if (!result.hasNextPage) break
      if (++page > 100) return Response.json({ error: 'EDITORIAL_LIMIT_EXCEEDED' }, { status: 503 })
    }
    const values = docs.filter(doc => doc.sourcePayload?.kind === 'editorial-entry')
    if (action === 'identity-inventory') {
      // The governed Drive import needs only duplicate identities. Never run the
      // heavyweight full backup/export or enumerate reference/asset records.
      const records: { sourceHash: string | null; publicationTitle: string | null; canonicalUrlCandidate: string | null }[] = []
      const add = (doc: any) => {
        if (!doc || typeof doc !== 'object') return
        const sourceHash = typeof doc.sourceHash === 'string' ? doc.sourceHash : null
        const publicationTitle = typeof doc.publicationTitle === 'string' ? doc.publicationTitle : null
        const canonicalUrlCandidate = typeof doc.canonicalUrlCandidate === 'string' ? doc.canonicalUrlCandidate : null
        if (sourceHash || publicationTitle || canonicalUrlCandidate) records.push({ sourceHash, publicationTitle, canonicalUrlCandidate })
      }
      for (const doc of values) add(doc.sourcePayload?.fields)
      // Include both published and latest native versions to preserve the
      // existing conservative duplicate protection on drafts and published work.
      for (const draft of [false, true]) {
        for (let page = 1; page <= 100; page++) {
          const result = await client.find({
            collection: 'research-publications', page, limit: 100, depth: 0, draft,
            req, overrideAccess: true, sort: 'id',
          })
          for (const doc of result.docs) add(doc)
          if (!result.hasNextPage) break
          if (page === 100) return Response.json({ error: 'IDENTITY_INVENTORY_INCOMPLETE' }, { status: 503 })
        }
      }
      return Response.json({ records }, { headers: { 'cache-control': 'no-store' } })
    }
    if (['published', 'publication', 'export'].includes(action)) {
      const native = await allNative(client, req)
      const adoption: any = await client.find({ collection: 'editorial-metadata', where: { sourceRecordKey: { contains: 'm41:adopted:' } }, limit: 10000, depth: 0, req, overrideAccess: false })
      if (adoption.hasNextPage) throw new Error('Native adoption inventory incomplete.')
      if (action === 'export') return Response.json({ records: [...values, ...adoption.docs].map(doc => ({ sourceRecordKey: doc.sourceRecordKey, sourceHash: doc.sourceHash, sourcePayload: doc.sourcePayload })).concat(nativeBackupRecords(await allNative(client, req, true), native), await referenceBackupRecords(client, req)) })
      const items = resolvedEditorialRecords(values, native, new Set(adoption.docs.map((doc: any) => doc.sourcePayload.entryId)))
      if (action === 'published') return Response.json({ items })
      if (typeof input.publicationId !== 'string' || typeof input.supabaseRecordId !== 'string') return Response.json({ error: 'INVALID_IDENTITY' }, { status: 400 })
      const matched = items.filter(item => item.fields.gpirPublicationId === input.publicationId)
      if (matched.some(item => item.fields.supabaseRecordId !== input.supabaseRecordId)) return Response.json({ error: 'CONTENT_IDENTITY_MISMATCH' }, { status: 409 })
      const assets = matched.flatMap(item => item.includes?.Asset || [])
      return Response.json({ items: matched.map(item => ({ sys: { id: item.entryId }, fields: item.fields })), includes: { Asset: assets } })
    }
    const own = values.find(doc => doc.sourcePayload.entryId === input.id)
    const legacy = (doc: any) => doc ? { sys: { id: doc.sourcePayload.entryId, version: doc.sourcePayload.sourceVersion || 1,
      ...(doc.sourcePayload.published ? { publishedVersion: doc.sourcePayload.sourceVersion || 1 } : {}),
      ...(doc.sourcePayload.archived ? { archivedVersion: doc.sourcePayload.sourceVersion || 1 } : {}) },
      fields: Object.fromEntries(Object.entries(doc.sourcePayload.fields).map(([key, value]) => [key, { 'en-US': value }])) } : null
    if (action === 'entry') return Response.json({ entry: legacy(own) })
    if (action === 'search') {
      if (!['supabaseRecordId', 'legacySourceUrl'].includes(input.field)) return Response.json({ error: 'INVALID_FIELD' }, { status: 400 })
      return Response.json({ items: values.filter(doc => doc.sourcePayload.fields[input.field] === input.value).map(legacy) })
    }
    // This machine route can only create/refresh untouched DRAFTS. A machine
    // cannot set PASS, a governed publication ID, or any published version.
    if (!/^gpir-t3-[a-f0-9-]{36}$/i.test(input.id || '')) return Response.json({ error: 'INVALID_DRAFT_ID' }, { status: 400 })
    const allowed = new Set(['supabaseRecordId', 'legacySourceUrl', 'publicationTitle', 'publicationDate', 'sourceValidationSummary', 'region', 'countryMarket'])
    const fields = Object.fromEntries(Object.entries(input.fields || {}).map(([key, value]: [string, any]) => [key, value?.['en-US']]))
    if (!Object.keys(fields).length || Object.keys(fields).some(key => !allowed.has(key)) || input.id !== `gpir-t3-${fields.supabaseRecordId}`) return Response.json({ error: 'UNSAFE_DRAFT_FIELDS' }, { status: 400 })
    if (own && (action === 'create' || own.sourcePayload.published || own.sourcePayload.archived || own.sourcePayload.sourceVersion !== 1)) return Response.json({ entry: { conflict: true } })
    const data = { sourceRecordKey: `m41:editorial:${input.id}`, sourceValidationSummary: String(fields.sourceValidationSummary || 'Draft pending editorial review.'),
      sourcePayload: { kind: 'editorial-entry', entryId: input.id, contentType: 'gpirPublication', fields, published: false, sourceVersion: own ? 2 : 1 } }
    // Explicit override is restricted to these bounded draft fields. Approval hook
    // still runs and role is retained in the request; publishing is impossible here.
    const saved = own ? await client.update({ collection: 'editorial-metadata', id: own.id, data, req, overrideAccess: true }) : await client.create({ collection: 'editorial-metadata', data, req, overrideAccess: true })
    return Response.json({ entry: legacy(saved) })
  },
}

