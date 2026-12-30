import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPayloadSecondaryPackage, currentDashboardBcpFingerprint, buildReleaseBundle, legacyRecord, verifiedReaderResearchSources, releaseDecision, signArtifact } from '../src/release/release'

const publication = {
  id: 'doc-1', contentfulEntryId: 'entry-1', gpirPublicationId: 'VK-GPIR-P-000000000001-8',
  editionLineageId: 'VK-GPIR-L-000000000001-0', supabaseRecordId: '11111111-1111-4111-8111-111111111111',
  publicationTitle: 'Research', slug: 'research', publicationType: 'Research Publication', publicationStatus: 'CURRENT',
  canonicalUrlCandidate: '/research/', executiveSummary: 'Summary', editorialBody: { root: { children: [] } },
  sourceValidationSummary: 'PASS', validationStatus: 'PASS', migrationStatus: 'RECONCILED', accessClass: 'ENTITLED', _status: 'published',
}

test('release records preserve production adapter identities and remain Supabase-gated', () => {
  const record = legacyRecord(publication)
  assert.equal(record.entryId, 'entry-1')
  assert.equal(record.fields.gpirPublicationId, publication.gpirPublicationId)
  assert.equal(record.presentation.accessClass, 'ENTITLED')
  const bundle = buildReleaseBundle([publication], [{ identity: publication.gpirPublicationId, supabaseRecordId: publication.supabaseRecordId,
    route: '/research/', accessClass: 'ENTITLED', releaseEligible: false, reviewState: 'OWNER_REVIEW', policyStatus: 'ACTIVE' }], '2026-11-14T00:00:00.000Z')
  assert.equal(bundle.artifact.recordCount, 0)
  assert.equal(bundle.artifact.records.length, 0)
  assert.equal(bundle.decisions.decisions[0].releaseEligible, false)
})

test('release signatures are deterministic and cover the complete bundle', () => {
  const secret = 'x'.repeat(32)
  const first = signArtifact({ b: 2, a: 1 }, secret)
  const second = signArtifact({ a: 1, b: 2 }, secret)
  assert.deepEqual(first, second)
  assert.notEqual(first.sha256, signArtifact({ a: 1, b: 3 }, secret).sha256)
})

test('every release decision is bound to the exact GPIR and Supabase identity pair', async () => {
  let requestBody: any
  const decision = await releaseDecision(publication, {
    SUPABASE_URL: 'https://project.supabase.co', GPIR_SUPABASE_SECRET_KEY: 'server-secret',
  }, async (_url, init) => {
    requestBody = JSON.parse(String(init?.body))
    return new Response(JSON.stringify([{ access_class: 'ENTITLED', release_eligible: true, review_state: 'EVIDENCED', policy_status: 'ACTIVE' }]), { status: 200 })
  })
  assert.deepEqual(requestBody, { p_publication_id: publication.gpirPublicationId, p_supabase_record_id: publication.supabaseRecordId })
  assert.equal(decision.releaseEligible, true)
  assert.equal(decision.accessClass, 'ENTITLED')
})

test('release fails closed when Supabase authority is unavailable', async () => {
  await assert.rejects(() => releaseDecision(publication, {
    SUPABASE_URL: 'https://project.supabase.co', GPIR_SUPABASE_SECRET_KEY: 'server-secret',
  }, async () => new Response('{}', { status: 503 })), /authority unavailable/)
})

test('only an eligible, approved, unblocked publication enters the delivery artifact', () => {
  const decision = { identity: publication.gpirPublicationId, supabaseRecordId: publication.supabaseRecordId,
    route: publication.canonicalUrlCandidate, accessClass: 'ENTITLED' as const,
    releaseEligible: true, reviewState: 'EVIDENCED', policyStatus: 'ACTIVE' }
  assert.equal(buildReleaseBundle([publication], [decision], '2026-11-14').artifact.recordCount, 1)
  for (const changed of [
    { migrationStatus: 'MIGRATION_BLOCKED' },
    { validationStatus: 'WARN' },
    { _status: 'draft' },
  ]) {
    assert.equal(buildReleaseBundle([{ ...publication, ...changed }], [decision], '2026-11-14').artifact.recordCount, 0)
  }
})

