import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "jsr:@supabase/server@^1";
import { createWorkloadHandler } from "../_shared/gpir-m44-workload.mjs";

// Gateway JWT verification is disabled for this function only: GitHub OIDC is
// independently verified before any database operation. Never accept Supabase
// keys or reader identities through this workload endpoint.
Deno.serve(withSupabase({ auth: ["none"] }, async (req, ctx) =>
  createWorkloadHandler({repository: () => {
    const db = ctx.supabaseAdmin;
    const get = async (query: any) => {
      const {data,error}=await query;
      if(error)throw new Error("WORKLOAD_STORAGE_WITHHELD");
      return data || [];
    };
    return {
      runs: () => get(db.from("intelligence_ingestion_runs").select("id,source_id,run_status,metadata")
        .in("run_status",["SUCCESS","PARTIAL"]).not("metadata->deferred_media_leads","is",null)
        .gte("completed_at",new Date(Date.now()-7*86400000).toISOString()).order("completed_at",{ascending:false}).limit(30)),
      sources: (ids: string[]) => ids.length ? get(db.from("source_registry").select("source_id,official_url,source_status").in("source_id",ids)) : [],
      history: async (keys: string[]) => {
        const rows: Record<string,unknown>[] = [];
        for(let offset=0;offset<keys.length;offset+=50)rows.push(...await get(db.from("gpir_m44_binary_evidence")
          .select("lead_key,attempt,status,received_at").in("lead_key",keys.slice(offset,offset+50))));
        return rows;
      },
      run: async (id: string) => (await get(db.from("intelligence_ingestion_runs").select("id,source_id,run_status,metadata").eq("id",id).limit(1)))[0],
      source: async (id: string) => (await get(db.from("source_registry").select("source_id,official_url,source_status").eq("source_id",id).limit(1)))[0],
      insert: async (row: Record<string,unknown>) => { await get(db.from("gpir_m44_binary_evidence").insert(row)); },
      claim: async (row: Record<string,unknown>) => { await get(db.from("gpir_m44_workload_receipts").insert(row)); },
      queueClaim: async (run: string, attempt: string) => (await get(db.from("gpir_m44_workload_receipts")
        .select("lead_key,lead_attempt,ingestion_run_id,check_run_id,workflow_sha").eq("run_id",run)
        .eq("run_attempt",attempt).eq("action","queue").limit(1)))[0],
    };
  }})(req)
));
