import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { dashboardSummaryEligible, dashboardSummaryPrompt, dashboardClaimsOnly, editorialScope, globalScopeMismatch, candidateReady, evidenceFingerprint, selectM44EditorialCandidates, selectEvidenceReadyEditorial, extractApprovedDashboardCitationUrls, summarizeM44EditorialQuality, classifyM44EditorialException, selectM44CitationRepairs, fetchApprovedImage, buildReviewedSubmission, unsupportedNumericClaims, editorialWordCount, omitUnsupportedNumericClaims, recoverEditorialEvidence, ensureStructuredClaims, resolveRemainingNumericClaims, unsupportedResearchNumericClaims, preflightResearchNumbers, geminiVision, governedVision, openWeightVision, run, inspectM44Navigation  , selectM44TitleRepairs } from '../scripts/m44/editorial-agent.mjs'

const source = Buffer.from('confirmed-image-bytes')
const hash = createHash('sha256').update(source).digest('hex')
const p = {
  publicationId: 'VK-GPIR-P-000000000099-2', payloadId: 'version-123',
  title: 'Stablecoin C2C', canonicalUrl: 'https://fintechoisis.com/vk-gpir-stbl-c2c-2026-001/',
  sourceFileId: '1i23yvRW4x4VBbzCMRFjkKsqzrl3WJCp8', sourceFileName:'stablecoin.jpg',
  sourceHash: hash, reconciliationHash: 'b'.repeat(64), updatedAt: '2026-11-29T03:00:00Z'
}
test('source fingerprint is deterministic and prevents unchanged repeat', () => {
  assert.equal(candidateReady(p), true)
  const f = evidenceFingerprint(p)
  assert.match(f, /^[a-f0-9]{64}$/)
  assert.equal(candidateReady({ ...p, sourceFingerprint: f }), true) // dedupe now evaluates researched source hashes
  assert.equal(candidateReady({ ...p, sourceHash: 'invalid' }), false)
  assert.equal(candidateReady({ ...p, title: 'Singapore C2C' }), false)
  assert.equal(candidateReady({ ...p, title: 'VK-GPIR-KSA-C2C-2026' }), false)
})
test('published corporate-chain edition uses governed C2A correction fingerprint and evidence preflight',async()=>{
 const corporate={...p,publicationId:'VK-GPIR-P-000000000093-5',
   title:'Corporate Chains Powering Global Money Transfers C2A',
   canonicalUrl:'https://fintechoisis.com/corporate-chains-powering-global-money-transfers-c2a-v1-140-7-2026/',
   editorialState:'PUBLISHED_EVIDENCED',sourceFingerprint:null}
 assert.notEqual(evidenceFingerprint(corporate),evidenceFingerprint({...corporate,publicationId:p.publicationId}))
 const other={...p,editorialState:'PUBLISHED_EVIDENCED'}
 const evidence=[{id:'SRC:IND-A:1234567890',sourceSha256:'c'.repeat(64)},
   {id:'SRC:IND-B:0987654321',sourceSha256:'d'.repeat(64)}]
 const result=await selectEvidenceReadyEditorial([corporate,other],{max:1,runNumber:1},async()=>evidence)
 assert.equal(result.eligible[0].publicationId,corporate.publicationId)
 assert.equal(result.lackingEvidence,0)
})

test('approved image bytes require exact SHA-256 before multimodal processing', async () => {
  let calls = 0
  const good = async (url, options) => {
    calls++
    assert.match(url, /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\//)
    assert.match(options.headers.authorization, /^Bearer /)
    return new Response(source, { status: 200, headers: { 'content-type': 'image/jpeg' } })
  }
  const image = await fetchApprovedImage(p, 'fake-token', good)
  assert.equal(calls, 1)
  assert.equal(image.mime, 'image/jpeg')
  assert.equal(Buffer.from(image.data, 'base64').toString(), source.toString())
  await assert.rejects(fetchApprovedImage({ ...p, sourceHash:'a'.repeat(64) },
    'fake-token', good), /APPROVED_IMAGE_SHA256_MISMATCH/)
  await assert.rejects(fetchApprovedImage(p, 'fake-token',
    async () => new Response(source, {status:200, headers:{'content-type':'text/plain'}})), /INVALID_IMAGE_MIME/)
})
test('second image pass must approve exactly all claims; withheld never submitted', () => {
  const claims = [
    { text:'The dashboard depicts a conditional operating arrangement.', kind:'OBSERVED', evidenceIds:['DASHBOARD'] },
    { text:'It includes regional comparisons.', kind:'OBSERVED', evidenceIds:['DASHBOARD'] },
    { text:'The diagram describes participants.', kind:'OBSERVED', evidenceIds:['DASHBOARD'] },
    { text:'The dashboard labels payment types.', kind:'OBSERVED', evidenceIds:['DASHBOARD'] },
    { text:'The visual shows a settlement process.', kind:'OBSERVED', evidenceIds:['DASHBOARD'] },
  ]
  assert.throws(() => buildReviewedSubmission(p, 'gemini-2.5-flash', { claims },
    { status:'WITHHELD', supportedClaimCount:1, disputedClaims:[1], imageTextExcerpt:'regional comparison' }),
    /CLAIM_VERIFICATION_WITHHELD/)
  const draft = buildReviewedSubmission(p, 'gemini-2.5-flash', { claims },
    { status:'PASS', supportedClaimCount:claims.length, disputedClaims:[], imageTextExcerpt:'regional comparison' })
  assert.equal(draft.draft.dashboardSha256, hash)
  assert.equal(draft.review.verificationMethod, 'SECOND_VISION_PASS')
  assert.equal(draft.review.disputedClaims.length, 0)
  assert.equal(draft.evidence[0].sourceSha256, hash)
  assert.equal(draft.evidence[0].url, p.canonicalUrl)
})
test('missing production authority prevents any external inference request', async () => {
  let calls=0
  await assert.rejects(run({ PAYLOAD_PUBLIC_SERVER_URL:'https://payload.invalid',
    GPIR_M44_EDITORIAL_APPLY:'false' }, async ()=>{ calls++; throw Error('should not call') }),
    /GOVERNED_EDITORIAL_CONFIGURATION_REQUIRED/)
  assert.equal(calls, 0)
})

test('topic-led M44 summary has no prescribed word limit and does not invent citations', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../scripts/m44/editorial-agent.mjs', import.meta.url), 'utf8');
  assert.match(source, /no prescribed word count/);
  assert.doesNotMatch(source, /Target 440 to 460 words/);
  assert.match(source, /not a walk-through/);
  assert.match(source, /Do NOT invent outside references/);
});

