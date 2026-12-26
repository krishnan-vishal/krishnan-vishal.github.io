import test from 'node:test';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
const hash=s=>createHash('sha256').update(s).digest('hex');
test('owner-only command runtime is unchanged after type erasure',()=>{
 const s=readFileSync('supabase/functions/gpir-sep01-owner-command/index.ts','utf8');
 const erased=stripTypeScriptTypes(s,{mode:'strip'}).replace(/\(\s*([A-Za-z_$][\w$]*)\s*\)\s*=>/g,'$1=>').replace(/\s+/g,'');
 assert.equal(hash(erased),'f08bf08379f1756ebc8b89ef7057ba973445597d0fd2108cc93bbd9ba68b54e7');
});
test('entitlement runtime retains exact existing bytes except a type-only JSDoc',()=>{
 const s=readFileSync('supabase/functions/_shared/gpir-reader-entitlement.mjs','utf8');
 const a=s.replace(/^\/\*\* @param \{\{fetchImpl\?: typeof fetch, supabaseUrl: string, serviceKey: string, accessToken\?: string, now\?: number, directoryQaReaderId\?: string, directoryQaEmail\?: string, adminReaderId\?: string, verifiedUser\?: any\}\} options \*\/\n/m,'');
 assert.equal(hash(a),'f45028ddb96ee69a2cda4fa212efb5500deefb0cb8f4d0edfdaf67b288196439');
});
