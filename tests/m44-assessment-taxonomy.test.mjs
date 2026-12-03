import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('assessment vocabulary matches authoritative taxonomy', () => {
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/m44/sync-assessment-taxonomy.mjs',import.meta.url)),'--check']);
});
