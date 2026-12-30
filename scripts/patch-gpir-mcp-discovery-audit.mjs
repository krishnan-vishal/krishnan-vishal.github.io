import { readFileSync, writeFileSync } from 'node:fs';

const path = process.argv[2];
const source = readFileSync(path, 'utf8');
const marker = 'GPIR_MCP_DISCOVERY_V1';
const anchor = 'console.info("GPIR_MCP_PROTOCOL",safeMethod,response.status);return new Response(response.body,{status:response.status,headers});';
const receipt = `
    if (safeMethod === "tools/list" && oauth && !cloudAgent && response.ok) {
      try {
        const message = await response.clone().json();
        const returnedTools = message?.result?.tools;
        if (Array.isArray(returnedTools)) {
          const names = returnedTools.map((tool: { name: string }) => tool.name);
          console.info(JSON.stringify({
            event: "GPIR_MCP_DISCOVERY_V1",
            timestamp: new Date().toISOString(),
            execution_id: Deno.env.get("SB_EXECUTION_ID") ?? null,
            deployment_id: Deno.env.get("DENO_DEPLOYMENT_ID") ?? null,
            gateway_version: gatewayVersion,
            reader_id: user.id,
            client_id: clientId,
            gcam_role: profile,
            vacancy_entitled: vacancyMachineEntitled,
            tool_count: names.length,
            tool_names: names,
            response_status: response.status
          }));
        }
      } catch {
        console.warn("GPIR_MCP_DISCOVERY_RECEIPT_UNAVAILABLE");
      }
    }
    `;
const versionPattern = /const server=new McpServer\(\{name:"GPIR-MCP-Parallel",version:("[^"]+")\}\);/g;

if (source.includes(marker)) {
    process.stdout.write('RETAINED\n');
} else {
    if (source.split(anchor).length !== 2 || [...source.matchAll(versionPattern)].length !== 1) {
        throw new Error('Unrecognized native discovery response path');
    }
    const patched = source
        .replace(versionPattern, 'const gatewayVersion=$1;\n  const server=new McpServer({name:"GPIR-MCP-Parallel",version:gatewayVersion});')
        .replace(anchor, 'console.info("GPIR_MCP_PROTOCOL",safeMethod,response.status);' + receipt +
            'return new Response(response.body,{status:response.status,headers});');
    writeFileSync(path, patched);
    process.stdout.write('PATCHED\n');
}
