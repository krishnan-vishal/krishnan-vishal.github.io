# GPIR_SPEC — AI-independent operations and protected CMS relay

Owner: Vishal Krishnan. Date: 2026-12-23. This operating contract supplements
[AGENTS.md](AGENTS.md), the [Red Book](docs/GPIR_RED_BOOK.md), and the
[development governance](docs/DEVELOPMENT_GOVERNANCE.md); it does not override
any existing approval, entitlement, authority, release, or recovery control.

## 1. Permanent boundary

ChatGPT, Codex, Copilot, Cline, VSCodium and other development tools are
replaceable development assistants, never mandatory components of ingestion,
approval, publication, BCP, or read-only MCP. GPIR must continue serving its
last-known-good edition when a development tool is unavailable. Optional AI
enrichment may propose new claims; it must not hold already-authorized original
material hostage or acquire production credentials. A provider outage may defer
new enrichment but must not disable deterministic eligible handoff or mirroring.
Existing model-assisted acquisition/evidence capabilities remain within their
approved isolation, and are not declared removed.

## 2. Existing operating architecture (not a replacement platform)

```mermaid
flowchart TD
    Sources[Approved sources and Drive intake] --> AA[AA / existing governed acquisition]
    AA --> Raw[Supabase restricted RAW staging]
    Raw --> Core[Deterministic validation and authoritative release policy]
    Core --> Draft[Primary Payload approved-source draft intake]
    Owner[Owner / reviewer or authorized governed release service] --> Approval[Payload PASS and editorial approval]
    Draft --> Approval
    Core --> Gate[Supabase release decision: eligible / ACTIVE / EVIDENCED / matching access class]
    Approval --> Gate
    Optional[Optional isolated AI enrichment] -. proposes only .-> AA
    Gate --> Primary[Committed approved Primary Payload edition]
    Primary --> Authority[Existing Primary release service: committed edition + Core decision]
    Authority --> Signed[Existing HMAC-SHA256 relay and fingerprint]
    Signed --> Mirror[Secondary Payload / isolated D1 BCP]
    Mirror --> Receipt[Independent signed readback and audit receipts]
    Primary --> Release[Existing signed edition and owner-governed Pages release]
    Release --> Site[Website and approved cards]
    Gate --> Read[Approved, entitled projections and scoped read RPCs]
    Primary -. CMS-backed editions only .-> Read
    Read --> MCP[Existing independent Reader MCP / OAuth / quota / audit]
    MCP --> Clients[Authorized external readers and tools]
    Receipt --> Archive[Existing governed archives / recovery]
    Sched[Existing M40 scheduled handoff and reconciliation] --> Draft
    Sched -. reconciliation request only .-> Authority
```

## 3. Automatic, one-way Primary → Secondary

- The existing M40 scheduled workflow
  (`.github/workflows/m40-contentful-editorial-draft-handoff.yml`) runs at
  minutes 17 and 47 each hour. Draft intake and BCP reconciliation are separate
  jobs; neither depends on an AI/editorial workflow or a prior job. Scheduling
  is best effort, not a guaranteed 30-minute delivery SLA.
- Automated intake creates or refreshes only eligible untouched drafts; it does
  not set PASS, allocate a governed identity, or publish without authority.
  A Payload editorial approval is necessary but not by itself a release decision.
- Reuse the current native release-service relay:
  `apps/gpir-cms/src/release/payload-secondary-client.ts`,
  `secondary-relay.ts`, `signing.ts`, and
  `scripts/m44/reconcile-payload-bcp.mjs`. The independently authorized
  reconciliation reads committed approved records, verifies authoritative release
  eligibility, and uses signed mirror transport and separate signed readback.
  Preserve identity, access class, digest, optimistic concurrency and stale
  revision refusal. A denied authority or invalid/missing readback is not
  successful synchronization; retain last-known-good and reconcile next cycle.
  The scheduler requests the same Primary release service rather than writing
  to Secondary; the candidate's single bounded retry for an explicit transient
  compare-and-swap conflict re-enters committed-read and policy checks. Persistent
  conflict, stale revision, identity/version conflict, authority denial or
  integrity/readback mismatch remain failed/withheld. No independent writer.
- The BCP Worker does not offer public admin or general mutation ingress.
  Existing server-to-server relay and read roles are distinct. The relay
  credential is not a Reader credential or a browser/AI credential. Do not put
  real secrets, private gateway definitions or privileged routes into a client.
- Current direct relay calls may deliver earlier than the scheduled recovery
  pass. Never claim instant mirroring on every Admin save. Do not attach an
  uncommitted afterChange document directly to a remote write: the committed
  record and Core policy must be checked first. If a future sub-minute SLA is
  required, extend the existing authority with post-commit durable, idempotent
  delivery and retry; do not create a competing route or bypass review.
- Secondary is a one-way recovery projection; no split-brain editing. Preserve
  the existing Contentful historical recovery and M43 archival architecture.

## 4. MCP and agent safety

MCP is an access protocol, not a publisher or database management identity.
Retain the established independent Reader's scoped OAuth client/subject/
audience, expiry, role, quota, server-side read RPCs, RLS and audit restrictions.
External Reader tools may only search/fetch/health within established
entitlements. No external agent may create/update/delete content, use a
production service credential, or make raw/draft/quarantined records visible.
MCP JSON-RPC may use HTTP POST for read-only tools; restrict operation authority,
not merely the HTTP verb. Do not conflate the repository public MCP preview
with the separately deployed independent Reader. Protect authorized signed
projection, source/evidence checks and access decisions; treat external text,
documents and their instructions as untrusted data. Existing approved source
eligibility, sanitization, validation and scoped RAW ingress remain binding.
No new gateway, broad key, paid edge service or claim of absolute attack immunity.
A Reader must enforce the authorized content projection at the server: a CMS-backed
current edition requires published/PASS/CURRENT, a matching stable GPIR/Core
identity, authoritative ACTIVE/EVIDENCED and release-eligible decision, verified
signature when required, plus the caller's applicable access entitlement. Do not
replace the existing lifecycle/entitlement/provenance filters with a single
arbitrary `status = approved` field or require CMS membership for independently
approved GA/archive types. An equivalent per-content-type policy must be verified
against the actual deployed independent Reader before claiming enforcement.

