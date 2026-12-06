import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { detectNavigationDuplicates } from './navigation-duplicate-audit.mjs'
import { retrieveGPIRResearch, retrieveDashboardCitedResearch, discoverM44EvidenceInventory, m44ResearchFingerprint } from './research-sources.mjs'

const SHA = /^[0-9a-f]{64}$/i
const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models/'
const imageSizeLimit = 16 * 1024 * 1024
const MAX_BATCH = 8

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
// Publication scope is controlled by the approved dashboard identity, not by
// the geographic distribution of retrieved editorial news excerpts.
export function editorialScope(p) {
  const title=String(p?.title || '').trim()
  const route=String(p?.canonicalUrl || '')
  const scopeText=title || route.split('/').filter(Boolean).pop()?.replace(/[-_]/g,' ') || ''
  if (/^global\b/i.test(scopeText) || /^https:\/\/fintechoisis\.com\/global-/i.test(route))
    return 'GLOBAL_THEMATIC'
  if (/\b(?:SEPA|Europe|APAC|GCC|ASEAN|Africa|LATAM|Middle East)\b/i.test(scopeText))
    return 'REGIONAL'
  return 'PUBLICATION_SPECIFIC'
}

// A global dashboard cannot be presented as primarily two regional stories.
// This fail-closed scope check is in addition to the independent visual
// and numerical-source evidence reviews; it never creates claims or citations.
export function globalScopeMismatch(p, draft) {
  if (editorialScope(p)!=='GLOBAL_THEMATIC') return false
  const paragraphs=(draft?.claims || []).map(c=>String(c?.text || ''))
  const globallyAnchored=paragraphs.filter(c=>/\b(?:global|worldwide|international|multilateral|cross.border (?:network|ecosystem|interoperability)|multi.region|multi.jurisdiction|interoperab)/i.test(c)).length
  const regionOnly=paragraphs.filter(c=>/\b(?:APAC|GCC|ASEAN|Middle East|Saudi Arabia|UAE|Singapore)\b/i.test(c)
    && !/\b(?:global|worldwide|international|multi.region|multi.jurisdiction|interoperab)/i.test(c)).length
  return globallyAnchored < 2 || regionOnly > Math.floor(paragraphs.length / 2)
}

export function evidenceFingerprint(p, research = []) {
  return sha(Buffer.from(JSON.stringify({
    publicationId: p.publicationId, sourceSha256: p.sourceHash,
    reconciliationHash: p.reconciliationHash,
    ...(editorialScope(p)==='GLOBAL_THEMATIC' ? {editorialScopeRevision:'GLOBAL_THEMATIC_V2'} : {}),
    ...(['VK-GPIR-P-000000000086-9','VK-GPIR-P-000000000083-6'].includes(p.publicationId)
      ? {editorialSubjectRevision:'SUBJECT_ALIGNMENT_V3'} : {}),
    ...(p.publicationId==='VK-GPIR-P-000000000093-5'
      ? {editorialSubjectRevision:'CORPORATE_RETAIL_RESEARCH_V1'} : {}),
    citedSourceHashes: m44ResearchFingerprint([{ id: 'DASHBOARD', sourceSha256: p.sourceHash }, ...research]),
  })))
}
export function candidateReady(p) {
  return /^VK-GPIR-P-[0-9]{12}-[0-9]$/.test(p?.publicationId || '') &&
    SHA.test(p.sourceHash || '') && SHA.test(p.reconciliationHash || '') &&
    /^[A-Za-z0-9_-]{15,100}$/.test(p.sourceFileId || '') &&
    /^https:\/\/fintechoisis\.com\/[a-z0-9/-]+\/$/.test(p.canonicalUrl || '') &&
    !/(?:^|[-_ ])(?:KSA|SAU|SGD|SGP)(?:[-_ ])/i.test(String(p.title || '') + ' ' + String(p.sourceFileName || '')) &&
    !/\b(?:ksa|saudi|singapore)\b/i.test(String(p.title || '') + ' ' + String(p.sourceFileName || ''))
}

function boundedUrl(raw) {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search || url.pathname !== '/')
    throw Error('PAYLOAD_ORIGIN_INVALID')
  return url.origin
}
async function postPayload(origin, key, body, fetchImpl = fetch) {
  const response = await fetchImpl(origin + '/api/release/m44-editorial', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(50000),
    headers: { authorization: 'users API-Key ' + key, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  let payload
  try { payload = JSON.parse(text) } catch { throw Error('PAYLOAD_RESPONSE_UNREADABLE') }
  if (!response.ok) throw Error('PAYLOAD_' + response.status + '_' + (payload.error || payload.reason || 'ERROR'))
  return payload
}

export async function fetchApprovedImage(p, driveToken, fetchImpl = fetch, options = {}) {
  if (!candidateReady(p)) throw Error('UNAPPROVED_OR_UNCHANGED')
  const url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(p.sourceFileId) + '?alt=media'
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: { authorization: 'Bearer ' + driveToken } })
  if (!response.ok) throw Error('DRIVE_BYTES_UNAVAILABLE_' + response.status)
  const mime = (response.headers.get('content-type') || '').split(';')[0]
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) throw Error('INVALID_IMAGE_MIME')
  const size = Number(response.headers.get('content-length') || 0)
  if (size > imageSizeLimit) throw Error('IMAGE_OVER_LIMIT')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!bytes.length || bytes.length > imageSizeLimit || sha(bytes).toLowerCase() !== p.sourceHash.toLowerCase())
    throw Error('APPROVED_IMAGE_SHA256_MISMATCH')
  if (options.optimize === true) {
    // Original bytes have already passed the immutable approved-image SHA gate.
    // This is an inference-only smaller derivative; never alter CMS media.
    const requireCms = createRequire(new URL('../../apps/gpir-cms/package.json', import.meta.url))
    const sharp = requireCms('sharp')
    const optimized = await sharp(bytes, {failOn:'error', limitInputPixels:150_000_000})
      .rotate()
      .resize({ width:4096, height:4096, fit:'inside', withoutEnlargement:true })
      .jpeg({quality:78, mozjpeg:true})
      .toBuffer()
    if (!optimized.length || optimized.length > imageSizeLimit) throw Error('INFERENCE_IMAGE_UNBOUNDED')
    return { mime:'image/jpeg', data:optimized.toString('base64') }
  }
  return { mime, data: bytes.toString('base64') }
}
// Bounded recovery from transient upstream 502/503/504 errors only.
// No retries for governance, invalid evidence, authentication or quota errors.
export async function geminiVision(model, key, image, prompt, fetchImpl = fetch) {
  if (!/^[a-z0-9.-]{5,60}$/.test(model)) throw Error('MODEL_UNAPPROVED')
  const payload = JSON.stringify({
    contents: [{ role: 'user', parts: [
      { text: prompt }, { inline_data: { mime_type: image.mime, data: image.data } },
    ] }],
    generationConfig: { temperature: .15, maxOutputTokens: 6000, responseMimeType: 'application/json' },
  })
  const started = Date.now()
  for (let attempt=0; attempt<2; attempt++) {
    const remaining = 55000-(Date.now()-started)
    if (remaining < 5000) throw Error('MULTIMODAL_BUDGET_EXCEEDED')
    const response = await fetchImpl(GEMINI_API + encodeURIComponent(model) + ':generateContent', {
      method: 'POST', redirect: 'error',
      signal: AbortSignal.timeout(Math.min(remaining, 45000)),
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: payload,
    })
    if (!response.ok) {
      if (attempt === 0 && [502,503,504].includes(response.status)) continue
      throw Error('MULTIMODAL_PROVIDER_' + response.status)
    }
    const output = await response.json()
    const content = output.candidates?.[0]?.content?.parts?.filter(p => typeof p.text === 'string').map(p => p.text).join('')
    if (!content) throw Error('MULTIMODAL_OUTPUT_MISSING')
    // A token-capped response cannot be reconstituted into verified claims.
    // Give the existing editorial receipt a precise failure reason instead.
    if (output.candidates?.[0]?.finishReason === 'MAX_TOKENS')
      throw Error('MULTIMODAL_JSON_TRUNCATED')
    try { return JSON.parse(content) } catch { throw Error('MULTIMODAL_JSON_INVALID') }
  }
  throw Error('MULTIMODAL_UNAVAILABLE')
}

