import assert from 'node:assert/strict'
import test from 'node:test'
import { m44EditorialEndpoint, m44EditorialQualityAudit } from '../src/release/m44-editorial-endpoint'

const validAuth = { user: { role: 'release-service' }, json: async () => ({ action: 'candidates' }) }
test('M44 editorial never discloses records without release service', async () => {
  const req = { user: null, json: async () => ({ action: 'candidates' }) }
  const response = await m44EditorialEndpoint.handler(req as any)
  assert.equal(response.status, 403)
  assert.deepEqual(await response.json(), { error: 'RELEASE_SERVICE_REQUIRED' })
})
test('M44 editorial rejects unspecified actions even for authenticated service', async () => {
  const response = await m44EditorialEndpoint.handler({ ...validAuth,
    json: async () => ({ action: 'unsafe-update', publicationId: 'unknown' }) } as any)
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: 'INVALID_ACTION' })
})
test('M44 editorial rejects incomplete publication writes before querying CMS', async () => {
  const response = await m44EditorialEndpoint.handler({
    ...validAuth, json: async () => ({ action: 'publish', publicationId: 'VK-GPIR-P-000000000099-2' }),
  } as any)
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: 'INVALID_INPUT' })
})

test('existing governed CMS audit screens full publication quality, never upgrades source status',()=>{
 const doc={gpirPublicationId:'VK-GPIR-P-000000000086-9',
  publicationTitle:'Global Frauds & Scams',
  executiveSummary:'MAS BLOOM initiative is a cross-border settlement initiative.',
  sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',
   claimEvidence:[{evidenceIds:['SRC:PYMNTS-GLOBAL-004:1111111111']}],
   sourceReferences:[{id:'SRC:PYMNTS-GLOBAL-004:1111111111',
    url:'https://www.pymnts.com/brief',title:'',sourceSha256:'a'.repeat(64)}]}}}
 const result=m44EditorialQualityAudit(doc)
 assert.equal(result.auditStatus,'REVIEW_REQUIRED')
 for(const issue of ['TITLE_EDITORIAL_TYPO','OFF_TOPIC_DIGITAL_MONEY_NARRATIVE',
   'ARTICLE_TITLE_MISSING','INDEPENDENT_SOURCE_DIVERSITY_UNVERIFIED'])
   assert.ok(result.issues.includes(issue),issue)
 assert.equal(result.governedPublished,true)
 const clean=m44EditorialQualityAudit({
   ...doc,publicationTitle:'Global Fraud & Scam Intelligence',
   executiveSummary:'Cross-border fraud and scams create varied international risk exposure and require regional controls. This independently evidenced synthesis preserves specific distinction between observed transfer issues and forecasts.',
   sourceLineage:{m44Editorial:{state:'PUBLISHED_EVIDENCED',
      claimEvidence:[{evidenceIds:['SRC:PYMNTS-GLOBAL-004:1111111111',
       'SRC:FINTECHNEWS-SG-008:2222222222']}],
      sourceReferences:[
       {id:'SRC:PYMNTS-GLOBAL-004:1111111111',title:'Verified fraud report'},
       {id:'SRC:FINTECHNEWS-SG-008:2222222222',title:'Independent fraud study'}]}}})
 assert.equal(clean.auditStatus,'AUTOMATED_SCREEN_PASS')
})
