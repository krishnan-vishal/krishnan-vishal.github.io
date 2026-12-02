import { createHash } from 'node:crypto'
import type { M44Evidence } from './m44-editorial'

// The release authority independently rechecks both approved news and strictly
// eligible official statistical references against existing GPIR records.
// No RAW, REVIEW or model-supplied document is promoted into editorial evidence.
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
  if (!['source_registry', 'global_announcements', 'intelligence_raw_ingestion'].includes(table))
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
const RPW_SOURCE_ID='WORLD-BANK-RPW-001'
const RPW_CATALOG='https://datacatalog.worldbank.org/search/dataset/0037898/remittance-prices-worldwide'
function rpwExcerpt(row:any):string|null {
 const m=row?.metadata||{}
 let v:any
 try {v=JSON.parse(row.raw_content)} catch{return null}
 if(row.source_id!==RPW_SOURCE_ID || row.ingestion_status!=='PROCESSED' ||
    m.data_class!=='STATISTICAL_REFERENCE' || m.provider!=='WORLD_BANK_RPW' ||
    m.record_type!=='RPW_CORRIDOR_QUARTER' || m.publication_eligible!==false ||
    m.alert_eligible!==false || m.metric!=='cc1_total_cost_percent' ||
    row.canonical_url!==RPW_CATALOG || v.metric!=='cc1_total_cost_percent' ||
    v.denomination_usd!==200 ||
    v.aggregation!=='unweighted_mean_of_surveyed_service_quotes' ||
    v.observation_date_basis!=='quarter_end_not_survey_date' ||
    !/^\d{4}-Q[1-4]$/.test(m.observation_period||'') ||
    m.observation_period!==v.period ||
    !/^[A-Z]{3}$/.test(m.receiving_country_code||'') ||
    m.receiving_country_code!==v.receiving_country?.code ||
    !/^[A-Z]{3}$/.test(m.sending_country_code||'') ||
    m.sending_country_code!==v.sending_country?.code ||
    !Number.isFinite(v.average_total_cost_percent) ||
    v.average_total_cost_percent!==m.value ||
    !Number.isInteger(v.quote_count) || v.quote_count<1 ||
    v.quote_count!==m.quote_count) return null
 return [
  'World Bank Remittance Prices Worldwide (RPW) — survey-based statistical reference',
  'Period: '+m.observation_period+' (quarter end is not the individual survey date)',
  'Sending: '+v.sending_country.name+' ('+m.sending_country_code+')',
  'Receiving: '+v.receiving_country.name+' ('+m.receiving_country_code+')',
  'Mean quoted total cost for USD 200 transfer: '+v.average_total_cost_percent+'%',
  'Observed service quotes: '+v.quote_count+'; aggregation: unweighted mean',
  'This is a historical surveyed cost, NOT remittance transaction volume or live settlement telemetry.',
  'Catalog: '+RPW_CATALOG
 ].join('\n')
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
    const stat = /^STAT:(WORLD-BANK-RPW-001):([0-9a-f-]{36})$/i.exec(item.id || '')
    if (!match && !stat) return false
    const sourceId = (match || stat)![1]
    if (!SOURCE_ID.test(sourceId) || !HASH.test(item.sourceSha256 || '')) return false
    if (stat) {
      if (item.evidenceKind!=='OFFICIAL' || item.url!==RPW_CATALOG) return false
      const reg=await rows(base,key,'source_registry',new URLSearchParams({
        select:'source_id,source_status,trust_tier',
        source_id:'eq.'+sourceId,limit:'2'
      }),fetchImpl)
      if(reg.length!==1 || reg[0].source_status!=='GREEN' || reg[0].trust_tier!=='T1') return false
      const found=await rows(base,key,'intelligence_raw_ingestion',new URLSearchParams({
        select:'id,source_id,raw_title,raw_content,metadata,canonical_url,ingestion_status',
        id:'eq.'+stat[2],source_id:'eq.'+sourceId,ingestion_status:'eq.PROCESSED',limit:'2'
      }),fetchImpl)
      if(found.length!==1) return false
      const excerpt=rpwExcerpt(found[0])
      if(!excerpt || excerpt!==item.excerpt || sha(excerpt).toLowerCase()!==item.sourceSha256.toLowerCase())return false
      sourceNames.add(sourceId)
      continue
    }
    if (item.evidenceKind!=='VERIFIED_RESEARCH' || sha(item.url || '').slice(0,10)!==match![2])return false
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