test('multisource evidence is part of the SAME protected Payload publication submission', () => {
  const claims = Array.from({length:5},(_,i)=>({
    text:'Relevant payment settlement evidence in statement '+i,
    kind:'OBSERVED', evidenceIds:i%2?['SRC:PYMNTS-GLOBAL-004:aaaaaaaaaa']:['DASHBOARD']
  }))
  const research = [
    {id:'SRC:PYMNTS-GLOBAL-004:aaaaaaaaaa',url:'https://example.org/approved',
      sourceSha256:'f'.repeat(64),verified:true,redistributionCleared:true,
      evidenceKind:'VERIFIED_RESEARCH',excerpt:'approved contextual report'}
  ]
  const review = {status:'PASS',supportedClaimCount:claims.length,disputedClaims:[],
    imageTextExcerpt:'verified image transcription'}
  const submission = buildReviewedSubmission(p,'gemini-2.5-flash',{claims},review,research)
  assert.equal(submission.publicationId,p.publicationId)
  assert.equal(submission.payloadId,p.payloadId)
  assert.deepEqual(submission.evidence.map(x=>x.id),['DASHBOARD',research[0].id])
  assert.notEqual(evidenceFingerprint(p,research),evidenceFingerprint(p))
});

test('numeric preflight matches the strict existing Payload evidence gate', () => {
  const analysis = { claims: [
    { text: 'The market visualization reports 311 billion in 2026.', evidenceIds: ['DASHBOARD'] },
    { text: 'External research identifies 2025 payment trends.', evidenceIds: ['SRC:TRUSTED:abc'] },
    { text: '2027 is not substantiated in the cited market extract.', evidenceIds: ['SRC:TRUSTED:abc'] },
    { text: 'The forecast does not assert an unsupported market total.', evidenceIds: ['DASHBOARD'] }
  ]}
  const review = { imageTextExcerpt: 'Market capitalisation 311 billion in 2026' }
  const research = [{ id: 'SRC:TRUSTED:abc', excerpt: 'The payment trends for 2025 are documented.' }]
  assert.deepEqual(unsupportedNumericClaims(analysis, review, research), [2])
  const supported = {...analysis, claims: analysis.claims.filter((_, index) => index !== 2)}
  assert.deepEqual(unsupportedNumericClaims(supported, review, research), [])
  assert.deepEqual(unsupportedNumericClaims({
    claims:[{text:'Share rose 12%',evidenceIds:['SRC:TRUSTED:abc']}]
  },review,research),[0])
})

test('word count remains informational metadata, not a release gate', () => {
  const c = { text: Array.from({length: 40},()=> 'market').join(' '),
    caveat: 'Observed and modelled evidence require careful differentiation.' }
  assert.equal(editorialWordCount({claims: Array.from({length: 10},()=>c)}), 470)
  assert.equal(editorialWordCount({claims: Array.from({length: 8},()=>c)}), 376)
  assert.equal(editorialWordCount({claims: Array.from({length: 11},()=>c)}), 517)
});

test('M44 prompts require sourced, independently reviewed summaries without word quotas', async () => {
  const { readFileSync } = await import('node:fs')
  const content = readFileSync(new URL('../scripts/m44/editorial-agent.mjs', import.meta.url), 'utf8')
  assert.match(content, /no prescribed word count/)
  assert.match(content, /Prefer sourced qualitative analysis/)
  assert.match(content, /verify\(reviewPrompt\(p, retained\.claims, research\)\)/)
  assert.doesNotMatch(content, /EXECUTIVE_LENGTH_OUT_OF_RANGE_PREFLIGHT/)
})

test('transient 503 is retried only once and does not touch publication controls', async () => {
  const calls=[]
  const out=await geminiVision('gemini-3.5-flash-lite','secret',
    {mime:'image/jpeg',data:'AAAA'},'approved topic prompt',async(url,opts)=>{
      calls.push({url,opts})
      return calls.length===1 ? new Response('unavailable',{status:503}) :
        new Response(JSON.stringify({candidates:[{content:{parts:[{text:'{"claims":[]}'}]}}]}),{status:200})
    })
  assert.deepEqual(out,{claims:[]})
  assert.equal(calls.length,2)
  assert.ok(calls.every(x=>x.opts.method==='POST'))
})
test('bounded editorial vision requests enough output for complete structured claims', async () => {
  const out=await geminiVision('gemini-3.5-flash-lite','secret',
    {mime:'image/jpeg',data:'AAAA'},'Qatar inward evidence',async(_url,opts)=>{
      const payload=JSON.parse(opts.body)
      assert.equal(payload.generationConfig.responseMimeType,'application/json')
      assert.equal(payload.generationConfig.maxOutputTokens,6000)
      return new Response(JSON.stringify({candidates:[{finishReason:'STOP',
        content:{parts:[{text:'{"claims":[]}'}]}}]}),{status:200})
    })
  assert.deepEqual(out,{claims:[]})
})
test('truncated multimodal responses remain withheld, never repaired by guessing JSON',async()=>{
  let calls=0
  await assert.rejects(geminiVision('gemini-3.5-flash-lite','secret',
    {mime:'image/jpeg',data:'AAAA'},'Qatar inward evidence',async()=>{
      calls++
      return new Response(JSON.stringify({candidates:[{finishReason:'MAX_TOKENS',
        content:{parts:[{text:'{"claims":[{"text":"partial"'}]}}]}),{status:200})
    }),/MULTIMODAL_JSON_TRUNCATED/)
  assert.equal(calls,1)
})
test('M44 never retries invalid credentials, quota errors or persistent provider failures', async () => {
  for(const code of [403,429,400]) {
    let count=0
    await assert.rejects(
      geminiVision('gemini-3.5-flash-lite','secret',{mime:'image/jpeg',data:'AAAA'},'x',
        async()=>{count++;return new Response('blocked',{status:code})}),
      new RegExp('MULTIMODAL_PROVIDER_'+code))
    assert.equal(count,1)
  }
  let count=0
  await assert.rejects(
    geminiVision('gemini-3.5-flash-lite','secret',{mime:'image/jpeg',data:'AAAA'},'x',
      async()=>{count++;return new Response('service offline',{status:503})}),
    /MULTIMODAL_PROVIDER_503/)
  assert.equal(count,2)
})

test('M44 routes only transient Gemini outages to the existing free open-weight vision adapter', async () => {
  let geminiCalls=0,openrouterCalls=0
  const result=await governedVision('gemini-3.5-flash-lite','gemini-secret','openrouter-secret',
    {mime:'image/jpeg',data:'AAAA'},'cite supported excerpt',async (url,opts)=>{
      if(url.includes('generativelanguage.googleapis.com')) {
        geminiCalls++
        return new Response('upstream unavailable',{status:503})
      }
      openrouterCalls++
      assert.equal(url,'https://openrouter.ai/api/v1/chat/completions')
      assert.equal(opts.headers.authorization,'Bearer openrouter-secret')
      const body=JSON.parse(opts.body)
      assert.equal(body.model,'nvidia/nemotron-3.5-super-vl:free')
      assert.equal(body.messages[0].content[1].type,'image_url')
      assert.equal(body.response_format.type,'json_object')
      return new Response(JSON.stringify({choices:[{message:{content:'{"claims":[]}'}}]}),{status:200})
    })
  assert.deepEqual(result.claims,[])
  assert.match(result.__modelId,/openrouter:nvidia/)
  assert.equal(geminiCalls,2)
  assert.equal(openrouterCalls,1)
})
test('M44 disallows open-weight fallback on authentication or governance errors',async()=>{
  let other=0
  await assert.rejects(governedVision('gemini-3.5-flash-lite','gemini-secret','openrouter-secret',
    {mime:'image/jpeg',data:'AAAA'},'prompt',async(url)=>{
      if(url.includes('openrouter'))other++
      return new Response('unauthorized',{status:403})
    }),/MULTIMODAL_PROVIDER_403/)
  assert.equal(other,0)
})