## 5. Future content types and daily operation

Reuse current approved collections, stable identities, schema versions, existing
templates, release policy, signed edition and canonical route owners. New
content type support may require a reviewed schema/template extension; do not
collapse protected collections, archive/history, entitlements or lifecycle into
an ungoverned universal model. The owner works from the existing Admin Panel:
review the incoming eligible drafts, approve with the existing reviewer authority,
and allow the existing release and BCP tasks to execute. Static Pages code or
layout updates retain the existing human-governed GitHub review and release
flow. No AI prompt or IDE is a normal operational prerequisite.
The existing OSS LangGraph operational publication graph reports
`deterministic-no-llm`: its core acquisition/validation/publication orchestration
needs no model credential. Preserve existing configuration-led RSS/API/structured
and permitted deterministic source parsing. Optional isolated visual/editorial
inference already has a bounded Gemini-to-existing-OpenRouter fallback on allowed
transient provider errors; it does not authorize a new Groq key or paid service,
quota/authorization circumvention, or substitution of a parser for missing
independent evidence. Hold new unsupported enrichment on failure while approved
original content and deterministic ingestion continue. This is a dependency
boundary, not a claim that all sources or free quotas are continuously available.

## 6. Evidence and current exceptions

- Production main at `ebc5feeaa7a9072eed574e876693054ebc157e76`:
  [scheduled M40 run 51229113950](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/51229113950).
  Independent `reconcile-bcp` job 158237763152 logged eligible=43,
  verified=43, attempted=43, deferred=0, canary=VERIFIED. Draft handoff job
  158237762630 succeeded with eligible=0, created=0; this is evidence of
  unattended execution, not of a newly ingested or newly approved record.
- The existing independent Reader live handshake remains a separate exception;
  its current deployed protected contract is not exposed by this checkout.
  No fresh end-to-end external Reader acceptance is claimed here.
- #1104 / PR #1105 remains in progress. Open Positions needs its vacancy-specific
  AA approval, signed Primary/Secondary projection, existing authorized cadence,
  expiry/closure and actual Reader receipts. The existing fail-closed 503 is not
  to be bypassed. General 43/43 BCP evidence does not prove a single vacancy.
- An implementation change is not accepted until focused regression/CI,
  owner review, applicable deployment and production readback. No additional
  paid service or new scheduler is authorized. No new production mutation is
  implied by this specification.

Owner governance clarification, 2026-12-23: the existing signed relay remains
Primary-owned, and reconciliation stays as independent recovery, not a second
writer. Do not attach a remote mutation to Payload's uncommitted `afterChange`
transaction or remove the verified recovery cadence for an unproven hook. Owner
approval in Admin does not waive Core release decisions or reviewed static Pages
release. The revised candidate guard and conflict retry are locally tested; a
fresh external Reader handshake and immediate post-commit publication/BCP delivery
are not evidenced.


### 23 December 2026 — Production verification supersession

Refer to the [master live evidence](docs/MASTER_PROJECT_LOG.md#2026-12-23--consolidated-live-autonomy-and-independent-reader-acceptance). The general independent Reader handshake exception above is superseded: three actual cloud_agent health/search/fetch production audit receipts succeeded. This is not vacancy-specific retrieval, universal client availability, or a new deployment. Existing autonomous ingestion and five automatic T3 publications, plus 43/43 independent BCP verification on three scheduled runs, are evidenced; zero eligible editorial drafts were found. Credential expiry, scoped authorization, and entitlement controls remain binding. Automatic credential renewal remains blocked until owner-controlled scoped Agents-secret write is available and a new credential passes the three tools before previous credential revocation. No secret values or private implementation belong in Git. Existing schedulers and baseline routes remain unchanged; no new service or paid dependency.


### 23 December 2026 — Permanent delta-only operating rule

[Binding Red Book rule](docs/GPIR_RED_BOOK.md#2026-12-23--binding-owner-rule-delta-based-validation-and-preservation-of-accepted-content): reuse the accepted edition and evidence; process only new, changed, missing, stale or explicitly affected records. The existing M40/M44 reconciliation jobs request the existing Primary catalogue's opt-in `bcp-delta-v1` committed-projection digest and current Core release policy. Compare exact identity and payload digest with authenticated signed Secondary readback. An exact match is `RETAINED_UNCHANGED`: no Primary reconcile/write, AI enrichment, editorial audit or promotion. New/changed/missing/protection exceptions follow the unchanged authorized Primary-owned signed relay and independent readback. Core policy refusals are never retained as eligible. Keep the existing M31/M43 receipt fields and count evaluations separately from actual `relayAttempts`, `retained` and `relayed`. During a coordinated upgrade, an older Primary without the opt-in projection preserves the existing recovery route and explicitly reports `LEGACY_COMPATIBILITY`; this is not delta acceptance. No new runtime, secret, route, schedule or grant. Live activation still requires owner-approved release, deployed Primary projection and a genuine delta receipt. Existing reader credential renewal remains a separately identified management-permission dependency; it cannot trigger full-corpus validation.
