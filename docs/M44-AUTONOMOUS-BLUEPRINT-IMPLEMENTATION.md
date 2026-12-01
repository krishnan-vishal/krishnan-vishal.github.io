# M44 Autonomous Intelligence Blueprint — Reconciliation and Release Evidence

Date: 1 December 2026

Current reconciled base: `origin/main` at `e21056892b1e4209ee473f49b836079f8ad048cf`

Release authority: Vishal Krishnan

## Scope and architecture decision

The approved blueprint is implemented as an extension of the production
architecture. It does not add a country master, Python or OpenAI orchestrator,
publisher, scheduler, frontend, CMS bridge, database, or paid model.

| Blueprint capability | Reconciled production authority | Change in this release candidate |
|---|---|---|
| Acquisition and Global Alerts | Existing Deno/TypeScript fetcher, LangGraph 1.7.5 publisher, Supabase data and cron | Repair the existing MAS source URL boundary only |
| UI assurance | Existing Node-driven headless Chromium menu gates and GitHub integrity workflow | Cross-platform Chromium/Edge discovery, responsive visibility and overflow gate, before/after screenshots |
| Editorial completion | Existing Gemini multimodal agent, protected Payload release endpoint and Contentful BCP | Add country/topic search context for four approved legacy identities; retain all evidence and withholding gates |
| Graphical ASK GPIR | Existing Supabase ASK data, ECharts and static reader surfaces | Record the CopilotKit compatibility decision; no second runtime or executable generative UI |
| Performance | Static Pages delivery, existing Edge cache contracts and benchmark workflows | Add repeatable relay/history warm p95 budgets and an immutable CI receipt |

## Priority 1 — Global Alerts evidence and repair

### Live production evidence before the code change

Read-only production checks at `2026-12-01T04:47Z` found:

- 179 acquisition runs in the preceding 24 hours: 171 `SUCCESS`, eight
  `FAILED`; every failure was `CB-APAC-002` (Monetary Authority of Singapore)
  resolving `https://mas.gov.sg/rss/news-and-publications` without `www`.
- 112 records discovered and 29 candidates created; 28 were `REVIEW`, one was
  `APPROVED`. Eighteen source-fresh candidates existed within 12 hours, but
  none was at or above the 95 publication threshold at the observation time.
- 393 permanent announcements, zero duplicate canonical URLs, and zero live
  relay items. The empty ticker was therefore truthful, not a reader rendering
  failure.
- Publisher cron job 4 completed 144 of 144 ten-minute executions. Each hourly
  acquisition job completed 24 of 24 executions.
- The public relay returned HTTP 200, `public, max-age=120`, an empty `items`
  array and `windowHours: 12`. Permanent history returned HTTP 200 and the
  newest completed lifecycle record.

The newest completed source-to-reader lifecycle was candidate
`d6d8b9a5-1477-4203-8fb4-e10a63d6b467`, sourced from
`PYMNTS-GLOBAL-004`. It was created at `2026-11-30T09:45:10Z`, validated at
`09:50:04Z` with confidence `100.00` and successful evidence verification,
then published as announcement `b3c83e98-de40-4266-a20e-2260bc9d9fbc` under
decision `T3_AUTOMATIC_PUBLICATION`. It was ticker-eligible at publication,
expired from the relay after 12 hours, and remains discoverable in permanent
history as `HISTORICAL` / `ARCHIVED` with its source citation. This proves
acquisition, eligibility, publication, reader visibility and archival without
manufacturing a currently live alert.

### Bounded correction

`gpir-intelligence-fetch` now canonicalizes only the approved HTTPS MAS hosts
`mas.gov.sg` and `www.mas.gov.sg` to `www.mas.gov.sg` before fetching. It
rejects credentials, non-HTTPS URLs and lookalike domains. The source ID,
`mas-rss` parser, registry row, scheduler, 95 confidence gate, deduplication,
publisher, 12-hour lifecycle and archive are unchanged. No database mutation is
part of the pull request.

## Priority 2 — Autonomous UI/UX assurance

The existing rendered-menu tests now find Chrome, Chromium or Edge on Windows
and Linux. The new assurance gate renders the homepage at desktop and mobile
breakpoints and fails on:

- an incorrect canonical URL;
- horizontal overflow;
- missing or hidden header, Global Alerts ribbon, hero, command centre or
  dashboard gallery;
- loss of the substantive hero heading; or
- fallback to an inconsistent browser default font.

