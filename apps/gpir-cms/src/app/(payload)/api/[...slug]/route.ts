import config from '@payload-config'
import { REST_DELETE, REST_GET, REST_OPTIONS, REST_PATCH, REST_POST, REST_PUT } from '@payloadcms/next/routes'

export const GET = REST_GET(config)
const primaryPost = REST_POST(config)

// The generic @payload-config alias can resolve to the primary config during
// OpenNext packaging. Explicitly select the secondary endpoint configuration
// for the two protected BCP routes, without changing primary REST routing.
export const POST: typeof primaryPost = async (request, context) => {
  const pathname = new URL(request.url).pathname
  if (process.env.GPIR_CMS_ROLE === 'secondary' &&
      (pathname === '/api/bcp/relay' || pathname === '/api/bcp/read')) {
    const { default: secondaryConfig } = await import('../../../../payload.bcp.config')
    return REST_POST(secondaryConfig)(request, context)
  }
  return primaryPost(request, context)
}
export const DELETE = REST_DELETE(config)
export const PATCH = REST_PATCH(config)
export const PUT = REST_PUT(config)
export const OPTIONS = REST_OPTIONS(config)
