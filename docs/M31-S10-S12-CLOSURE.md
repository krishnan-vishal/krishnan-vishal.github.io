# M31 S10–S12 consolidated corrective candidate

Status: DRAFT / UNDEPLOYED. Preserve S01–S09 and all concurrent M44 work.
This candidate implements the ordinary RAW database execution boundary:
non-login role, column-scoped INSERT, RLS RAW-only policy, private function
owned by that non-bypass role, service-only invoker RPC, fail-closed adapter
and existing staging-ID/processor handshake. Technical history and BIS use
PROCESSED statistical/technical references and retain their existing trusted
deterministic paths. No source policy or GA/reader archive edits.

Important limitation: the existing Edge orchestrator still holds service_role.
The RPC narrows its staging operation, but is not a separate agent credential
or process sandbox. Do not mark S10 complete or deploy this candidate before
separately reviewing the actual untrusted-agent execution boundary, token
binding/expiry and all direct write callers. No role granted to authenticator.
The 512 KiB record cap is a proposed guard, not a measured rate quota; verify
against real payload sizes before release.

S11: daily physical backups confirmed by owner screenshot (latest
2026-12-15 19:35:37 UTC); PITR disabled, paid add-on not authorized.
Storage objects excluded. Existing 28/28 independent secondary Payload
receipts and canary retained. Need scheduled monitor receipt, ingestion
rate limit, comprehensive audit scope, non-destructive recovery evidence.
No production restoration. Do not claim PITR or instant recovery.

S12: verify actual restricted execution, failed unauthorized writes,
deduplication and preserved reference paths, actual inference receipt,
continuity and measured latency. GA outage diagnosis and source expansion
belong to separate M44 assignment; no corrective edits here. Reader-facing
methodology only after M31 acceptance. No added paid services/schedules.

Release gate: PostgreSQL test in disposable environment, role ownership
transfer and inherited ACL checks, successful RAW insert and exact returned
UUID, rejection of processed state and unauthorized callers, no archive
write, existing processor and reference-path regression, then owner review.
Node tests are adapter/wiring fixtures only, not live DB acceptance.
Do not deploy SQL or Edge before owner-approved merge and full review.
Rollback order: restore previous Edge revision first, then run reviewed
SQL rollback; no row deletion. Use existing deployment procedure.

Owner decision 2026-12-16: retain existing daily physical backups and secondary Payload BCP without paid PITR. Accepted cost exception only; recovery exercise remains pending. Existing G1 R07 PostgreSQL acceptance workflow now includes disposable-cluster M31 SQL regression and rollback tests. No production connection. Fixture processor is synthetic, not production implementation; actual runtime isolation and production acceptance remain pending. CI result pending on new head.

## Scoped ingestion quota — candidate

Read-only seven-day production staging aggregate (excluding STATISTICAL_REFERENCE and TECHNICAL_REFERENCE metadata classes) showed peak 9 and p99 5 rows/minute across nonempty minutes. Proposed shared limit 120 scoped RAW inserts/minute gives headroom; not a measured maximum capacity. Atomic single-row counter and separate non-login quota owner enforce the limit for both restricted RPC and direct restricted-role INSERT. Existing trusted reference paths and service_role are not rate-limited by this trigger; this is not an edge zero-database-load quota or protection against theft of service_role. SQLSTATE PT429 on excess. Counter rollback on failed insert is deliberate: quota counts committed staging writes, not all attempts. Updated PostgreSQL tests and rollback pending CI. Existing PR 1064 remains draft. The full acquisition credential/process split remains outstanding and must not be described as complete.

## Owner-approved independent quota refinement (supersedes shared 120 limit)

Candidate defaults: REALTIME 120/min, BACKFILL 300/min, separately configurable by authorized database administrator within 0–1200 per lane. Zero pauses that lane. No agent-facing policy setter. Existing trusted running ingestion metadata with both start_datetime and end_datetime identifies explicit payments historical windows; other runs default to REALTIME. No publication freshness logic or source classification changed. Historical discovery outside explicit windows remains in REALTIME until independently routed. Classification is not taken from RAW metadata; active run ID is mandatory. A separate quota authority has narrow read access to running run metadata. Existing reference writes and privileged service_role remain outside the quota, and the agent credential split remains outstanding. This is not yet a guarantee of retry or lossless acquisition under quota exhaustion: existing caller fails closed; governed deferral/retry behavior requires further verification. Initial limits and ceiling are proposed sizing, not load-test results. Changes are unmerged; new CI required.

## Scoped credential corrective candidate (supersedes service-only staging RPC)

The standard RAW path now uses a dedicated PostgreSQL TLS connection identity, gpir_m31_stage_client, with only private staging function EXECUTE, no direct application tables, no membership in the INSERT owner or service_role and no public MCP/Data API route. The INSERT owner remains NOLOGIN and applies existing RAW RLS and independent quotas. The connection identity starts NOLOGIN and must be provisioned with a strong generated password and finite VALID UNTIL by the owner/admin; configure only GPIR_M31_STAGE_DB_URL in Edge secrets using the existing project connection pooler. Never put the password in GitHub or chat. No service-role fallback. SQL checks expiry even on pooled connections. Trusted Edge coordinator still holds service_role for run maintenance, deterministic processor and trusted references; model-only inference worker already receives only model-provider keys. This is operation-level credential separation, not isolation of the entire Edge process from its own admin credentials. No new endpoints, paid infrastructure or changes to MCP/M44 intelligence logic. Credential rotation and real pooler authentication must be demonstrated before merge/deploy; password expiration is not a JWT. Retain daily backups and secondary Payload BCP; recovery readiness is not proven by a schema rollback. Re-run existing CI and perform consolidated production acceptance after owner-authorized release.
