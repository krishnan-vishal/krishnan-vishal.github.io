import { NextResponse, type NextRequest } from 'next/server'

export function proxy(request: NextRequest) {
  if (process.env.GPIR_CMS_ROLE !== 'secondary') return NextResponse.next()
  const path = request.nextUrl.pathname
  if (request.method === 'POST' && (path === '/api/bcp/relay' || path === '/api/bcp/read'))
    return NextResponse.next()
  return new NextResponse(null, { status: 404, headers: { 'cache-control': 'private, no-store' } })
}

export const config = { matcher: '/:path*' }
