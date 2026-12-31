import type { Endpoint } from 'payload'
import { timingSafeEqual, randomUUID } from 'node:crypto'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { signArtifact } from './signing'
import { expertMaster, expertMasterSecondaryKey, masterMembers, validExpertMaster } from './expert-master.mjs'
import { validVacancyCatalogue, validVacancyDigest, validVacancyEditionId, validVacancyGeneration, vacancySecondaryKey, vacancyItemPlan, vacancyPublicationRows } from './vacancy-catalogue.mjs'

const ID = /^VK-GPIR-P-[0-9]{12}-[0-9]$/
const SHA = /^[a-f0-9]{64}$/
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const equal = (a: string, b: string) => {
  const left = Buffer.from(a), right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'private, no-store' } })

export function validSecondaryPackage(p: any) {
  return p && ID.test(p.publicationId || '') && SHA.test(p.fingerprint || '') &&
    UUID.test(p.supabaseRecordId || '') && typeof p.updatedAt === 'string' &&
    Number.isFinite(Date.parse(p.updatedAt)) && Date.parse(p.updatedAt) <= Date.now() + 60000 && p.record?.fields?.gpirPublicationId === p.publicationId &&
    p.record.fields.supabaseRecordId === p.supabaseRecordId &&
    p.record.fields.validationStatus === 'PASS' && p.record.fields.publicationStatus === 'CURRENT' &&
    ['PUBLIC', 'AUTHENTICATED', 'ENTITLED'].includes(p.record.presentation?.accessClass) &&
    typeof p.record.fields.canonicalUrlCandidate === 'string' &&
    /^\/(?!\/)[^?#]*$/.test(p.record.fields.canonicalUrlCandidate)
}

type ReplicaRow = { id: string; source_hash: string | null; source_payload: string | null }
type ReplicaStatement = { all<T>():Promise<{results:T[];success:boolean}>;run():Promise<{success:boolean;meta:{changes:number}}> }
type ReplicaDB = {
  batch(statements:ReplicaStatement[]):Promise<Array<{success:boolean;meta:{changes:number}}>>;
  prepare(query: string): {
    bind(...values: (string | number | null)[]): {
      all<T>(): Promise<{ results: T[]; success: boolean }>
      run(): Promise<{ success: boolean; meta: { changes: number } }>
    }
  }
}
async function replicaDB(): Promise<ReplicaDB> {
  const { env } = await getCloudflareContext({ async: true })
  const db = (env as typeof env & { GPIR_PAYLOAD_BCP?: ReplicaDB }).GPIR_PAYLOAD_BCP
  if (!db) throw new Error('BCP_PERSISTENCE_UNAVAILABLE')
  return db
}
async function readReplica(db: ReplicaDB, key: string) {
  const r = await db.prepare('SELECT id, source_hash, source_payload FROM editorial_metadata WHERE source_record_key = ? LIMIT 2').bind(key).all<ReplicaRow>()
  if (!r.success || !Array.isArray(r.results)) throw new Error('BCP_PERSISTENCE_FAILED')
  return r.results
}
function decodeReplica(row: ReplicaRow) {
  if (typeof row.source_payload !== 'string' || !SHA.test(row.source_hash || '')) throw new Error('BCP_INTEGRITY_ERROR')
  const p = JSON.parse(row.source_payload)
  if (!validSecondaryPackage(p)) throw new Error('BCP_INTEGRITY_ERROR')
  return p
}


const EXPERT_ID = /^gpir-expert:[a-f0-9]{32}$/
const EXPERT_FIELDS = new Set([
  'name', 'sortKey', 'title', 'employer', 'jurisdiction', 'summary', 'regions',
  'industries', 'topics', 'career', 'qualifications', 'contribution', 'recognition',
  'corrections', 'officialBio', 'checkedAt', 'linkedin', 'portrait', 'verifiedYears', 'tenureEvidence', 'nationality',
])
export function validExpertPackage(p: any) {
  if (!p || p.kind !== 'gpir-domain-expert' || !EXPERT_ID.test(p.id || '') ||
      p.accessClass !== 'ENTITLED' || typeof p.revision !== 'string' ||
      !Number.isFinite(Date.parse(p.revision)) || Date.parse(p.revision) > Date.now()+60000 ||
      Object.keys(p).some(k => !['kind','id','state','revision','releaseThrough','accessClass','profile'].includes(k)))
    return false
  if (p.state === 'ARCHIVED') return p.profile === null && p.releaseThrough === null
  if (p.state !== 'PUBLIC' || typeof p.releaseThrough !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(p.releaseThrough) || !Number.isFinite(Date.parse(p.releaseThrough)) ||
      !p.profile || Array.isArray(p.profile) || typeof p.profile !== 'object' ||
      Object.keys(p.profile).some(k => !EXPERT_FIELDS.has(k))) return false
  const v = p.profile
  const exact = (value: any, keys: string[]) => value && typeof value === 'object' &&
    !Array.isArray(value) && Object.keys(value).every(k => keys.includes(k))
  const sourced = (value: any) => exact(value, ['url','publisher','checkedAt']) &&
    ['url','publisher','checkedAt'].every(k => typeof value[k] === 'string')
  const claim = (value: any) => exact(value, ['text','source','period']) &&
    typeof value.text === 'string' && (value.period === undefined || typeof value.period === 'string') && sourced(value.source)
  return ['name','sortKey','title','employer','jurisdiction','checkedAt'].every(k => typeof v[k] === 'string' && v[k].trim()) &&
    Number.isInteger(v.verifiedYears) && v.verifiedYears >= 16 &&
    sourced(v.officialBio) && ['summary','contribution','tenureEvidence'].every(k => claim(v[k])) &&
    ['regions','industries','topics'].every(k => Array.isArray(v[k]) && v[k].length > 0 && v[k].every((x:any)=>typeof x==='string')) &&
    ['career','qualifications','recognition','corrections'].every(k => Array.isArray(v[k]) && v[k].every(claim)) &&
    (v.nationality == null || (exact(v.nationality,['code','label','source']) && /^[A-Z]{2}$/.test(v.nationality.code || '') &&
      typeof v.nationality.label==='string' && !!v.nationality.label.trim() && sourced(v.nationality.source) &&
      /^https:\/\//.test(v.nationality.source.url) && /^\d{4}-\d{2}-\d{2}$/.test(v.nationality.source.checkedAt))) &&
    (!v.linkedin || (exact(v.linkedin,['url','identityConfirmed']) && typeof v.linkedin.url==='string' && v.linkedin.identityConfirmed===true)) &&
    (!v.portrait || (exact(v.portrait,['url','identityConfirmed','reuseLicense']) && typeof v.portrait.url==='string' && v.portrait.identityConfirmed===true && typeof v.portrait.reuseLicense==='string'))
}

function decodeExpertReplica(row: ReplicaRow, secret: string) {
  if (typeof row.source_payload !== 'string' || !SHA.test(row.source_hash || '')) throw Error('BCP_INTEGRITY_ERROR')
  const p = JSON.parse(row.source_payload)
  if (!validExpertPackage(p) || signArtifact(p, secret).sha256 !== row.source_hash)
    throw Error('BCP_INTEGRITY_ERROR')
  return p
}

// Use the existing signed child namespace; all stored hashes must reconcile.
async function expertMasterMembers(db: ReplicaDB, secret: string) {
  const result = await db.prepare("SELECT id, source_hash, source_payload, source_record_key FROM editorial_metadata WHERE source_record_key LIKE 'bcp:expert:%'").bind().all<ReplicaRow & {source_record_key:string}>()
  if (!result.success || !Array.isArray(result.results)) throw Error('EXPERT_MASTER_CHILD_READ')
  return masterMembers(result.results.map(row=>{
    const p=decodeExpertReplica(row,secret)
    if(row.source_record_key!== 'bcp:expert:'+p.id) throw Error('EXPERT_MASTER_CHILD_ID')
    return {id:p.id,state:p.state,revision:p.revision,releaseThrough:p.releaseThrough,digest:row.source_hash}
  }))
}
async function mirrorExpertMaster(db: ReplicaDB, secret: string) {
  // Read prior master before the children. Competing releases use hash CAS;
  // a stale snapshot cannot overwrite a newer generation.
  const priorRows=await readReplica(db,expertMasterSecondaryKey)
  if(priorRows.length>1) throw Error('EXPERT_MASTER_DUPLICATE')
  const priorRow=priorRows[0]
  const prior=priorRow ? JSON.parse(priorRow.source_payload || 'null') : null
  if(priorRow && (!validExpertMaster(prior)||signArtifact(prior,secret).sha256!==priorRow.source_hash)) throw Error('EXPERT_MASTER_INTEGRITY')
  const members=await expertMasterMembers(db,secret)
  const digest=signArtifact(members,secret).sha256
  const publication=prior?.childrenDigest===digest ? prior :
    expertMaster((BigInt(prior?.generation||'0')+1n).toString(),members,digest)
  const integrity=signArtifact(publication,secret)
  if(!priorRow || priorRow.source_hash!==integrity.sha256){
    const result=priorRow ? await db.prepare(
      "UPDATE editorial_metadata SET source_payload=?, source_hash=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND source_record_key=? AND source_hash=?"
    ).bind(JSON.stringify(publication),integrity.sha256,priorRow.id,expertMasterSecondaryKey,priorRow.source_hash).run() :
    await db.prepare('INSERT INTO editorial_metadata (id,source_record_key,source_payload,source_hash,source_validation_summary,migration_status) VALUES (?,?,?,?,?,?) ON CONFLICT(source_record_key) DO NOTHING')
      .bind(randomUUID(),expertMasterSecondaryKey,JSON.stringify(publication),integrity.sha256,'Signed entitled Who’s Who master publication; independent expert child records.','RECONCILED').run()
    if(!result.success||result.meta.changes!==1) throw Error('EXPERT_MASTER_CONCURRENT_RETRY')
  }
  const readback=await readReplica(db,expertMasterSecondaryKey)
  if(readback.length!==1 || readback[0].source_hash!==integrity.sha256 ||
    signArtifact(JSON.parse(readback[0].source_payload||'null'),secret).sha256!==integrity.sha256 ||
    signArtifact(await expertMasterMembers(db,secret),secret).sha256!==digest) throw Error('EXPERT_MASTER_READBACK')
  return {publication,integrity}
}

async function mirrorExpert(p: any, secret: string) {
  if (!validExpertPackage(p)) return reply({ error: 'BCP_INVALID_PACKAGE' }, 400)
  const integrity = signArtifact(p, secret)
  const key = 'bcp:expert:' + p.id
  try {
    const db = await replicaDB()
    const current = await readReplica(db, key)
    if (current.length > 1) return reply({ error: 'BCP_IDENTITY_CONFLICT' }, 409)
    const existing = current[0]
    if (existing) {
      const prior = decodeExpertReplica(existing, secret)
      if (prior.id !== p.id) return reply({ error: 'BCP_IDENTITY_CONFLICT' }, 409)
      if (Date.parse(prior.revision) > Date.parse(p.revision)) return reply({ error: 'BCP_STALE_SOURCE' }, 409)
      if (Date.parse(prior.revision) === Date.parse(p.revision) && existing.source_hash !== integrity.sha256)
        return reply({ error: 'BCP_VERSION_CONFLICT' }, 409)
    }
    if (!existing) {
      const result = await db.prepare(
        'INSERT INTO editorial_metadata (id, source_record_key, source_payload, source_hash, source_validation_summary, migration_status) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(source_record_key) DO NOTHING'
      ).bind(randomUUID(), key, JSON.stringify(p), integrity.sha256, 'Signed entitled expert recovery projection.', 'RECONCILED').run()
      if (!result.success || result.meta.changes !== 1) return reply({ error: 'BCP_CONCURRENT_RETRY' }, 409)
    } else if (existing.source_hash !== integrity.sha256) {
      const result = await db.prepare(
        "UPDATE editorial_metadata SET source_payload = ?, source_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND source_record_key = ? AND source_hash = ?"
      ).bind(JSON.stringify(p), integrity.sha256, existing.id, key, existing.source_hash).run()
      if (!result.success || result.meta.changes !== 1) return reply({ error: 'BCP_CONCURRENT_RETRY' }, 409)
    }
    const readback = await readReplica(db, key)
    if (readback.length !== 1 || signArtifact(decodeExpertReplica(readback[0],secret), secret).sha256 !== integrity.sha256 ||
        readback[0].source_hash !== integrity.sha256) return reply({ error: 'BCP_READBACK_MISMATCH' }, 503)
    const master = await mirrorExpertMaster(db,secret)
    return reply({ status: 'BCP_SECONDARY_EXPERT_VERIFIED', id: p.id, revision: p.revision, digest: integrity.sha256, master })
  } catch { return reply({ error: 'BCP_EXPERT_PERSISTENCE_FAILED' }, 503) }
}


function decodeVacancyReplica(row:ReplicaRow,secret:string){
  if(typeof row.source_payload!=='string'||!SHA.test(row.source_hash||''))throw Error('BCP_INTEGRITY_ERROR')
  const value=JSON.parse(row.source_payload)
  if(!validVacancyCatalogue(value,{allowLegacyDates:true})||signArtifact(value,secret).sha256!==row.source_hash)throw Error('BCP_INTEGRITY_ERROR')
  return value
}
async function readVacancy(editionId:string,generation:string,relaySecret:string,readSecret:string){
  if(!validVacancyEditionId(editionId)||!validVacancyGeneration(generation))return reply({error:'BCP_INVALID_IDENTITY'},400)
  try{
    const db=await replicaDB(),rows=await readReplica(db,vacancySecondaryKey)
    if(!rows.length)return reply({error:'BCP_RECORD_UNAVAILABLE'},404)
    if(rows.length!==1)return reply({error:'BCP_INTEGRITY_ERROR'},409)
    const p=decodeVacancyReplica(rows[0],relaySecret)
    if(p.editionId!==editionId||p.generation!==generation)return reply({error:'BCP_VERSION_CONFLICT'},409)
    if(!validVacancyCatalogue(p))return reply({error:'BCP_RECORD_UNAVAILABLE'},404)
    const itemReceipts=vacancyPublicationRows(p,'secondary').map(item=>{
      const integrity=signArtifact(item.publication,readSecret)
      return {publicationId:item.publication.publicationId,digest:integrity.sha256,signature:integrity.signature}
    })
    const storage={mode:'MASTER',masterBodies:1,legacyBodies:await vacancyLegacyCount(db)}
    return reply({status:'BCP_SECONDARY_VACANCY_VERIFIED',editionId,generation,digest:rows[0].source_hash,
      publication:p,integrity:signArtifact(p,readSecret),itemReceipts,storage,
      storageIntegrity:signArtifact({editionId,generation,digest:rows[0].source_hash,storage},readSecret)})
  }catch{return reply({error:'BCP_VACANCY_READ_FAILED'},503)}
}
async function vacancyLegacyCount(db:ReplicaDB) {
  const result=await db.prepare("select count(*) as total from editorial_metadata where source_record_key like 'bcp:vacancy:item:%'").bind().all<{total:number}>()
  const total=result.results?.[0]?.total
  if(!result.success||!Number.isSafeInteger(total)||total<0)throw Error('BCP_PERSISTENCE_FAILED')
  return total
}
async function compactVacancy(input:any,secret:string){
  if(!validVacancyEditionId(input.editionId)||!validVacancyGeneration(input.generation)||
      !validVacancyDigest(input.digest)||Object.keys(input).some(k=>!['action','editionId','generation','digest'].includes(k)))
    return reply({error:'BCP_INVALID_IDENTITY'},400)
  try{
    const db=await replicaDB(),rows=await readReplica(db,vacancySecondaryKey)
    if(rows.length!==1||rows[0].source_hash!==input.digest)return reply({error:'BCP_VERSION_CONFLICT'},409)
    const p=decodeVacancyReplica(rows[0],secret)
    if(p.editionId!==input.editionId||p.generation!==input.generation)return reply({error:'BCP_VERSION_CONFLICT'},409)
    const {legacyRows}=await vacancyPlan(db,p)
    if(legacyRows.length){
      const result=await db.prepare(`DELETE FROM editorial_metadata
        WHERE EXISTS (SELECT 1 FROM json_each(?) WHERE json_extract(value,'$.key')=editorial_metadata.source_record_key
          AND json_extract(value,'$.digest')=editorial_metadata.source_hash)
        AND EXISTS (SELECT 1 FROM editorial_metadata AS master WHERE master.source_record_key=? AND master.source_hash=?)`
      ).bind(JSON.stringify(legacyRows),vacancySecondaryKey,input.digest).run()
      if(!result.success)return reply({error:'BCP_VACANCY_PERSISTENCE_FAILED'},503)
    }
    return await readVacancy(input.editionId,input.generation,secret,secret)
  }catch{return reply({error:'BCP_VACANCY_PERSISTENCE_FAILED'},503)}
}
async function vacancyPlan(db:ReplicaDB,p:any){
  const rows=await db.prepare("select source_record_key,source_payload,source_hash from editorial_metadata where source_record_key like 'bcp:vacancy:item:%'").bind().all<{source_record_key:string;source_payload:string;source_hash:string|null}>()
  if(!rows.success||!Array.isArray(rows.results))throw Error('BCP_PERSISTENCE_FAILED')
  return vacancyItemPlan(p,'secondary',rows.results)
}
async function mirrorVacancy(p:any,secret:string){
  if(!validVacancyCatalogue(p))return reply({error:'BCP_INVALID_PACKAGE'},400)
  const integrity=signArtifact(p,secret)
  try{
    const db=await replicaDB(),rows=await readReplica(db,vacancySecondaryKey)
    if(rows.length>1)return reply({error:'BCP_IDENTITY_CONFLICT'},409)
    const existing=rows[0]
    if(existing){
      const prior=decodeVacancyReplica(existing,secret)
      if(BigInt(prior.generation)>BigInt(p.generation))return reply({error:'BCP_STALE_SOURCE'},409)
      if(prior.generation===p.generation&&existing.source_hash!==integrity.sha256)
        return reply({error:'BCP_VERSION_CONFLICT'},409)
    }
    const statements:ReplicaStatement[]=[]
    if(!existing){
      statements.push(db.prepare(
        'INSERT INTO editorial_metadata (id, source_record_key, source_payload, source_hash, source_validation_summary, migration_status) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(source_record_key) DO NOTHING'
      ).bind(randomUUID(),vacancySecondaryKey,JSON.stringify(p),integrity.sha256,'Signed current entitled vacancy catalogue.','RECONCILED'))
    }else if(existing.source_hash!==integrity.sha256){
      statements.push(db.prepare(
        "UPDATE editorial_metadata SET source_payload = ?, source_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND source_record_key = ? AND source_hash = ?"
      ).bind(JSON.stringify(p),integrity.sha256,existing.id,vacancySecondaryKey,existing.source_hash))
    }
    if(statements.length&&(await db.batch(statements)).some(r=>!r.success))return reply({error:'BCP_VACANCY_PERSISTENCE_FAILED'},503)
    return await readVacancy(p.editionId,p.generation,secret,secret)
  }catch{return reply({error:'BCP_VACANCY_PERSISTENCE_FAILED'},503)}
}

// Only the authenticated primary release service may submit signed current
// reader packages. Store them by stable identity; do not import draft history.
export const secondaryRelayEndpoint: Endpoint = {
  path: '/bcp/relay', method: 'post',
  handler: async req => {
    const secret = process.env.GPIR_BCP_RELAY_SECRET || ''
    if (secret.length < 32) return reply({ error: 'BCP_NOT_CONFIGURED' }, 503)
    const token = req.headers.get('authorization') || ''
    if (!equal(token, 'Bearer ' + secret)) return reply({ error: 'BCP_AUTH_REQUIRED' }, 401)
    let input: any
    try { input = await req.json!() } catch { return reply({ error: 'INVALID_JSON' }, 400) }
    if(input?.action==='compact-vacancy')return compactVacancy(input,secret)
    if(input?.action==='verify-vacancy'){
      if(Object.keys(input).some(k=>!['action','editionId','generation'].includes(k)))return reply({error:'BCP_INVALID_IDENTITY'},400)
      return readVacancy(input.editionId,input.generation,secret,secret)
    }
    const p = input?.publication
    const vacancy=p?.kind==='gpir-vacancy-catalogue'
    const expert = p?.kind === 'gpir-domain-expert'
    if (vacancy ? !validVacancyCatalogue(p) : expert ? !validExpertPackage(p) : !validSecondaryPackage(p)) return reply({ error: 'BCP_INVALID_PACKAGE' }, 400)
    const integrity = signArtifact(p, secret)
    if (!SHA.test(input?.integrity?.signature || '') || !equal(input.integrity.signature, integrity.signature) ||
        input.integrity.sha256 !== integrity.sha256) return reply({ error: 'BCP_SIGNATURE_INVALID' }, 403)
    if (vacancy) return mirrorVacancy(p,secret)
    if (expert) return mirrorExpert(p, secret)
    const key = 'bcp:current:' + p.publicationId
    let stage = 'BCP_PERSISTENCE_UNAVAILABLE'
    try {
      const db = await replicaDB()
      stage = 'BCP_PERSISTENCE_LOOKUP_FAILED'
      const current = await readReplica(db, key)
      if (current.length > 1) return reply({ error: 'BCP_IDENTITY_CONFLICT' }, 409)
      const existing = current[0]
      stage = 'BCP_INTEGRITY_ERROR'
      const prior = existing ? decodeReplica(existing) : null
      if (existing && signArtifact(prior, secret).sha256 !== existing.source_hash)
        return reply({ error: 'BCP_INTEGRITY_ERROR' }, 409)
      if (existing && (prior.supabaseRecordId !== p.supabaseRecordId ||
          prior.record.fields.canonicalUrlCandidate !== p.record.fields.canonicalUrlCandidate ||
          prior.record.presentation.accessClass !== p.record.presentation.accessClass))
        return reply({ error: 'BCP_IDENTITY_CONFLICT' }, 409)
      if (existing && Date.parse(prior.updatedAt) > Date.parse(p.updatedAt)) return reply({ error: 'BCP_STALE_SOURCE' }, 409)
      if (existing && Date.parse(prior.updatedAt) === Date.parse(p.updatedAt) && existing.source_hash !== integrity.sha256)
        return reply({ error: 'BCP_VERSION_CONFLICT' }, 409)
      // Read and write the exact same Payload-generated collection table,
      // with an atomic compare-and-swap and no ORM draft/version ambiguity.
      stage = 'BCP_PERSISTENCE_WRITE_FAILED'
      if (!existing) {
        const result = await db.prepare(
          'INSERT INTO editorial_metadata (id, source_record_key, source_payload, source_hash, source_validation_summary, migration_status) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(source_record_key) DO NOTHING'
        ).bind(randomUUID(), key, JSON.stringify(p), integrity.sha256,
          'Signed current primary publication package.', 'RECONCILED').run()
        if (!result.success || result.meta.changes !== 1) return reply({ error: 'BCP_CONCURRENT_RETRY' }, 409)
      } else if (existing.source_hash !== integrity.sha256) {
        if (!SHA.test(existing.source_hash || '')) return reply({ error: 'BCP_INTEGRITY_ERROR' }, 409)
        const result = await db.prepare(
          "UPDATE editorial_metadata SET source_payload = ?, source_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND source_record_key = ? AND source_hash = ?"
        ).bind(JSON.stringify(p), integrity.sha256, existing.id, key, existing.source_hash).run()
        if (!result.success || result.meta.changes !== 1) return reply({ error: 'BCP_CONCURRENT_RETRY' }, 409)
      }
      stage = 'BCP_PERSISTENCE_READBACK_FAILED'
      const readback = await readReplica(db, key)
      if (readback.length !== 1 || signArtifact(decodeReplica(readback[0]), secret).sha256 !== integrity.sha256 ||
          readback[0].source_hash !== integrity.sha256) return reply({ error: 'BCP_READBACK_MISMATCH' }, 503)
      return reply({ status: 'BCP_SECONDARY_VERIFIED', publicationId: p.publicationId,
        fingerprint: p.fingerprint, digest: integrity.sha256 })
    } catch { return reply({ error: stage }, stage === 'BCP_INTEGRITY_ERROR' ? 409 : 503) }
  },
}

 // Server-to-server read only. The existing protected reader gateway must
 // authenticate the reader and resolve entitlement before requesting a copy.
export const secondaryReadEndpoint: Endpoint = {
  path: '/bcp/read', method: 'post',
  handler: async req => {
    const secret = process.env.GPIR_BCP_READ_SECRET || ''
    const relaySecret = process.env.GPIR_BCP_RELAY_SECRET || ''
    if (secret.length < 32 || relaySecret.length < 32 || secret === relaySecret)
      return reply({ error: 'BCP_NOT_CONFIGURED' }, 503)
    if (!equal(req.headers.get('authorization') || '', 'Bearer ' + secret))
      return reply({ error: 'BCP_AUTH_REQUIRED' }, 401)
    let input: any
    try { input = await req.json!() } catch { return reply({ error: 'INVALID_JSON' }, 400) }
    if(input?.vacancyEditionId!==undefined){
      if(Object.keys(input).some(k=>!['vacancyEditionId','generation'].includes(k)))return reply({error:'BCP_INVALID_IDENTITY'},400)
      return readVacancy(input.vacancyEditionId,input.generation,relaySecret,secret)
    }
    if (input?.expertId !== undefined) {
      if (!EXPERT_ID.test(input.expertId) || Object.keys(input).length !== 1) return reply({ error: 'BCP_INVALID_IDENTITY' }, 400)
      try {
        const found = await readReplica(await replicaDB(), 'bcp:expert:' + input.expertId)
        if (found.length !== 1) return reply({ error: 'BCP_RECORD_UNAVAILABLE' }, 404)
        const p = decodeExpertReplica(found[0], relaySecret)
        if (p.id !== input.expertId || p.state !== 'PUBLIC' || p.releaseThrough < new Date().toISOString().slice(0,10))
          return reply({ error: 'BCP_RECORD_UNAVAILABLE' }, 404)
        return reply({ publication: p, integrity: signArtifact(p, secret) })
      } catch { return reply({ error: 'BCP_READ_FAILED' }, 503) }
    }
    if (!ID.test(input?.publicationId || '') || !UUID.test(input?.supabaseRecordId || ''))
      return reply({ error: 'BCP_INVALID_IDENTITY' }, 400)
    try {
      const found = await readReplica(await replicaDB(), 'bcp:current:' + input.publicationId)
      if (found.length === 0) return reply({ error: 'BCP_RECORD_UNAVAILABLE' }, 404)
      if (found.length !== 1) return reply({ error: 'BCP_INTEGRITY_ERROR' }, 409)
      const doc = found[0]
      const p = decodeReplica(doc)
      if (p.publicationId !== input.publicationId || p.supabaseRecordId !== input.supabaseRecordId ||
          signArtifact(p, relaySecret).sha256 !== doc.source_hash)
        return reply({ error: 'BCP_INTEGRITY_ERROR' }, 409)
      return reply({ publication: p, integrity: signArtifact(p, secret) })
    } catch { return reply({ error: 'BCP_READ_FAILED' }, 503) }
  },
}
