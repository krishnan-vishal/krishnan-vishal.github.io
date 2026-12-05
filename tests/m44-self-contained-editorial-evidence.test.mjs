import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceSummary } from '../supabase/functions/_shared/gpir-intelligence-validation.mjs';
test('reader brief excludes unresolved antecedents and duplicate evidence', () => {
  const a = 'The Federal Reserve announced an extension of instant payment infrastructure for eligible banks.';
  const b = 'FedNow participants can use eligible intermediaries to facilitate cross-border payment transactions.';
  const fragment = 'The three signed a memorandum to expand cross-border payments across participating markets.';
  assert.equal(evidenceSummary('Source', [fragment,a,a,b]), 'Source reports: '+a+' '+b);
  assert.equal(evidenceSummary('Source', [fragment,a]), null);
});
