import assert from 'node:assert/strict'
import test from 'node:test'
import { eligibleM44EditorialBatch, validateM44Editorial, prepareM44PayloadEditorialPatch, m44EditorialSubjectDefect, m44CountrySubjectDefect } from '../src/release/m44-editorial'

const id = 'VK-GPIR-P-000000000062-0'
const a = 'a'.repeat(64)
const b = 'b'.repeat(64)
const publication = {
  gpirPublicationId: id, accessClass: 'ENTITLED',
  validationStatus: 'PASS', _status: 'published', publicationStatus: 'CURRENT',
  sourceHash: a, sourceLineage: { reconciliationHash: b }
}
const policy = {
  publication_id: id, access_class: 'ENTITLED', status: 'ACTIVE',
  review_state: 'EVIDENCED'
}
const evidence = [{
  id: 'official-1', url: 'https://www.bis.org/example',
  sourceSha256: 'c'.repeat(64), verified: true, redistributionCleared: true,
  evidenceKind: 'OFFICIAL' as const,
  excerpt: 'Official evidence covering settlement networks and intermediaries.'
}]
const sentence = 'The illustration depicts a network of participants and interconnected settlement routes. Its arrangement suggests a useful framework for examining intermediary responsibilities, payment initiation, routing dependencies, and final delivery, while avoiding unsupported claims about actual processed transaction volumes or future system performance.'
const themes = [
  'Settlement routing', 'Correspondent arrangements', 'Receiving institutions',
  'Originating institutions', 'Payment initiation', 'Transfer completion',
  'Market infrastructure', 'Reconciliation', 'Institutional cooperation',
  'Settlement finality', 'Operational reliability'
]
const draft = {
  publicationId: id, dashboardSha256: a, reconciliationHash: b,
  modelId: 'approved-adapter-fixture',
  claims: themes.map(theme => ({
    text: theme + ': ' + sentence,
    kind: 'OBSERVED' as const,
    evidenceIds: ['official-1']
  }))
}

test('eligible edition selection is strict, bounded to evidenced active policies', () => {
  assert.equal(eligibleM44EditorialBatch([publication], [policy]).length, 1)
  assert.equal(eligibleM44EditorialBatch([publication], [policy, policy]).length, 0)
  assert.equal(eligibleM44EditorialBatch([publication], [{ ...policy, review_state: 'OWNER_REVIEW' }]).length, 0)
  assert.equal(eligibleM44EditorialBatch([{ ...publication, sourceHash: 'unknown' }], [policy]).length, 0)
})

test('evidence-backed structured draft is never represented as automatically published', () => {
  const value = validateM44Editorial({ publication, policy, draft, evidence })
  assert.equal(value.status, 'VALIDATED_DRAFT')
  if (value.status === 'VALIDATED_DRAFT') {
    assert.ok(value.words > 0) // Informational provenance only; no publication word quota
    assert.match(value.text, /\[official-1\]/)
    assert.match(value.fingerprint, /^[a-f0-9]{64}$/)
  }
})

test('short and long evidenced summaries pass without a word-count gate', () => {
  for (const count of [5, 15]) {
    const summary = { ...draft, claims: draft.claims.slice(0, count) }
    if (count === 15) {
      summary.claims = Array.from({length:15}, (_,index) => ({
        ...draft.claims[index % draft.claims.length],
        text: 'Context ' + String.fromCharCode(65 + index) + ': ' + sentence
      }))
    }
    const outcome = validateM44Editorial({publication, policy, draft:summary, evidence})
    assert.equal(outcome.status, 'VALIDATED_DRAFT')
    if (outcome.status !== 'VALIDATED_DRAFT') continue
    if (count === 5) assert.ok(outcome.words < 400)
    else assert.ok(outcome.words > 500)
    assert.match(outcome.fingerprint, /^[a-f0-9]{64}$/)
  }
})

test('unchanged dashboard and evidence hashes prevent duplicate enrichment', () => {
  const first = validateM44Editorial({ publication, policy, draft, evidence })
  assert.equal(first.status, 'VALIDATED_DRAFT')
  if (first.status !== 'VALIDATED_DRAFT') return
  const next = validateM44Editorial({ publication: {
    ...publication, sourceLineage: { ...publication.sourceLineage,
      m44Editorial: { sourceFingerprint: first.fingerprint } }
  }, policy, draft, evidence })
  assert.equal(next.status, 'UNCHANGED')
})

test('numerical claims require exact cited evidence support', () => {
  const candidate = { ...draft, claims: draft.claims.map((claim, i) =>
    i === 0 ? { ...claim, text: claim.text + ' 9999 transactions.' } : claim) }
  const result = validateM44Editorial({ publication, policy, draft: candidate, evidence })
  assert.deepEqual(result, { status: 'WITHHELD', reason: 'NUMERIC_CLAIM_UNSUPPORTED' })
})