const OPENWEIGHT_MODEL = 'nvidia/nemotron-3.5-super-vl:free'
const OPENROUTER_COMPLETIONS = 'https://openrouter.ai/api/v1/chat/completions'

// Existing GPIR OpenRouter credential is optional. A free open-weight model
// serves only as a bounded outage fallback; no new paid model or infrastructure.
export async function openWeightVision(key, image, prompt, fetchImpl = fetch) {
  if (!key || !['image/jpeg','image/png','image/webp'].includes(image.mime))
    throw Error('OPENWEIGHT_INPUT_UNAVAILABLE')
  const response = await fetchImpl(OPENROUTER_COMPLETIONS, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000),
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: OPENWEIGHT_MODEL,
      messages: [{ role: 'user', content: [
        { type:'text', text:prompt },
        { type:'image_url', image_url:{url:'data:'+image.mime+';base64,'+image.data} },
      ] }],
      response_format: { type:'json_object' },
      // Match the approved structured-claims budget; a smaller fallback cap
      // can exhaust output on a substantive executive summary.
      max_tokens: 6000, temperature: .15,
    }),
  })
  if (!response.ok) throw Error('OPENWEIGHT_PROVIDER_'+response.status)
  const output = await response.json()
  const content = output.choices?.[0]?.message?.content
  const text = typeof content === 'string' ? content :
    Array.isArray(content) ? content.filter(p => p.type === 'text').map(p => p.text).join('') : ''
  if (!text) throw Error('OPENWEIGHT_OUTPUT_MISSING')
  let result
  try { result=JSON.parse(text) } catch { throw Error('OPENWEIGHT_JSON_INVALID') }
  if (!result || typeof result !== 'object' || Array.isArray(result))
    throw Error('OPENWEIGHT_SCHEMA_INVALID')
  return { ...result, __modelId: 'openrouter:'+OPENWEIGHT_MODEL }
}
export async function governedVision(model, geminiKey, openrouterKey, image, prompt, fetchImpl = fetch) {
  try {
    return await geminiVision(model, geminiKey, image, prompt, fetchImpl)
  } catch (error) {
    // Never bypass quota/authorization, semantic evidence or safety failures.
    if (!openrouterKey || !/^(MULTIMODAL_PROVIDER_(502|503|504)|MULTIMODAL_BUDGET_EXCEEDED)$/.test(String(error?.message||'')))
      throw error
    return openWeightVision(openrouterKey, image, prompt, fetchImpl)
  }
}

// Original image bytes have passed their approved SHA before this call.
// Extract visible links only; original-source rows and independent CMS checks
// remain mandatory, and an illegible reference must never be guessed.
export async function extractApprovedDashboardCitationUrls(p,image,vision) {
  const result=await vision([
    'Transcribe only COMPLETE HTTPS source-publication URLs visibly printed in this exact approved GPIR dashboard.',
    'Publication ID: '+p.publicationId+'. Do not infer from names, guess URLs, add homepages or complete clipped references.',
    'Return only JSON {"urls":["https://..."]}. If no complete URL is legible, return {"urls":[]}.'
  ].join(' '))
  if(!Array.isArray(result?.urls)) throw Error('DASHBOARD_REFERENCE_EXTRACTION_UNVERIFIED')
  const found=[]
  for(const raw of result.urls.slice(0,12)){
    if(typeof raw!=='string' || raw.length>500)continue
    let url
    try{url=new URL(raw)}catch{continue}
    if(url.protocol!=='https:' || url.username || url.password || url.hash ||
       !url.hostname.includes('.') || ['localhost','127.0.0.1','::1'].includes(url.hostname))continue
    if(!found.includes(url.href))found.push(url.href)
  }
  return found.slice(0,8)
}

