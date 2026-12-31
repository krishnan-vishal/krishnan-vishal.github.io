import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { Pool } from 'pg'
import { cmsDatabasePool } from '../lib/database'
import { signArtifact, stableJson } from './signing'
import { validVacancyCatalogue, validVacancyDigest, validVacancyEditionId, validVacancyGeneration, vacancyPrimaryKey, vacancyItemPlan, vacancyPublicationRows } from './vacancy-catalogue.mjs'

type Env = Record<string,string|undefined>
const coreOrigin='https://qlnvhfapctcpzqyuhhth.supabase.co'
const digest=(p:any)=>createHash('sha256').update(stableJson(p)).digest('hex')
const reply=(p:unknown,status=200)=>Response.json(p,{status,headers:{'cache-control':'private, no-store'}})
const equal=(a:string,b:string)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b))
async function environment():Promise<Env> {
  const {env}=await getCloudflareContext({async:true})
  return {...process.env,...Object.fromEntries(Object.entries(env).filter(([,v])=>typeof v==='string'))} as Env
}
async function rpc(env:Env,name:'gpir_open_positions_prepare_edition'|'gpir_open_positions_activate_edition',args:object){
  const origin=(env.GPIR_CORE_SUPABASE_URL||env.SUPABASE_URL||'').replace(/\/$/,'')
  const key=env.GPIR_CORE_SUPABASE_SECRET_KEY||env.GPIR_SUPABASE_SECRET_KEY
  if(origin!==coreOrigin||!key)throw Error('VACANCY_CORE_CONFIGURATION')
  const headers=new Headers({'content-type':'application/json'})
  headers.set('apikey',key)
  if(!key.startsWith('sb_secret_'))headers.set('authorization','Bearer '+key)
  const r=await fetch(origin+'/rest/v1/rpc/'+name,{method:'POST',headers,body:JSON.stringify(args),
    redirect:'manual',signal:AbortSignal.timeout(15000)})
  if(!r.ok)throw Error('VACANCY_CORE_REFUSED')
  return r.json()
}
type Store={read:()=>Promise<any|null>,commit:(p:any,hash:string)=>Promise<any>,
  compact?:(p:any,hash:string)=>Promise<void>}
async function withPrimaryStore<T>(run:(store:Store)=>Promise<T>):Promise<T>{
  // Current-only Payload collection row. Deliberately not routed via the
  // versioned editorial API; that would create a historical job body archive.
  // The fixed key is writable ONLY by this reviewed, Core-driven action.
  const pool=new Pool({...cmsDatabasePool(),max:1})
  const client=await pool.connect()
  const readCatalogue=async()=>{
    const result=await client.query('select id,source_hash,source_payload from payload.editorial_metadata where source_record_key=$1 limit 2',[vacancyPrimaryKey])
    if(result.rows.length>1)throw Error('VACANCY_PRIMARY_DUPLICATE')
    const row=result.rows[0]
    if(!row)return null
    const value=typeof row.source_payload==='string'?JSON.parse(row.source_payload):row.source_payload
    if(!validVacancyCatalogue(value,{allowLegacyDates:true})||digest(value)!==row.source_hash)throw Error('VACANCY_PRIMARY_INTEGRITY')
    return {id:row.id,package:value,digest:row.source_hash}
  }
  const plan=async(p:any)=>vacancyItemPlan(p,'primary',(await client.query(
    "select source_record_key,source_hash,source_payload from payload.editorial_metadata where source_record_key like 'gpir-vacancy:item:%'"
  )).rows)
  const read=async()=>{
    const saved=await readCatalogue()
    if(!saved||!validVacancyCatalogue(saved.package))return null
    const count=await client.query("select count(*)::integer as total from payload.editorial_metadata where source_record_key like 'gpir-vacancy:item:%'")
    return {...saved,storage:{mode:'MASTER',masterBodies:1,legacyBodies:count.rows[0].total}}
  }
  try {
    return await run({read,compact:async(p,hash)=>{
      await client.query('begin')
      try{
        await client.query('select pg_advisory_xact_lock(771810503203::bigint)')
        const saved=await readCatalogue()
        if(!saved||saved.digest!==hash||stableJson(saved.package)!==stableJson(p))throw Error('VACANCY_PRIMARY_READBACK')
        const {legacyRows}=await plan(p)
        if(legacyRows.length)await client.query(
          'delete from payload.editorial_metadata as item using jsonb_to_recordset($1::jsonb) as expected(key text,digest text) where item.source_record_key=expected.key and item.source_hash=expected.digest',
          [JSON.stringify(legacyRows)])
        const verified=await read()
        if(!verified||verified.digest!==hash||verified.storage.legacyBodies!==0)throw Error('VACANCY_PRIMARY_COMPACTION')
        await client.query('commit')
      }catch(error){await client.query('rollback');throw error}
    },commit:async(p,hash)=>{
      await client.query('begin')
      try{
        await client.query('select pg_advisory_xact_lock(771810503203::bigint)')
        const prior=await readCatalogue()
        if(prior&&BigInt(prior.package.generation)>BigInt(p.generation))throw Error('VACANCY_PRIMARY_STALE')
        if(prior&&prior.package.generation===p.generation&&prior.digest!==hash)throw Error('VACANCY_PRIMARY_CONFLICT')
        if(prior?.digest!==hash){
          const r=prior?await client.query(
            'update payload.editorial_metadata set source_payload=$1::jsonb,source_hash=$2,updated_at=now() where source_record_key=$3 and id=$4 and source_hash=$5',
            [JSON.stringify(p),hash,vacancyPrimaryKey,prior.id,prior.digest]):
            await client.query('insert into payload.editorial_metadata(id,source_record_key,source_payload,source_hash,source_validation_summary,migration_status,created_at,updated_at) values($1,$2,$3::jsonb,$4,$5,$6,now(),now()) on conflict(source_record_key) do nothing',
              [randomUUID(),vacancyPrimaryKey,JSON.stringify(p),hash,'Core-approved current entitled vacancy catalogue.','RECONCILED'])
          if(r.rowCount!==1)throw Error('VACANCY_PRIMARY_CONCURRENT_RETRY')
        }
        const saved=await read()
        if(!saved||saved.digest!==hash||stableJson(saved.package)!==stableJson(p))throw Error('VACANCY_PRIMARY_READBACK')
        await client.query('commit')
        return saved
      }catch(error){await client.query('rollback');throw error}
    }})
  }finally{client.release();await pool.end()}
}