const qualitativeDraft = (count, wordsPerClaim) => ({
  claims: Array.from({length:count}, (_,i)=>({
    text: Array.from({length:wordsPerClaim}, (_,j)=>j===0?'Topic'+String.fromCharCode(65+i):'payments').join(' '),
    kind:'OBSERVED', evidenceIds:['DASHBOARD']
  }))
})
const reviewed = draft => ({
  status:'PASS', supportedClaimCount:draft.claims.length,
  disputedClaims:[], imageTextExcerpt:'Dashboard shows payment participants and operating context'
})
test('short, evidence-supported summary is not rewritten to meet a word quota', async()=>{
  const short=qualitativeDraft(5,15)
  let calls=0
  const result=await recoverEditorialEvidence({
    p,draft:short,review:reviewed(short),research:[],
    revise:async()=>{calls++;throw Error('unexpected length rewrite')},
    verify:async()=>{calls++;throw Error('unexpected review')}
  })
  assert.equal(calls,0)
  assert.equal(result.draft,short)
  assert.ok(editorialWordCount(short)<400)
})
test('long, evidence-supported summary is not truncated to meet a word quota',async()=>{
  const long=qualitativeDraft(15,40)
  let calls=0
  const result=await recoverEditorialEvidence({
    p,draft:long,review:reviewed(long),research:[],
    revise:async()=>{calls++;throw Error('unexpected length rewrite')},
    verify:async()=>{calls++;throw Error('unexpected review')}
  })
  assert.equal(calls,0)
  assert.ok(editorialWordCount(result.draft)>500)
})

const sourceResearch = [
  {id:'SRC:ONE',excerpt:'Authoritative settlements background'},
  {id:'SRC:TWO',excerpt:'Official payment access background'}
]
function sourcedDraft() {
  const draft = qualitativeDraft(7,15)
  draft.claims[1].evidenceIds=['SRC:ONE']
  draft.claims[2].evidenceIds=['SRC:TWO']
  return draft
}
test('unsupported numeric assertion is removed in full, citations on other claims unchanged',async()=>{
  const initial=sourcedDraft()
  initial.claims[0].text += ' 9999 settlement volume'
  const originalOtherClaims=initial.claims.slice(1)
  let reviews=0
  const result=await recoverEditorialEvidence({
    p,draft:initial,review:reviewed(initial),research:sourceResearch,
    verify:async prompt=>{
      reviews++
      assert.match(prompt,/independent second-pass GPIR image evidence reviewer/)
      assert.doesNotMatch(prompt,/9999 settlement volume/)
      return reviewed({...initial, claims:originalOtherClaims})
    }
  })
  assert.equal(reviews,1)
  assert.deepEqual(result.draft.claims,originalOtherClaims)
  assert.deepEqual(unsupportedNumericClaims(result.draft,result.review,sourceResearch),[])
  assert.deepEqual(result.draft.claims[0].evidenceIds,['SRC:ONE'])
  assert.deepEqual(result.draft.claims[1].evidenceIds,['SRC:TWO'])
})
test('insufficient supported claims fail closed rather than empty publication',async()=>{
  const initial=qualitativeDraft(5,15)
  initial.claims[0].text += ' 9999'
  let calls=0
  const result=await recoverEditorialEvidence({
    p,draft:initial,review:reviewed(initial),research:sourceResearch,
    verify:async()=>{calls++;throw Error('should not review insufficient evidence')}
  })
  assert.equal(calls,0)
  assert.equal(result.draft,initial)
  assert.deepEqual(unsupportedNumericClaims(result.draft,result.review,sourceResearch),[0])
})
test('insufficient independent cited perspectives fail closed',()=>{
  const initial=sourcedDraft()
  initial.claims[2].text += ' 9999'
  assert.equal(omitUnsupportedNumericClaims(initial,reviewed(initial),sourceResearch),null)
})
test('withheld final review blocks corrected article before Payload',async()=>{
  const initial=sourcedDraft()
  initial.claims[0].text += ' 9999'
  const result=await recoverEditorialEvidence({
    p,draft:initial,review:reviewed(initial),research:sourceResearch,
    verify:async()=>({
      status:'WITHHELD',supportedClaimCount:6,disputedClaims:[0],
      imageTextExcerpt:'Unreliable dashboard transcription'
    })
  })
  assert.throws(()=>buildReviewedSubmission(p,'gemini-3.5-flash-lite',result.draft,result.review,sourceResearch),
    /CLAIM_VERIFICATION_WITHHELD/)
})
test('withheld initial review cannot authorize omission or model calls',async()=>{
  const initial=sourcedDraft()
  initial.claims[0].text += ' 9999'
  let calls=0
  const result=await recoverEditorialEvidence({
    p,draft:initial,review:{...reviewed(initial),status:'WITHHELD',disputedClaims:[0]},research:sourceResearch,
    verify:async()=>{calls++;throw Error('unexpected verification')}
  })
  assert.equal(calls,0)
  assert.equal(result.draft,initial)
})

test('M44 valid structured claim output does not trigger a second model call',async()=>{
  const draft={claims:Array.from({length:7},(_,i)=>({text:'Verified independent insight '+i,evidenceIds:['DASHBOARD']}))}
  let calls=0
  const result=await ensureStructuredClaims({p,draft,research:[],
    regenerate:async()=>{calls++;throw Error('not needed')}})
  assert.equal(calls,0)
  assert.equal(result.draft,draft)
  assert.equal(result.repaired,false)
})
test('M44 one-claim draft gets exactly one source-restricted structural correction',async()=>{
  const draft={claims:[{text:'Single research claim',evidenceIds:['DASHBOARD']}]}
  const corrected={claims:Array.from({length:7},(_,i)=>({text:'Distinct insight '+i,evidenceIds:['DASHBOARD']}))}
  let calls=0
  const result=await ensureStructuredClaims({p,draft,research:[{
    id:'SRC:OFFICIAL:abcd123456',excerpt:'Official approved evidence'
  }],regenerate:async prompt=>{
    calls++
    assert.match(prompt,/STRUCTURE CORRECTION/)
    assert.match(prompt,/7 to 10 SEPARATE substantive claims/)
    assert.match(prompt,/A word limit is NOT imposed/)
    return corrected
  }})
  assert.equal(calls,1)
  assert.equal(result.repaired,true)
  assert.deepEqual(result.draft,corrected)
})
test('M44 structural recovery fails closed after a single noncompliant correction',async()=>{
  let calls=0
  await assert.rejects(ensureStructuredClaims({p,draft:{claims:[]},research:[],
    regenerate:async()=>{calls++;return {claims:[{text:'one assertion'}]}}}),
    /CLAIMS_UNBOUNDED/)
  assert.equal(calls,1)
})
test('M44 does not bypass independent verification or evidence validation after repair',async()=>{
  const revised={claims:Array.from({length:7},(_,i)=>({
    text:'Supported context '+i,evidenceIds:['DASHBOARD'],kind:'OBSERVED'
  }))}
  const {draft}=await ensureStructuredClaims({p,draft:{claims:[]},research:[],
    regenerate:async()=>revised})
  assert.throws(()=>buildReviewedSubmission(p,'test-model',draft,{
    status:'WITHHELD',supportedClaimCount:7,disputedClaims:[0],
    imageTextExcerpt:'Appropriate visible source text'
  }),/CLAIM_VERIFICATION_WITHHELD/)
})

