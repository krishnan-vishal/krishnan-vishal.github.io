import { createHash } from 'node:crypto'
import type { M44Evidence } from './m44-editorial'

// The release authority rechecks every external research excerpt against GPIR's
// existing approved announcement archive and GREEN source registry. Claims
// cannot be legitimized by a model asserting that a URL is verified.
const HASH = /^[a-f0-9]{64}$/i
const SOURCE_ID = /^[A-Za-z0-9_-]{3,90}$/
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
function headers(key: string) {
  // Identical native Headers and service-role handling to the existing
  // releaseDecision RPC, which is already proven inside the Payload Worker.
  const value = new Headers({ 'content-type': 'application/json' })
  value.set('apikey', key)
  if (!key.startsWith('sb_secret_')) value.set('authorization', 'Bearer ' + key)
  return value
}
async function rows(base: string, key: string, table: string, query: URLSearchParams, fetchImpl: typeof fetch) {
  // Query only the two existing approved GPIR tables; do not use an additional
  // proxy, a public media endpoint or an unverified model-supplied source.
  if (!['source_registry', 'global_announcements'].includes(table))
    throw Error('GPIR_EVIDENCE_TABLE_DISALLOWED')
  const response = await fetchImpl(base + '/rest/v1/' + table + '?' + query.toString(), {
    method: 'GET',
    headers: headers(key)
  })
  if (!response.ok) throw Error('GPIR_EVIDENCE_AUTHORITY_HTTP_' + response.status)
  const value = await response.json()
  if (!Array.isArray(value)) throw Error('GPIR_EVIDENCE_AUTHORITY_INVALID')
  return value
}
export async function verifyM44PublishedResearch(evidence: M44Evidence[], env: Record<string,string|undefined>,
  fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!Array.isArray(evidence) || evidence.length < 3 || evidence.length > 7) return false
  const external = evidence.slice(1)
  const base = String(env.GPIR_CORE_SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/$/,'')
  const key = String(env.GPIR_CORE_SUPABASE_SECRET_KEY || env.GPIR_SUPABASE_SECRET_KEY || '')
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base) || !key) return false
  const sourceNames = new Set<string>()
  for (const item of external) {
    const match = /^SRC:([A-Za-z0-9_-]{3,90}):([a-f0-9]{10})$/.exec(item.id || '')
    if (!match || !SOURCE_ID.test(match[1]) || item.evidenceKind !== 'VERIFIED_RESEARCH' ||
        !HASH.test(item.sourceSha256 || '') ||
        sha(item.url || '').slice(0,10) !== match[2]) return false
    const sourceId = match[1]
    const reg = await rows(base,key,'source_registry',new URLSearchParams({
      select:'source_id,source_status,trust_tier',
      source_id:'eq.'+sourceId,limit:'2'
    }),fetchImpl)
    if (reg.length !== 1 || reg[0].source_status !== 'GREEN' ||
        !['T1','T1.5','T2','T3'].includes(reg[0].trust_tier)) return false
    const matching = await rows(base,key,'global_announcements',new URLSearchParams({
      select:'source_id,title,summary_narration,canonical_url,published_at',
      source_id:'eq.'+sourceId,canonical_url:'eq.'+item.url,
      publication_status:'eq.approved',limit:'2'
    }),fetchImpl)
    if (matching.length !== 1) return false
    const record = matching[0]
    const excerpt = [String(record.title || '').trim(),
      String(record.summary_narration || '').trim(),
      String(record.published_at || '').trim()].join('\n')
    if (!excerpt.trim() || excerpt !== item.excerpt ||
        sha(excerpt).toLowerCase() !== item.sourceSha256.toLowerCase()) return false
    sourceNames.add(sourceId)
  }
  // Require independent publisher diversity, not two stories from one outlet.
  return sourceNames.size >= 2
}
