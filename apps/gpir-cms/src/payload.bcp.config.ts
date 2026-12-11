import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { sqliteD1Adapter } from '@payloadcms/db-d1-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig } from 'payload'
import { Chapters } from './collections/Chapters'
import { Countries } from './collections/Countries'
import { EditorialMetadata } from './collections/EditorialMetadata'
import { Media } from './collections/Media'
import { Regions } from './collections/Regions'
import { ReleaseEvents } from './collections/ReleaseEvents'
import { ResearchPublications } from './collections/ResearchPublications'
import { Users } from './collections/Users'
import { migrations } from './migrations-bcp'
import { secondaryRelayEndpoint, secondaryReadEndpoint } from './release/secondary-relay'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const localMigration = process.env.GPIR_BCP_LOCAL_MIGRATION === 'true'
const remoteMigration = process.env.GPIR_BCP_REMOTE_MIGRATION === 'true'
if (localMigration && remoteMigration) throw new Error('Conflicting migration modes.')
const context = localMigration || remoteMigration
  ? await import(/* webpackIgnore: true */ `${'__wrangler'.replaceAll('_', '')}`).then(({ getPlatformProxy }) =>
      getPlatformProxy({ configPath: path.resolve(dirname, remoteMigration ? '../wrangler.bcp.remote.jsonc' : '../wrangler.bcp.jsonc'), remoteBindings: remoteMigration }))
  : await getCloudflareContext({ async: true })
const binding = context.env.GPIR_PAYLOAD_BCP
if (!binding) throw new Error('Secondary D1 binding required; no primary database fallback.')
const secret = process.env.GPIR_BCP_PAYLOAD_SECRET
if (!secret) throw new Error('Secondary Payload secret required.')

export default buildConfig({
  auth: { passwordHashIterations: 100000 },
  admin: { user: Users.slug, disable: true },
  collections: [Users, Regions, Countries, Chapters, EditorialMetadata, Media, ResearchPublications, ReleaseEvents],
  editor: lexicalEditor(),
  endpoints: [secondaryRelayEndpoint, secondaryReadEndpoint],
  secret,
  db: sqliteD1Adapter({
    binding,
    idType: 'uuid',
    push: false,
    prodMigrations: migrations,
    migrationDir: path.resolve(dirname, 'migrations-bcp'),
    blocksAsJSON: true,
  }),
  typescript: { outputFile: path.resolve(dirname, '../payload-bcp-types.ts') },
})
