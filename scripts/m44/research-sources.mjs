import { createHash } from 'node:crypto'

// Read-only reuse of GPIR's approved announcement archive and trusted source
// registry. This is editorial evidence, NOT an uncontrolled web crawler.
const hash = text => createHash('sha256').update(text).digest('hex')
const SHA = /^[a-f0-9]{64}$/i
const SOURCE = /^[A-Za-z0-9_-]{3,90}$/
const MAX_SOURCES = 6
// Approved dashboard identities whose legacy titles and image filenames do not
// expose their country or flow. This is a search profile only: returned records
// must still be published GPIR intelligence from GREEN registry sources, and
// Payload independently revalidates every selected record before publication.
const APPROVED_PUBLICATION_CONTEXT = new Map([
  ['VK-GPIR-P-000000000001-8', ['India','remittance']],
  // Opaque approved dashboard titles otherwise carry no usable topic to the
  // existing GREEN-source archive retrieval. These are search contexts, not
  // independent evidence or authorization to publish claims.
  ['VK-GPIR-P-000000000062-0', ['banking', 'cross-border']],
  ['VK-GPIR-P-000000000063-8', ['Macau', 'remittance']],
  ['VK-GPIR-P-000000000064-6', ['Taiwan', 'remittance']],
  ['VK-GPIR-P-000000000065-3', ['North Korea', 'remittance']],
  ['VK-GPIR-P-000000000066-1', ['stablecoin', 'card']],
  ['VK-GPIR-P-000000000067-9', ['Qatar', 'remittance']],
  ['VK-GPIR-P-000000000068-7', ['Mongolia', 'remittance']],
  ['VK-GPIR-P-000000000069-5', ['Saudi Arabia', 'remittance']],
  ['VK-GPIR-P-000000000070-3', ['Hong Kong', 'remittance']],
  ['VK-GPIR-P-000000000071-1', ['Japan', 'remittance']],
  ['VK-GPIR-P-000000000072-9', ['UAE', 'remittance']],
  ['VK-GPIR-P-000000000073-7', ['India', 'remittance']],
  ['VK-GPIR-P-000000000075-2', ['Europe', 'remittance']],
  ['VK-GPIR-P-000000000098-4', ['stablecoin', 'cross-border']],
  ['VK-GPIR-P-000000000099-2', ['stablecoin', 'remittance']],
  ['VK-GPIR-P-000000000100-8', ['South Korea', 'remittance']],
  ['VK-GPIR-P-000000000101-6', ['APAC', 'remittance']],
  ['VK-GPIR-P-000000000102-4', ['China', 'remittance']],
  ['VK-GPIR-P-000000000103-2', ['Timor-Leste', 'remittance']],
  ['VK-GPIR-P-000000000076-0', ['Thailand', 'remittance']],
  ['VK-GPIR-P-000000000079-4', ['UAE', 'remittance']],
  ['VK-GPIR-P-000000000081-0', ['Indonesia', 'remittance']],
  ['VK-GPIR-P-000000000082-8', ['Lebanon', 'remittance']],
  ['VK-GPIR-P-000000000084-4', ['Philippines', 'remittance']],
  ['VK-GPIR-P-000000000092-7', ['Australia', 'remittance']],
  ['VK-GPIR-P-000000000094-3', ['Cambodia', 'remittance']],
  ['VK-GPIR-P-000000000095-0', ['China', 'remittance']],
  ['VK-GPIR-P-000000000097-6', ['GCC', 'compliance']],
  ['VK-GPIR-P-000000000104-0', ['Thailand', 'marketplace']],
  ['VK-GPIR-P-000000000074-5', ['UAE', 'stablecoin', 'remittance']],
])
// Approved-country discovery for NEW dashboard identities. Existing opaque
// editions continue to use their explicit governed ID mapping above. This is
// only an evidence-search constraint, never a change to publication authority.
const COUNTRY_RESEARCH_ALIASES = {
  'South Korea':['south korea','republic of korea','korean'],
  'North Korea':['north korea','dprk'],
  'Saudi Arabia':['saudi arabia','saudi','ksa'],
  'Hong Kong':['hong kong','hongkong'],
  'Timor-Leste':['timor-leste','east timor'],
  'Sri Lanka':['sri lanka','sri lankan'],
  'New Zealand':['new zealand'],
  'United Arab Emirates':['united arab emirates','emirati','uae'],
  'United Kingdom':['united kingdom','britain','british','uk'],
  'United States':['united states','american','usa'],
  'South Africa':['south africa'],
  India:['india','indian'], China:['china','chinese'],
  Japan:['japan','japanese'], Macau:['macau','macao'],
  Taiwan:['taiwan','taiwanese'], Qatar:['qatar','qatari'],
  Mongolia:['mongolia','mongolian'],
  Thailand:['thailand','thai'], Cambodia:['cambodia','cambodian'],
  Indonesia:['indonesia','indonesian'], Lebanon:['lebanon','lebanese'],
  Philippines:['philippines','philippine','filipino'],
  Australia:['australia','australian'],
  Vietnam:['vietnam','vietnamese'], Malaysia:['malaysia','malaysian'],
  Bangladesh:['bangladesh','bangladeshi'], Myanmar:['myanmar','burma','burmese'],
  Brunei:['brunei'], Laos:['laos','lao'],
  Pakistan:['pakistan','pakistani'], Nepal:['nepal','nepalese'],
  Kenya:['kenya','kenyan'], Nigeria:['nigeria','nigerian'],
  Singapore:['singapore','singaporean'],
  Europe:['europe','european','sepa'],
  APAC:['apac','asia pacific','asia-pacific'],
  GCC:['gcc','gulf cooperation council','gulf states'],
  UAE:['uae','united arab emirates','emirati'],
}
const countryMention = (text, aliases) => aliases.some(alias => {
  // Registry-defined aliases contain only letters, spaces and hyphens.
  const needle=alias.toLowerCase().replace(/[ -]/g,'[ _-]')
  return new RegExp('(?:^|[^a-z])'+needle+'(?:$|[^a-z])','i').test(text)
})
function approvedCountryScope(publication, terms) {
  if (!terms.length || terms.some(term=>Object.hasOwn(COUNTRY_RESEARCH_ALIASES,term))) return null
  // A metadata filename can include words from several markets. The
  // publication title has priority; an ambiguous title is never guessed.
  const scopes=[String(publication.title||''),String(publication.canonicalUrl||''),
    String(publication.sourceFileName||'')]
  for(const scope of scopes) {
    const matches=Object.entries(COUNTRY_RESEARCH_ALIASES)
      .filter(([name,aliases])=>name!=='UAE' && countryMention(scope,aliases))
      .filter(([name])=>name!=='United Arab Emirates' ||
        !countryMention(scope,['united states']))
      .map(([name])=>name)
    if(matches.length===1)return matches[0]
    if(matches.length>1) return null // Never infer an ambiguous jurisdiction
  }
  return null
}