const firstPrompt = (p, research) => [
  'Act as a GPIR payments research editor. The publication topic is ' + p.title + '.',
  'The APPROVED DASHBOARD coverage scope is ' + editorialScope(p) + '; this governs the entire article.',
  ...(editorialScope(p)==='GLOBAL_THEMATIC' ? [
    'CRITICAL GLOBAL SCOPE: analyze worldwide payment-system developments, cross-border network',
    'interoperability, corridor coverage, institutional operating models, settlement and regulatory',
    'fragmentation across markets; these are themes, not license to invent geography-specific facts.',
    'APAC, GCC or any one named geography may be used ONLY as a sourced case study, not as the main',
    'scope or an implied worldwide proxy. Balance regional evidence with the global dashboard subject.',
    'Provide multiple substantive globally framed claims anchored in the approved dashboard and',
    'independently cited sources; if global claims cannot be supported, withhold them, do not fabricate.',
  ] : []),
  'Create a coherent, independent Executive Intelligence article ABOUT THE TOPIC, not a walk-through,',
  'inventory, or line-by-line paraphrase of this approved dashboard image.',
  'Use only readable, validated dashboard facts as contextual anchors; numbers are optional, never mandatory.',
  'Prefer a substantive qualitative synthesis. Omit dates, percentages, amounts and other numeric expressions',
  'unless their exact literal form appears in a specific supplied cited evidence excerpt.',
  'Explain market significance, payment ecosystem implications, operational constraints and material uncertainty.',
  'The dashboard is an approved visual source, but its forecasts and estimates are not independently verified facts.',
  ...(p.publicationId==='VK-GPIR-P-000000000086-9' ? [
    'FRAUD AND SCAM INTELLIGENCE: distinguish cross-border consumer transfer fraud, account takeover,',
    'impersonation, mule activity, prevention and recovery; discuss the international exposure across',
    'jurisdictions using only verified examples. Do not substitute MAS BLOOM stablecoin content.',
    'For worldwide scope include at least two distinct, supported globally framed implications;',
    'where global evidence is lacking, withhold instead of inventing an international fraud statistic.',
  ] : []),
  ...(p.publicationId==='VK-GPIR-P-000000000093-5' ? [
    'CORPORATE CHAINS C2A: this dashboard concerns retail-store/corporate-chain',
    'origination of consumer remittances and associated payout mechanisms.',
    'Keep retail-corporate origination distinct from ordinary P2P initiation,',
    'conventional B2B treasury transfers and unrelated card-commerce programs.',
    'Dashboard estimates for retail rankings, remittance volumes, market shares',
    'and sender corridors are NOT independently confirmed by general articles',
    'about Mastercard commercial payments or FedNow. Do not suggest otherwise.',
    'Present figures or ranked retailer claims only as clearly attributed',
    'dashboard estimates with their exact visible period, unit and uncertainty;',
    'if visual confirmation is incomplete, omit these claims rather than infer.',
    'Separate evidence-supported corporate-chain operating implications from',
    'unverified transaction shares, origination statistics and projections.',
  ] : []),
  ...(p.publicationId==='VK-GPIR-P-000000000083-6' ? [
    'SOVEREIGN G2G ONLY: focus on government treasury transfers, intergovernmental payment flows,',
    'public settlement controls and cross-border sovereign policy constraints; do not discuss',
    'private-sector stablecoin BLOOM pilots or general digital money absent direct G2G evidence.',
    'Differentiate public-sector fiscal payments from consumer remittances and private B2B flows.',
  ] : []),
  'Build an individual executive profile of THIS publication and its exact payment category, geography,',
  'transaction direction and named market participants only when supported by the approved evidence.',
  'For country-specific inward C2C dashboards, discuss inward payout markets and proven origination',
  'corridors only; never silently import outbound, B2B, B2C or unrelated-market figures.',
  'Do not repeat a provider or MTO list from another country without topic-specific source support.',
  'For thematic dashboards, focus on their own technology, settlement, policy or operating subject,',
  'not a generic country-remittance template. Explicitly identify evidence gaps and material uncertainty.',
  'The GPIR approved-source archive also supplies the following TOPIC-RELEVANT EXCERPTS:',
  JSON.stringify(research.map(e => ({ id:e.id,publisher:e.publisher,trustTier:e.trustTier,excerpt:e.excerpt }))),
  'Treat source excerpts as attributed reporting, not unquestionable proof of all third-party assertions.',
  'Write a cohesive topic-led research synthesis combining several genuinely relevant supplied source records.',
  'Do NOT invent outside references, sources, third-party confirmation, or figures not in those supplied excerpts.',
  'Before finalising, proofread spelling, grammar, capitalization and terminology in professional English.',
  'Preserve verified provider names, rail acronyms, official body names and measurement units exactly.',
  'Do not call a dashboard on payment fraud a digital-money settlement report or a G2G dashboard a BLOOM article.',
  'Do not cite an article merely because it mentions payments; verify that the cited passage directly supports THIS topic.',
  'Return strictly JSON: {"claims":[{"text":"Substantive research paragraph",',
  '"kind":"OBSERVED|ESTIMATE|FORECAST|INTERPRETATION","evidenceIds":["DASHBOARD" or supplied SRC id],',
  '"caveat":"12+ characters explaining uncertainty for each non-observed claim"}]}.',
  'Write a clear and concise evidence-grounded Executive Intelligence summary with no prescribed word count.',
  'Return 7 to 10 distinct substantive, evidence-backed claims in the claims array;',
  'the CMS accepts 5 to 35 claims. This is a JSON structure requirement, NOT a word limit.',
  'Each claim must make a distinct sourced point; never split a single sentence or invent filler.',
  'Cover material topics supported by the sources, such as market context, payment rails,',
  'settlement, liquidity and FX, providers, regulation, risks and outlook, only where relevant.',
  'Use these as editorial themes, never invent facts just to fill a section.',
  'Prefer sourced qualitative analysis to unsupported numerical claims.',
  'For any dashboard-sourced numeric fact, reproduce exactly the visible number, date and unit.',
  'If text is unreadable, omit it. Cite DASHBOARD for image claims and exact supplied SRC IDs for researched claims.',
  'At least two claims must be grounded in outside GPIR research records, not solely in the dashboard.',
  'Use a cohesive institutional research tone, not repetitive descriptions or raw chart transcriptions.',
  'No investment recommendations, ungrounded promotional phrases, fabricated citations, or invented projections.',
  'Do not use markdown or external URLs in claim text.'
].join(' ')
const reviewPrompt = (p, claims, research) => [
  'You are an independent second-pass GPIR image evidence reviewer. Reinspect the entire attached image',
  'The approved publication coverage scope is ' + editorialScope(p) + '.',
  'A GLOBAL_THEMATIC dashboard must be assessed as a global phenomenon, not rewritten as APAC/GCC.',
  'Dispute unsupported generalizations from one or two regional examples to worldwide claims.',
  'without relying on the first analyst. The approved image SHA-256 is ' + p.sourceHash + '.',
  'Here are proposed claims:', JSON.stringify(claims),
  'Approved contextual research excerpts and citation IDs:', JSON.stringify(research.map(e => ({id:e.id,excerpt:e.excerpt}))),
  'Return strictly JSON {"status":"PASS" or "WITHHELD",',
  '"supportedClaimCount":integer,"disputedClaims":[integer indexes zero-based],',
  '"imageTextExcerpt":"literal transcription of the relevant visible image text, including EVERY',
  'numerical expression that appears in any supported proposed claim"}',
  'Check image-sourced statements against what is ACTUALLY visible, including units, time period, forecasts.',
  'Check independently cited SRC claims against their supplied excerpts instead of demanding they appear in the image.',
  'Proofread every claim for grammar, spelling, correct terminology, coherent syntax and factual-topic alignment.',
  'Dispute sources and claims that conflate government-to-government payments, fraud and scams, and BLOOM stablecoins.',
  ...(p.publicationId==='VK-GPIR-P-000000000093-5' ? [
    'For C2A corporate retail-chain claims, dispute assertions that generic',
    'FedNow or Mastercard commercialization news independently verifies global',
    'retailer remittance volumes, market shares, sending corridors or rankings.',
    'Distinguish dashboard estimates from source-verified factual reporting.',
  ] : []),
  'Do not approve a publication if a cited article merely shares the generic word payments with the dashboard.',
  'If any fact, cited amount, corridor, interpretation, source link or period is unclear or not supported,',
  'put its index in disputedClaims and set status WITHHELD. Interpretations must disclose uncertainty.',
  'Do not approve claims that assert external independent verification from image alone.',
  'The imageTextExcerpt must be literal visible source text; never construct fake evidence.'
].join(' ')