test('M44 preserves supported source claims and re-reviews after whole-numeric-claim omission',async()=>{
  const initial=sourcedDraft()
  initial.claims[0].text += ' 9999'
  let reviews=0,regenerations=0
  const result=await resolveRemainingNumericClaims({
    p,draft:initial,review:reviewed(initial),research:sourceResearch,
    regenerate:async()=>{regenerations++;throw Error('no regeneration should be needed')},
    verify:async prompt=>{
      reviews++
      assert.doesNotMatch(prompt,/9999/)
      return reviewed({...initial,claims:initial.claims.slice(1)})
    }
  })
  assert.equal(regenerations,0)
  assert.equal(reviews,1)
  assert.equal(result.draft.claims.length,6)
  assert.deepEqual(unsupportedNumericClaims(result.draft,result.review,sourceResearch),[])
})
test('M44 one evidence-only regeneration when numerical omission leaves too few claims',async()=>{
  const initial=sourcedDraft()
  initial.claims[2].text+=' 9999'
  const corrected=sourcedDraft()
  let regenerated=0,reviewedAgain=0
  const result=await resolveRemainingNumericClaims({
    p,draft:initial,review:reviewed(initial),research:sourceResearch,
    regenerate:async prompt=>{
      regenerated++
      assert.match(prompt,/Do not include any digits, quantities/)
      return corrected
    },
    verify:async prompt=>{
      reviewedAgain++
      assert.match(prompt,/independent second-pass GPIR image evidence reviewer/)
      return reviewed(corrected)
    }
  })
  assert.equal(regenerated,1)
  assert.equal(reviewedAgain,1)
  assert.equal(result.draft,corrected)
  assert.deepEqual(unsupportedNumericClaims(result.draft,result.review,sourceResearch),[])
})
test('M44 a failed final independent review still prevents publication',async()=>{
  const initial=sourcedDraft()
  initial.claims[2].text+=' 9999'
  const corrected=sourcedDraft()
  let requests=0
  const result=await resolveRemainingNumericClaims({
    p,draft:initial,review:reviewed(initial),research:sourceResearch,
    regenerate:async()=>{requests++;return corrected},
    verify:async()=>({status:'WITHHELD',disputedClaims:[0],supportedClaimCount:6,imageTextExcerpt:'Unclear source'})
  })
  assert.equal(requests,1)
  assert.throws(()=>buildReviewedSubmission(p,'test-model',result.draft,result.review,sourceResearch),
    /CLAIM_VERIFICATION_WITHHELD/)
})
test('M44 does not regenerate when independent original review was withheld',async()=>{
  const draft=sourcedDraft()
  draft.claims[2].text+=' 9999'
  let calls=0
  const result=await resolveRemainingNumericClaims({
    p,draft,review:{...reviewed(draft),status:'WITHHELD',disputedClaims:[2]},
    research:sourceResearch,
    regenerate:async()=>{calls++;throw Error('unsafe regeneration')},
    verify:async()=>{calls++;throw Error('unsafe verification')}
  })
  assert.equal(calls,0)
  assert.equal(result.draft,draft)
})

test('M44 advances the pending editorial backlog instead of replaying the two pilot exceptions', () => {
  const pilot={...p,sourceFingerprint:'c'.repeat(64),editorialState:'PUBLISHED_EVIDENCED'}
  const acceptance={...p,publicationId:'VK-GPIR-P-000000000078-6',
    canonicalUrl:'https://fintechoisis.com/stable-coin-global-chain-09-07-2026/',
    title:'Stable Coin Global Chain',sourceFileName:'stablecoin-on-offramp.jpg',
    sourceFingerprint:'d'.repeat(64),editorialState:'PUBLISHED_EVIDENCED'}
  const pending=Array.from({length:5},(_,i)=>({
    ...p, publicationId:'VK-GPIR-P-'+String(180+i).padStart(12,'0')+'-1',
    title:'Approved Payments Dashboard '+i,sourceFileName:'approved-dashboard-'+i+'.jpg',
    sourceFingerprint:null,editorialState:null
  }))
  for(const eventName of ['push','schedule','workflow_dispatch']){
    const result=selectM44EditorialCandidates([pilot,acceptance,...pending],
      {max:4,runNumber:1,eventName})
    assert.equal(result.length,4)
    assert.ok(result.every(item=>pending.some(x=>x.publicationId===item.publicationId)),
      'published acceptance editions cannot displace the pending batch')
  }
  const allDone=[pilot,acceptance].map(item=>({...item,sourceFingerprint:'f'.repeat(64)}))
  assert.equal(selectM44EditorialCandidates(allDone,{max:4,runNumber:1,eventName:'push'}).length,2,
    'completed catalogue can be rechecked once backlog clears')
})

test('M44 prioritizes pending executive summaries before already published research rechecks', () => {
  const completed = {...p,publicationId:'VK-GPIR-P-000000000084-4',
    sourceFingerprint:'a'.repeat(64),editorialState:'PUBLISHED_EVIDENCED'}
  const waiting = [
    {...p,publicationId:'VK-GPIR-P-000000000086-9',
      sourceFingerprint:null,editorialState:null},
    {...p,publicationId:'VK-GPIR-P-000000000087-7',
      sourceFingerprint:null,editorialState:'VALIDATED_DRAFT'}
  ]
  // The normal backlog rotation must work for every event type.
  for (const eventName of ['schedule','workflow_dispatch']) {
    const result = selectM44EditorialCandidates([completed,...waiting],
      {max:4,runNumber:4,eventName})
    assert.deepEqual(new Set(result.map(x=>x.publicationId)),
      new Set(waiting.map(x=>x.publicationId)))
    assert.equal(result.length,2)
  }
  assert.deepEqual(selectM44EditorialCandidates([completed],{max:4,runNumber:5,eventName:'schedule'})
    .map(x=>x.publicationId),[completed.publicationId])
})
test('M44 rotates across all waiting candidates while preserving bounded batch size',()=>{
  const candidates = Array.from({length:7},(_,i)=>({
    ...p,publicationId:'VK-GPIR-P-'+String(120+i).padStart(12,'0')+'-1',
    sourceFingerprint:null,editorialState:null
  }))
  const a=selectM44EditorialCandidates(candidates,{max:4,runNumber:1,eventName:'schedule'})
  const b=selectM44EditorialCandidates(candidates,{max:4,runNumber:2,eventName:'schedule'})
  assert.equal(a.length,4)
  assert.equal(b.length,4)
  assert.notDeepEqual(a.map(x=>x.publicationId),b.map(x=>x.publicationId))
  assert.equal(new Set([...a,...b].map(x=>x.publicationId)).size,7)
})

