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