// Check exact numerals against ONLY the approved external source IDs cited by
// each claim before spending an independent multimodal review. Dashboard-only
// numbers must still be visually checked; this preflight cannot read the image.
export function unsupportedResearchNumericClaims(draft, research = []) {
  const byId = new Map(research.map(item => [item.id, String(item.excerpt || '')]))
  return (draft?.claims || []).flatMap((claim, index) => {
    const ids = Array.isArray(claim.evidenceIds) ? claim.evidenceIds : []
    if (ids.includes('DASHBOARD')) return []
    const values = String(claim.text || '').match(/(?<![A-Za-z])\d[\d,]*(?:\.\d+)?%?/g) || []
    if (!values.length) return []
    const cited = ids.filter(id => byId.has(id)).map(id => byId.get(id)).join(' ')
    return values.some(value => !cited.includes(value)) ? [index] : []
  })
}

// At most one bounded, evidence-restricted rewrite; no synthetic numeric
// corroboration. A still-unverified draft is withheld before model review.
// The existing separate vision review and Payload gate remain mandatory.
export async function preflightResearchNumbers({p, draft, research, regenerate}) {
  const unsupported = unsupportedResearchNumericClaims(draft, research)
  if (!unsupported.length) return {draft, repaired:false}
  const corrected = await regenerate([
    firstPrompt(p, research),
    'EVIDENCE-BOUND NUMERIC CORRECTION: the earlier draft contained numbers',
    'not present in the exact approved source excerpts cited by those claims.',
    'Replace unsupported numeric claims with DISTINCT substantiated qualitative',
    'claims, without repeating the disputed numbers, quantities or years.',
    'Never treat one source citation as authority for another source claim.',
    'Cite only the supplied source IDs. The approved visual dashboard may still',
    'contain numbers, but these must be independently verified on the image.',
    'Do not invent external facts or citations. Return only valid claims JSON.'
  ].join(' '))
  if (!Array.isArray(corrected?.claims) || corrected.claims.length < 5 ||
      corrected.claims.length > 35 ||
      unsupportedResearchNumericClaims(corrected,research).length)
    throw Error('NUMERIC_CLAIM_UNSUPPORTED_PREFLIGHT')
  return {draft:corrected,repaired:true}
}

// Mirror the established CMS numeric-evidence rule before any publication
// request. Evidence IDs must bind the exact numeral to an approved excerpt.
// Neither the model nor the runner may manufacture corroborating source text.
export function unsupportedNumericClaims(analysis, review, research = []) {
  const sources = new Map([
    ['DASHBOARD', String(review?.imageTextExcerpt || '')],
    ...research.map(source => [source.id, String(source.excerpt || '')])
  ])
  return (analysis?.claims || []).flatMap((claim, index) => {
    const excerpt = (claim.evidenceIds || []).map(id => sources.get(id) || '').join(' ')
    const quantities = String(claim.text || '').match(/(?<![A-Za-z])\d[\d,]*(?:\.\d+)?%?/g) || []
    return quantities.some(number => !excerpt.includes(number)) ? [index] : []
  })
}

export function editorialWordCount(draft) {
  return (draft?.claims || []).reduce((n, claim) =>
    n + String(claim.text || '').trim().split(/\s+/).filter(Boolean).length +
    String(claim.caveat || '').trim().split(/\s+/).filter(Boolean).length, 0)
}

// Drop whole unverified numerical claims rather than altering their wording.
// A numeric claim and the associated conclusion must be removed together.
// This cannot manufacture new prose or citations and cannot weaken CMS checks.
export function omitUnsupportedNumericClaims(draft, review, research = []) {
  if (!Array.isArray(draft?.claims) || review?.status !== 'PASS' ||
      !Array.isArray(review.disputedClaims) || review.disputedClaims.length ||
      review.supportedClaimCount !== draft.claims.length ||
      !String(review.imageTextExcerpt || '').trim())
    return null
  const indexes = unsupportedNumericClaims(draft, review, research)
  if (!indexes.length) return draft
  const rejected = new Set(indexes)
  const retained = draft.claims.filter((claim, index) => !rejected.has(index))
  // Preserve the minimum substantive article shape and publisher diversity.
  // Otherwise fail closed instead of removing evidence until something passes.
  const external = new Set(research.map(item => item.id))
  const independentlyCited = retained.filter(claim =>
    Array.isArray(claim.evidenceIds) && claim.evidenceIds.some(id => external.has(id)))
  if (retained.length < 5 || independentlyCited.length < 2) return null
  return {...draft, claims: retained}
}

