// MCP foundation. Only the fixed quota RPC uses the runtime service credential; intelligence access remains unchanged.
import { McpServer } from "npm:@modelcontextprotocol/sdk@1.26.0/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "npm:@modelcontextprotocol/sdk@1.26.0/server/webStandardStreamableHttp.js";
import { z } from "npm:zod@3.25.76";

const base = Deno.env.get("SUPABASE_URL");
const oauthClientId = "911642a3-1bd7-478a-b304-5112f814bc7c";
// No activation until resource audience and distributed quota gates are verified.
const oauthReleaseReady = false;
const resource = base ? new URL("/functions/v1/gpir-mcp", base).href : "";
const maxRequestBytes = 16384;
const issuer = base ? new URL("/auth/v1", base).href : "";
const metadataUrl = resource + "/.well-known/oauth-protected-resource";
const challenge = () => Response.json({code:"AUTHENTICATION_REQUIRED"},{status:401,headers:{"Cache-Control":"no-store","WWW-Authenticate":`Bearer resource_metadata="${metadataUrl}"`}});
function matchesRegisteredClient(token: string, subject: string): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "=")));
    return claims.client_id === oauthClientId && claims.sub === subject &&
      claims.iss === new URL("/auth/v1", base).href &&
      (claims.aud === resource || (Array.isArray(claims.aud) && claims.aud.includes(resource))) &&
      claims.role === "authenticated" &&
      (claims.nbf === undefined || (typeof claims.nbf === "number" && claims.nbf <= Date.now() / 1000)) &&
      typeof claims.exp === "number" && claims.exp > Date.now() / 1000;
  } catch { return false; }
}
const owner = Deno.env.get("GPIR_ADMIN_READER_ID");
const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
const json = (status: number, code: string) => Response.json({code}, {status, headers: {"Cache-Control":"no-store"}});
function authenticatedHeaders(token: string): Headers {
  const headers = new Headers();
  headers.set("Authorization", "Bearer " + token);
  headers.set("apikey", publicKey!);
  return headers;
}
async function read(path: string, token: string) {
  const r = await fetch(new URL(path, base), {headers:authenticatedHeaders(token), signal:AbortSignal.timeout(5000), redirect:"error"});
  if (!r.ok) throw new Error("UPSTREAM_UNAVAILABLE");
  const value = await r.json();
  if (value.status !== "OK") throw new Error("UPSTREAM_UNAVAILABLE");
  return value;
}
const result = (value: unknown) => ({content:[{type:"text" as const,text:JSON.stringify(value)}]});
const failure = () => ({isError:true,content:[{type:"text" as const,text:"GPIR intelligence unavailable or access denied."}]});
const project = (r: Record<string,unknown>) => ({id:r.id,title:r.title,category:r.category,publishedAt:r.publishedAt,summary:typeof r.summary==="string"?r.summary.slice(0,600):undefined,source:r.source});

 // Public surface deliberately never forwards caller credentials or uses privileged keys.
 const publicCache = new Map<string,{until:number,value:any}>();
 const inFlight = new Map<string,Promise<any>>();
 // Shared PostgreSQL quota; server credential never leaves this fixed internal RPC.
 async function sharedQuota(bucket: "public" | "owner"): Promise<Response | null> {
   const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
   if (!base || !serviceKey) return json(503,"QUOTA_UNAVAILABLE");
   try {
     const response = await fetch(new URL("/rest/v1/rpc/gpir_mcp_consume_quota",base), {
       method:"POST", headers:{"apikey":serviceKey,"Authorization":"Bearer "+serviceKey,"Content-Type":"application/json"},
       body:JSON.stringify({p_bucket:bucket}), signal:AbortSignal.timeout(4000), redirect:"error"
     });
     if (!response.ok) return json(503,"QUOTA_UNAVAILABLE");
     const allowed = await response.json();
     if (allowed === true) return null;
     if (allowed !== false) return json(503,"QUOTA_UNAVAILABLE");
     return Response.json({code:"RATE_LIMITED"},{status:429,headers:{"Retry-After":"60","Cache-Control":"no-store"}});
   } catch { return json(503,"QUOTA_UNAVAILABLE"); }
 }

 async function publicRead(view:"relay"|"ask",q="") {
   const params = new URLSearchParams({view,limit:"5"});
   if (view === "ask") params.set("q",q);
   const key = params.toString(), cached = publicCache.get(key);
   if (cached && cached.until > Date.now()) return cached.value;
   const pending = inFlight.get(key); if(pending) return pending;
   const task = (async()=>{
   let response:Response|undefined;
   // One bounded retry for timeout/network/temporary upstream failures, never auth or projection failures.
   for(let attempt=0;attempt<2;attempt++){
     try{
       response=await fetch(new URL("/functions/v1/gpir-public-intelligence?"+key,base),{signal:AbortSignal.timeout(attempt===0?10000:8000),redirect:"error"});
       if(response.ok)break;
       if(![502,503,504].includes(response.status))throw Error("PUBLIC_API_HTTP_"+response.status);
       console.warn("GPIR_PUBLIC_UPSTREAM_TRANSIENT",view,response.status,attempt);
     }catch(error){
       if(String(error).includes("PUBLIC_API_HTTP_"))throw error;
       console.warn("GPIR_PUBLIC_UPSTREAM_TRANSPORT",view,attempt);
       response=undefined;
     }
   }
   if (!response?.ok) throw new Error("PUBLIC_API_UNAVAILABLE");
   const data = await response.json();
   if (data.status !== "OK" || (view === "ask" && data.access !== "preview") || (view === "relay" && data.view !== "relay")) throw new Error("PUBLIC_PROJECTION_REQUIRED");
   const rows = view === "ask" ? data.records : data.items;
   if (!Array.isArray(rows)) throw new Error("INVALID_PUBLIC_RESPONSE");
   const output = {access:"public",total:data.total,generatedAt:data.generatedAt,records:rows.slice(0,5).map((row:Record<string,unknown>)=>({title:typeof row.title==="string"?row.title.slice(0,240):"",summary:typeof row.summary==="string"?row.summary.slice(0,600):"",category:row.category,publishedAt:row.publishedAt,source:typeof row.source==="object"&&row.source!==null?{name:(row.source as Record<string,unknown>).name}:undefined}))};
   if(publicCache.size>=64)publicCache.delete(publicCache.keys().next().value!);
   publicCache.set(key,{until:Date.now()+60000,value:output});
   return output;
   })();
   inFlight.set(key,task);
   try{return await task;}finally{inFlight.delete(key);}
 }
 async function publicMcp(req:Request) {
   if (req.method==="GET") return new Response(null,{status:405,headers:{"Allow":"POST","Cache-Control":"no-store"}});
   if(req.method!=="POST")return json(405,"METHOD_NOT_ALLOWED");
   const quota = await sharedQuota("public"); if (quota) return quota;
   const reader=req.body?.getReader();if(!reader)return json(400,"BODY_REQUIRED");
   const chunks:Uint8Array[]=[];let length=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>maxRequestBytes){void reader.cancel();return json(413,"REQUEST_TOO_LARGE");}chunks.push(value);}}catch{return json(400,"INVALID_BODY");}
   const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
   let payload:any;try{payload=JSON.parse(new TextDecoder().decode(bytes));}catch{return json(400,"INVALID_JSON");}
   if(!payload||typeof payload!=="object"||Array.isArray(payload))return json(400,"SINGLE_REQUEST_REQUIRED");
   const server=new McpServer({name:"GPIR-MCP-Public",version:"0.2.1"});
   server.registerTool("get_live_alerts",{description:"Read approved public GPIR alerts.",inputSchema:{},annotations:{readOnlyHint:true}},async()=>{try{return result(await publicRead("relay"));}catch(error){console.warn("GPIR_PUBLIC_TOOL_FAILED",String(error).slice(0,120));return failure();}});
   server.registerTool("query_gpir_repo",{description:"Search only the public GPIR intelligence preview, never subscriber-only records.",inputSchema:{q:z.string().trim().min(1).max(120)},annotations:{readOnlyHint:true}},async({q})=>{try{return result(await publicRead("ask",q));}catch(error){console.warn("GPIR_PUBLIC_TOOL_FAILED",String(error).slice(0,120));return failure();}});
   const transport=new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
   try{await server.connect(transport);return await transport.handleRequest(new Request(req.url,{method:"POST",headers:{"Content-Type":"application/json","Accept":req.headers.get("Accept")||"application/json, text/event-stream"},body:bytes}));}catch{return json(400,"MCP_REQUEST_FAILED");}
 }