async function secondary(env:Env,p:any,operation:'relay'|'verify'|'compact'){
  const secret=env.GPIR_BCP_RELAY_SECRET||''
  const url=new URL(env.GPIR_BCP_RELAY_URL||'https://invalid.invalid')
  if(env.GPIR_BCP_RELAY_ENABLED!=='true'||secret.length<32||!/^gpir-payload-bcp\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname)||url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/api/bcp/relay')
    throw Error('VACANCY_BCP_CONFIGURATION')
  const {env:bindings}=await getCloudflareContext({async:true})
  const binding=(bindings as unknown as {GPIR_PAYLOAD_SECONDARY?:{fetch(req:Request):Promise<Response>}}).GPIR_PAYLOAD_SECONDARY
  if(!binding)throw Error('VACANCY_BCP_BINDING_REQUIRED')
  const integrity=signArtifact(p,secret)
  const body=operation==='relay'?{publication:p,integrity}:{action:operation==='compact'?'compact-vacancy':'verify-vacancy',
    editionId:p.editionId,generation:p.generation,...(operation==='compact'?{digest:integrity.sha256}:{})}
  const r=await binding.fetch(new Request(url.href,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),
    headers:{authorization:'Bearer '+secret,'content-type':'application/json'},body:JSON.stringify(body)}))
  if(!r.ok)throw Error('VACANCY_BCP_WITHHELD')
  const v=await r.json() as any
  if(v.status!=='BCP_SECONDARY_VACANCY_VERIFIED'||v.editionId!==p.editionId||v.generation!==p.generation||
      v.digest!==integrity.sha256||!validVacancyCatalogue(v.publication)||
      stableJson(v.publication)!==stableJson(p)||v.integrity?.sha256!==integrity.sha256||
      !equal(v.integrity?.signature||'',integrity.signature))throw Error('VACANCY_BCP_SIGNED_READBACK')
  const items=vacancyPublicationRows(p,'secondary')
  if(!Array.isArray(v.itemReceipts)||v.itemReceipts.length!==items.length)throw Error('VACANCY_ITEM_READBACK')
  const receipts=new Map(v.itemReceipts.map((r:any)=>[r.publicationId,r]))
  for(const item of items){
    const receipt:any=receipts.get(item.publication.publicationId),signed=signArtifact(item.publication,secret)
    if(!receipt||receipt.digest!==signed.sha256||!equal(receipt.signature||'',signed.signature))throw Error('VACANCY_ITEM_READBACK')
  }
  if(operation==='compact'){
    const storage=v.storage
    const proof=signArtifact({editionId:p.editionId,generation:p.generation,digest:v.digest,storage},secret)
    if(storage?.mode!=='MASTER'||storage.masterBodies!==1||storage.legacyBodies!==0||
        v.storageIntegrity?.sha256!==proof.sha256||!equal(v.storageIntegrity?.signature||'',proof.signature))
      throw Error('VACANCY_SECONDARY_COMPACTION')
  }
  return v.digest as string
}

