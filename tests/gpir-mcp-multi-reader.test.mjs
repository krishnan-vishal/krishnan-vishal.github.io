import test from 'node:test';
import assert from 'node:assert/strict';
import {patchDirectGuard,digest} from '../scripts/patch-native-gpir-multi-reader.mjs';
import {isGpirMcpOAuthToken} from '../supabase/functions/_shared/gpir-mcp-oauth.mjs';
const token=(claims)=>'a.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.c';
const resource='https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel';
test('dedicated Reader and native audience deny on every ordinary Edge surface',()=>{
 for(const claims of [{role:'gpir_mcp_reader'},{aud:resource},{aud:[resource]}])assert.equal(isGpirMcpOAuthToken(token(claims)),true);
 assert.equal(isGpirMcpOAuthToken(token({role:'authenticated',aud:'authenticated'})),false);
 assert.equal(isGpirMcpOAuthToken('malformed'),false);
});
test('private deny-only patch retains legacy identities and refuses changed baseline',()=>{
 const src='const claims = JSON.parse(payload);\nreturn claims.client_id === gpirMcpOAuthClientId || claims.sub === "fixture";\n';
 const revised=patchDirectGuard(src,digest(src));
 assert.match(revised,/claims.role === "gpir_mcp_reader"/);
 assert.match(revised,/claims.sub === "fixture"/);
 assert.throws(()=>patchDirectGuard(src+'x',digest(src)),/BASE_CHANGED/);
});
test('legacy gateway guard patch retains exact original client check',()=>{
 const src='return JSON.parse(atob(payload)).client_id === gpirMcpOAuthClientId;\n';
 const revised=patchDirectGuard(src,digest(src));
 assert.match(revised,/claims.client_id === gpirMcpOAuthClientId/);
 assert.match(revised,/claims.role === "gpir_mcp_reader"/);
});

import {confirmedAdminWebSession} from '../supabase/functions/_shared/gpir-admin-web.mjs';
test('only a confirmed current human admin can continue to the subscriber gate',async()=>{
 const project=resource.split('/functions')[0];
 const env=k=>({SUPABASE_URL:project,SUPABASE_ANON_KEY:'mock'})[k];
 const claims={sub:'user',session_id:'session',iss:project+'/auth/v1',role:'gpir_mcp_reader',
   aud:'authenticated',exp:Date.now()/1000+600,is_anonymous:false};
 const user={id:'user',email_confirmed_at:'confirmed',is_anonymous:false,app_metadata:{gpir_admin_reader:true}};
 let calls=0;
 const check=(delta={},data=user)=> {
   const authorization='Bearer '+token({...claims,...delta});
   return confirmedAdminWebSession(new Request(project,{headers:{authorization}}),async(url,init)=>{
     calls++;
     assert.equal(url,project+'/auth/v1/user');
     assert.equal(init.headers.get('Authorization'),authorization);
     return Response.json(data);
   },env);
 };
 for(const bad of [{client_id:'other'},{client_id:null},{aud:resource},{aud:[resource]},
   {is_anonymous:true},{iss:'wrong'},{role:'service_role'},{session_id:null},{exp:1}])
   assert.equal(await check(bad),false);
 assert.equal(calls,0);
 for(const bad of [{id:'other'},{email_confirmed_at:null},{app_metadata:{}},{is_anonymous:true}])
   assert.equal(await check({}, {...user,...bad}),false);
 assert.equal(await check(),true);
 assert.equal(await check({role:'authenticated'}),true);
});
