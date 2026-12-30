import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "jsr:@supabase/server@^1";
import { createRotationHandler } from "../_shared/gpir-reader-rotation-oidc.mjs";

// Platform JWT verification is disabled ONLY for this function; GitHub OIDC
// is verified before the fixed management RPC. No Reader token can invoke it.
Deno.serve(withSupabase({ auth: ["none"] }, async (req, ctx) =>
  createRotationHandler({ perform: async (args: Record<string, unknown>) => {
    const { data, error } = await ctx.supabaseAdmin.rpc("gpir_mcp_rotate_reader", args);
    if (error || !data) throw Error("ROTATION_STORAGE_WITHHELD");
    return data;
  }})(req)
));
