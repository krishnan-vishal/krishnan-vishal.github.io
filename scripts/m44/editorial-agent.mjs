import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const SHA = /^[0-9a-f]{64}$/i
const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models/'
const imageSizeLimit = 16 * 1024 * 1024
const MAX_BATCH = 8

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export function evidenceFingerprint(p) {
  return sha(Buffer.from(JSON.stringify({
    publicationId: p.publicationId, sourceSha256: p.sourceHash,
    reconciliationHash: p.reconciliationHash,
    citedSourceHashes: [['DASHBOARD', p.sourceHash]],
  })))
}
export function candidateReady(p) {
  return /^VK-GPIR-P-[0-9]{12}-[0-9]$/.test(p?.publicationId || '') &&
    SHA.test(p.sourceHash || '') && SHA.test(p.reconciliationHash || '') &&
    /^[A-Za-z0-9_-]{15,100}$/.test(p.sourceFileId || '') &&
    /^https:\/\/fintechoisis\.com\/[a-z0-9/-]+\/$/.test(p.canonicalUrl || '') &&
    p.sourceFingerprint !== evidenceFingerprint(p) &&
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

export async function fetchApprovedImage(p, driveToken, fetchImpl = fetch) {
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
  return { mime, data: bytes.toString('base64') }
}
async function geminiVision(model, key, image, prompt, fetchImpl = fetch) {
  if (!/^[a-z0-9.-]{5,60}$/.test(model)) throw Error('MODEL_UNAPPROVED')
  const response = await fetchImpl(GEMINI_API + encodeURIComponent(model) + ':generateContent', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [
        { text: prompt },
        { inline_data: { mime_type: image.mime, data: image.data } },
      ] }],
      generationConfig: { temperature: .15, maxOutputTokens: 6500, responseMimeType: 'application/json' },
    })
  })
  if (!response.ok) throw Error('MULTIMODAL_PROVIDER_' + response.status)
  const output = await response.json()
  const text = output.candidates?.[0]?.content?.parts?.filter(p => typeof p.text === 'string').map(p => p.text).join('')
  if (!text) throw Error('MULTIMODAL_OUTPUT_MISSING')
  try { return JSON.parse(text) } catch { throw Error('MULTIMODAL_JSON_INVALID') }
}
const firstPrompt = p => [
  'Act as a GPIR global payments research analyst. Examine THIS exact approved dashboard image.',
  'Prepare a substantive, original, accessible Executive Intelligence narrative for the dashboard',
  'publication ' + p.publicationId + ', title: ' + p.title + '.',
  'The image is an approved editorial primary source, but it is not independently verified external market data.',
  'Do not use unseen background statistics, make up numerical values, assert third-party verification,',
  'or extrapolate point estimates to market totals. Treat illustrative assumptions and projections as such.',
  'Return strictly JSON: {"claims":[{"text":"40 to 65 words of factual or analytical interpretation",',
  '"kind":"OBSERVED|ESTIMATE|FORECAST|INTERPRETATION","evidenceIds":["DASHBOARD"],',
  '"caveat":"12+ character clear limitation for every non-observed claim"}]}.',
  'Use 9 to 14 DISTINCT claims totaling 450 to 550 words including caveats.',
  'For each numeric fact, reproduce the exact number, dates and unit as VISIBLY printed in the image;',
  'if tiny text is unreadable, omit the number. Every claim must cite DASHBOARD.',
  'Describe payment corridor dynamics, relevant infrastructure and compliance only when depicted.',
  'Use neutral analytical language; no investment recommendations, no hyperbole, no empty platitudes.',
  'Do not use markdown or external URLs in claim text.'
].join(' ')
const reviewPrompt = (p, claims) => [
  'You are an independent second-pass GPIR image evidence reviewer. Reinspect the entire attached image',
  'without relying on the first analyst. The approved image SHA-256 is ' + p.sourceHash + '.',
  'Here are proposed claims:', JSON.stringify(claims),
  'Return strictly JSON {"status":"PASS" or "WITHHELD",',
  '"supportedClaimCount":integer,"disputedClaims":[integer indexes zero-based],',
  '"imageTextExcerpt":"literal transcription of the relevant visible image text, including EVERY',
  'numerical expression that appears in any supported proposed claim"}',
  'Check each statement against what is ACTUALLY visible, including units, time period, forecasts.',
  'If any fact, cited amount, corridor, interpretation, source link or period is unclear or not supported,',
  'put its index in disputedClaims and set status WITHHELD. Interpretations must disclose uncertainty.',
  'Do not approve claims that assert external independent verification from image alone.',
  'The imageTextExcerpt must be literal visible source text; never construct fake evidence.'
].join(' ')