Deno.serve(async (req) => {
  if (!base) return json(503,"CONFIGURATION_REQUIRED");
  if (new URL(req.url).pathname.replace(/\/$/,"").endsWith("/gpir-mcp")) return publicMcp(req);
  if (req.method === "GET" && new URL(req.url).pathname.endsWith("/.well-known/oauth-protected-resource")) return Response.json({resource,authorization_servers:[issuer],bearer_methods_supported:["header"]},{headers:{"Cache-Control":"public, max-age=300"}});
  // Browser consent preflight: disclose only whether the authenticated session is eligible.
  if (new URL(req.url).pathname.endsWith("/consent-owner")) {
    const cors = {"Access-Control-Allow-Origin":"https://fintechoisis.com","Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"authorization","Vary":"Origin","Cache-Control":"no-store"};
    const respond = (status:number, code:string) => Response.json({code},{status,headers:cors});
    if (req.headers.get("Origin") !== "https://fintechoisis.com") return respond(403,"ORIGIN_REQUIRED");
    if (req.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
    if (req.method !== "GET" || !owner || !publicKey) return respond(503,"CONSENT_UNAVAILABLE");
    const session = /^Bearer ([^\s]+)$/.exec(req.headers.get("Authorization") || "")?.[1];
    if (!session || session.length > 8192) return respond(401,"AUTHENTICATION_REQUIRED");
    try {
      const auth = await fetch(new URL("/auth/v1/user",base),{headers:authenticatedHeaders(session),signal:AbortSignal.timeout(4000),redirect:"error"});
      if (!auth.ok) return respond(401,"AUTHENTICATION_REQUIRED");
      const user = await auth.json();
      if (user.id !== owner) return respond(403,"OWNER_ONLY");
      return respond(oauthReleaseReady ? 200 : 503,oauthReleaseReady ? "OWNER_VERIFIED" : "OAUTH_RELEASE_GATED");
    } catch { return respond(503,"CONSENT_UNAVAILABLE"); }
  }
  if (!req.headers.has("Authorization")) return challenge();
  if (!owner || !publicKey) return json(503,"CONFIGURATION_REQUIRED");
  if (req.method !== "POST") return json(405,"METHOD_NOT_ALLOWED");
  const token = /^Bearer ([^\s]+)$/.exec(req.headers.get("Authorization") || "")?.[1];
  if (!token || token.length > 8192) return challenge();
  const size = Number(req.headers.get("Content-Length") || "0");
  if (!Number.isFinite(size) || size < 0 || size > maxRequestBytes) return json(413,"REQUEST_TOO_LARGE");
  try {
    const auth = await fetch(new URL("/auth/v1/user",base),{headers:authenticatedHeaders(token),signal:AbortSignal.timeout(4000),redirect:"error"});
    if (!auth.ok) return json(401,"AUTHENTICATION_REQUIRED");
    const user = await auth.json();
    if (user.id !== owner) return json(403,"OWNER_ONLY");
    // Claims are inspected only after Supabase Auth validates the same bearer token.
    if (!matchesRegisteredClient(token, user.id)) return json(403,"OAUTH_CLIENT_REQUIRED");
    if (!oauthReleaseReady) return json(503,"OAUTH_RELEASE_GATED");
    const quota = await sharedQuota("owner"); if (quota) return quota;
  } catch { return json(503,"AUTHENTICATION_UNAVAILABLE"); }
  // Initial foundation deliberately requires owner bearer authentication.
  // OAuth discovery, audience validation and distributed quota gates are release blockers.
  const server = new McpServer({name:"GPIR-MCP",version:"0.1.0"});
  server.registerTool("get_live_alerts",{description:"Read approved live alerts only.",inputSchema:{},annotations:{readOnlyHint:true}},async()=>{
    try { const v=await read("/functions/v1/gpir-public-intelligence?view=relay",token);return result({total:v.total,items:v.items.slice(0,10).map(project),generatedAt:v.generatedAt}); } catch {return failure();}
  });
  server.registerTool("query_gpir_repo",{description:"Search existing entitlement-aware intelligence API.",inputSchema:{q:z.string().trim().min(1).max(120),limit:z.number().int().min(1).max(10).default(5)},annotations:{readOnlyHint:true}},async({q,limit})=>{
    try {const params=new URLSearchParams({view:"ask",q,limit:String(limit)});const v=await read("/functions/v1/gpir-public-intelligence?"+params,token);if(v.access!=="full")return failure();return result({total:v.total,records:v.records.map(project),generatedAt:v.generatedAt});}catch{return failure();}
  });
  server.registerTool("get_gpir_operational_status",{description:"Check the public intelligence API only; not overall system health.",inputSchema:{},annotations:{readOnlyHint:true}},async()=>{
    try {const v=await read("/functions/v1/gpir-public-intelligence?view=relay",token);return result({intelligenceApi:"OK",liveAlerts:v.total,generatedAt:v.generatedAt});}catch{return failure();}
  });
  const transport=new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  try {await server.connect(transport);return await transport.handleRequest(req);}catch{return json(400,"MCP_REQUEST_FAILED");}
});