// At most one deterministic omission and one fresh independent review.
// A previously WITHHELD visual review never authorizes publication.
export async function recoverEditorialEvidence({p, draft, review, research, verify}) {
  const retained = omitUnsupportedNumericClaims(draft, review, research)
  if (!retained || retained === draft) return {draft, review}
  const challenged = await verify(reviewPrompt(p, retained.claims, research))
  return {draft:retained, review:challenged}
}

// Structural recovery is used only when the model ignores the existing CMS
// claims-array contract. It is a single bounded correction, not a publication
// bypass or a loop: new substantive claims must still pass independent review.
export async function ensureStructuredClaims({p, draft, research, regenerate}) {
  if (Array.isArray(draft?.claims) && draft.claims.length >= 5 && draft.claims.length <= 35)
    return {draft, repaired: false}
  const count = Array.isArray(draft?.claims) ? draft.claims.length : null
  const prompt = [
    firstPrompt(p, research),
    'STRUCTURE CORRECTION: the prior JSON claims array did not satisfy the governed CMS range.',
    'The previous claim count was ' + String(count === null ? 'invalid' : count) + '.',
    'Return 7 to 10 SEPARATE substantive claims based exclusively on the source image',
    'and the already supplied approved research excerpts. A word limit is NOT imposed.',
    'At least two claims must cite valid distinct GPIR research evidence IDs.',
    'Do not fabricate new facts, split one assertion into artificial claims, add numerals',
    'without exact cited support, or recycle unsupported statements.',
    'Return only the previously specified JSON claims object.'
  ].join(' ')
  const corrected = await regenerate(prompt)
  if (!Array.isArray(corrected?.claims) ||
      corrected.claims.length < 5 || corrected.claims.length > 35)
    throw Error('CLAIMS_UNBOUNDED')
  return {draft: corrected, repaired: true}
}

// A final bounded evidence-only correction is allowed when whole-claim
// omission would leave an invalid article. The independent reviewer must
// challenge the corrected claims from scratch. Never bypass the numeric gate.
export async function resolveRemainingNumericClaims({p, draft, review, research, regenerate, verify}) {
  const missing = unsupportedNumericClaims(draft, review, research)
  if (!missing.length) return {draft, review}
  const retained = omitUnsupportedNumericClaims(draft, review, research)
  if (retained && retained !== draft) {
    const challenged = await verify(reviewPrompt(p, retained.claims, research))
    return {draft:retained, review:challenged}
  }
  if (review?.status !== 'PASS' || review.disputedClaims?.length ||
      review.supportedClaimCount !== draft?.claims?.length) return {draft, review}
  // Never rewrite rejected assertions into invented qualitative evidence.
  // Ask for a fresh, bounded source-grounded synthesis instead.
  const corrected = await regenerate([
    firstPrompt(p, research),
    'The previous draft contained unsupported numerical statements and could not',
    'retain enough independent evidence-backed claims after discarding them.',
    'Compose 7 to 10 DISTINCT substantive claims using ONLY qualitative claims',
    'directly supported by the approved dashboard and exact supplied research.',
    'Do not include any digits, quantities, calendar years, percentages, or invented',
    'citations. Do not paraphrase the rejected numeric assertions as facts.',
    'Keep source IDs precisely as supplied. Return only valid JSON claims.'
  ].join(' '))
  if (!Array.isArray(corrected?.claims) ||
      corrected.claims.length < 5 || corrected.claims.length > 35)
    return {draft, review}
  const challenged = await verify(reviewPrompt(p, corrected.claims, research))
  return {draft:corrected, review:challenged}
}

export function buildReviewedSubmission(p, model, analysis, review, research = []) {
  if (!Array.isArray(analysis?.claims) || analysis.claims.length < 5 || analysis.claims.length > 35)
    throw Error('CLAIMS_UNBOUNDED')
  if (review?.status !== 'PASS' || !Array.isArray(review.disputedClaims) ||
      review.disputedClaims.length || review.supportedClaimCount !== analysis.claims.length ||
      typeof review.imageTextExcerpt !== 'string' || !review.imageTextExcerpt.trim())
    throw Error('CLAIM_VERIFICATION_WITHHELD')
  const binding = sha(Buffer.from(JSON.stringify({
    publicationId: p.publicationId, imageSha256: p.sourceHash, claims: analysis.claims,
  })))
  return {
    action: 'publish', publicationId: p.publicationId, payloadId: p.payloadId, updatedAt: p.updatedAt,
    draft: { publicationId: p.publicationId, dashboardSha256: p.sourceHash,
      reconciliationHash: p.reconciliationHash, modelId: model, claims: analysis.claims },
    evidence: [{ id: 'DASHBOARD', url: p.canonicalUrl,
      sourceSha256: p.sourceHash, verified: true, redistributionCleared: true,
      excerpt: review.imageTextExcerpt, evidenceKind: 'APPROVED_DASHBOARD' },
      ...research.map(({id,url,sourceSha256,verified,redistributionCleared,evidenceKind,excerpt}) =>
        ({id,url,sourceSha256,verified,redistributionCleared,evidenceKind,excerpt}))],
    review: { status: 'PASS', verificationMethod: 'SECOND_VISION_PASS',
      supportedClaimCount: analysis.claims.length, disputedClaims: [], binding },
  }
}
// A one-time, push-only acceptance attempt for the existing independently
// governed Stable Coin Global Chain edition. Never prioritize on scheduled
// rotations, and never override an already fingerprinted published edition.
// Independent source diversity, image integrity, second review and Payload
// publication authority remain unchanged downstream.
export function selectM44EditorialCandidates(publications, {max = 4, runNumber = 1, eventName = ''} = {}) {
  const pool = publications.filter(candidateReady)
  // The one-off 099 pilot and 078 acceptance routes have completed their
  // role. Do not let them monopolize further governed batch executions.
  // Continue with the bounded pending-publication rotation below.
  if (!pool.length) return []
  const limit = Math.max(1, Math.min(MAX_BATCH, Number(max) || 4))
  // Complete outstanding approved dashboards before spending scheduled slots
  // on previously evidenced editions. Keep the original scheduled rotation
  // within the outstanding pool so one withheld candidate cannot monopolize
  // each run. Once the backlog is clear, resume fingerprint-based rechecks.
  const outstanding = pool.filter(p => p.editorialState !== 'PUBLISHED_EVIDENCED')
  const candidates = outstanding.length ? outstanding : pool
  const start = ((Math.max(1, Number(runNumber) || 1) - 1) * limit) % candidates.length
  return Array.from({length:Math.min(limit,candidates.length)},(_,i)=>candidates[(start+i)%candidates.length])
}