test('M44 profile prompt requires topic-specific, corridor-correct and evidence-based narrative',async()=>{
  const {readFile}=await import('node:fs/promises')
  const source=await readFile(new URL('../scripts/m44/editorial-agent.mjs',import.meta.url),'utf8')
  for(const text of [
    'Build an individual executive profile of THIS publication',
    'For country-specific inward C2C dashboards',
    'never silently import outbound, B2B, B2C',
    'Do not repeat a provider or MTO list from another country',
    'not a generic country-remittance template'
  ]) assert.ok(source.includes(text),text)
  assert.ok(source.includes('INSUFFICIENT_APPROVED_TOPIC_RESEARCH'))
  assert.ok(source.includes('PUBLISHED_EVIDENCED'))
})

test('M44 navigation advisory is read-only, owner-gated and uses approved routes',()=>{
 const r=inspectM44Navigation()
 assert.equal(r.mode,'READ_ONLY')
 assert.equal(r.approvalRequired,true)
 assert.ok(Array.isArray(r.recommendations))
 for(const item of r.recommendations){
   assert.equal(item.decision,'OWNER_REVIEW')
   assert.equal(item.approvalRequired,true)
   assert.equal(item.mutationsApplied,0)
 }
})

test('global RTP publication scope follows dashboard identity, not APAC/GCC news excerpts',()=>{
 const global={...p,publicationId:'VK-GPIR-P-000000000091-9',
  title:'Global Cross-Border RTP Corridors Dashboard',
  canonicalUrl:'https://fintechoisis.com/global-cross-border-rtp-corrdiors-dashboard-10-07-2026/'}
 assert.equal(editorialScope(global),'GLOBAL_THEMATIC')
 assert.equal(editorialScope({...p,title:'UAE P2P Remittances Overview'}),'PUBLICATION_SPECIFIC')
 assert.equal(editorialScope({...p,title:'Europe / SEPA — Inward C2C Payments Overview'}),'REGIONAL')
 const local=Array.from({length:7},(_,i)=>({text:i%2?'GCC payments routing':'APAC settlement partners'}))
 assert.equal(globalScopeMismatch(global,{claims:local}),true)
 const relevant=[
  {text:'Global cross-border RTP interoperability depends on multi-jurisdictional network standards.'},
  {text:'Worldwide instant-payment connectivity requires settlement and liquidity coordination.'},
  {text:'APAC adoption is a regional case study, not a proxy for the entire market.'},
  {text:'GCC participants illustrate regional design limitations.'},
  {text:'A relevant central-bank source discusses settlement risk.'},
 ]
 assert.equal(globalScopeMismatch(global,{claims:relevant}),false)
 assert.equal(globalScopeMismatch({...p,title:'UAE P2P Remittances Overview'}, {claims:local}),false)
 assert.notEqual(evidenceFingerprint(global),evidenceFingerprint({...global,title:'Regional RTP Overview',canonicalUrl:'https://fintechoisis.com/regional-rtp-overview/'}))
})

test('M44 editorial slots are reserved for independently corroborated evidence, not withheld rotation',async()=>{
 const publication=(n)=>({...p,publicationId:'VK-GPIR-P-'+String(n).padStart(12,'0')+'-1',
  title:'Global cross border remittance',sourceFileName:'global.jpg',editorialState:null})
 const publications=Array.from({length:12},(_,i)=>publication(i+1))
 const searched=[]
 const eligible=await selectEvidenceReadyEditorial(publications,{max:3,runNumber:1},async item=>{
  searched.push(item.publicationId)
  const n=Number(item.publicationId.match(/-(\d{12})-1$/)[1])
  return n%3===0
   ? [{id:'SRC:ABC-001:1234567890'},{id:'STAT:WORLD-BANK-RPW-001:3e8c8b8e-3e4c-4d2f-9c52-cb77ad183d19'}]
   : [{id:'SRC:ABC-001:1234567890'},{id:'SRC:ABC-001:abcdef1234'}]
 })
 assert.equal(eligible.eligible.length,3)
 assert.equal(eligible.screened,9)
 assert.equal(eligible.lackingEvidence,6)
 assert.equal(eligible.preflightErrors,0)
 assert.equal(searched.length,9)
 assert.equal(eligible.researched.size,3)
 assert.ok(eligible.eligible.every(item=>Number(item.publicationId.match(/-(\d{12})-1$/)[1])%3===0))
})
test('M44 evidence preflight honors owner exclusions and does not bypass unavailable source authority',async()=>{
 let calls=0
 const approved={...p,editorialState:null}
 const excluded={...p,publicationId:'VK-GPIR-P-000000000088-1',title:'Singapore C2C'}
 const result=await selectEvidenceReadyEditorial([excluded,approved],{max:8,runNumber:1},async()=>{
  calls++;throw Error('source unavailable')
 })
 assert.equal(calls,1)
 assert.equal(result.eligible.length,0)
 assert.equal(result.preflightErrors,1)
 assert.equal(result.screened,1)
})

test('M44 rechecks known corrupted fraud/G2G editions without displacing the approved backlog',async()=>{
 const fraud={...p,publicationId:'VK-GPIR-P-000000000086-9',
  title:'Global Cross-Border Money Movement Fraud & Scam Intelligence Dashboard',
  editorialState:'PUBLISHED_EVIDENCED',sourceFingerprint:'old'}
 const g2g={...p,publicationId:'VK-GPIR-P-000000000083-6',
  title:'Global G2G Cross Border Money Movement (Fiat Only)',
  editorialState:'PUBLISHED_EVIDENCED',sourceFingerprint:'old'}
 const regular={...p,publicationId:'VK-GPIR-P-000000000084-4',editorialState:null}
 const inspected=[]
 const result=await selectEvidenceReadyEditorial([regular,g2g,fraud],{max:2,runNumber:46},async item=>{
  inspected.push(item.publicationId)
  return item.publicationId===g2g.publicationId?[]:[
   {id:'SRC:PYMNTS-GLOBAL-004:1111111111',sourceSha256:'1'.repeat(64)},
   {id:'SRC:FINTECHNEWS-SG-008:2222222222',sourceSha256:'2'.repeat(64)}
  ]
 })
 assert.equal(inspected[0],g2g.publicationId)
 assert.equal(inspected[1],fraud.publicationId)
 assert.equal(result.eligible[0].publicationId,fraud.publicationId)
 assert.equal(result.eligible[1].publicationId,regular.publicationId)
})

test('pending G2G remains in the ordinary evidence queue until it is governed-published',async()=>{
 const g2g={...p,publicationId:'VK-GPIR-P-000000000083-6',
  title:'Global G2G Cross Border Money Movement (Fiat Only)',editorialState:null}
 let calls=0
 const result=await selectEvidenceReadyEditorial([g2g],{max:8,runNumber:1},async()=>{
  calls++
  return [
   {id:'SRC:PYMNTS-GLOBAL-004:1111111111',sourceSha256:'1'.repeat(64)},
   {id:'SRC:FINTECHNEWS-SG-008:2222222222',sourceSha256:'2'.repeat(64)}
  ]
 })
 assert.equal(calls,1)
 assert.equal(result.screened,1)
 assert.equal(result.eligible[0].publicationId,g2g.publicationId)
})