test('release artifact rejects missing, duplicate, or mismatched Supabase decisions', () => {
  const decision = { identity: publication.gpirPublicationId, supabaseRecordId: publication.supabaseRecordId,
    route: publication.canonicalUrlCandidate, accessClass: 'ENTITLED' as const,
    releaseEligible: true, reviewState: 'EVIDENCED', policyStatus: 'ACTIVE' }
  assert.throws(() => buildReleaseBundle([publication], [], '2026-11-14'), /count mismatch/)
  assert.throws(() => buildReleaseBundle([publication], [{ ...decision, identity: 'other' }], '2026-11-14'), /identity mismatch/)
  assert.throws(() => buildReleaseBundle([publication, publication], [decision, decision], '2026-11-14'), /Duplicate/)
})

test('release authority rejects HTTP 404 and access-class mismatches', async () => {
  const env = { SUPABASE_URL: 'https://project.supabase.co', GPIR_SUPABASE_SECRET_KEY: 'server-secret' }
  await assert.rejects(() => releaseDecision(publication, env,
    async () => new Response('{}', { status: 404 })), /HTTP 404/)
  await assert.rejects(() => releaseDecision(publication, env,
    async () => new Response(JSON.stringify([{ access_class: 'PUBLIC', release_eligible: true }]), { status: 200 })),
  /Access classification mismatch/)
})

test('new Supabase secret keys use apikey without JWT authorization', async () => {
  let headers: Headers | undefined
  await releaseDecision(publication, {
    SUPABASE_URL: 'https://project.supabase.co', GPIR_SUPABASE_SECRET_KEY: 'sb_secret_test_value',
  }, async (_url, init) => {
    headers = new Headers(init?.headers)
    return new Response(JSON.stringify([{ access_class: 'ENTITLED', release_eligible: false,
      review_state: 'OWNER_REVIEW', policy_status: 'ACTIVE' }]), { status: 200 })
  })
  assert.equal(headers?.get('apikey'), 'sb_secret_test_value')
  assert.equal(headers?.has('authorization'), false)
})

test('legacy Supabase JWT credentials retain authorization header', async () => {
  let headers: Headers | undefined
  await releaseDecision(publication, {
    SUPABASE_URL: 'https://project.supabase.co', GPIR_SUPABASE_SECRET_KEY: 'legacy-service-jwt',
  }, async (_url, init) => {
    headers = new Headers(init?.headers)
    return new Response(JSON.stringify([{ access_class: 'ENTITLED', release_eligible: false,
      review_state: 'OWNER_REVIEW', policy_status: 'ACTIVE' }]), { status: 200 })
  })
  assert.equal(headers?.get('authorization'), 'Bearer legacy-service-jwt')
})

test('publication release decisions use GPIR Core while the CMS database project remains unchanged', async () => {
  const environment = { SUPABASE_URL: 'https://cmsproject.supabase.co', GPIR_SUPABASE_SECRET_KEY: 'sb_secret_fixture_cms',
    GPIR_CORE_SUPABASE_URL: 'https://coreproject.supabase.co', GPIR_CORE_SUPABASE_SECRET_KEY: 'sb_secret_fixture_core' }
  await releaseDecision(publication, environment, async (url, init) => {
    assert.equal(url, 'https://coreproject.supabase.co/rest/v1/rpc/gpir_publication_release_decision')
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('apikey'), 'sb_secret_fixture_core')
    assert.equal(headers.has('authorization'), false)
    return Response.json([{ access_class: 'ENTITLED', release_eligible: false }])
  })
  assert.equal(environment.SUPABASE_URL, 'https://cmsproject.supabase.co')
  assert.equal(environment.GPIR_SUPABASE_SECRET_KEY, 'sb_secret_fixture_cms')
})