test('exact cited year with sentence punctuation is supported without relaxing source validation', () => {
  const supported = { ...draft, claims: draft.claims.map((claim, i) =>
    i === 0 ? { ...claim, text: claim.text + ' It is framed as evidence from 2026.' } : claim) }
  const sources = [{ ...evidence[0], excerpt: evidence[0].excerpt + ' Research published in 2026' }]
  const outcome = validateM44Editorial({ publication, policy, draft: supported, evidence: sources })
  assert.equal(outcome.status, 'VALIDATED_DRAFT')
  const bad = { ...draft, claims: draft.claims.map((claim,i) =>
    i === 0 ? { ...claim, text: claim.text + ' It is framed as evidence from 2030.' } : claim) }
  assert.deepEqual(validateM44Editorial({ publication, policy, draft: bad, evidence: sources }),
    { status: 'WITHHELD', reason: 'NUMERIC_CLAIM_UNSUPPORTED' })
})

test('forecast, inference and estimate require uncertainty disclosures', () => {
  const candidate = { ...draft, claims: draft.claims.map((claim, i) =>
    i === 0 ? { ...claim, kind: 'FORECAST' as const } : claim) }
  const result = validateM44Editorial({ publication, policy, draft: candidate, evidence })
  assert.deepEqual(result, { status: 'WITHHELD', reason: 'UNCERTAINTY_NOT_DISCLOSED' })
})

test('withhold absent rights, mismatched image hash and pending editorial review', () => {
  assert.equal(validateM44Editorial({ publication, policy, draft, evidence: [
    { ...evidence[0], redistributionCleared: false }
  ] }).status, 'WITHHELD')
  assert.equal(validateM44Editorial({ publication, policy, draft: {
    ...draft, dashboardSha256: 'd'.repeat(64)
  }, evidence }).status, 'WITHHELD')
  assert.equal(validateM44Editorial({ publication, policy: {
    ...policy, review_state: 'OWNER_REVIEW'
  }, draft, evidence }).status, 'WITHHELD')
})

test('model repetition is not accepted as a substantive executive narrative', () => {
  const repeated = { ...draft, claims: draft.claims.map(claim => ({
    ...claim, text: sentence
  })) }
  assert.deepEqual(validateM44Editorial({ publication, policy,
    draft: repeated, evidence }), { status: 'WITHHELD', reason: 'DUPLICATED_ANALYSIS' })
})

test('preparation for existing Payload is non-mutating and only accepts validated drafts', () => {
  const value = validateM44Editorial({ publication, policy, draft, evidence })
  assert.equal(value.status, 'VALIDATED_DRAFT')
  if (value.status !== 'VALIDATED_DRAFT') return
  const patch = prepareM44PayloadEditorialPatch(publication, value)
  assert.doesNotMatch(patch.executiveSummary, /\[official-1\]/)
  assert.equal(patch.sourceLineage.m44Editorial.claimEvidence.length, draft.claims.length)
  assert.deepEqual(patch.sourceLineage.m44Editorial.claimEvidence[0].evidenceIds, ['official-1'])
  assert.equal(patch.sourceLineage.m44Editorial.state, 'VALIDATED_DRAFT')
  assert.equal('m44Editorial' in publication.sourceLineage, false)
  assert.throws(() => prepareM44PayloadEditorialPatch(publication,
    { status: 'WITHHELD', reason: 'NO_EVIDENCE' }))
})

test('global editorial scope fingerprint is versioned consistently with governed executor',()=>{
 const global={...publication,publicationTitle:'Global Cross-Border RTP Corridors Dashboard',
  canonicalUrl:'https://fintechoisis.com/global-cross-border-rtp-corrdiors-dashboard-10-07-2026/'}
 const first=validateM44Editorial({publication:global,policy,draft,evidence})
 assert.equal(first.status,'VALIDATED_DRAFT')
 if(first.status!=='VALIDATED_DRAFT')return
 const published={...global,sourceLineage:{...global.sourceLineage,
  m44Editorial:{sourceFingerprint:first.fingerprint}}}
 assert.equal(validateM44Editorial({publication:published,policy,draft,evidence}).status,'UNCHANGED')
 const region={...published,publicationTitle:'UAE P2P Remittances Overview',
  canonicalUrl:'https://fintechoisis.com/uae-p2p-remittances-overview/'}
 const distinct=validateM44Editorial({publication:region,policy,draft,evidence})
 assert.equal(distinct.status,'VALIDATED_DRAFT')
 if(distinct.status==='VALIDATED_DRAFT')assert.notEqual(distinct.fingerprint,first.fingerprint)
})