// Reuse approved country aliases only for retrieval. Approval, jurisdiction,
// remittance subject, independent publisher identity and exact source hashes
// remain independently enforced after lookup and again inside Payload.
export function editorialLookupTerms(topics) {
  const terms = [];
  for (const topic of topics) {
    const aliases = COUNTRY_RESEARCH_ALIASES[topic] || [];
    // Retrieval terms do not constitute evidence. The AI/payment governance
    // subject still requires all three components in the independently
    // approved article text, not a literal match or a generic AI headline.
    const subjectAliases = topic === 'AI regulation'
      ? ['AI governance','artificial intelligence','agentic AI','agentic payments','AI agents','AI payments']
      : [];
    const candidates = [topic, ...aliases, ...subjectAliases];
    for (const value of candidates) {
      const term = String(value).trim();
      if (!/^[A-Za-z][A-Za-z -]{1,60}$/.test(term)) continue;
      if (!terms.some(previous => previous.toLowerCase() === term.toLowerCase()))
        terms.push(term);
    }
  }
  return terms.slice(0,12);
}

const articleText = item => [
  String(item.title || '').trim(),
  String(item.summary_narration || '').trim(),
  String(item.published_at || '').trim()
].join('\n')
const safeLink = value => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password &&
      !['localhost','127.0.0.1','::1'].includes(url.hostname)
  } catch { return false }
}
export function researchTopics(publication) {
  const raw = [publication.title, publication.sourceFileName, publication.canonicalUrl]
    .filter(Boolean).join(' ').toLowerCase()
  const terms = [...(APPROVED_PUBLICATION_CONTEXT.get(publication.publicationId) || [])]
  // Scope-bound subjects do not inherit generic news search from their slug.
  if (publication.publicationId === 'VK-GPIR-P-000000000086-9') return ['fraud']
  if (publication.publicationId === 'VK-GPIR-P-000000000083-6') return ['government payment']
  if (publication.publicationId === 'VK-GPIR-P-000000000088-5') return ['AI regulation']
  for (const [pattern, term] of [
    // Approved legacy editions spell the term as Stable Coin / Stable_Coin.
    [/stable[\s_-]*coins?|stbl|usdc|usdt/, 'stablecoin'],
    [/banking|bank|bnk|correspondent/, 'banking'],
    [/remittances?|p2p|c2c/, 'remittance'],
    [/cross.border|cross_border|cbp/, 'cross-border'],
    [/b2b|business/, 'business payment'],
    [/cbdc|digital.currency/, 'CBDC'],
    [/interoperab|instant|rtp/, 'instant payment'],
    [/sanctions?|aml|fatf|compliance/, 'compliance'],
    [/frauds?|scams?|safe.send.safe/, 'fraud'],
    [/market.?place|merchant|acquiring/, 'marketplace'],
    [/wallet|virtual.account|iban|\bva\b/, 'wallet'],
    [/cards?|bloom/, 'card'],
    [/ai.regulation|artificial.intelligence/, 'AI regulation'],
    [/g2g|government.to.government/, 'government payment'],
    [/corp(orate)?|c2a/, 'corporate payment'],
  ]) if (pattern.test(raw)) terms.push(term)
  const country=approvedCountryScope(publication,terms)
  return [...new Set(country ? [country,...terms] : terms)].slice(0,3)
}
function validRegistry(row) {
  return SOURCE.test(row?.source_id || '') &&
    row.source_status === 'GREEN' &&
    ['T1','T1.5','T2','T3'].includes(row.trust_tier)
}
// Require substantive subject alignment, not merely a generic payments term.
// The approved thematic dashboard remains the authority for the subject;
// unrelated BLOOM, stablecoin or banking articles cannot fill G2G/fraud slots.
export function matchingEditorialSubject(text,topics) {
  const value=String(text||'').toLowerCase()
  if(topics.includes('fraud'))
    return /\b(?:fraud|fraudulent|scam|scamming|phishing|impersonation|money mule|account takeover)\b/i.test(value)
      && /\b(?:payment|money|remittance|transfer|transaction|bank|financ|card|wallet|consumer)\w*/i.test(value)
  if(topics.includes('government payment'))
    return /\b(?:government.to.government|g2g|intergovernmental|sovereign|public.sector|government treasury|government payment|public treasury)\b/i.test(value)
      && /\b(?:payment|money|transfer|settlement|fund|treasury)\w*/i.test(value)
  if(topics.includes('AI regulation'))
    return /\b(?:artificial intelligence|ai|agentic ai|ai agents?|agentic payments?)\b/i.test(value)
      && /\b(?:regulat(?:ion|ions|ory)|governance|compliance|oversight|standards?|liability|supervision)\b/i.test(value)
      && /\b(?:payments?|money movement|remittances?|money transfers?|cross.border payments?|payment rails?)\b/i.test(value)
  if(topics.includes('BLOOM')) return /\bbloom\b/i.test(value)
  return true
}
export function verifiedResearchCandidates(articles, registry, topics) {
  const sources = new Map(registry.filter(validRegistry).map(s => [s.source_id, s]))
  const seen = new Set()
  return articles.filter(article => {
    if (!sources.has(article.source_id) || !safeLink(article.canonical_url) ||
      typeof article.summary_narration !== 'string' ||
      article.summary_narration.trim().length < 70 ||
      !String(article.title || '').trim() || !article.published_at) return false
    const text = (article.title + ' ' + article.summary_narration).toLowerCase()
    // Country-specific dashboards require country-specific research.
    // A generic remittance or stablecoin article cannot satisfy that anchor.
    // Geography remains an independent scope requirement for every approved
    // country/region search profile; no generic international payments story
    // can satisfy a Cambodia or Japan dashboard merely by saying remittance.
    const regional = topics.find(topic => Object.hasOwn(COUNTRY_RESEARCH_ALIASES,topic))
    const anchored = !regional || countryMention(text,COUNTRY_RESEARCH_ALIASES[regional])
    // For country C2C/remittance profiles, a country name alone is NOT
    // evidence that a source addresses remittances. Require subject terms as
    // well as the jurisdiction and a separately approved GREEN publisher.
    // Do not apply this rule to thematic or non-remittance dashboards.
    const inwardSubject=regional && topics.includes('remittance')
    const remittanceTopic=/\b(?:remittances?|money transfers?|person.to.person|p2p|c2c|migrant transfers?)\b/i.test(text)
    const hit = inwardSubject ? remittanceTopic :
      topics.includes('AI regulation') ? matchingEditorialSubject(text,topics) :
      topics.some(topic => text.includes(topic.toLowerCase()))
    if (!matchingEditorialSubject(text,topics)) return false
    if (!anchored || !hit || seen.has(article.canonical_url)) return false
    seen.add(article.canonical_url)
    return true
  }).sort((a,b) => {
    const tier = t => ({T1:0,'T1.5':1,T2:2,T3:3})[sources.get(t.source_id).trust_tier]
    // Prefer directly named governance/regulatory analysis before generic
    // AI payment stories that happen to mention compliance in their body.
    const aiFocus = article => /\b(?:governance|regulation|regulatory|standards?|liability|oversight|supervision)\b/i.test(article.title || '') ? 1 : 0
    return tier(a)-tier(b) || (topics.includes('AI regulation') ? aiFocus(b)-aiFocus(a) : 0) ||
      String(b.published_at).localeCompare(String(a.published_at))
  }).reduce((selection, article) => {
    // Prefer separate source institutions before additional stories from the
    // same outlet, preserving independent publisher diversity.
    if (selection.length >= MAX_SOURCES) return selection
    if (!selection.some(item => item.source_id === article.source_id)) selection.push(article)
    return selection
  }, []).map(article => {
    const registryItem = sources.get(article.source_id)
    const excerpt = articleText(article)
    return {
      id: 'SRC:' + article.source_id + ':' + hash(article.canonical_url).slice(0,10),
      url: article.canonical_url,
      sourceSha256: hash(excerpt),
      verified: true, redistributionCleared: true,
      evidenceKind: 'VERIFIED_RESEARCH',
      excerpt,
      title: String(article.title || '').trim().slice(0, 180),
      publisher: registryItem.source_name || article.source_id,
      trustTier: registryItem.trust_tier,
    }
  })
}
async function readJson(base, key, route, fetchImpl) {
  const response = await fetchImpl(base + '/rest/v1/' + route, {
    redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { ['apikey']: key, ...(!key.startsWith('sb_secret_')
      ? { authorization: 'Bearer ' + key } : {}) }
  })
  if (!response.ok) throw Error('GPIR_RESEARCH_SOURCE_HTTP_' + response.status)
  const rows = await response.json()
  if (!Array.isArray(rows)) throw Error('GPIR_RESEARCH_SOURCE_INVALID')
  return rows
}
// Official RPW observations are a different evidence class from news. They
// remain publication_eligible=false and never become Global Alerts. The
// existing governing CMS endpoint independently rechecks their full row.
const INWARD_RECEIVERS = new Map([
  // Canonical India master and the later approved country dashboards cover
  // the same receiving market, but remain independent publication identities.
  ['VK-GPIR-P-000000000001-8','IND'],
  ['VK-GPIR-P-000000000073-7','IND'],
  ['VK-GPIR-P-000000000081-0','IDN'],
  ['VK-GPIR-P-000000000082-8','LBN'],
  ['VK-GPIR-P-000000000084-4','PHL'],
  ['VK-GPIR-P-000000000094-3','KHM'],
  ['VK-GPIR-P-000000000095-0','CHN'],
  ['VK-GPIR-P-000000000102-4','CHN'],
  ['VK-GPIR-P-000000000076-0','THA'],
])
const RPW_SOURCE_ID = 'WORLD-BANK-RPW-001'
const RPW_CATALOG = 'https://datacatalog.worldbank.org/search/dataset/0037898/remittance-prices-worldwide'
export function rpwReferenceExcerpt(record) {
  const m = record?.metadata || {}
  let value
  try { value = JSON.parse(record.raw_content) } catch { return null }
  if (record.source_id !== RPW_SOURCE_ID || record.ingestion_status !== 'PROCESSED' ||
      !/^[0-9a-f-]{36}$/i.test(record.id || '') ||
      m.data_class !== 'STATISTICAL_REFERENCE' || m.provider !== 'WORLD_BANK_RPW' ||
      m.record_type !== 'RPW_CORRIDOR_QUARTER' || m.publication_eligible !== false ||
      m.alert_eligible !== false || m.metric !== 'cc1_total_cost_percent' ||
      record.canonical_url !== RPW_CATALOG ||
      value.metric !== 'cc1_total_cost_percent' || value.denomination_usd !== 200 ||
      value.aggregation !== 'unweighted_mean_of_surveyed_service_quotes' ||
      value.observation_date_basis !== 'quarter_end_not_survey_date' ||
      !/^\d{4}-Q[1-4]$/.test(m.observation_period || '') ||
      m.observation_period !== value.period ||
      !/^[A-Z]{3}$/.test(m.receiving_country_code || '') ||
      m.receiving_country_code !== value.receiving_country?.code ||
      !/^[A-Z]{3}$/.test(m.sending_country_code || '') ||
      m.sending_country_code !== value.sending_country?.code ||
      !Number.isFinite(value.average_total_cost_percent) ||
      value.average_total_cost_percent !== m.value ||
      !Number.isInteger(value.quote_count) || value.quote_count < 1 ||
      value.quote_count !== m.quote_count) return null
  return [
    'World Bank Remittance Prices Worldwide (RPW) — survey-based statistical reference',
    'Period: ' + m.observation_period + ' (quarter end is not the individual survey date)',
    'Sending: ' + value.sending_country.name + ' (' + m.sending_country_code + ')',
    'Receiving: ' + value.receiving_country.name + ' (' + m.receiving_country_code + ')',
    'Mean quoted total cost for USD 200 transfer: ' + value.average_total_cost_percent + '%',
    'Observed service quotes: ' + value.quote_count + '; aggregation: unweighted mean',
    'This is a historical surveyed cost, NOT remittance transaction volume or live settlement telemetry.',
    'Catalog: ' + RPW_CATALOG
  ].join('\n')
}
export async function retrieveRpwEditorialReference(publication, base, key, registry, fetchImpl) {
  const iso = INWARD_RECEIVERS.get(publication.publicationId)
  if (!iso || !registry.some(s=>s.source_id === RPW_SOURCE_ID && validRegistry(s) && s.trust_tier === 'T1')) return []
  const query=new URLSearchParams({
    select:'id,source_id,raw_title,raw_content,metadata,canonical_url,ingestion_status',
    source_id:'eq.'+RPW_SOURCE_ID,ingestion_status:'eq.PROCESSED',
    'metadata->>receiving_country_code':'eq.'+iso,
    order:'created_at.desc',limit:'120'
  })
  const rows=await readJson(base,key,'intelligence_raw_ingestion?'+query,fetchImpl)
  const eligible=rows.map(row=>({row,excerpt:rpwReferenceExcerpt(row)}))
    .filter(item=>item.excerpt && item.row.metadata?.receiving_country_code===iso)
    .sort((a,b)=>String(b.row.metadata.observation_period).localeCompare(String(a.row.metadata.observation_period)))
  if (!eligible.length) return []
  const {row,excerpt}=eligible[0]
  return [{
    id:'STAT:'+RPW_SOURCE_ID+':'+row.id,
    url:RPW_CATALOG,sourceSha256:hash(excerpt),
    verified:true,redistributionCleared:true,evidenceKind:'OFFICIAL',
    excerpt, title:'World Bank RPW survey quote: '+row.metadata.observation_period,
    publisher:'World Bank Remittance Prices Worldwide',trustTier:'T1'
  }]
}