// Reuse the current M44 editorial cadence for a read-only menu advisory.
// Proposals have no mutation path and always require explicit owner approval.
export function inspectM44Navigation(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')) {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8')
  const manifest = JSON.parse(readFileSync(path.join(root, 'routes.json'), 'utf8'))
  const catalog = JSON.parse(readFileSync(path.join(root, 'assets/data/approved-dashboard-catalog.json'), 'utf8'))
  const ids = new Set(catalog.identities)
  return { mode:'READ_ONLY', approvalRequired:true, recommendations:
    detectNavigationDuplicates(html, manifest.routes.filter(item=>ids.has(item.identity)).map(item=>item.route)) }
}

// Existing M44 only: preflight independently eligible research before spending
// multimodal calls. Bounded coverage scans the backlog in rotating order; the
// eligibility criterion remains >=2 independently validated source institutions.
// Discovery-only / REVIEW / statistical rows do not satisfy this function.
export async function selectEvidenceReadyEditorial(publications, {max=8,runNumber=1}={}, researchFor) {
  const pool=publications.filter(candidateReady)
  const pending=pool.filter(p=>p.editorialState!=='PUBLISHED_EVIDENCED')
  // Owner-reported published edition defects require controlled reassessment,
  // not indefinite priority behind the remaining backlog. Already-corrected
  // fingerprints are skipped before any multimodal model usage.
  const correctionIds=new Set(['VK-GPIR-P-000000000086-9','VK-GPIR-P-000000000083-6','VK-GPIR-P-000000000093-5'])
  // A previously PUBLISHED country summary whose own approved jurisdiction
  // is missing is a governed correction candidate, not a second publication.
  const countryCorrections=new Set(pool.filter(p=>
    p.editorialState==='PUBLISHED_EVIDENCED' &&
    p.qualityAudit?.issues?.includes('COUNTRY_DASHBOARD_SUBJECT_MISSING')
  ).map(p=>p.publicationId))
  const correction=pool.filter(p=>(correctionIds.has(p.publicationId) ||
      countryCorrections.has(p.publicationId)) &&
    p.editorialState==='PUBLISHED_EVIDENCED')
  const activeCorrectionIds=new Set(correction.map(p=>p.publicationId))
  const regular=(pending.length?pending:pool).filter(p=>
      !activeCorrectionIds.has(p.publicationId))
  const batch=Math.max(1,Math.min(MAX_BATCH,Number(max)||8))
  const start=((Math.max(1,Number(runNumber)||1)-1)*batch)%Math.max(1,regular.length)
  const rotated=Array.from({length:regular.length},(_,i)=>regular[(start+i)%regular.length])
  const candidates=[...correction,...rotated]
  const cap=Math.min(candidates.length,batch*3)
  const eligible=[], researched=new Map()
  let screened=0, lackingEvidence=0, preflightErrors=0
  const missing=[]
  for(let i=0;i<cap && eligible.length<batch;i++) {
    const p=candidates[i]
    screened++
    try {
      const evidence=await researchFor(p)
      // Distinct source identities are required by the independent Payload
      // revalidator. Never count multiple observations from one publisher.
      const institutions=new Set(evidence.map(e=>String(e.id||'').split(':')[1]).filter(Boolean))
      if(institutions.size<2) {lackingEvidence++;missing.push({publication:p,existing:evidence});continue}
      // Existing G2G/fraud remediation still respects its source fingerprint.
      // A confirmed mismatched country subject must get a fresh verified
      // narrative even when source hashes themselves have not changed.
      if(correctionIds.has(p.publicationId) &&
         p.editorialState==='PUBLISHED_EVIDENCED' &&
         p.sourceFingerprint===evidenceFingerprint(p,evidence)) continue
      researched.set(p.publicationId,evidence)
      eligible.push(p)
    } catch {preflightErrors++}
  }
  return {eligible,researched,missing,screened,lackingEvidence,preflightErrors,scanLimit:cap}
}
// Audits every authenticated approved CMS candidate on each existing M44 run.
// These are deterministic screening findings, not claims of full semantic or
// independent factual verification. No extra model, endpoint or scheduler.
export function summarizeM44EditorialQuality(publications) {
 const all=Array.isArray(publications)?publications:[]
 const findings=all.filter(p=>p.qualityAudit?.issues?.length).map(p=>({
   publicationId:p.publicationId,issues:[...p.qualityAudit.issues].slice(0,12)
 }))
 const counts={}
 for(const row of findings) for(const issue of row.issues)
   counts[issue]=(counts[issue]||0)+1
 return {reviewed:all.length,governedPublished:all.filter(p=>p.qualityAudit?.governedPublished).length,
   screensPassed:all.length-findings.length,reviewRequired:findings.length,
   issueCounts:counts,findings,
   autonomousQueue:findings.filter(row=>classifyM44EditorialException(row.issues).route==='AUTONOMOUS_REMEDIATION').length,
   ownerApprovalQueue:findings.filter(row=>classifyM44EditorialException(row.issues).route==='OWNER_APPROVAL_REQUIRED').length,
   method:'AUTOMATED_SCREENING_NOT_INDEPENDENT_FACT_VERIFICATION'}
}
// Policy: ordinary citation/grammar/research faults stay within Agentic
// operations. Only a material change of subject, taxonomy, access policy or
// destructive publication structure requires owner approval.
const OWNER_APPROVAL_ISSUES = new Set([
 'CHANGE_APPROVED_SCOPE','CHANGE_CANONICAL_TAXONOMY',
 'CHANGE_READER_ENTITLEMENT','DESTRUCTIVE_PUBLICATION_CHANGE'
])
export function classifyM44EditorialException(issues=[]) {
 const owner=issues.filter(issue=>OWNER_APPROVAL_ISSUES.has(issue))
 return owner.length
  ? {route:'OWNER_APPROVAL_REQUIRED',issues:owner}
  : {route:'AUTONOMOUS_REMEDIATION',issues:[...issues]}
}
// Repair only high-confidence typographical defects discovered by the existing
// CMS audit. The server independently rechecks title, release policy, identity
// and canonical lineage before any mutation.
export function selectM44TitleRepairs(publications,{max=4}={}) {
  return publications.filter(p=>candidateReady(p) &&
    p.qualityAudit?.issues?.includes('TITLE_EDITORIAL_TYPO'))
    .slice(0,Math.max(1,Math.min(MAX_BATCH,Number(max)||4)))
}
// Bounded automatic metadata repair on the existing four-times-daily editorial
// schedule. Repair does not invoke an LLM, reapprove research or modify claims.
export function selectM44CitationRepairs(publications,{max=8,runNumber=1}={}) {
 const pool=publications.filter(p=>candidateReady(p) &&
   p.qualityAudit?.governedPublished===true &&
   p.qualityAudit?.issues?.includes('ARTICLE_TITLE_MISSING'))
 const cap=Math.max(1,Math.min(MAX_BATCH,Number(max)||8))
 if(!pool.length)return []
 const start=((Math.max(1,Number(runNumber)||1)-1)*cap)%pool.length
 return Array.from({length:Math.min(cap,pool.length)},(_,i)=>pool[(start+i)%pool.length])
}

