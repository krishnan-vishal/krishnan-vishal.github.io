import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const source=readFileSync(new URL('../assets/js/gpir-oauth-consent.js',import.meta.url),'utf8')
const cb='https://chatgpt.com/connector/oauth/jKfClyGI-q2I'
async function run({details,identity=true,decision,sessionError=false,timeout=false,click=false,managed=[]}){
 const nodes=new Map(), redirects=[], requests=[]
 const node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',disabled:false,addEventListener(type,fn){this[type]=fn}});return nodes.get(id)}
 const auth={getSession:async()=>sessionError?{error:{code:'refresh_token_not_found'}}:{data:{session:{access_token:'fixture'}}},oauth:{getAuthorizationDetails:async()=>({data:details}),approveAuthorization:async()=>{requests.push('approve');return timeout?new Promise(()=>{}):{data:{redirect_url:decision}}}}}
 const context={document:{getElementById:node,querySelector:node},location:{search:'?authorization_id=fixture',assign:u=>redirects.push(u)},window:{GPIR_SUPABASE_CLIENT:{auth},GPIR_SUPABASE_PUBLIC_CONFIG:{url:'https://example.supabase.co'}},URL,URLSearchParams,AbortSignal,setTimeout:(fn,ms)=>setTimeout(fn,timeout?5:ms),clearTimeout,fetch:async url=>{requests.push(url.pathname);const callback=url.searchParams.get('redirect_uri'),client=url.searchParams.get('client_id');const staticCallbacks=[cb,'http://127.0.0.1:33418/','http://127.0.0.1:1456/callback/ENp2T2YTVfDX','http://127.0.0.1:1457/callback/'];const granted=staticCallbacks.includes(callback)||managed.some(g=>g.callback===callback&&(!client||client===g.clientId));return {ok:identity&&granted,json:async()=>({code:'READER_VERIFIED'})}}}
 vm.runInNewContext(source,context)
 await new Promise(r=>setImmediate(r))
 if(click&&node('consent-approve').click){node('consent-approve').click();await new Promise(r=>setTimeout(r,timeout?30:5))}
 return {redirects,requests,status:node('consent-status').textContent}
}
test('existing ChatGPT grant requires reader gate and code/state',async()=>{const x=await run({details:{redirect_url:cb+'?code=fixture&state=fixture'}});assert.equal(x.redirects.length,1);assert.ok(x.requests.includes('/functions/v1/gpir-mcp-parallel/consent-reader'))})
test('wrong identity and wrong callback fail closed',async()=>{for(const opts of [{details:{redirect_url:cb+'?code=a&state=b'},identity:false},{details:{redirect_url:'https://evil.example/?code=a&state=b'}},{details:{redirect_url:cb+'?code=a'}}])assert.equal((await run(opts)).redirects.length,0)})
const details={authorization_id:'fixture',client:{id:'63f98a49-88a2-4086-b061-699c1053a774',name:'fixture'},redirect_uri:cb,scope:'openid offline_access email'}
test('fresh Reader authorization retains exact callback and gate',async()=>{const x=await run({details,decision:cb+'?code=a&state=b',click:true});assert.equal(x.redirects.length,1);assert.equal(x.requests.filter(r=>r==='approve').length,1)})
test('stalled decision produces explicit error without repeated approval',async()=>{const x=await run({details,timeout:true,click:true});assert.equal(x.redirects.length,0);assert.match(x.status,/could not be confirmed/);assert.equal(x.requests.filter(r=>r==='approve').length,1)})
test('invalid browser session stops before consent',async()=>{const x=await run({details,sessionError:true});assert.equal(x.redirects.length,0);assert.match(x.status,/Sign in again/)})

const copilotCb='http://127.0.0.1:33418/'
const copilotDetails={authorization_id:'fixture',client:{id:'8fcfef08-ffd6-4433-a42a-e9c87d4bd706',name:'GPIR-MCP-Copilot-VSCode'},redirect_uri:copilotCb,scope:'openid offline_access email'}
test('Copilot fresh grant uses exact loopback and existing Reader identity gate',async()=>{
 const x=await run({details:copilotDetails,decision:copilotCb+'?code=a&state=b',click:true})
 assert.equal(x.redirects.length,1)
 assert.ok(x.requests.includes('/functions/v1/gpir-mcp-parallel/consent-reader'))
 assert.equal(x.requests.filter(r=>r==='approve').length,1)
 assert.ok(!x.requests.includes('/functions/v1/gpir-mcp/consent-owner'))
})
test('Copilot existing grant retains code, state and Reader verification',async()=>{
 const x=await run({details:{redirect_url:copilotCb+'?code=a&state=b'}})
 assert.equal(x.redirects.length,1)
 assert.ok(x.requests.includes('/functions/v1/gpir-mcp-parallel/consent-reader'))
})
test('Copilot wrong identity, callback, client, scope and redirect fail closed',async()=>{
 for(const opts of [
  {details:copilotDetails,identity:false,click:true},
  {details:{...copilotDetails,redirect_uri:'http://localhost:33418/'}},
  {details:{...copilotDetails,redirect_uri:'http://127.0.0.1:33419/'}},
  {details:{...copilotDetails,redirect_uri:'http://127.0.0.1:33418/callback'}},
  {details:{...copilotDetails,client:{id:'unregistered'}}},
  {details:{...copilotDetails,scope:'openid admin'}},
  {details:{redirect_url:copilotCb+'?code=a'}},
  {details:{redirect_url:'http://127.0.0.1:33419/?code=a&state=b'}},
  {details:{redirect_url:copilotCb+'?code=a&state=b'},identity:false},
  {details:copilotDetails,decision:'https://evil.example/?code=a&state=b',click:true}
 ]) assert.equal((await run(opts)).redirects.length,0)
})
test('existing Codex and PowerShell callbacks remain supported',async()=>{
 for(const callback of ['http://127.0.0.1:1456/callback/ENp2T2YTVfDX','http://127.0.0.1:1457/callback/']){
  const x=await run({details:{redirect_url:callback+'?code=a&state=b'}})
  assert.equal(x.redirects.length,1)
  assert.ok(x.requests.includes('/functions/v1/gpir-mcp-parallel/consent-reader'))
 }
})

const managedClient='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',managedCallback='https://client.example.test/oauth/callback'
const managedDetails={authorization_id:'fixture',client:{id:managedClient,name:'external fixture'},redirect_uri:managedCallback,scope:'openid offline_access email'}
test('managed platform client requires an exact server-approved grant',async()=>{
 const grant=[{clientId:managedClient,callback:managedCallback}]
 assert.equal((await run({details:managedDetails,decision:managedCallback+'?code=a&state=b',click:true,managed:grant})).redirects.length,1)
 for(const opts of [{details:managedDetails,click:true},{details:{...managedDetails,scope:'openid email'},managed:grant,click:true},{details:{...managedDetails,redirect_uri:managedCallback+'?x=1'},managed:grant,click:true},{details:{...managedDetails,client:{id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}},managed:grant,click:true}])assert.equal((await run(opts)).redirects.length,0)
})
test('managed existing grant checks callback without forwarding code or state to verification',async()=>{
 const managed=[{clientId:managedClient,callback:managedCallback}]
 assert.equal((await run({details:{redirect_url:managedCallback+'?code=a&state=b'},managed})).redirects.length,1)
 assert.equal((await run({details:{redirect_url:managedCallback+'?code=a&state=b'}})).redirects.length,0)
})
