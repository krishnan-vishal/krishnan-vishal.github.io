import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('assessment vocabulary matches authoritative taxonomy', () => {
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/m44/sync-assessment-taxonomy.mjs',import.meta.url)),'--check']);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('topic matching uses normalized evidence and token boundaries, not title substrings', () => {
 const sql=readFileSync(new URL('../scripts/m44/assessment-topic-context.sql',import.meta.url),'utf8');
 const classifier=sql.split('CREATE OR REPLACE FUNCTION public.gpir_intelligence_assessment')[0];
 assert.ok(classifier.includes("regexp_replace(lower(left(coalesce(p_summary,''),12000))"));
 assert.ok(classifier.includes("|| 's '"));
 assert.ok(!classifier.includes("coalesce(p_title,''"));
});