export async function run(env = process.env, fetchImpl = fetch) {
  const key = String(env.PAYLOAD_RELEASE_API_KEY || '')
  const driveToken = String(env.GPIR_DRIVE_WIF_ACCESS_TOKEN || '')
  const modelKey = String(env.GEMINI_API_KEY || '')
  const openrouterKey = String(env.OPENROUTER_API_KEY || '')
  if (!key || !driveToken || !modelKey || env.GPIR_M44_EDITORIAL_APPLY !== 'true')
    throw Error('GOVERNED_EDITORIAL_CONFIGURATION_REQUIRED')
  const origin = boundedUrl(env.PAYLOAD_PUBLIC_SERVER_URL)
  const model = String(env.GPIR_M44_EDITORIAL_MODEL || 'gemini-3.5-flash-lite')
  const list = await postPayload(origin, key, { action: 'candidates' }, fetchImpl)
  if (list.status !== 'CANDIDATES' || !Array.isArray(list.publications) || list.publications.length > 600)
    throw Error('CANDIDATES_UNVERIFIED')
  const max = Math.max(1, Math.min(MAX_BATCH, Number(env.GPIR_M44_EDITORIAL_BATCH || 4)))
  const preflight = await selectEvidenceReadyEditorial(list.publications, {
    max, runNumber:env.GITHUB_RUN_NUMBER
  }, p=>retrieveGPIRResearch(p,env,fetchImpl))
  const {eligible,researched}=preflight
  const receipts = []
  const imageCache=new Map()
  const referenceReconciliation={attempted:0,eligible:0,withheld:0}
  // Only previously approved originals: verify the Drive image SHA, transcribe
  // URLs visible in that image, then independently match exact approved GREEN
  // source rows. No new publication authority, scheduler, or altered dashboard.
  for(const {publication:p,existing} of preflight.missing.slice(0,Math.max(0,max-eligible.length))){
    referenceReconciliation.attempted++
    try {
      const image=await fetchApprovedImage(p,driveToken,fetchImpl,
        {optimize:env.GPIR_M44_IMAGE_OPTIMIZE==='true'})
      const urls=await extractApprovedDashboardCitationUrls(p,image,
        prompt=>governedVision(model,modelKey,openrouterKey,image,prompt,fetchImpl))
      const matched=urls.length
        ? await retrieveDashboardCitedResearch(p,urls,env,fetchImpl) : []
      const combined=[...existing,...matched].filter((v,i,all)=>
        all.findIndex(x=>x.id===v.id)===i).slice(0,6)
      const institutions=new Set(combined.map(e=>String(e.id||'').split(':')[1]).filter(Boolean))
      if(institutions.size<2){
        referenceReconciliation.withheld++
        receipts.push({publicationId:p.publicationId,status:'WITHHELD',
          reason:'DASHBOARD_REFERENCES_NOT_YET_INDEPENDENTLY_APPROVED'})
        continue
      }
      researched.set(p.publicationId,combined)
      imageCache.set(p.publicationId,image)
      eligible.push(p)
      referenceReconciliation.eligible++
    }catch(error){
      referenceReconciliation.withheld++
      receipts.push({publicationId:p.publicationId,status:'WITHHELD',
        reason:String(error?.message||'DASHBOARD_REFERENCE_RECONCILIATION_UNAVAILABLE').slice(0,110)})
    }
  }
  for (const p of eligible) {
    try {
      const research = researched.get(p.publicationId) || []
      if (research.length < 2) throw Error('INSUFFICIENT_APPROVED_TOPIC_RESEARCH')
      if (p.sourceFingerprint === evidenceFingerprint(p, research) &&
          !p.qualityAudit?.issues?.includes('COUNTRY_DASHBOARD_SUBJECT_MISSING')) {
        receipts.push({ publicationId: p.publicationId, status: 'UNCHANGED' })
        continue
      }
      const image = imageCache.get(p.publicationId) ||
        await fetchApprovedImage(p, driveToken, fetchImpl,
          { optimize:env.GPIR_M44_IMAGE_OPTIMIZE === 'true' })
      let draft = await governedVision(model, modelKey, openrouterKey, image, firstPrompt(p, research), fetchImpl)
      ;({draft} = await ensureStructuredClaims({
        p, draft, research,
        regenerate: prompt => governedVision(model, modelKey, openrouterKey, image, prompt, fetchImpl),
      }))
      // Resolve research-source numerals BEFORE independent review. This never
      // substitutes for the dashboard vision check or Payload source revalidation.
      ;({draft} = await preflightResearchNumbers({
        p, draft, research,
        regenerate: prompt => governedVision(model, modelKey, openrouterKey, image, prompt, fetchImpl),
      }))
      let review = await governedVision(model, modelKey, openrouterKey, image, reviewPrompt(p, draft.claims, research), fetchImpl)
      // One evidence-only correction if omission would destroy minimum
      // substantive coverage. Every modified draft is independently re-reviewed.
      ;({draft, review} = await resolveRemainingNumericClaims({
        p, draft, review, research,
        regenerate: prompt => governedVision(model, modelKey, openrouterKey, image, prompt, fetchImpl),
        verify: prompt => governedVision(model, modelKey, openrouterKey, image, prompt, fetchImpl),
      }))
      const remaining = unsupportedNumericClaims(draft, review, research)
      if (remaining.length) throw Error('NUMERIC_CLAIM_UNSUPPORTED_PREFLIGHT')
      if (globalScopeMismatch(p, draft)) throw Error('GLOBAL_DASHBOARD_SCOPE_MISMATCH')
      const submission = buildReviewedSubmission(p, draft.__modelId || model, draft, review, research)
      const receipt = await postPayload(origin, key, submission, fetchImpl)
      receipts.push({ publicationId: p.publicationId, status: receipt.status,
        fingerprint: receipt.fingerprint || null, wordCount: receipt.wordCount || null })
    } catch (error) {
      // Do not retry unauthorized or quota-limited provider responses in loops.
      const code = String(error?.message || 'UNKNOWN').slice(0, 110)
      // Only when approved editorial research is missing, inspect existing
      // broader acquisition/review inventories. Never make review candidates
      // or reference statistics eligible by merely discovering them.
      let discovery = undefined
      if (code === 'INSUFFICIENT_APPROVED_TOPIC_RESEARCH') {
        try { discovery = await discoverM44EvidenceInventory(p, env, fetchImpl) }
        catch { discovery = { classification:'DISCOVERY_UNAVAILABLE_NO_GOVERNANCE_BYPASS' } }
      }
      receipts.push({ publicationId: p.publicationId, status: 'WITHHELD', reason: code,
        ...(discovery ? {evidenceDiscovery:discovery} : {}) })
      if (/MULTIMODAL_PROVIDER_(429|403)|GOVERNED_EDITORIAL_CONFIGURATION/.test(code)) break
    }
  }
  // Routine editorial citation-title correction needs no owner approval.
  // Preserve every claim, title identity, dashboard image, URL and entitlement.
  const repairCandidates=selectM44CitationRepairs(list.publications,{
    max:MAX_BATCH,runNumber:env.GITHUB_RUN_NUMBER
  })
  const citationRepairReceipts=[]
  for(const p of repairCandidates){
    try {
      const receipt=await postPayload(origin,key,{
        action:'repair-citations',publicationId:p.publicationId,
        payloadId:p.payloadId,updatedAt:p.updatedAt
      },fetchImpl)
      citationRepairReceipts.push({publicationId:p.publicationId,status:receipt.status,
        repairedCount:receipt.repairedCount||0})
    }catch(error){
      citationRepairReceipts.push({publicationId:p.publicationId,status:'WITHHELD',
        reason:String(error?.message||'CITATION_REPAIR_FAILED').slice(0,100)})
    }
  }
  const titleRepairReceipts=[]
  for(const p of selectM44TitleRepairs(list.publications,{max:MAX_BATCH})) {
    try {
      const receipt=await postPayload(origin,key,{
        action:'repair-title',publicationId:p.publicationId,
        payloadId:p.payloadId,updatedAt:p.updatedAt
      },fetchImpl)
      titleRepairReceipts.push({publicationId:p.publicationId,status:receipt.status,
        currentTitle:receipt.currentTitle||null})
    }catch(error) {
      titleRepairReceipts.push({publicationId:p.publicationId,status:'WITHHELD',
        reason:String(error?.message||'TITLE_REPAIR_FAILED').slice(0,100)})
    }
  }
  return { candidateCount: list.publications.length, examined: eligible.length, receipts,
    referenceReconciliation,
    titleRepairReceipts,
    citationRepairReceipts,
    operatingPolicy:'AUTONOMOUS_BY_DEFAULT_EVIDENCE_GOVERNED_OWNER_BY_EXCEPTION',
    editorialQualityAudit:summarizeM44EditorialQuality(list.publications),
    evidencePreflight: {screened:preflight.screened,lackingEvidence:preflight.lackingEvidence,
      errors:preflight.preflightErrors,scanLimit:preflight.scanLimit},
    navigationReview: inspectM44Navigation() }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().then(result => {
    // No source tokens, image bytes, model prompts or unpublished research in logs.
    console.log(JSON.stringify(result))
    if (process.env.GITHUB_OUTPUT) {
      const published = result.receipts.filter(item => item.status === 'PUBLISHED_EVIDENCED').length
      const repaired = result.citationRepairReceipts.filter(item =>
        item.status === 'CITATIONS_REPAIRED' && item.repairedCount > 0).length
      appendFileSync(process.env.GITHUB_OUTPUT,
        'published_count=' + published + '\n' + 'repaired_count=' + repaired + '\n' +
        'title_repaired_count=' + result.titleRepairReceipts.filter(item=>item.status==='TITLE_REPAIRED').length + '\n' +
        'affected_publication_ids=' + [...new Set([
          ...result.receipts.filter(item=>item.status==='PUBLISHED_EVIDENCED'),
          ...result.citationRepairReceipts.filter(item=>item.status==='CITATIONS_REPAIRED'),
          ...result.titleRepairReceipts.filter(item=>item.status==='TITLE_REPAIRED')
        ].map(item=>item.publicationId))].join(',') + '\n')
    }
    // Withheld items stay visible in receipts; do not block completed editions.
  }).catch(error => {
    console.error(String(error?.message || error))
    process.exitCode = 1
  })
}
