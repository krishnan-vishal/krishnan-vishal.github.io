
const origin='https://qlnvhfapctcpzqyuhhth.supabase.co'
const key=process.env.SUPABASE_SERVICE_ROLE_KEY
if (process.env.SUPABASE_URL?.replace(/\/$/,'') !== origin || !key) throw Error('Career watch configuration unavailable')
const headers={'apikey':key,'content-type':'application/json'}
if (!key.startsWith('sb_secret_')) headers.authorization='Bearer '+key
const result=await fetch(origin+'/rest/v1/rpc/gpir_watch_expert_careers',{method:'POST',headers,body:'{}',redirect:'manual',signal:AbortSignal.timeout(30000)})
if(!result.ok) throw Error('Career watch unavailable: '+result.status)
const count=await result.json()
if(!Number.isSafeInteger(count)||count<0) throw Error('Invalid career watch receipt')
console.log('New private career-review leads: '+count)