export async function releaseVacancyCatalogue(input:any,dependencies?:{
  prepare:()=>Promise<any>, activate:(p:any,primary:string,secondary:string)=>Promise<any>,
  withStore:<T>(run:(store:Store)=>Promise<T>)=>Promise<T>,
  secondary:(p:any,operation:'relay'|'verify')=>Promise<string>,
  compactSecondary?:(p:any)=>Promise<string>
}){
  if(!input||!['vacancy-prepare','vacancy-activate'].includes(input.action))return reply({error:'VACANCY_ACTION_INVALID'},400)
  if(input.action==='vacancy-prepare'&&Object.keys(input).some(k=>!['action','recover'].includes(k))||
     input.action==='vacancy-prepare'&&input.recover!==undefined&&typeof input.recover!=='boolean'||
     input.action==='vacancy-activate'&&(Object.keys(input).some(k=>!['action','editionId','generation','digest','compact'].includes(k))||
       (input.compact!==undefined&&typeof input.compact!=='boolean')||
       !validVacancyEditionId(input.editionId)||!validVacancyGeneration(input.generation)||!validVacancyDigest(input.digest)))
    return reply({error:'VACANCY_ACTION_INVALID'},400)
  try{
    const env=dependencies?{}:await environment()
    const deps=dependencies||{prepare:()=>rpc(env,'gpir_open_positions_prepare_edition',{}),
      activate:(p:any,primary:string,secondaryDigest:string)=>rpc(env,'gpir_open_positions_activate_edition',{
        p_package:p,p_primary_digest:primary,p_secondary_digest:secondaryDigest}),
      withStore:withPrimaryStore,secondary:(p:any,op:'relay'|'verify')=>secondary(env,p,op),
      compactSecondary:(p:any)=>secondary(env,p,'compact')}
    const core=await deps.prepare()
    if(core?.status==='NOT_READY')return reply({status:'NOT_READY'})
    if(!['APPROVED','UNCHANGED'].includes(core?.status)||!validVacancyCatalogue(core.package))throw Error('VACANCY_CORE_PACKAGE_INVALID')
    const p=core.package,hash=digest(p)
    if(core.status==='UNCHANGED'&&core.digest!==hash)throw Error('VACANCY_CORE_DIGEST_INVALID')
    const common={editionId:p.editionId,generation:p.generation,digest:hash,recordCount:p.records.length}
    if(input.action==='vacancy-prepare'){
      if(core.status==='UNCHANGED'&&!input.recover)return await deps.withStore(async store=>{
        const saved=await store.read()
        if(!saved)return reply({status:'PRIMARY_MISSING',...common})
        if(saved.digest!==hash||stableJson(saved.package)!==stableJson(p))throw Error('VACANCY_PRIMARY_READBACK')
        return reply({status:'UNCHANGED',...common,storage:saved.storage})
      })
      return await deps.withStore(async store=>{
        const saved=await store.commit(p,hash)
        const verified=await deps.secondary(p,'relay')
        if(verified!==hash)throw Error('VACANCY_RELAY_DIGEST_INVALID')
        // No activation here. Scheduled independent read-secret verification
        // precedes the separate activation request.
        return reply({status:'MIRRORED_PENDING_ACTIVATION',...common,storage:saved?.storage})
      })
    }
    if(input.editionId!==p.editionId||input.generation!==p.generation||input.digest!==hash)
      return reply({error:'VACANCY_CORE_EDITION_STALE'},409)
    return await deps.withStore(async store=>{
      const saved=await store.read()
      if(!saved||saved.digest!==hash||stableJson(saved.package)!==stableJson(p))throw Error('VACANCY_PRIMARY_READBACK')
      // Independently read and verify the committed Secondary row again using
      // the existing authenticated service binding; this never writes.
      const secondaryDigest=await deps.secondary(p,'verify')
      if(secondaryDigest!==hash)throw Error('VACANCY_SECONDARY_MISMATCH')
      const accepted=await deps.activate(p,hash,secondaryDigest)
      if(accepted?.status!=='VERIFIED'||accepted.editionId!==p.editionId||accepted.digest!==hash)
        throw Error('VACANCY_CORE_ACTIVATION_REFUSED')
      if(input.compact){
        if(!store.compact||!deps.compactSecondary||await deps.compactSecondary(p)!==hash)
          throw Error('VACANCY_COMPACTION_WITHHELD')
        await store.compact(p,hash)
        return reply({status:'VERIFIED',...common,storage:{mode:'MASTER',masterBodies:1,legacyBodies:0}})
      }
      return reply({status:'VERIFIED',...common,storage:saved.storage})
    })
  }catch{return reply({error:'VACANCY_RELEASE_WITHHELD'},503)}
}

