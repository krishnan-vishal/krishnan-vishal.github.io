import { NextResponse, type NextRequest } from 'next/server'
import { timingSafeEqual } from 'node:crypto'

const deny = (status: number) => new NextResponse(null, {
  status, headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
})

export function proxy(request: NextRequest) {
  if (process.env.GPIR_CMS_ROLE !== 'secondary') return NextResponse.next()
  const path = request.nextUrl.pathname
  if (request.method !== 'POST' || (path !== '/api/bcp/relay' && path !== '/api/bcp/read'))
    return deny(404)
  const relay = process.env.GPIR_BCP_RELAY_SECRET || ''
  const read = process.env.GPIR_BCP_READ_SECRET || ''
  if (relay.length < 32 || read.length < 32 || relay === read) return deny(503)
  const expected = Buffer.from('Bearer ' + (path === '/api/bcp/relay' ? relay : read))
  const supplied = Buffer.from(request.headers.get('authorization') || '')
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return deny(401)
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) return deny(415)
  const length = Number(request.headers.get('content-length'))
  if (length > 1024 * 1024) return deny(413)
  return NextResponse.next()
}

export const config = { matcher: '/:path*' }
