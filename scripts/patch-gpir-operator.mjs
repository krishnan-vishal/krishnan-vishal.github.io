import {readFileSync,writeFileSync} from 'node:fs';
import {digest} from './patch-native-gpir-multi-reader.mjs';
const file=process.argv[2];
let s=readFileSync(file,'utf8').replaceAll('\r\n','\n');
const target='1b9d5e649c6cef16104f3c24d8e8d506bab0b2803cc5eaed974730ff3aca848d';
if(digest(s)===target){console.log('RETAINED');process.exit(0);}
if(digest(s)!=='fddc88b5ee20bc51398421cfc13d31a25653dbf0ac095b1bc93004a6a8c85692')throw Error('PRIVATE_GATEWAY_DRIFT');
function edit(a,b){
 if(s.split(a).length!==2)throw Error('PRIVATE_ANCHOR_DRIFT');
 s=s.replace(a,()=>b);
}
edit('|"gpir_core_mcp_access", body:', '|"gpir_core_mcp_access"|"gpir_operator", body:');
edit('if(!r.ok) throw Error("RPC_READ_FAILED");','if(!r.ok){console.error("GPIR_RPC_STATUS",name,r.status);throw Error("RPC_READ_FAILED");}');
edit('  const consent=path',`  if(path.endsWith("/gpir-mcp-parallel/operators")){
    const origin="https://fintechoisis.com";
    if(req.headers.get("Origin")!==origin)return reply(403,"ORIGIN_DENIED");
    const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,content-type",
      "Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Vary":"Origin"};
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return reply(405,"POST_REQUIRED",headers);
    const session=/^Bearer ([^ ]+)$/i.exec(req.headers.get("Authorization")||"")?.[1];
    if(!session||session.length>8192)return reply(401,"SIGN_IN",headers);
    try{
      const identityHeaders=new Headers({Authorization:"Bearer "+session});identityHeaders.set("apikey",key);
      const auth=await fetch(base+"/auth/v1/user",{headers:identityHeaders,redirect:"error",signal:AbortSignal.timeout(4000)});
      if(!auth.ok)return reply(401,"SIGN_IN",headers);
      const actor=await auth.json(),c=claims(session);
      if(!actor.email_confirmed_at||actor.is_anonymous||c.sub!==actor.id||!c.session_id||c.iss!==base+"/auth/v1"||
        c.aud!=="authenticated"||"client_id" in c||!["authenticated","gpir_mcp_reader"].includes(c.role))
          return reply(403,"WEB_SESSION_REQUIRED",headers);
      const input=JSON.parse(new TextDecoder().decode(await boundedBody(req)));
      if(!["summary","prepare","apply"].includes(input.action))return reply(400,"INVALID_ACTION",headers);
      const data=await rpc("gpir_operator",{p_actor:actor.id,p_action:input.action,p_data:input.data||{}});
      return Response.json(data,{headers,status:data.allowed===true?200:403});
    }catch{return reply(409,"OPERATION_WITHHELD",headers);}
  }
  const consent=path`);
edit('let healthAllowed=true;', 'let operator=false; let healthAllowed=true;');
edit('healthAllowed=access.health===true;',`healthAllowed=access.health===true;
      if(access.profile==="administrator"){
        try{operator=(await rpc("gpir_operator",{p_actor:user.id,p_action:"eligible",p_data:{}}))?.allowed===true;}
        catch{console.error("OPERATOR_UNAVAILABLE");}
      }`);
edit('  // Override only',`  if(operator)server.registerTool("apply_gpir_approval",{
    description:"Apply one unexpired operation approved by this same operator in GPIR Access Management",
    inputSchema:{intent:z.string().uuid()},annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false}
  },async({intent})=>{
    try{
      const receipt=await rpc("gpir_operator",{p_actor:user.id,p_action:"apply",p_data:{intent}});
      return receipt.allowed===true?result(receipt):fail("OPERATOR_REQUIRED");
    }catch{return fail("APPROVAL_NOT_APPLIED_OR_RECEIPT_UNAVAILABLE");}
  });
  // Override only`);
edit('async()=>({tools:[',`async()=>({tools:[
    ...(operator?[{name:"apply_gpir_approval",description:"Apply a single dashboard-approved GPIR operation for this operator",
      inputSchema:{type:"object" as const,properties:{intent:{type:"string",format:"uuid"}},required:["intent"],additionalProperties:false},
      annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false}}]:[]),`);
if(digest(s)!==target)throw Error('OUTPUT_DRIFT');
writeFileSync(file,s,{mode:0o600});