The existing 43-dashboard canonical-menu, three-column alignment and exact
13/14/11.5 px typography gates remain authoritative. On pull requests the
integrity workflow checks out the base SHA, renders both base and proposed
versions with the same harness, and uploads desktop/mobile before-and-after PNG
artifacts for 60 days. A local Windows Edge run passed at 1422 px and 504 px
layout widths with zero horizontal overflow and consistent Inter-family fonts.

## Priority 3 — Governed editorial evidence

The production M44 workflow remains the only editorial path. Run
[`46561569053`](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46561569053)
published two independently evidenced editions:

- `VK-GPIR-P-000000000087-7`, fingerprint
  `31284c58f4b79494f1b28451af8d0945c95c16d9caa21841a3c548114f982e07`;
- `VK-GPIR-P-000000000086-9`, fingerprint
  `682fceaf7647fe765d8fca07d519ff7af54ce6705d1aac3407b775602ce0f2bb`.

Two editions were withheld for insufficient approved topic research. The same
run completed passive Contentful BCP readback with status
`BCP_READBACK_VERIFIED`: 1,426 records, 835 managed files, 228 new or revised
records, 1,198 unchanged baseline records, and zero existing Contentful entries
modified or deleted. Recovery snapshot:
`9fde1895ff028e1651f00edbf050379cce4d9ad74d331abc5e9480a2e53c8ef2`.

Run
[`46577135423`](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46577135423)
then withheld all four examined legacy-identity profiles because approved topic
research remained insufficient. This release candidate supplies explicit
country/topic search context for those four approved identities, but does not
lower the requirement for two GREEN-source records, exact image hashes,
independent second-pass review, Payload release authority or BCP synchronization.
Drafts therefore remain private when the evidence is still insufficient.

## Priority 4 — CopilotKit OSS compatibility decision

CopilotKit's repository is MIT-licensed and its AG-UI protocol can interoperate
with TypeScript agents. Its supported production frontend path, however,
requires CopilotKit client packages plus a backend Copilot Runtime endpoint.
Official documentation says direct agent connections are for development and
are not supported for production; the documented production self-managed-agent
option is part of CopilotKit Intelligence Enterprise.

Adding it now would create the second frontend/runtime boundary forbidden by
the approved objective and would not satisfy the USD 0.00 constraint. No
CopilotKit package or unrestricted generated executable UI is added. The
approved path remains the static reader, existing Supabase intelligence APIs
and ECharts renderer. Re-evaluation is appropriate only if CopilotKit offers a
fully OSS, self-hosted, authenticated production adapter that can reuse the
existing Deno/LangGraph endpoint without a second runtime.

References: [CopilotKit Runtime](https://docs.copilotkit.ai/crewai-crews/copilot-runtime),
[React SPA deployment](https://docs.copilotkit.ai/react-spa),
[CopilotKit repository and MIT license](https://github.com/CopilotKit/CopilotKit).

## Priority 5 — p95 performance evidence

The live public-intelligence performance gate uses one cache-prime request and
seven measured requests per route. The local read-only run at
`2026-12-01T05:05:27.202Z` produced:

| Route | Budget | Measured warm p95 | Result |
|---|---:|---:|---|
| 12-hour relay | 3,000 ms | 656.4 ms | PASS |
| permanent history, three records | 8,000 ms | 177.4 ms | PASS |

The workflow validates HTTP 200, the public 120-second cache contract, JSON
shape and the 12-hour relay contract, fails on a p95 regression, and uploads the
JSON receipt for 60 days. It does not add cache invalidation, a new cache or a
new runtime. ECharts remains page-scoped and deferred.

## Authorized release and acceptance path

1. Required pull-request checks must pass, including security/integrity,
   acquisition contracts, M44 editorial tests, before/after screenshots and
   p95 receipt.
2. Vishal Krishnan reviews and merges the single pull request. No worker may
   merge `main` independently.
3. Using the existing Supabase production release procedure, deploy only the
   reviewed `gpir-intelligence-fetch` bundle and its shared MAS helper. Record
   the returned function version and exact Git SHA; do not alter cron, registry
   data, secrets, thresholds or publisher code.
4. Invoke `CB-APAC-002` through the existing governed acquisition path and
   retain its ingestion-run receipt. A successful acquisition may still
   produce zero eligible candidates; that is a valid governed outcome.
5. Allow the existing M44 workflow to process the country-context improvement.
   Retain Payload publication receipts and run Contentful BCP only when the
   workflow reports a non-zero published count.
6. Re-run the relay/history reader checks and the UI screenshot gate against
   the deployed edition. Final live acceptance requires those post-release
   receipts; this branch does not claim an owner-controlled deployment.

Rollback is the existing last-known-good function deployment. The database,
registry, public history and Pages content do not need rollback because this
pull request does not mutate them.