export function buildReviewedSubmission(p, model, analysis, review) {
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
      excerpt: review.imageTextExcerpt, evidenceKind: 'APPROVED_DASHBOARD' }],
    review: { status: 'PASS', verificationMethod: 'SECOND_VISION_PASS',
      supportedClaimCount: analysis.claims.length, disputedClaims: [], binding },
  }
}
export async function run(env = process.env, fetchImpl = fetch) {
  const key = String(env.PAYLOAD_RELEASE_API_KEY || '')
  const driveToken = String(env.GPIR_DRIVE_WIF_ACCESS_TOKEN || '')
  const modelKey = String(env.GEMINI_API_KEY || '')
  if (!key || !driveToken || !modelKey || env.GPIR_M44_EDITORIAL_APPLY !== 'true')
    throw Error('GOVERNED_EDITORIAL_CONFIGURATION_REQUIRED')
  const origin = boundedUrl(env.PAYLOAD_PUBLIC_SERVER_URL)
  const model = String(env.GPIR_M44_EDITORIAL_MODEL || 'gemini-2.5-flash')
  const list = await postPayload(origin, key, { action: 'candidates' }, fetchImpl)
  if (list.status !== 'CANDIDATES' || !Array.isArray(list.publications) || list.publications.length > 100)
    throw Error('CANDIDATES_UNVERIFIED')
  const max = Math.max(1, Math.min(MAX_BATCH, Number(env.GPIR_M44_EDITORIAL_BATCH || 4)))
  const pool = list.publications.filter(candidateReady)
  // Rotate past previously withheld records, never redo an unchanged edition.
  const start = pool.length ? ((Math.max(1, Number(env.GITHUB_RUN_NUMBER || 1)) - 1) * max) % pool.length : 0
  const eligible = pool.length
    ? Array.from({ length: Math.min(max, pool.length) }, (_, index) => pool[(start + index) % pool.length])
    : []
  const receipts = []
  for (const p of eligible) {
    try {
      const image = await fetchApprovedImage(p, driveToken, fetchImpl)
      const draft = await geminiVision(model, modelKey, image, firstPrompt(p), fetchImpl)
      const review = await geminiVision(model, modelKey, image, reviewPrompt(p, draft.claims), fetchImpl)
      const submission = buildReviewedSubmission(p, model, draft, review)
      const receipt = await postPayload(origin, key, submission, fetchImpl)
      receipts.push({ publicationId: p.publicationId, status: receipt.status,
        fingerprint: receipt.fingerprint || null, wordCount: receipt.wordCount || null })
    } catch (error) {
      // Do not retry unauthorized or quota-limited provider responses in loops.
      const code = String(error?.message || 'UNKNOWN').slice(0, 110)
      receipts.push({ publicationId: p.publicationId, status: 'WITHHELD', reason: code })
      if (/MULTIMODAL_PROVIDER_(429|403)|GOVERNED_EDITORIAL_CONFIGURATION/.test(code)) break
    }
  }
  return { candidateCount: list.publications.length, examined: eligible.length, receipts }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().then(result => {
    // No source tokens, image bytes, model prompts or unpublished research in logs.
    console.log(JSON.stringify(result))
    if (process.env.GITHUB_OUTPUT) {
      const published = result.receipts.filter(item => item.status === 'PUBLISHED_EVIDENCED').length
      appendFileSync(process.env.GITHUB_OUTPUT, 'published_count=' + published + '\n')
    }
    // Withheld items stay visible in receipts; do not block completed editions.
  }).catch(error => {
    console.error(String(error?.message || error))
    process.exitCode = 1
  })
}
