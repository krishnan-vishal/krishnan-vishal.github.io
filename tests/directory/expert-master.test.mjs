import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { expertMaster, masterMembers, validExpertMaster } from '../../apps/gpir-cms/src/release/expert-master.mjs'
const hash=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex')
const child=(n,state='PUBLIC',revision='2026-12-28T08:00:00Z')=>({id:'gpir-expert:'+n.repeat(32),state,revision,releaseThrough:state==='PUBLIC'?'2027-03-28':null,digest:hash(n+state+revision)})
test('one stable master for any number of distinct subordinate identities',()=>{
  const children=masterMembers([child('b'),child('a')])
  const p=expertMaster('1',children,hash(children))
  assert.equal(p.publicationId,'gpir:domain-experts:master')
  assert.equal(p.childCount,2)
  assert.equal(p.publishedCount,2)
  assert.deepEqual(masterMembers([child('a'),child('b')]),children)
  assert.equal(p.accessClass,'ENTITLED')
  assert.ok(!JSON.stringify(p).includes('gpir-expert:'))
})
test('career revision and archive tombstones update master without replacing identity',()=>{
  const first=masterMembers([child('a'),child('b')])
  const next=masterMembers([child('a','ARCHIVED'),child('b','PUBLIC','2026-12-28T09:00:00Z')])
  const a=expertMaster('1',first,hash(first)),b=expertMaster('2',next,hash(next))
  assert.equal(a.publicationId,b.publicationId)
  assert.equal(b.childCount,2)
  assert.equal(b.publishedCount,1)
  assert.notEqual(a.childrenDigest,b.childrenDigest)
})
test('reject duplicate, malformed, draft or public-access master data',()=>{
  assert.throws(()=>masterMembers([child('a'),child('a')]),/INVALID_CHILD/)
  assert.throws(()=>masterMembers([{...child('a'),state:'REVIEW'}]),/INVALID_CHILD/)
  assert.throws(()=>masterMembers([{...child('a'),digest:'bad'}]),/INVALID_CHILD/)
  const p=expertMaster('1',[],hash([]))
  assert.equal(validExpertMaster({...p,accessClass:'PUBLIC'}),false)
  assert.equal(validExpertMaster({...p,profile:{name:'not permitted'}}),false)
  assert.equal(validExpertMaster({...p,generation:'0'}),false)
  assert.equal(validExpertMaster({...p,publishedCount:1}),false)
})
test('master is bounded in storage without imposing a fixed directory size',()=>{
  const rows=Array.from({length:10000},(_,i)=>({id:'gpir-expert:'+i.toString(16).padStart(32,'0'),state:'PUBLIC',revision:'2026-12-28T08:00:00Z',releaseThrough:'2027-03-28',digest:hash(i)}))
  const members=masterMembers(rows),p=expertMaster('123',members,hash(members))
  assert.equal(p.childCount,10000)
  assert.ok(JSON.stringify(p).length<500)
})
