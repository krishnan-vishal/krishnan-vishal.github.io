'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scopedPublicationIds, selectScopedEditorialRecords } = require('../../scripts/m41/sync-site-bcp.cjs');
const a = 'VK-GPIR-P-000000000070-3';
const b = 'VK-GPIR-P-000000000071-1';
test('routine BCP defaults to existing full archive only outside editorial scope', () => {
  assert.equal(scopedPublicationIds({}), null);
});
test('scoped editorial BCP accepts only explicit bounded approved publication IDs', () => {
  assert.deepEqual([...scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true',GPIR_BCP_PUBLICATION_IDS:a+','+b})], [a,b]);
  assert.throws(()=>scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true'}), /bounded approved/);
  assert.throws(()=>scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true',GPIR_BCP_PUBLICATION_IDS:a+','+a}), /bounded approved/);
  assert.throws(()=>scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true',GPIR_BCP_PUBLICATION_IDS:'../../etc/passwd'}), /bounded approved/);
  assert.throws(()=>scopedPublicationIds({GPIR_BCP_EDITORIAL_SCOPE:'true',GPIR_BCP_PUBLICATION_IDS:Array.from({length:18},(_,i)=>'VK-GPIR-P-'+String(i).padStart(12,'0')+'-0').join(',')}), /bounded approved/);
});
test('scoped BCP excludes all unrelated editorial and archived site objects', () => {
  const records=[
    {sourceRecordKey:'m41:native:1',sourcePayload:{kind:'native-research',document:{gpirPublicationId:a}}},
    {sourceRecordKey:'m41:native:2',sourcePayload:{kind:'native-research',document:{gpirPublicationId:b}}},
    {sourceRecordKey:'m41:native:3',sourcePayload:{kind:'native-research',document:{gpirPublicationId:'VK-GPIR-P-000000000001-8'}}},
    {sourceRecordKey:'m41:editorial:1',sourcePayload:{kind:'editorial-entry',fields:{gpirPublicationId:a}}},
    {sourceRecordKey:'m41:adopted:1',sourcePayload:{kind:'native-adoption',publicationId:a}},
    {sourceRecordKey:'m41:reference:media:1',sourcePayload:{kind:'payload-reference',collection:'media'}},
    {sourceRecordKey:'m41:manifest:old',sourcePayload:{kind:'managed-site'}}
  ];
  assert.deepEqual(selectScopedEditorialRecords(records,new Set([a])).map(r=>r.sourceRecordKey),
    ['m41:native:1','m41:editorial:1','m41:adopted:1']);
  assert.throws(()=>selectScopedEditorialRecords(records,new Set(['VK-GPIR-P-000000000999-9'])), /missing/);
});
