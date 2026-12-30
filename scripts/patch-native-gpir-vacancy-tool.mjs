// This reviewed patch is applied ONLY to the exact existing private native
// gateway source on the protected main deployment runner. Private source,
// client identities and credentials are never committed or logged.
import { createHash } from 'node:crypto';
import { readFile,writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const normalized=value=>value.replace(/\r\n/g,'\n').trimEnd()+'\n';
const hash=value=>createHash('sha256').update(normalized(value)).digest('hex');
const approvedBase='d5af23bd26fd8d6e79527107111f41018aa7ba97210da5c48d766fa925b05feb';
const descriptor='    ...(vacancyMachineEntitled?[{name:"search_open_positions",description:"Read current ENTITLED GPIR vacancies for the specifically entitled native OAuth Reader.",inputSchema:{type:"object" as const,properties:{q:{type:"string",maxLength:120},region:{type:"string",maxLength:80},countryCode:{type:"string",pattern:"^[A-Z]{2}$"},limit:{type:"integer",minimum:1,maximum:25,default:10}},additionalProperties:false},annotations:{readOnlyHint:true,openWorldHint:false}}]:[])';
function replaceExactly(source,anchor,replacement){
    if(source.split(anchor).length!==2)throw Error('GPIR_NATIVE_GATEWAY_ANCHOR_MISMATCH');
    return source.replace(anchor,()=>replacement);
}
const extension=`  // #1104 owner-approved machine-only vacancy grant, after the unchanged
  // OAuth identity, fixed client, audience, role and quota checks. It grants no
  // human subscription/admin access and never extends the opaque credentials.
  const vacancyMachineEntitled=oauth&&!cloudAgent&&user.id===readerId;
  if(vacancyMachineEntitled)server.registerTool("search_open_positions",{
    description:"Read current ENTITLED GPIR vacancies for the specifically entitled native OAuth Reader.",
    inputSchema:{q:z.string().trim().max(120).optional(),region:z.string().trim().max(80).optional(),countryCode:z.string().regex(/^[A-Z]{2}$/).optional(),limit:z.number().int().min(1).max(25).default(10)},
    annotations:{readOnlyHint:true,openWorldHint:false}
  },async({q,region,countryCode,limit})=>{
    const start=performance.now(),request_id=crypto.randomUUID();
    let outcome="error",response;
    try{
      if(!vacancyMachineEntitled)response=fail("ENTITLEMENT_REQUIRED");
      else{
        const filters=Object.fromEntries(Object.entries({q,region,countryCode}).filter(([,value])=>value!==undefined));
        response=result(await rpc("gpir_open_positions_mcp",{p_filters:filters,p_limit:limit}));
        outcome="success";
      }
    }catch{response=fail("GPIR_READ_FAILED");}
    const logged=await audit({request_id,actor_id:user.id,client_type:"oauth",tool_name:"search_open_positions",outcome,duration_ms:Math.round(performance.now()-start)});
    return logged?response:fail("AUDIT_UNAVAILABLE");
  });

`;
export function patchGateway(input,expectedBase=approvedBase){
    const source=normalized(input);
    if(hash(source)!==expectedBase)throw Error('GPIR_NATIVE_GATEWAY_BASE_CHANGED');
    let out=replaceExactly(source,'|"gpir_mcp_reader_health", body:', '|"gpir_mcp_reader_health"|"gpir_open_positions_mcp", body:');
    const anchor='  // Override only the discovery schema; runtime Zod validation and tool callbacks remain intact.';
    out=replaceExactly(out,anchor,extension+anchor);
    out=replaceExactly(out,'\n  ]}));',' ,\n'+descriptor+'\n  ]}));');
    return normalized(out);
}
export function gatewayDigest(value){return hash(value);}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
    const file=process.argv[2];if(!file)throw Error('GPIR_NATIVE_GATEWAY_INPUT_REQUIRED');
    const source=await readFile(file,'utf8');
    const alreadyPatched=process.argv[3];
    if(alreadyPatched&&hash(source)===alreadyPatched){console.log('GPIR_NATIVE_VACANCY_PATCH_RETAINED');}
    else {
        const revised=patchGateway(source);
        if(!alreadyPatched||hash(revised)!==alreadyPatched)throw Error('GPIR_NATIVE_GATEWAY_PATCH_RECEIPT_MISMATCH');
        await writeFile(file,revised,{mode:0o600});
        console.log('GPIR_NATIVE_VACANCY_PATCH_READY');
    }
}