test('native M44 reader receives only published, actually cited verified research sources', () => {
  const hash = 'a'.repeat(64)
  const item = { ...publication, sourceLineage: { m44Editorial: {
    state: 'PUBLISHED_EVIDENCED',
    claimEvidence: [{ evidenceIds: ['DASHBOARD', 'SRC:CENTRAL:0123456789'] }],
    sourceReferences: [
      { id: 'SRC:CENTRAL:0123456789', url: 'https://official.example/stablecoin',
        sourceSha256: hash, title: 'Official stablecoin regulatory publication', publisher: 'Official Authority' },
      { id: 'SRC:OTHER:0123456789', url: 'https://unrelated.example/',
        sourceSha256: hash, publisher: 'Uncited outlet' },
      { id: 'SRC:CENTRAL:0123456789', url: 'https://official.example/stablecoin',
        sourceSha256: hash, publisher: 'Duplicate' }
    ]
  }, privateManifest: { internal: 'do not serialize' } } }
  const sources = verifiedReaderResearchSources(item)
  assert.equal(sources.length, 1)
  assert.equal(sources[0].title,'Official stablecoin regulatory publication')
  assert.equal(sources[0].name, 'Official Authority')
  assert.equal(legacyRecord(item).presentation.researchSources.length, 1)
  assert.equal((legacyRecord(item).fields as any).sourceLineage, undefined)
  assert.equal((legacyRecord(item).presentation as any).sourceLineage, undefined)
  assert.deepEqual(verifiedReaderResearchSources({...item,sourceLineage: {
    m44Editorial: {...item.sourceLineage.m44Editorial,state:'VALIDATED_DRAFT'}
  }}),[])
  assert.deepEqual(verifiedReaderResearchSources({...item,_status:'draft'}),[])
})

test('M44 Payload release projects independently cited World Bank statistical evidence', () => {
  const stat='STAT:WORLD-BANK-RPW-001:11111111-1111-4111-8111-111111111111'
  const item={...publication,sourceLineage:{m44Editorial:{
    state:'PUBLISHED_EVIDENCED',
    claimEvidence:[{evidenceIds:[stat]}],
    sourceReferences:[{id:stat,url:'https://remittanceprices.worldbank.org/',
      sourceSha256:'a'.repeat(64),title:'World Bank RPW cost observation',publisher:'World Bank'}]
  }}}
  const projected=verifiedReaderResearchSources(item)
  assert.equal(projected.length,1)
  assert.equal(projected[0].id,stat)
  assert.equal(legacyRecord(item).presentation.researchSources.length,1)
})


test('approved original BCP does not depend on M44 summary and cannot promote draft or unmatched editions', () => {
  const doc = {...publication, gpirPublicationId:'VK-GPIR-P-000000000069-5',
    updatedAt:'2026-12-19T00:00:00Z', sourceHash:'a'.repeat(64), dashboardAsset:'asset-1',
    sourceLineage:{source:'google-drive',sourceFileId:'approved-original-file-123',
      reconciliationHash:'b'.repeat(64)}}
  const fp = currentDashboardBcpFingerprint(doc)
  assert.match(fp || '', /^[a-f0-9]{64}$/)
  assert.notEqual(currentDashboardBcpFingerprint({...doc,sourceHash:'c'.repeat(64)}),fp)
  assert.equal(currentDashboardBcpFingerprint({...doc,_status:'draft'}),null)
  assert.equal(currentDashboardBcpFingerprint({...doc,validationStatus:'FAIL'}),null)
  assert.equal(currentDashboardBcpFingerprint({...doc,migrationStatus:'MIGRATION_BLOCKED'}),null)
  assert.equal(currentDashboardBcpFingerprint({...doc,dashboardAsset:null}),null)
  assert.equal(currentDashboardBcpFingerprint({...doc,gpirPublicationId:'VK-GPIR-P-000000000999-1'}),null)
  assert.equal(currentDashboardBcpFingerprint({...doc,sourceLineage:{...doc.sourceLineage,
    m44Editorial:{state:'PUBLISHED_EVIDENCED',sourceFingerprint:'d'.repeat(64)}}}),'d'.repeat(64))
})


test('exact BCP projection digest changes when content changes without a source-fingerprint change', () => {
  const fp = 'd'.repeat(64)
  const doc = {...publication, updatedAt:'2026-12-23T00:00:00Z',
    sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',sourceFingerprint:fp}}}
  const first = buildPayloadSecondaryPackage(doc, fp)
  const edited = buildPayloadSecondaryPackage({...doc, executiveSummary:'Changed reader summary'}, fp)
  assert.equal(first.fingerprint, edited.fingerprint)
  assert.notEqual(signArtifact(first, 'x'.repeat(32)).sha256, signArtifact(edited, 'x'.repeat(32)).sha256)
  assert.throws(() => buildPayloadSecondaryPackage({...doc,validationStatus:'FAIL'},fp), /BCP_SOURCE_NOT_APPROVED/)
  assert.throws(() => buildPayloadSecondaryPackage({...doc,_status:'draft'},fp), /BCP_SOURCE_NOT_APPROVED/)
})
