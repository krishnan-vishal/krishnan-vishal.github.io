import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

const helper=resolve('scripts/gpir-native-private-download.sh');
function run(scenario) {
 const dir=mkdtempSync(join(tmpdir(),'gpir-download-fixture-'));
 try {
  mkdirSync(join(dir,'bin'));
  writeFileSync(join(dir,'bin/supabase'), `#!/bin/bash
set -eu
if [ "$1" = init ]; then mkdir -p supabase; touch supabase/config.toml; exit 0; fi
test -f supabase/config.toml
test "$1 $2 $3 $4 $5" = "functions download fixture --project-ref approved-project"
echo "$6" >> calls
if [ "$6" = "--use-api" ]; then
 case "$SCENARIO" in
  auth) echo "Error status 403: private-diagnostic-marker"; exit 1;;
  unsafe) echo "refusing to extract Function file outside directory private-diagnostic-marker"; exit 1;;
  unknown) echo "private-diagnostic-marker"; exit 1;;
  config) echo "unknown flag: private-diagnostic-marker"; exit 1;;
  fallback) mkdir -p supabase/functions; touch supabase/functions/partial; echo "expected multipart response, got private-diagnostic-marker"; exit 1;;
  dockerfail) echo "Error status 502: private-diagnostic-marker"; exit 1;;
 esac
else
 test "$6" = "--use-docker"
 test ! -f supabase/functions/partial
 if [ "$SCENARIO" = dockerfail ]; then echo "Error status 403: private-diagnostic-marker"; exit 1; fi
fi
mkdir -p supabase/functions/fixture
touch supabase/functions/fixture/index.ts
`,{mode:0o700});
  writeFileSync(join(dir,'bin/docker'),'#!/bin/bash\nexit 0\n',{mode:0o700});
  const result=spawnSync('bash',['-c','set -euo pipefail; source "$1"; gpir_download_private fixture approved-project','bash',helper],{cwd:dir,env:{...process.env,PATH:join(dir,'bin')+':'+process.env.PATH,SCENARIO:scenario},encoding:'utf8'});
  assert.equal(result.stdout.includes('private-diagnostic-marker'),false);
  assert.equal(result.stderr.includes('private-diagnostic-marker'),false);
  return {...result,calls:readFileSync(join(dir,'calls'),'utf8').trim().split('\n')};
 } finally {rmSync(dir,{recursive:true,force:true});}
}
test('pinned CLI uses explicit project, initialized temp directory, API once',()=>{
 const result=run('success'); assert.equal(result.status,0); assert.deepEqual(result.calls,['--use-api']);
});
test('one bounded Docker extraction for known source transport errors only',()=>{
 const result=run('fallback'); assert.equal(result.status,0); assert.deepEqual(result.calls,['--use-api','--use-docker']); assert.match(result.stdout,/SOURCE_TRANSPORT/);
});
for(const [scenario,category] of [['auth','ACCESS_OR_MISSING'],['unsafe','UNSAFE_PATH'],['unknown','UNCLASSIFIED'],['config','CLI_CONFIG']]){
 test(scenario+' fails closed and never discloses raw response',()=>{
  const result=run(scenario); assert.notEqual(result.status,0); assert.deepEqual(result.calls,['--use-api']); assert.match(result.stdout,new RegExp(category));
 });
}
test('fallback failure stops without a third download',()=>{
 const result=run('dockerfail'); assert.notEqual(result.status,0); assert.deepEqual(result.calls,['--use-api','--use-docker']); assert.match(result.stdout,/DOCKER_FAILED: fixture ACCESS_OR_MISSING/);
});
test('recovery selects native-only production delta, preserving digest and all preflight gates',()=>{
 const workflow=readFileSync('.github/workflows/g1-r07-tests.yml','utf8');
 const script=readFileSync('scripts/release-native-gpir-multi-reader.sh','utf8');
 assert.match(workflow,/nativeRecoveryPaths[\s\S]*only=true\\nnative_only=true/);
 assert.match(workflow,/Deploy matching acquisition function\n\s+if: steps.vacancy_only.outputs.native_only != 'true'/);
 assert.match(workflow,/scripts\/gpir-native-private-download.sh \| grep/);
 assert.match(script,/gpir_download_private "\$slug" "\$project"/);
 assert.ok(script.indexOf('MCP_PRIVATE_TYPECHECK_FAILED')<script.indexOf('sql "$root/supabase/release/gpir-mcp-multi-reader.sql"'));
 assert.match(script,/MCP_MULTI_READER_DEPLOYED_WITH_NEW_GRANTS_DISABLED/);
});
