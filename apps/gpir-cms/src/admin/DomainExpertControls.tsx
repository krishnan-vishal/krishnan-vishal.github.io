'use client'

import { useAuth, useDocumentInfo } from '@payloadcms/ui'
import { useEffect, useState } from 'react'
import { calculateExpertTenure } from '../lib/domain-expert.mjs'

const identity = /^gpir-expert:[0-9a-f]{32}$/
const base = '/api/editorial-metadata'
const request = (url: string, init?: RequestInit) => fetch(url, {
  ...init, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
  headers: { 'content-type': 'application/json' },
})

/** AA handoff: paste only source-reviewed candidates. No approval/access changes. */
export function ExpertReviewBatch() {
  const { user } = useAuth()
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  if ((user as { role?: string } | null)?.role !== 'admin') return null
  async function stage() {
    let created = 0, existing = 0
    setBusy(true); setResult('')
    try {
      if (input.length > 1000000) throw Error('Batch exceeds 1 MB')
      const records = JSON.parse(input)
      if (!Array.isArray(records) || !records.length || records.length > 50) throw Error('Provide 1–50 expert review records')
      const keys = new Set<string>()
      for (const record of records) {
        const p = record?.sourcePayload
        if (!identity.test(record?.sourceRecordKey || '') || keys.has(record.sourceRecordKey) ||
            p?.id !== record.sourceRecordKey || p.kind !== 'gpir-domain-expert' ||
            p.state !== 'REVIEW' || typeof p.name !== 'string' || !p.name.trim() ||
            typeof record.sourceValidationSummary !== 'string' || !record.sourceValidationSummary.trim())
          throw Error('Invalid or duplicate REVIEW record')
        // Validate all structured new evidence before any candidate is staged.
        if (p.tenurePeriods != null) calculateExpertTenure(p.tenurePeriods, p.checkedAt)
        keys.add(record.sourceRecordKey)
      }
      for (const record of records) {
        const key = record.sourceRecordKey
        const query = new URLSearchParams({ 'where[sourceRecordKey][equals]': key, limit: '1', depth: '0' })
        const lookup = await request(base + '?' + query)
        if (!lookup.ok) throw Error('Existing identity lookup failed')
        const { docs } = await lookup.json()
        if (!Array.isArray(docs)) throw Error('Invalid lookup receipt')
        if (docs.length) { existing++; continue }
        const p = record.sourcePayload
        const tenure = p.tenurePeriods == null ? null : calculateExpertTenure(p.tenurePeriods, p.checkedAt)
        // An AA review batch can never assert owner clearance. Only an admin
        // may separately edit a persisted expert and release it.
        const data = {
          sourceRecordKey: key,
          sourceValidationSummary: record.sourceValidationSummary,
          sourcePayload: { ...p, ...(tenure ? { verifiedYears: tenure.completedYears } : {}), state: 'REVIEW',
            review: { ...(p.review || {}), ...(tenure ? { tenure: false } : {}), ownerApproved: false, publicationClearance: false,
              ownerApprovalReference: '', sanctionsScreeningScope: 'Pending owner publication clearance' } },
        }
        const response = await request(base, { method: 'POST', body: JSON.stringify(data) })
        if (!response.ok) throw Error('Review staging failed for ' + key + ' (HTTP ' + response.status + ')')
        const receipt = await response.json()
        if (receipt?.doc?.sourceRecordKey !== key || receipt?.doc?.sourcePayload?.state !== 'REVIEW')
          throw Error('Missing REVIEW creation receipt')
        created++
      }
      setResult('Created ' + created + ' private REVIEW records; retained ' + existing + ' existing identities. Refresh the list to inspect them.')
    } catch (err) {
      setResult('Stopped after ' + created + ' created and ' + existing + ' existing: ' + (err instanceof Error ? err.message : 'Invalid batch'))
    } finally { setBusy(false) }
  }
  return <details style={{marginBlock: '1rem'}}>
    <summary>AA expert review batch (private)</summary>
    <p>Paste structured source-evidence records. Existing records are never overwritten; nothing is published by this action. Optional tenurePeriods use sourced start and exclusive end dates; overlapping intervals count once and calculated years still require owner review.</p>
    <textarea aria-label="AA expert review JSON" rows={6} value={input} onChange={e=>setInput(e.target.value)} style={{width:'100%'}} disabled={busy}/>
    <button type="button" disabled={busy || !input.trim()} onClick={stage}>{busy ? 'Staging…' : 'Stage private expert reviews'}</button>
    <p role="status">{result}</p>
  </details>
}

/** Explicit owner release using the unchanged authenticated endpoint. */
export function ExpertReleaseControl() {
  const { user } = useAuth()
  const { id } = useDocumentInfo()
  const [saved, setSaved] = useState<{ key: string; state: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const admin = (user as { role?: string } | null)?.role === 'admin'
  useEffect(() => {
    setSaved(null)
    if (!admin || !id) return
    let active = true
    request(base + '/' + encodeURIComponent(String(id)) + '?depth=0')
      .then(async r => r.ok ? r.json() : null)
      .then(doc => { if (active && identity.test(doc?.sourceRecordKey || '')) setSaved({key: doc.sourceRecordKey, state: doc.sourcePayload?.state}) })
      .catch(()=>{})
    return () => { active = false }
  }, [admin, id])
  if (!admin || !saved) return null
  async function sync() {
    setBusy(true); setResult('')
    try {
      // Read the persisted document, not unsaved client form data.
      const current = await request(base + '/' + encodeURIComponent(String(id)) + '?depth=0')
      if (!current.ok) throw Error('Unable to read saved record')
      const doc = await current.json()
      if (doc.sourceRecordKey !== saved?.key || !['PUBLIC','ARCHIVED'].includes(doc.sourcePayload?.state))
        throw Error('Save an owner-cleared PUBLIC or ARCHIVED record before synchronizing')
      const r = await request('/api/release/domain-expert', { method:'POST', body:JSON.stringify({id:doc.sourceRecordKey}) })
      const receipt = await r.json()
      if (!r.ok && receipt.core === 'VERIFIED' && receipt.bcp === 'PENDING_RETRY') {
        setResult('Reader sync confirmed; signed recovery or master publication receipt pending (' +
          (receipt.error === 'EXPERT_MASTER_PRIMARY_SYNC_UNAVAILABLE' ? 'Primary master readback' : 'Secondary master receipt') +
          '). Retry the same saved record.')
        return
      }
      if (!r.ok || receipt.id !== doc.sourceRecordKey || receipt.state !== doc.sourcePayload.state || !receipt.revision ||
          receipt.core !== 'VERIFIED' || receipt.bcp?.outcome !== 'BCP_SECONDARY_EXPERT_VERIFIED' ||
          receipt.master?.publicationId !== 'gpir:domain-experts:master' || !receipt.master?.generation || !receipt.master?.digest)
        throw Error((receipt.error || 'No release receipt') + (receipt.upstreamStatus ? ' (Core HTTP ' + receipt.upstreamStatus + ')' : ''))
      setResult('Reader sync and Secondary Payload recovery confirmed: ' + receipt.state + ' · ' + receipt.revision +
        ' · Who’s Who master generation ' + receipt.master.generation + ' · ' + receipt.master.publishedCount + ' released child records')
    } catch (err) { setResult(err instanceof Error ? err.message : 'Synchronization unavailable') }
    finally { setBusy(false) }
  }
  return <div>
    <button type="button" onClick={sync} disabled={busy}>{busy ? 'Synchronizing…' : 'Sync saved expert to GPIR'}</button>
    <span role="status" style={{display:'block'}}>{result}</span>
  </div>
}