test('M44 final release blocks irrelevant digital-money commentary on fraud and sovereign G2G dashboards',()=>{
 const claims=(value:string)=>Array.from({length:5},()=>({text:value,kind:'OBSERVED' as const,evidenceIds:['DASHBOARD']}))
 const fraud={...publication,gpirPublicationId:'VK-GPIR-P-000000000086-9'}
 const g2g={...publication,gpirPublicationId:'VK-GPIR-P-000000000083-6'}
 assert.equal(m44EditorialSubjectDefect(fraud,claims('The MAS BLOOM framework is developing stablecoin settlement infrastructure.')),
  'FRAUD_DASHBOARD_SUBJECT_MISSING')
 assert.equal(m44EditorialSubjectDefect(g2g,claims('The Monetary Authority joined the BLOOM initiative.')),
  'G2G_DASHBOARD_SUBJECT_MISSING')
 assert.equal(m44EditorialSubjectDefect(fraud,claims('Cross-border payment scams and fraud exposure require controls.')),null)
 assert.equal(m44EditorialSubjectDefect(g2g,claims('Sovereign G2G payment settlement requires treasury coordination.')),null)
})

test('approved country profiles must identify their own receiving jurisdiction, not a neighboring dashboard',()=>{
 for(const [id,valid,invalid] of [
  ['VK-GPIR-P-000000000070-3','Hong Kong inbound C2C remittances','Japan inbound C2C remittances'],
  ['VK-GPIR-P-000000000071-1','Japan inward remittance corridors','Singapore inward remittance corridors'],
  ['VK-GPIR-P-000000000069-5','Saudi Arabia inward remittances','UAE inward remittances'],
  ['VK-GPIR-P-000000000001-8','Indian remittance beneficiaries','Bangladesh remittance beneficiaries'],
  ['VK-GPIR-P-000000000103-2','Timor-Leste cross-border C2C transfers','Indonesia cross-border C2C transfers']
 ]){
   assert.equal(m44CountrySubjectDefect(id,valid),null)
   assert.equal(m44CountrySubjectDefect(id,invalid),'COUNTRY_DASHBOARD_SUBJECT_MISSING')
 }
 assert.equal(m44CountrySubjectDefect('VK-GPIR-P-000000000083-6','G2G sovereign transfers'),null)
})
test('independent final CMS release rejects an unrelated country narrative even when claim evidence hashes pass',()=>{
 const country={...publication,gpirPublicationId:'VK-GPIR-P-000000000071-1'}
 const out=validateM44Editorial({
  publication:country,policy:{...policy,publication_id:country.gpirPublicationId},
  draft:{...draft,publicationId:country.gpirPublicationId},evidence
 })
 assert.deepEqual(out,{status:'WITHHELD',reason:'COUNTRY_DASHBOARD_SUBJECT_MISSING'})
 const supported={...draft,publicationId:country.gpirPublicationId,
   claims:draft.claims.map((claim)=>({...claim,text:'Japan inward remittances: '+claim.text}))}
 assert.equal(validateM44Editorial({publication:country,policy:{...policy,publication_id:country.gpirPublicationId},
  draft:supported,evidence}).status,'VALIDATED_DRAFT')
})

test('Qatar inward C2C release withholds outbound claims without modifying edition identity or entitlement',()=>{
 const qatar={...publication,gpirPublicationId:'VK-GPIR-P-000000000067-9'}
 const claims=(message:string)=>Array.from({length:5},(_,i)=>({
   text:'Qatar inward remittances: '+(i===2?message:'Verified receiving-side payment corridors in Qatar.'),
   kind:'OBSERVED' as const,evidenceIds:['official-1']
 }))
 assert.equal(m44EditorialSubjectDefect(qatar,claims('Qatar outbound C2C remittance volumes total 14.92 billion.')),
   'QATAR_INWARD_OUTBOUND_DIRECTION_CONFLICT')
 assert.equal(m44EditorialSubjectDefect(qatar,claims('Remittances from Qatar to India increased.')),
   'QATAR_INWARD_OUTBOUND_DIRECTION_CONFLICT')
 assert.equal(m44EditorialSubjectDefect(qatar,claims('Inbound beneficiary payouts in Qatar require verified sending corridors.')),null)
 const outbound={...draft,publicationId:qatar.gpirPublicationId,claims:draft.claims.map((claim,i)=>({
   ...claim,text:i===0?'Qatar outbound C2C remittance volumes differ from receiving volumes.': 'Qatar inward C2C transfer evidence: '+claim.text
 }))}
 assert.deepEqual(validateM44Editorial({publication:qatar,policy:{...policy,publication_id:qatar.gpirPublicationId},
   draft:outbound,evidence}),{status:'WITHHELD',reason:'QATAR_INWARD_OUTBOUND_DIRECTION_CONFLICT'})
})