test('43-edition quality screening reports each approved candidate and exact citation defects',()=>{
 const all=Array.from({length:43},(_,i)=>({
   publicationId:'VK-GPIR-P-'+String(i+1).padStart(12,'0')+'-1',
   qualityAudit:{governedPublished:i<20,issues:i<5?['ARTICLE_TITLE_MISSING']:[]}
 }))
 const audit=summarizeM44EditorialQuality(all)
 assert.equal(audit.reviewed,43)
 assert.equal(audit.governedPublished,20)
 assert.equal(audit.reviewRequired,5)
 assert.equal(audit.screensPassed,38)
 assert.equal(audit.issueCounts.ARTICLE_TITLE_MISSING,5)
 assert.equal(audit.findings.length,5)
 assert.equal(audit.method,'AUTOMATED_SCREENING_NOT_INDEPENDENT_FACT_VERIFICATION')
})

test('owner approval only for strategic or destructive editorial changes; routine defects auto-route',()=>{
 const routine=classifyM44EditorialException(['ARTICLE_TITLE_MISSING','SUMMARY_NOT_GOVERNED_PUBLISHED'])
 assert.equal(routine.route,'AUTONOMOUS_REMEDIATION')
 const strategic=classifyM44EditorialException(['TITLE_EDITORIAL_TYPO','CHANGE_CANONICAL_TAXONOMY'])
 assert.equal(strategic.route,'OWNER_APPROVAL_REQUIRED')
 assert.deepEqual(strategic.issues,['CHANGE_CANONICAL_TAXONOMY'])
})
test('M44 selects eight evidence-cited published editions for automatic citation metadata repair without owner approval',()=>{
 const all=Array.from({length:22},(_,i)=>({
  ...p,publicationId:'VK-GPIR-P-'+String(i+1).padStart(12,'0')+'-1',
  editorialState:'PUBLISHED_EVIDENCED',
  qualityAudit:{governedPublished:true,issues:['ARTICLE_TITLE_MISSING']}
 }))
 const selected=selectM44CitationRepairs(all,{max:8,runNumber:1})
 assert.equal(selected.length,8)
 assert.equal(new Set(selected.map(x=>x.publicationId)).size,8)
 assert.equal(selectM44CitationRepairs(all,{max:8,runNumber:2})[0].publicationId,all[8].publicationId)
 const safe={...all[0],qualityAudit:{governedPublished:true,issues:[]}}
 const draft={...all[1],qualityAudit:{governedPublished:false,issues:['ARTICLE_TITLE_MISSING']}}
 assert.deepEqual(selectM44CitationRepairs([safe,draft],{max:8,runNumber:1}),[])
})

test('M44 editorial receipts remain separate from independently verified Payload Secondary BCP', () => {
  const agentSource = readFileSync(new URL('../scripts/m44/editorial-agent.mjs', import.meta.url), 'utf8')
  const workflow = readFileSync(new URL('../.github/workflows/m44-dashboard-editorial.yml', import.meta.url), 'utf8')
  const m40 = readFileSync(new URL('../.github/workflows/m40-contentful-editorial-draft-handoff.yml', import.meta.url), 'utf8')
  const reconciler = readFileSync(new URL('../scripts/m44/reconcile-payload-bcp.mjs', import.meta.url), 'utf8')
  assert.match(agentSource, /item\.status === 'CITATIONS_REPAIRED' && item\.repairedCount > 0/)
  assert.match(agentSource, /repaired_count=/)
  const editorial = workflow.split('  editorial:\n')[1]?.split('\n  audit-contentful-capacity:\n')[0]
  const bcp = workflow.split('\n  payload-bcp-reconciliation:\n')[1]?.split('\n  recover-existing-editions:\n')[0]
  assert.ok(editorial && bcp, 'editorial and independent secondary reconciliation jobs must exist')
  assert.match(editorial, /published_count: \$\{\{ steps\.publish\.outputs\.published_count \}\}/)
  assert.match(editorial, /repaired_count: \$\{\{ steps\.publish\.outputs\.repaired_count \}\}/)
  assert.match(editorial, /affected_publication_ids: \$\{\{ steps\.publish\.outputs\.affected_publication_ids \}\}/)
  assert.match(editorial, /Generate, independently challenge, validate and publish authorized dashboard summaries/)
  assert.doesNotMatch(workflow, /run: node scripts\/m41\/sync-site-bcp\.cjs/)
  assert.doesNotMatch(workflow, /GPIR_CONTENTFUL_BCP_WRITES_AUTHORIZED/)
  assert.match(bcp, /needs: \[deploy-existing-payload-worker, connect-secondary-payload-worker, editorial\]/)
  assert.match(bcp, /needs\.editorial\.result == 'success'/)
  assert.match(bcp, /github\.event_name == 'schedule'/)
  assert.match(bcp, /group: gpir-payload-secondary-reconciliation/)
  assert.match(bcp, /node scripts\/m44\/reconcile-payload-bcp\.mjs/)
  assert.match(bcp, /GPIR_BCP_READ_SECRET:/)
  assert.match(bcp, /set -o pipefail/)
  assert.doesNotMatch(bcp, /continue-on-error: true/)
  assert.match(m40, /GPIR_EDITORIAL_SOURCE: payload/)
  assert.match(m40, /group: gpir-payload-secondary-reconciliation/)
  assert.match(m40, /node scripts\/m44\/reconcile-payload-bcp\.mjs/)
  assert.doesNotMatch(m40, /CONTENTFUL_MANAGEMENT_TOKEN|GPIR_CONTENTFUL_BCP_WRITES_AUTHORIZED|sync-site-bcp\.cjs/)
  assert.match(reconciler, /r\.fingerprint === p\.sourceFingerprint/)
  assert.match(reconciler, /await readSecondary\(readerEnv, p, fetchImpl\)/)
  assert.match(reconciler, /digest\(replica\) !== r\.secondary\.digest/)
  assert.match(reconciler, /result\.verified !== result\.eligible\) process\.exitCode = 1/)
})

test('M44 research numeric preflight accepts only exact numerals from cited approved evidence', () => {
  const sources=[{id:'SRC:A',excerpt:'Bank report identifies 2025 corridor flows.'},
    {id:'SRC:B',excerpt:'Survey measured 12% faster settlement.'}]
  const draft={claims:[
    {text:'The corridor assessment concerns 2025.',evidenceIds:['SRC:A']},
    {text:'The corridor assessment claims 12% faster settlement.',evidenceIds:['SRC:A']},
    {text:'The verified survey measures 12% faster settlement.',evidenceIds:['SRC:B']},
    {text:'The dashboard shows 2026 settlement values.',evidenceIds:['DASHBOARD']},
    {text:'The report asserts a 9999 transfer count.',evidenceIds:['SRC:UNKNOWN']},
    {text:'Qualitative remittance interoperability supports payments.',evidenceIds:['SRC:A']}
  ]}
  assert.deepEqual(unsupportedResearchNumericClaims(draft,sources),[1,4])
  assert.deepEqual(unsupportedResearchNumericClaims({claims:[draft.claims[3]]},sources),[],
    'dashboard image numbers are not silently marked externally verified')
})