export async function retrieveGPIRResearch(publication, env = process.env, fetchImpl = fetch) {
  const origin = String(env.GPIR_CORE_SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/$/,'')
  const key = String(env.GPIR_CORE_SUPABASE_SECRET_KEY || env.GPIR_SUPABASE_SECRET_KEY || '')
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !key)
    throw Error('GPIR_RESEARCH_AUTHORITY_UNAVAILABLE')
  const topics = researchTopics(publication)
  if (!topics.length) return []
  const registry = await readJson(origin,key,'source_registry?select=source_id,source_name,source_status,trust_tier&source_status=eq.GREEN&limit=500',fetchImpl)
  const articles = []
  const authorities = registry.filter(source => validRegistry(source) && source.trust_tier === 'T1')
  const authorityIds = [...new Set(authorities.map(source => source.source_id))]
  const terms = editorialLookupTerms(topics)
  for (const topic of terms) {
    const query = new URLSearchParams({
      select:'source_id,title,summary_narration,canonical_url,published_at',
      publication_status:'eq.approved',
      or:'(title.ilike.*' + topic + '*,summary_narration.ilike.*' + topic + '*)',
      order:'published_at.desc',
      limit:'160',
    })
    articles.push(...await readJson(origin,key,'global_announcements?' + query,fetchImpl))
  }
  // Search the institutional archive once when repeated commercial coverage
  // has displaced approved authorities from the recent results. Every row
  // still passes the same jurisdiction, subject, approval and hash gates.
  const country = topics.find(topic => Object.hasOwn(COUNTRY_RESEARCH_ALIASES, topic))
  if (country && authorityIds.length &&
      !verifiedResearchCandidates(articles, registry, topics).some(item => item.trustTier === 'T1')) {
    const aliases = editorialLookupTerms([country])
    const filter = aliases.flatMap(term => ['title', 'summary_narration']
      .map(column => column + '.ilike.*' + term + '*')).join(',')
    const query = new URLSearchParams({
      select:'source_id,title,summary_narration,canonical_url,published_at',
      publication_status:'eq.approved',
      source_id:'in.(' + authorityIds.join(',') + ')',
      or:'(' + filter + ')',
      order:'published_at.desc',
      limit:'80',
    })
    const approvedAuthorityIds = new Set(authorityIds)
    const matches = await readJson(origin,key,'global_announcements?' + query,fetchImpl)
    articles.push(...matches.filter(item => approvedAuthorityIds.has(item.source_id)))
  }
  const approved = verifiedResearchCandidates(articles,registry,topics)
  // Official survey observations may corroborate approved reporting but are
  // never silently promoted into the approved-news collection. Reserve a
  // source-diversity slot BEFORE taking the bounded final shortlist, otherwise
  // a six-publisher news batch can evict the independently revalidated World
  // Bank RPW record. Exact PDF/source, scope, quarter and hash gates remain in
  // the independent Payload verifier; RPW proves surveyed transfer COST only.
  const official = await retrieveRpwEditorialReference(publication,origin,key,registry,fetchImpl)
  const officialInstitutions=new Set(official.map(item=>item.id.split(':')[1]))
  return [...official,...approved.filter(item=>!officialInstitutions.has(item.id.split(':')[1]))]
    .slice(0,MAX_SOURCES)
}
// Dashboard citations and acquisition URLs are lookup hints.
// Only exact matches to the existing approved GPIR archive and GREEN registry
// are eligible; the Payload publisher rechecks source hashes independently.
export async function retrieveDashboardCitedResearch(publication, urls, env=process.env, fetchImpl=fetch) {
  if(!Array.isArray(urls) || !urls.length) return []
  const origin=String(env.GPIR_CORE_SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/$/,'')
  const key=String(env.GPIR_CORE_SUPABASE_SECRET_KEY || env.GPIR_SUPABASE_SECRET_KEY || '')
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !key)
    throw Error('GPIR_RESEARCH_AUTHORITY_UNAVAILABLE')
  const topics=researchTopics(publication)
  if(!topics.length) return []
  const registry=await readJson(origin,key,
    'source_registry?select=source_id,source_name,source_status,trust_tier&source_status=eq.GREEN&limit=500',fetchImpl)
  const articles=[]
  for(const url of [...new Set(urls)].slice(0,8)){
    if(typeof url!=='string' || url.length>500 || !safeLink(url))continue
    const query=new URLSearchParams({
      select:'source_id,title,summary_narration,canonical_url,published_at',
      publication_status:'eq.approved',canonical_url:'eq.'+url,limit:'3'
    })
    const found=await readJson(origin,key,'global_announcements?'+query,fetchImpl)
    articles.push(...found.filter(row=>row.canonical_url===url))
  }
  return verifiedResearchCandidates(articles,registry,topics)
}

