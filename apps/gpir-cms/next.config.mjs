import { withPayload } from '@payloadcms/next/withPayload'

const nextConfig = {
  output: 'standalone',
  ...(process.env.GPIR_CMS_ROLE === 'secondary' ? {
    typescript: { tsconfigPath: 'tsconfig.bcp.json' },
    distDir: '.next-bcp',
  } : {}),
  reactStrictMode: true,
  poweredByHeader: false,
}

export default withPayload(nextConfig)