test('M44 repairs unsupported external numbers once before independent vision and never fabricates sources',async()=>{
  const research=[{id:'SRC:A',excerpt:'Bank confirms remittance network interoperability.'},
    {id:'SRC:B',excerpt:'Regulator confirms settlement governance.'}]
  const draft={claims:Array.from({length:7},(_,i)=>({
    text:i===0?'Unverified volume was 9999 transfers.':'Qualitative remittance interoperability.',
    evidenceIds:i===0?['SRC:A']:[i===2?'SRC:B':'SRC:A']}))}
  let calls=0
  const result=await preflightResearchNumbers({p,draft,research,regenerate:async prompt=>{
    calls++
    assert.match(prompt,/EVIDENCE-BOUND NUMERIC CORRECTION/)
    assert.match(prompt,/Do not invent external facts/)
    return {claims:draft.claims.map((claim,i)=>i===0?{...claim,text:'The bank confirms network interoperability.'}:claim)}
  }})
  assert.equal(calls,1)
  assert.equal(result.repaired,true)
  assert.deepEqual(unsupportedResearchNumericClaims(result.draft,research),[])
  assert.equal(result.draft.claims[2].evidenceIds[0],'SRC:B')
  await assert.rejects(preflightResearchNumbers({p,draft,research,
    regenerate:async()=>draft}),/NUMERIC_CLAIM_UNSUPPORTED_PREFLIGHT/)
  const clean=await preflightResearchNumbers({p,draft:result.draft,research,
    regenerate:async()=>{throw Error('unexpected duplicate correction')}})
  assert.equal(clean.repaired,false)
})

test('M44 numeric preflight withholds unsupported corrections before any Payload submission',async()=>{
  const research=[{id:'SRC:A',excerpt:'The report documents payment operations.'}]
  const draft={claims:[{text:'Invented statistic 654321.',evidenceIds:['SRC:A']},
    ...Array.from({length:5},()=>({text:'The payments context is institutional.',evidenceIds:['SRC:A']}))]}
  await assert.rejects(preflightResearchNumbers({p,draft,research,
    regenerate:async()=>({claims:[{text:'Still 654321.',evidenceIds:['SRC:A']}]})}),
  /NUMERIC_CLAIM_UNSUPPORTED_PREFLIGHT/)
})

test('M44 autonomously selects only authorized published typo candidates without duplicate title updates',()=>{
 const record=(id,issues)=>({publicationId:id,publicationStatus:'CURRENT',validationStatus:'PASS',
  publicationType:'Research Publication',sourceHash:'a'.repeat(64),
  reconciliationHash:'b'.repeat(64),sourceFileId:'abcdefghijklmnop',
  title:'Topic',canonicalUrl:'https://fintechoisis.com/topic/',
  qualityAudit:{issues}})
 const rows=[record('VK-GPIR-P-000000000091-9',['TITLE_EDITORIAL_TYPO']),
  record('VK-GPIR-P-000000000086-9',['TITLE_EDITORIAL_TYPO']),
  record('VK-GPIR-P-000000000083-6',['SUMMARY_NOT_GOVERNED_PUBLISHED'])]
 const selected=selectM44TitleRepairs(rows,{max:4})
 assert.deepEqual(selected.map(x=>x.publicationId),rows.slice(0,2).map(x=>x.publicationId))
})

test('M44 prioritizes mismatched published country summaries for independently evidenced correction',async()=>{
 const a='a'.repeat(64),b='b'.repeat(64)
 const row=(id,published,issues=[])=>({publicationId:id,
   title:'Country intelligence',canonicalUrl:'https://fintechoisis.com/country/',
   sourceHash:a,reconciliationHash:b,sourceFileId:'abcdefghijklmnopqrstu',
   editorialState:published?'PUBLISHED_EVIDENCED':null,
   qualityAudit:{issues},sourceFingerprint:null})
 const wrong=row('VK-GPIR-P-000000000070-3',true,['COUNTRY_DASHBOARD_SUBJECT_MISSING'])
 const pending=row('VK-GPIR-P-000000000071-1',false,['SUMMARY_NOT_GOVERNED_PUBLISHED'])
 const evidence=[
   {id:'SRC:A:aaa',sourceSha256:'c'.repeat(64)},
   {id:'SRC:B:bbb',sourceSha256:'d'.repeat(64)}
 ]
 const result=await selectEvidenceReadyEditorial([wrong,pending],{max:2,runNumber:1},async()=>evidence)
 assert.deepEqual(result.eligible.map(p=>p.publicationId),[wrong.publicationId,pending.publicationId])
})

test('transcribe only exact HTTPS references visible in approved image; do not guess source homepages',async()=>{
 const urls=await extractApprovedDashboardCitationUrls(p,{mime:'image/jpeg',data:'AA'},
  async()=>({urls:['https://www.bis.org/report/2026','http://example.org/unsafe',
    'https://example.org/original','nonsense','https://www.bis.org/report/2026']}))
 assert.deepEqual(urls,['https://www.bis.org/report/2026','https://example.org/original'])
 assert.deepEqual(await extractApprovedDashboardCitationUrls(p,{},async()=>({urls:[]})),[])
 await assert.rejects(extractApprovedDashboardCitationUrls(p,{},async()=>({urls:'unverified'})),
  /DASHBOARD_REFERENCE_EXTRACTION_UNVERIFIED/)
})
test('previously approved incomplete edition enters original dashboard citation reconciliation pool',async()=>{
 const pending={...p,editorialState:null}
 const screened=await selectEvidenceReadyEditorial([pending],{max:4,runNumber:1},
  async()=>[{id:'SRC:ONE-001:aaaa',sourceSha256:'a'.repeat(64)}])
 assert.equal(screened.eligible.length,0)
 assert.equal(screened.missing.length,1)
 assert.equal(screened.missing[0].publication.publicationId,pending.publicationId)
})


test('completed editions release their slot until approved evidence changes', async()=>{
 const evidence=[
  {id:'SRC:ONE-001:1111111111',sourceSha256:'a'.repeat(64)},
  {id:'SRC:TWO-002:2222222222',sourceSha256:'b'.repeat(64)}
 ]
 const complete={...p,editorialState:'PUBLISHED_EVIDENCED',sourceFingerprint:evidenceFingerprint(p,evidence)}
 const pending={...p,publicationId:'VK-GPIR-P-000000000098-1'}
 const unchanged=await selectEvidenceReadyEditorial([complete,pending],{max:1},async()=>evidence)
 assert.deepEqual(unchanged.eligible,[pending])
 const revised=[evidence[0],{...evidence[1],sourceSha256:'c'.repeat(64)}]
 const changed=await selectEvidenceReadyEditorial([complete,pending],{max:1},async()=>revised)
 assert.deepEqual(changed.eligible,[complete])
})

