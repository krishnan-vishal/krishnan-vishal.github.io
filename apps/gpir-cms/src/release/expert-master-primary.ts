import { createHash, randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { cmsDatabasePool } from '../lib/database'
import { stableJson } from './signing'
import { expertMasterPrimaryKey, validExpertMaster } from './expert-master.mjs'

// Same existing Primary Payload storage and protected service boundary as
// vacancy catalogue. No new role, table, public endpoint or credential.
const sha=(value:unknown)=>createHash('sha256').update(stableJson(value)).digest('hex')
export async function persistExpertMaster(p:any,digest:string) {
  if(!validExpertMaster(p)||sha(p)!==digest) throw Error('EXPERT_MASTER_INVALID')
  const pool=new Pool({...cmsDatabasePool(),max:1})
  try {
    const client=await pool.connect()
    try{
      await client.query('begin')
      await client.query('select pg_advisory_xact_lock(771810503204::bigint)')
      const read=()=>client.query('select id,source_hash,source_payload from payload.editorial_metadata where source_record_key=$1 limit 2',[expertMasterPrimaryKey])
      const previous=(await read()).rows
      if(previous.length>1)throw Error('EXPERT_MASTER_DUPLICATE')
      const row=previous[0]
      if(row){
        const prior=typeof row.source_payload==='string'?JSON.parse(row.source_payload):row.source_payload
        if(!validExpertMaster(prior)||sha(prior)!==row.source_hash)throw Error('EXPERT_MASTER_PRIMARY_INTEGRITY')
        if(BigInt(prior.generation)>BigInt(p.generation)|| (prior.generation===p.generation&&row.source_hash!==digest))
          throw Error('EXPERT_MASTER_STALE')
      }
      if(row?.source_hash!==digest) {
        const r=row?await client.query('update payload.editorial_metadata set source_payload=$1::jsonb,source_hash=$2,updated_at=now() where source_record_key=$3 and id=$4 and source_hash=$5',[JSON.stringify(p),digest,expertMasterPrimaryKey,row.id,row.source_hash]):
          await client.query('insert into payload.editorial_metadata(id,source_record_key,source_payload,source_hash,source_validation_summary,migration_status,created_at,updated_at) values($1,$2,$3::jsonb,$4,$5,$6,now(),now()) on conflict(source_record_key) do nothing',[randomUUID(),expertMasterPrimaryKey,JSON.stringify(p),digest,'Signed entitled Who’s Who master publication; independent expert child records.','RECONCILED'])
        if(r.rowCount!==1)throw Error('EXPERT_MASTER_CONCURRENT_RETRY')
      }
      const saved=(await read()).rows
      if(saved.length!==1||saved[0].source_hash!==digest||sha(typeof saved[0].source_payload==='string'?JSON.parse(saved[0].source_payload):saved[0].source_payload)!==digest)
        throw Error('EXPERT_MASTER_PRIMARY_READBACK')
      await client.query('commit')
      return {publicationId:p.publicationId,generation:p.generation,childCount:p.childCount,publishedCount:p.publishedCount,digest}
    }catch(e){await client.query('rollback');throw e}
    finally{client.release()}
  }finally{await pool.end()}
}
