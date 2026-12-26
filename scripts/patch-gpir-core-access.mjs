import {readFileSync,writeFileSync} from 'node:fs';
import {digest} from './patch-native-gpir-multi-reader.mjs';
const file=process.argv[2];
let source=readFileSync(file,'utf8').replaceAll('\r\n','\n');
const baseline='23906e7f726603bac4815007f9a35a0197572e1ae91d81f3db7eaf8a395bd3e5';
const target='fddc88b5ee20bc51398421cfc13d31a25653dbf0ac095b1bc93004a6a8c85692';
// Operator approvals are a reviewed downstream extension of the Core gateway.
// A policy-only correction must retain that exact stronger deployed source.
const operatorTarget='1b9d5e649c6cef16104f3c24d8e8d506bab0b2803cc5eaed974730ff3aca848d';
if(digest(source)===target||digest(source)===operatorTarget){console.log('RETAINED');process.exit(0);}
if(digest(source)!==baseline)throw Error('PRIVATE_GATEWAY_DRIFT');
function change(from,to){
 if(source.split(from).length!==2)throw Error('ANCHOR_DRIFT');
 source=source.replace(from,()=>to);
}
change('|"gpir_mcp_reader_access", body:', '|"gpir_mcp_reader_access"|"gpir_core_mcp_access", body:');
change('let oauth=false,','let healthAllowed=true; let oauth=false,');
change('  }\n  // Stateless JSON-only',`    try {
      const access=await rpc("gpir_core_mcp_access",{
        p_reader:user.id,p_client:jwt.client_id,
        p_legacy:user.id===readerId && independentClients.has(jwt.client_id)
      });
      if(access?.allowed!==true)return reply(403,"ACCESS_DENIED");
      healthAllowed=access.health===true;
      managedVacancies=access.vacancies===true && (!managedReader || managedVacancies);
    } catch {return reply(503,"AUTHORIZATION_UNAVAILABLE");}
  }
  // Stateless JSON-only`);
change('server.registerTool("get_relay_health"', 'if(healthAllowed)server.registerTool("get_relay_health"');
const row=source.split('\n').find(x=>x.trim().startsWith('{name:"get_relay_health"'));
change(row,'    ...(healthAllowed?['+row.trim().replace(/,\s*$/,'')+']:[]),');
change('(managedReader?managedVacancies:user.id===readerId)','managedVacancies');
change('if(cloudAgent||managedReader){','if(cloudAgent||oauth){');
if(digest(source)!==target)throw Error('OUTPUT_DRIFT');
writeFileSync(file,source,{mode:0o600});
