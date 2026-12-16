import test from 'node:test'
import assert from 'node:assert/strict'
import {assess} from '../scripts/m31/production-monitor.mjs'
const now=Date.now(), stamp=new Date(now).toISOString()
const db={checked_at:stamp,missing_tables:0,missing_roles:0,rls_disabled:0,permission_violations:0,runs:4,failed_runs:0,recent_approved:1,invalid_ticker:0}
const bcp={checked_at:stamp,job:'success',eligible:1,verified:1,attempted:1,deferred:0,canary:'VERIFIED',receipts:[{publicationId:'fixture',status:'VERIFIED',independentReadback:true}]}
test('healthy receipts',()=>assert.deepEqual(assess(db,bcp,now),[]))
test('five anomaly categories',()=>assert.deepEqual(assess({...db,permission_violations:1,failed_runs:1,recent_approved:0,invalid_ticker:1},{...bcp,verified:0},now).map(x=>x.code),['PERMISSION_REGRESSION','ACQUISITION_FAILURE','INTELLIGENCE_STALE_24H','TICKER_ELIGIBILITY_INVALID','BCP_RECONCILIATION_INCONSISTENT']))
test('missing receipts fail visibly',()=>assert.deepEqual(assess(null,null,now).map(x=>x.code),['DATABASE_RECEIPT_UNAVAILABLE','BCP_RECEIPT_MISSING_OR_STALE']))
test('missing heartbeat',()=>assert.equal(assess({...db,runs:0},bcp,now)[0].code,'ACQUISITION_HEARTBEAT_MISSING'))