test('early withholding checks discovery URLs against the approved archive without model usage', async()=>{
 const url='https://www.bis.org/stablecoin-remittance'
 let exactLookups=0
 const fetchImpl=async (input,options)=>{
  const request=new URL(input)
  const respond=(body)=>new Response(JSON.stringify(body))
  if(request.pathname==='/api/release/m44-editorial'){
   assert.equal(JSON.parse(options.body).action,'candidates')
   return respond({status:'CANDIDATES',publications:[p]})
  }
  if(request.pathname.endsWith('/source_registry'))return respond([
   {source_id:'BIS-001',source_name:'BIS',source_status:'GREEN',trust_tier:'T1'}
  ])
  if(request.pathname.endsWith('/intelligence_raw_ingestion'))return respond([
   {source_id:'BIS-001',canonical_url:url}
  ])
  if(request.pathname.endsWith('/intelligence_candidates'))return respond([])
  if(request.pathname.endsWith('/global_announcements')){
   if(request.searchParams.has('canonical_url')){
    assert.equal(request.searchParams.get('canonical_url'),'eq.'+url)
    assert.equal(request.searchParams.get('publication_status'),'eq.approved')
    exactLookups++
   }
   return respond([])
  }
  assert.fail('Unexpected request to '+request.hostname)
 }
 const result=await run({
  PAYLOAD_RELEASE_API_KEY:'fixture',GPIR_DRIVE_WIF_ACCESS_TOKEN:'fixture',GEMINI_API_KEY:'fixture',
  GPIR_M44_EDITORIAL_APPLY:'true',GPIR_M44_EDITORIAL_BATCH:'1',
  PAYLOAD_PUBLIC_SERVER_URL:'https://payload.invalid',
  GPIR_CORE_SUPABASE_URL:'https://fixture.supabase.co',GPIR_CORE_SUPABASE_SECRET_KEY:'fixture'
 },fetchImpl)
 assert.equal(exactLookups,1)
 assert.equal(result.examined,0)
 assert.equal(result.receipts[0].reason,'DASHBOARD_REFERENCES_NOT_YET_INDEPENDENTLY_APPROVED')
 assert.equal(result.receipts[0].evidenceDiscovery.potentialSources,1)
 assert.equal(result.receipts[0].evidenceDiscovery.lookupUrls,undefined)
})

test('routine editorial run never researches or repairs already governed-published editions', async()=>{
 const completed={...p,publicationId:'VK-GPIR-P-000000000086-9',editorialState:'PUBLISHED_EVIDENCED',
   sourceFingerprint:'f'.repeat(64),qualityAudit:{governedPublished:true,issues:['COUNTRY_DASHBOARD_SUBJECT_MISSING','ARTICLE_TITLE_MISSING','TITLE_EDITORIAL_TYPO']}}
 const legacy={...completed,publicationId:'VK-GPIR-P-000000000085-1',editorialState:null}
 const calls=[]
 const result=await run({PAYLOAD_RELEASE_API_KEY:'fixture',GPIR_DRIVE_WIF_ACCESS_TOKEN:'fixture',GEMINI_API_KEY:'fixture',
   GPIR_M44_EDITORIAL_APPLY:'true',PAYLOAD_PUBLIC_SERVER_URL:'https://payload.invalid'},async(input,options)=>{
   const url=new URL(input);const body=JSON.parse(options.body);calls.push(body.action)
   assert.equal(url.pathname,'/api/release/m44-editorial');assert.equal(body.action,'candidates')
   return new Response(JSON.stringify({status:'CANDIDATES',publications:[completed,legacy]}))
 })
 assert.deepEqual(calls,['candidates'])
 assert.equal(result.pendingCount,0)
 assert.equal(result.skippedGovernedPublished,2)
 assert.equal(result.examined,0)
 assert.deepEqual(result.receipts,[])
 assert.deepEqual(result.titleRepairReceipts,[])
 assert.deepEqual(result.citationRepairReceipts,[])
})

test('dashboard-grounded summary is scoped to pending approved originals and never requires external claims', () => {
  const pending={...p,publicationId:'VK-GPIR-P-000000000070-3',title:'Hong Kong inward C2C'}
  const claims=Array.from({length:5},(_,i)=>({text:'Hong Kong dashboard observation '+['one','two','three','four','five'][i],kind:'OBSERVED',evidenceIds:['DASHBOARD']}))
  const review={status:'PASS',supportedClaimCount:5,disputedClaims:[],imageTextExcerpt:'Hong Kong dashboard observations'}
  assert.equal(dashboardSummaryEligible(pending),true)
  assert.equal(dashboardSummaryEligible(p),false)
  assert.equal(dashboardSummaryEligible({...pending,editorialState:'PUBLISHED_EVIDENCED'}),false)
  assert.equal(dashboardSummaryEligible({...pending,publicationId:'VK-GPIR-P-000000000069-5',title:'Saudi Arabia'}),false)
  assert.match(dashboardSummaryPrompt(pending),/Do not retrieve or invent external data/)
  assert.equal(dashboardClaimsOnly({claims}),true)
  const submission=buildReviewedSubmission(pending,'model',{claims},review,[],{dashboardOnly:true})
  assert.equal(submission.evidenceBasis,'APPROVED_DASHBOARD_ONLY')
  assert.equal(submission.evidence.length,1)
  assert.throws(()=>buildReviewedSubmission(pending,'model',{claims}, {...review,status:'WITHHELD'},[],{dashboardOnly:true}),/CLAIM_VERIFICATION_WITHHELD/)
  const external={claims:[{...claims[0],evidenceIds:['SRC:FAKE']},...claims.slice(1)]}
  assert.throws(()=>buildReviewedSubmission(pending,'model',external,review,[],{dashboardOnly:true}),/DASHBOARD_SUMMARY_SCOPE_INVALID/)
  assert.throws(()=>buildReviewedSubmission(p,'model',{claims},review,[],{dashboardOnly:true}),/DASHBOARD_SUMMARY_SCOPE_INVALID/)
})

test('BCP independently verifies an approved original before an editorial summary exists', async () => {
 const {reconcile}=await import('../scripts/m44/reconcile-payload-bcp.mjs')
 const {createHmac}=await import('node:crypto')
 const secret='x'.repeat(40), fingerprint='a'.repeat(64)
 const publicationId='VK-GPIR-P-000000000069-5',supabaseRecordId='11111111-1111-4111-8111-111111111111'
 const publication={publicationId,supabaseRecordId,fingerprint,record:{fields:{
   gpirPublicationId:publicationId,supabaseRecordId,publicationStatus:'CURRENT',validationStatus:'PASS'}}}
 const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v
 const canonical=JSON.stringify(stable(publication))
 const digest=createHash('sha256').update(canonical).digest('hex')
 const signature=createHmac('sha256',secret).update(canonical).digest('hex')
 const receipt=await reconcile({PAYLOAD_PUBLIC_SERVER_URL:'https://gpir-payload-cms.example.workers.dev',
   PAYLOAD_RELEASE_API_KEY:'mock',GPIR_BCP_READ_SECRET:secret},async(url,options)=>{
   const body=JSON.parse(options.body)
   if(body.action==='candidates')return Response.json({status:'CANDIDATES',count:1,publications:[{
      publicationId,supabaseRecordId,editorialState:null,sourceFingerprint:null,bcpFingerprint:fingerprint}]})
   if(body.action==='reconcile-payload-bcp')return Response.json({status:'BCP_SECONDARY_VERIFIED',publicationId,fingerprint,
     secondary:{outcome:'PAYLOAD_SECONDARY_VERIFIED',digest}})
   return Response.json({publication,integrity:{sha256:digest,signature}})
 })
 assert.equal(receipt.verified,1)
 assert.equal(receipt.receipts[0].deliveryStage,'APPROVED_ORIGINAL')
 assert.equal(receipt.receipts[0].independentReadback,true)
})
