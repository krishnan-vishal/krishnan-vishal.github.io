import { fileURLToPath } from 'node:url'
import path from 'node:path'

const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models/'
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
      max_tokens: 3500, temperature: .15,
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


// Data-only stdin/stdout contract. No production tokens, tools, or dynamic execution.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const chunks = []; let size = 0
    for await (const chunk of process.stdin) {
      size += chunk.length
      if (size > 25 * 1024 * 1024) throw Error('INFERENCE_INPUT_UNBOUNDED')
      chunks.push(chunk)
    }
    const { model, image, prompt } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof prompt !== 'string' || prompt.length > 512000 ||
        !['image/jpeg','image/png','image/webp'].includes(image?.mime) ||
        typeof image.data !== 'string' || image.data.length > 23 * 1024 * 1024)
      throw Error('INFERENCE_INPUT_UNBOUNDED')
    const result = await governedVision(model, process.env.GEMINI_API_KEY, process.env.OPENROUTER_API_KEY, image, prompt)
    process.stdout.write(JSON.stringify({ok:true,result}))
  } catch (error) {
    const message = String(error?.message || '')
    const code = /^(?:MODEL_UNAPPROVED|INFERENCE_INPUT_UNBOUNDED|MULTIMODAL_[A-Z_]+(?:_[0-9]{3})?|OPENWEIGHT_[A-Z_]+(?:_[0-9]{3})?)$/.test(message)
      ? message : 'INFERENCE_WORKER_FAILED'
    process.stdout.write(JSON.stringify({ok:false,code}))
  }
}
