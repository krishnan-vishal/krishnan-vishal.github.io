import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

const base = process.env.GPIR_PUBLIC_INTELLIGENCE_URL ||
  'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence'
const parsedBase = new URL(base)
assert.equal(parsedBase.protocol, 'https:')
assert.match(parsedBase.hostname, /^[a-z0-9-]+\.supabase\.co$/)
assert.equal(parsedBase.pathname, '/functions/v1/gpir-public-intelligence')

const samples = Math.max(5, Math.min(15, Number(process.env.GPIR_PERF_SAMPLES || 7)))
const cases = [
  { name:'relay', query:'?view=relay', budget:Number(process.env.GPIR_RELAY_P95_BUDGET_MS || 3000) },
  { name:'history', query:'?scope=history&limit=3', budget:Number(process.env.GPIR_HISTORY_P95_BUDGET_MS || 8000) },
]

async function request(testCase) {
  const started = performance.now()
  const response = await fetch(base + testCase.query, {
    redirect:'error', signal:AbortSignal.timeout(20000),
    headers:{accept:'application/json'}
  })
  const durationMs = performance.now() - started
  assert.equal(response.status, 200, `${testCase.name}: HTTP ${response.status}`)
  assert.match(response.headers.get('cache-control') || '', /public,\s*max-age=120/i,
    `${testCase.name}: public cache contract`)
  const payload = await response.json()
  const records = payload.records || payload.items
  assert.ok(Array.isArray(records), `${testCase.name}: records/items array`)
  assert.ok(Number.isInteger(payload.total), `${testCase.name}: integer total`)
  if (testCase.name === 'relay') assert.equal(payload.windowHours, 12, 'relay: 12-hour lifecycle')
  return Math.round(durationMs * 10) / 10
}

const receipt = {
  measuredAt:new Date().toISOString(), endpoint:parsedBase.origin + parsedBase.pathname,
  samplesPerRoute:samples, results:[]
}
const saveReceipt = () => {
  if (process.env.GPIR_PERF_RECEIPT)
    writeFileSync(process.env.GPIR_PERF_RECEIPT, JSON.stringify(receipt,null,2) + '\n')
}
saveReceipt()
for (const testCase of cases) {
  try {
    await request(testCase) // cold-start/cache-prime observation is excluded from p95
    const timings = []
    for (let index=0; index<samples; index++) timings.push(await request(testCase))
    const ordered = [...timings].sort((a,b)=>a-b)
    const p95 = ordered[Math.ceil(ordered.length * .95) - 1]
    const result = {name:testCase.name,budgetMs:testCase.budget,p95Ms:p95,timingsMs:timings,
      status:p95 <= testCase.budget ? 'PASS' : 'FAIL'}
    receipt.results.push(result)
    saveReceipt()
    assert.ok(p95 <= testCase.budget,
      `${testCase.name}: p95 ${p95}ms exceeds ${testCase.budget}ms budget`)
  } catch (error) {
    if (!receipt.results.some(result => result.name === testCase.name)) {
      receipt.results.push({name:testCase.name,budgetMs:testCase.budget,status:'FAIL',
        error:String(error?.message || error).slice(0,240)})
      saveReceipt()
    }
    throw error
  }
}
process.stdout.write(JSON.stringify(receipt) + '\n')
