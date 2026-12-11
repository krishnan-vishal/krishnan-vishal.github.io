import worker from './.open-next/worker.js'
export * from './.open-next/worker.js'
import { timingSafeEqual } from 'node:crypto'

const deny = status => new Response(null,{status,headers:{'cache-control':'private, no-store'}})
export default {
  async fetch(request,env,ctx) {
    const path = new URL(request.url).pathname
    if (request.method !== 'POST' || !['/api/bcp/relay','/api/bcp/read'].includes(path)) return deny(404)
    const relay = env.GPIR_BCP_RELAY_SECRET || '', read = env.GPIR_BCP_READ_SECRET || ''
    if (env.GPIR_CMS_ROLE !== 'secondary' || relay.length < 32 || read.length < 32 || relay === read) return deny(503)
    const expected = Buffer.from('Bearer ' + (path === '/api/bcp/relay' ? relay : read))
    const actual = Buffer.from(request.headers.get('authorization') || '')
    if (actual.length !== expected.length || !timingSafeEqual(actual,expected)) return deny(401)
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')) return deny(415)
    const limit = 1024 * 1024
    if (Number(request.headers.get('content-length')) > limit) return deny(413)
    if (!request.body) return deny(400)
    const reader = request.body.getReader()
    const chunks = []; let size = 0
    while (true) {
      const {done,value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) { await reader.cancel(); return deny(413) }
      chunks.push(value)
    }
    const body = new Uint8Array(size); let offset = 0
    for (const chunk of chunks) { body.set(chunk,offset); offset += chunk.byteLength }
    return worker.fetch(new Request(request.url,{method:'POST',headers:request.headers,body}),env,ctx)
  },
}
