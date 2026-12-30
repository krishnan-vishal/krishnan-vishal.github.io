// Reviewed transformations only; private deployed source is never committed.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const norm=s=>s.replace(/\r\n/g,'\n').trimEnd()+'\n';
export const digest=s=>createHash('sha256').update(norm(s)).digest('hex');
const baseline='f140fdfe54ada8cae98ceabe8d8191ca61f3e48ace1cc25e1de5e9b9e3fef377';
function replaceOne(s,a,b){
    if(s.split(a).length!==2)throw Error('MCP_MULTI_READER_ANCHOR_CHANGED');
    return s.replace(a,()=>b);
}
export function patchGateway(input,expected=baseline){
    let s=norm(input);
    if(digest(s)!==expected)throw Error('MCP_MULTI_READER_BASE_CHANGED');
    s=replaceOne(s,'|"gpir_open_positions_mcp", body:', '|"gpir_open_positions_mcp"|"gpir_mcp_reader_access", body:');
    s=replaceOne(s,'let oauth=false, cloudAgent=false;', 'let oauth=false, cloudAgent=false, managedReader=false, managedVacancies=false;');
    const authAnchor='    if(consent) return user.id===readerId && !oauth && jwt.role==="gpir_mcp_reader" && audience(jwt.aud,"authenticated") ? reply(200,"READER_VERIFIED",cors) : reply(403,"READER_REQUIRED",cors);\n    if(!oauth || user.id!==readerId || jwt.role!=="gpir_mcp_reader" || !independentClients.has(jwt.client_id) || !audience(jwt.aud,resource))return reply(403,"CLIENT_OR_AUDIENCE_DENIED");';
    const authNew=`    // #1104: the existing Reader/client bindings remain valid. New Reader
    // grants are checked by the same protected gateway on EVERY invocation.
    if(consent) {
      if(oauth || jwt.role!=="gpir_mcp_reader" || !audience(jwt.aud,"authenticated"))return reply(403,"READER_REQUIRED",cors);
      const params=new URL(req.url).searchParams;
      if(params.getAll("client_id").length>1 || params.getAll("redirect_uri").length>1)return reply(400,"INVALID_CONSENT_REQUEST",cors);
      const cid=params.get("client_id"), redirect=params.get("redirect_uri");
      if(user.id===readerId && (!cid || independentClients.has(cid))) {
        // Existing static consent flow remains unchanged. A newly registered
        // callback does not inherit the legacy Reader's client authorization.
        if(!redirect || cid)return reply(200,"READER_VERIFIED",cors);
      }
      try {
        const grant=await rpc("gpir_mcp_reader_access",{p_reader:user.id,p_client:cid,p_redirect:redirect});
        return grant?.allowed===true ? reply(200,"READER_VERIFIED",cors) : reply(403,"READER_REQUIRED",cors);
      } catch {return reply(503,"AUTHORIZATION_UNAVAILABLE",cors);}
    }
    if(!oauth || jwt.role!=="gpir_mcp_reader" || !audience(jwt.aud,resource))return reply(403,"CLIENT_OR_AUDIENCE_DENIED");
    if(!(user.id===readerId && independentClients.has(jwt.client_id))){
      try {
        const grant=await rpc("gpir_mcp_reader_access",{p_reader:user.id,p_client:jwt.client_id,p_redirect:null});
        if(grant?.allowed!==true)return reply(403,"CLIENT_OR_AUDIENCE_DENIED");
        managedReader=true;managedVacancies=grant.vacancies===true;
      } catch {return reply(503,"AUTHORIZATION_UNAVAILABLE");}
    }`;
    s=replaceOne(s,authAnchor,authNew);
    s=replaceOne(s,'if(cloudAgent){\n      // Require','if(cloudAgent||managedReader){\n      // Require');
    s=replaceOne(s,'client_type:"cloud_agent",tool_name:tool','client_type:cloudAgent?"cloud_agent":"oauth",tool_name:tool');
    s=replaceOne(s,'const vacancyMachineEntitled=oauth&&!cloudAgent&&user.id===readerId;','const vacancyMachineEntitled=oauth&&!cloudAgent&&(managedReader?managedVacancies:user.id===readerId);');
    return norm(s);
}
// All existing caller denials retained; new signed Reader role/audience also
// denies a request. Unverified claims are NEVER used to grant access.
const roleExpression='claims.role === "gpir_mcp_reader" || claims.aud === "https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel" || (Array.isArray(claims.aud) && claims.aud.includes("https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp-parallel")) || ';
export function patchDirectGuard(input,expected){
    let s=norm(input);
    if(expected && digest(s)!==expected)throw Error('MCP_DIRECT_GUARD_BASE_CHANGED');
    if(s.includes('claims.role === "gpir_mcp_reader"'))return s;
    if(s.includes('return claims.client_id ===')) {
        return norm(replaceOne(s,'return claims.client_id ===','return '+roleExpression+'claims.client_id ==='));
    }
    const old='return JSON.parse(atob(payload)).client_id === gpirMcpOAuthClientId;';
    return norm(replaceOne(s,old,'const claims = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "=")));\n        return '+roleExpression+'claims.client_id === gpirMcpOAuthClientId;'));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
    const [mode,file,expected,result]=process.argv.slice(2);
    if(!file||!expected||!result)throw Error('MCP_PATCH_RECEIPT_REQUIRED');
    const old=await readFile(file,'utf8');
    if(digest(old)===result)console.log('MCP_PATCH_RETAINED');
    else {
        const revised=mode==='gateway'?patchGateway(old,expected):mode==='guard'?patchDirectGuard(old,expected):null;
        if(!revised||digest(revised)!==result)throw Error('MCP_PATCH_RECEIPT_CHANGED');
        await writeFile(file,revised,{mode:0o600});
        console.log('MCP_PATCH_READY');
    }
}
