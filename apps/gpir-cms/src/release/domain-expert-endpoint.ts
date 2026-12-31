import type { Endpoint } from 'payload'
import { roleOf } from '../lib/access'
import { expertError } from '../lib/domain-expert.mjs'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { relayExpertSecondary } from './payload-secondary-client'
import { persistExpertMaster } from './expert-master-primary'

export const deliveryFields = [
  'name', 'sortKey', 'title', 'employer', 'jurisdiction', 'summary', 'regions',
  'industries', 'topics', 'career', 'qualifications', 'contribution', 'recognition',
  'corrections', 'officialBio', 'checkedAt', 'linkedin', 'portrait', 'verifiedYears', 'tenureEvidence', 'nationality',
] as const

const CORE_ORIGIN = 'https://qlnvhfapctcpzqyuhhth.supabase.co'
export function expertCoreConnection(env: Record<string, string | undefined>) {
  const base = (env.GPIR_CORE_SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/$/, '')
  const key = env.GPIR_CORE_SUPABASE_SECRET_KEY || env.GPIR_SUPABASE_SECRET_KEY
  if (base !== CORE_ORIGIN || !key) return null
  return { base, key }
}

// Keep the existing Worker compatibility date. The native redirect "error"
// mode requires fetch_redirect_error before 2026-12-22. Manual mode never
// follows a redirect; the caller rejects every non-success HTTP response.
export async function requestExpertCoreRelease(
  core: { base: string; key: string }, body: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
) {
  if (core.base !== CORE_ORIGIN || !core.key) throw new Error('EXPERT_CORE_CONFIGURATION_UNAVAILABLE')
  const headers = new Headers({ 'content-type': 'application/json' })
  headers.set('apikey', core.key)
  if (!core.key.startsWith('sb_secret_')) headers.set('authorization', 'Bearer ' + core.key)
  return fetchImpl(core.base + '/rest/v1/rpc/gpir_sync_domain_expert', {
    method: 'POST', headers, redirect: 'manual', signal: AbortSignal.timeout(10000),
    body: JSON.stringify(body),
  })
}

async function runtimeEnvironment() {
  // OpenNext's existing binding takes precedence over process.env. Never send
  // a CMS credential to a different Supabase project.
  try {
    const context = await getCloudflareContext({ async: true })
    const vars = context.env as unknown as Record<string, string | undefined>
    return { ...process.env, ...Object.fromEntries(Object.entries(vars).filter(([,v]) => typeof v === 'string')) }
  } catch {
    return process.env
  }
}

export const domainExpertEndpoint: Endpoint = {
  path: '/release/domain-expert',
  method: 'post',
  handler: async (req) => {
    const reply = (data: unknown, status = 200) =>
      Response.json(data, { status, headers: { 'cache-control': 'no-store' } })
    const role = roleOf(req.user)
    if (role !== 'admin') return reply({ error: 'ADMIN_REQUIRED' }, 403)

    let id
    try { id = (await req.json?.())?.id } catch { return reply({ error: 'INVALID_JSON' }, 400) }
    if (typeof id !== 'string' || !/^gpir-expert:[0-9a-f]{32}$/.test(id)) return reply({ error: 'INVALID_ID' }, 400)

    let stage = 'EXPERT_SOURCE_READ_UNAVAILABLE'
    try {
      const { docs } = await req.payload.find({
        collection: 'editorial-metadata', where: { sourceRecordKey: { equals: id } },
        limit: 1, depth: 0, req, overrideAccess: false,
      })
      const record = docs[0]
      const profile = record?.sourcePayload as Record<string, any> | undefined
      if (!profile) return reply({ error: 'EXPERT_NOT_FOUND' }, 404)
      if (!['PUBLIC', 'ARCHIVED'].includes(profile.state) || expertError(id, profile, role))
        return reply({ error: 'EXPERT_RELEASE_BLOCKED' }, 409)
      const published = profile.state === 'PUBLIC'
      const projected = published ? Object.fromEntries(deliveryFields.map(field => [field, profile[field]])) : null
      stage = 'EXPERT_CORE_BINDING_UNAVAILABLE'
      const env = await runtimeEnvironment()
      const core = expertCoreConnection(env)
      if (!core) return reply({ error: 'EXPERT_CORE_CONFIGURATION_UNAVAILABLE' }, 503)
      stage = 'EXPERT_CORE_TRANSPORT_UNAVAILABLE'
      const response = await requestExpertCoreRelease(core, {
        p_id: id, p_revision: record.updatedAt, p_profile: projected,
        p_release_through: published ? profile.review.releaseThrough : null,
      })
      if (!response.ok) return reply({ error: 'EXPERT_CORE_RPC_REFUSED', upstreamStatus: response.status }, 503)
      if (await response.json() !== true) return reply({ error: 'STALE_OR_CONFLICTING_REVISION' }, 409)
      stage = 'EXPERT_BCP_SYNC_UNAVAILABLE'
      // Primary Core sync is idempotent. A failed recovery copy does not
      // misrepresent a reader release as complete, and retry uses the same revision.
      try {
        const bcp = await relayExpertSecondary({
          kind: 'gpir-domain-expert', id, state: published ? 'PUBLIC' : 'ARCHIVED',
          revision: record.updatedAt, releaseThrough: published ? profile.review.releaseThrough : null,
          accessClass: 'ENTITLED', profile: projected,
        }, env)
        stage = 'EXPERT_MASTER_PRIMARY_SYNC_UNAVAILABLE'
        const master = await persistExpertMaster(bcp.master.publication,bcp.master.digest)
        return reply({ id, state: profile.state, revision: record.updatedAt, core: 'VERIFIED', bcp: {outcome:bcp.outcome,digest:bcp.digest}, master })
      } catch {
        return reply({ error: stage, id, state: profile.state, revision: record.updatedAt, core: 'VERIFIED', bcp: 'PENDING_RETRY' }, 503)
      }
    } catch {
      return reply({ error: stage }, 503)
    }
  },
}