// Bounded, read-only discovery across existing GPIR acquisition and review
// stores. This is an evidence-coverage receipt, NOT editorial evidence. Never
// pass these unapproved source texts to the model or to Payload publication.
export async function discoverM44EvidenceInventory(publication, env = process.env, fetchImpl = fetch) {
  const origin = String(env.GPIR_CORE_SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/$/,'')
  const key = String(env.GPIR_CORE_SUPABASE_SECRET_KEY || env.GPIR_SUPABASE_SECRET_KEY || '')
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin) || !key)
    throw Error('GPIR_RESEARCH_AUTHORITY_UNAVAILABLE')
  const topics = researchTopics(publication)
  if (!topics.length) return {potentialSources:0,processed:0,inReview:0,sourceIds:[],lookupUrls:[]}
  const registry = await readJson(origin,key,
    'source_registry?select=source_id,source_status,trust_tier&source_status=eq.GREEN&limit=500',fetchImpl)
  const permitted = new Set(registry.filter(validRegistry).map(s=>s.source_id))
  const processed = new Map(), review = new Map(), lookupUrls = new Map()
  for (const topic of topics) {
    const a = new URLSearchParams({
      select:'source_id,raw_title,metadata,canonical_url',ingestion_status:'eq.PROCESSED',
      raw_title:'ilike.*'+topic+'*',order:'created_at.desc',limit:'80'
    })
    for (const item of await readJson(origin,key,'intelligence_raw_ingestion?'+a,fetchImpl)) {
      if (!permitted.has(item.source_id) || item.metadata?.editorial_reference_only === true) continue
      // Official statistics remain references even when the raw record is
      // PROCESSED. Neither they nor general acquisition rows are approved here.
      if (!safeLink(item.canonical_url)) continue
      if (item.metadata?.publication_eligible !== false &&
          item.metadata?.data_class !== 'STATISTICAL_REFERENCE' &&
          !lookupUrls.has(item.source_id))
        lookupUrls.set(item.source_id,item.canonical_url)
      const count = processed.get(item.source_id)||0
      processed.set(item.source_id,count+1)
    }
    const b = new URLSearchParams({
      select:'source_id,title',candidate_status:'eq.REVIEW',
      title:'ilike.*'+topic+'*',order:'created_at.desc',limit:'80'
    })
    for (const item of await readJson(origin,key,'intelligence_candidates?'+b,fetchImpl)) {
      if (!permitted.has(item.source_id)) continue
      review.set(item.source_id,(review.get(item.source_id)||0)+1)
    }
  }
  return {
    potentialSources: new Set([...processed.keys(),...review.keys()]).size,
    processed:[...processed.values()].reduce((n,v)=>n+v,0),
    inReview:[...review.values()].reduce((n,v)=>n+v,0),
    sourceIds:[...new Set([...processed.keys(),...review.keys()])].sort().slice(0,20),
    lookupUrls:[...new Set(lookupUrls.values())].slice(0,8),
    classification:'DISCOVERY_ONLY_NOT_APPROVED_FOR_PUBLICATION'
  }
}
export function m44ResearchFingerprint(evidence) {
  if (!evidence.every(item => SHA.test(item.sourceSha256 || ''))) throw Error('EVIDENCE_HASH_MISSING')
  return evidence.map(e => [e.id,e.sourceSha256]).sort((a,b)=>a[0].localeCompare(b[0]))
}

