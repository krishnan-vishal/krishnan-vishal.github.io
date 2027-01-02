import { createPublicIntelligenceHandler } from './handler.mjs';
import { createPgVectorDraftAdapter, createResearchEvidenceRetriever } from '../_shared/gpir-research-graph.ts';

const env = Object.fromEntries([
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'GPIR_ADMIN_READER_ID'
].map(name => [name, Deno.env.get(name)]));

// M40 controlled activation: snapshot reads are eligible only for unfiltered aggregates.
const vectorAdapter = createPgVectorDraftAdapter({
  url: env.SUPABASE_URL || '',
  key: env.SUPABASE_SERVICE_ROLE_KEY || ''
});

Deno.serve(createPublicIntelligenceHandler({
  env: { ...env, M40_SNAPSHOT_READ_ENABLED: 'true', GPIR_RESEARCH_DRAFT_READ_ENABLED: 'true' },
  retrieveEvidence: createResearchEvidenceRetriever({ vectorAdapter })
}));
