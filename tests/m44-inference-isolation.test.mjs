import test from 'node:test'
import assert from 'node:assert/strict'
import { inferenceEnvironment, isolatedVision } from '../scripts/m44/inference-bridge.mjs'
test('inference child receives only model provider credentials',()=>{
  assert.deepEqual(inferenceEnvironment('fixture-a','fixture-b'),{GEMINI_API_KEY:'fixture-a',OPENROUTER_API_KEY:'fixture-b'})
})
test('isolated worker rejects invalid model without network or production access',{skip:Number(process.versions.node.split('.')[0])<24},async()=>{
  await assert.rejects(isolatedVision('!', 'fixture', '', {mime:'image/png',data:'AAAA'},'fixture'),/MODEL_UNAPPROVED/)
})
