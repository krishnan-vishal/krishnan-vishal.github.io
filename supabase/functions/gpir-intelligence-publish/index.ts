import { createPublicationPipeline } from './handler.mjs';
import { createOperationalPublicationHandler } from '../_shared/gpir-operational-graph.ts';
import { createAdaptiveAcquisition } from '../_shared/gpir-adaptive-acquisition.mjs';
import { withSupabase } from 'jsr:@supabase/server@1.9.2';

const env = Object.fromEntries([
  'GPIR_EDITORIAL_SOURCE',
  'PAYLOAD_PUBLIC_SERVER_URL',
  'PAYLOAD_RELEASE_API_KEY',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'CONTENTFUL_SPACE_ID',
  'CONTENTFUL_ENVIRONMENT',
  'CONTENTFUL_DELIVERY_TOKEN'
].map(name => [name, Deno.env.get(name)]));

const publicationHandler = createPublicationPipeline({ env, acquisition: createAdaptiveAcquisition() });
const run = createOperationalPublicationHandler(publicationHandler);

// The existing scheduler and history runner use the same service credential as
// the acquisition function. Public or subscriber JWTs cannot trigger a scout.
Deno.serve(withSupabase({ auth: ['secret'] }, async (req, ctx) => {
  const response = await run(req);
  if (response.ok) {
    // Reuse the governed publisher invocation after writes. Snapshot refresh has
    // its own revision check and cannot change the publication outcome.
    const refresh = Promise.resolve(ctx.supabaseAdmin.rpc('gpir_m40_refresh_dashboard_snapshot_v1')
      .abortSignal(AbortSignal.timeout(10000))).then(({ error }) => {
      if (error) console.error('M40 dashboard snapshot refresh failed', error.code);
    }).catch(error => console.error('M40 dashboard snapshot unavailable', error));
    const runtime = globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil(task: Promise<void>): void } };
    if (runtime.EdgeRuntime) runtime.EdgeRuntime.waitUntil(refresh);
    else await refresh;
  }
  return response;
}));
