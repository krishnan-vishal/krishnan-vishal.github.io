# M44 — Open-Source Agentic AI Intelligence Enhancement

## Governed status

**IMPLEMENTED LOCALLY / NOT DEPLOYED / NOT PRODUCTION-COMPLETE** as of
2026-11-28. This branch prepares the first production-priority increment without
claiming live acceptance. It does not modify Central Command, coding automation,
M43 archival, authentication, payments, Smart Card designs, Payload authority,
Contentful BCP, or the existing 95% publication gate.

## Production baseline before this branch

Read-only checks on 2026-11-28 established the following actual live state:

| Surface | Result | Meaning |
| --- | --- | --- |
| `https://fintechoisis.com/assets/data/fx/current.json` | HTTP 200, 136,373 bytes, 747 ms; `generatedAt` 2026-11-03T04:32:27.163Z | The last-known-good public snapshot works but was about 25 days old. |
| `https://fintechoisis.com/pages/intelligence/smart.html` | HTTP 200, 29,234 bytes, 371 ms | The approved Smart Intelligence surface is live. |
| `https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?view=relay` | HTTP 200, 2,553 ms, `total=0` | The governed relay was reachable and truthfully had no qualifying preceding-12-hour item. |
| Same endpoint with `scope=history&limit=5` | HTTP 200, 7,883 ms, `total=6652` | Permanent history exists; the relay request should not pay the history-query cost. |
| Existing `fx_historical_archive` | 16,846 rows, 134 pairs, observations from 2026-01-02 through 2026-11-27 | Historical accumulation is already real and is reused rather than replaced. Of these, 938 legacy captures have no observation date/rate method and remain excluded from analytics. |

An empty relay is not fabricated into acceptance evidence. Relay-to-retirement
proof still requires a genuine future item that passes the unchanged gates.

## Phase 1 implementation

### Bounded Global Alerts relay

The public relay now has a dedicated live query path. It first selects only
approved, ticker-eligible announcements published within the preceding 12
hours. If no row qualifies, it returns without loading the source registry,
topics, developments or topic-source relationships. When rows exist, each
relationship query is scoped to the selected identifiers. The existing history
path, automatic age-based retirement, permanent records and ten-minute
publisher cadence remain authoritative and unchanged.

### Deterministic LangGraph orchestration

The existing `gpir-intelligence-publish` Edge Function is wrapped by a pinned
LangGraph OSS `StateGraph` with explicit `observe`, `curator`,
`validateAndPublish`, `interpret`, and `indexAndEvidence` stages. The graph calls
the existing deterministic publication handler; it introduces no model call,
provider fallback, checkpointer, commercial hosting, vector database, graph
database, scheduler or publication authority. Response headers expose the
orchestrator version and `deterministic-no-llm` operating mode.

This establishes the logical O-C-V-C-I-E execution boundary while preserving the
existing validator and publisher. It does **not** claim that all Phase 2 research
modules are automatically populated.

### FX archive projection and last-known-good delivery

The new service-role-only SQL projection reads the existing
`fx_historical_archive`; it creates no table and accepts no browser credentials.
The public read-only Edge Function converts validated daily observations into a
ten-minute cached current/previous-close snapshot. It rejects malformed rows as
a set and retains an in-memory last-known-good response after transient failures.
It deliberately does not expose historical points, trend analytics or volatility:
those remain in the existing authenticated `gpir-reader-summary` and FX
Intelligence card, preserving the approved entitlement boundary.

The existing public FX component renders the reviewed static snapshot first,
then enriches it in place from the live projection. The configured pair universe,
regions and featured-pair controls continue to come from the static reviewed
artifact. The protected FX dashboard loads existing history and optional
editorial material concurrently, and the reader endpoint obtains the latest
archive capture concurrently with the approved historical provider call. No
approved visual design is replaced.

## Phase 2–4 boundary

- Phase 2: the deterministic graph and existing publication handler provide the
  logical orchestration boundary. Automated population of all research modules,
  Payload publication receipts and Contentful synchronization require separate
  governed runtime evidence.
- Phase 3: the existing Supabase relationships and deterministic ASK GPIR path
  remain in place. No vector or graph database was added. Citation-backed live
  ASK responses were not generated from this undeployed branch.
- Phase 4: Australia, Japan, Brazil and Nigeria already exist in the approved
  country registry with explicit `ACTIVE_AMBER` gaps. This branch does not turn
  missing or unverified fields into published facts. Country dashboard
  population remains pending approved-source evidence and release verification.

## Cost and independence controls

The implementation adds no paid hosting, provider, model inference, database,
schedule, infrastructure commitment or automatic credit purchase. Routine
publisher execution and every Phase 1 response are deterministic and contain no
LLM import. Exhausted or absent LLM quotas therefore do not block these code
paths. This is an architectural zero-increment design; an actual billing receipt
must still be checked after deployment before zero additional expenditure is
accepted as a production fact.

## Local evidence

- Six M44 focused tests pass: bounded empty relay, identifier-scoped evidence
  loads, public FX entitlement boundary, ten-minute cache, deterministic LangGraph
  source boundary, unchanged schedule/design enrichment.
- JavaScript syntax checks pass for all changed browser and handler modules.
- `validate-fx.js`, `validate-announcements.js`, `validate-content.js`,
  `validate-links.js` and `git diff --check` pass. The advisory performance
  audit completes with seven existing estate warnings and no blocking error.
- The high-confidence secret scan passes with zero unapproved findings. The
  PostgreSQL acceptance fixture exercises the service-only FX projection. On
  exact commit `ac9db639fa566ee9ff937d69ccfe92d569457c05`, PR #728 runs
  46086186274 (PostgreSQL), 46086186311 (targeted tests), 46086186307
  (Security and Integrity), 46086186279 (M40 gate), 46086186273 (BIS/GDELT),
  46086186242 (M37 gate) and 46086186235 (Payload CMS) all passed.
- Read-only production schema inspection confirmed the migration's referenced
  columns and the 16,846-row/134-pair archive. Current Supabase advisors report
  no health findings; existing security/performance advisories are outside M44
  and were not silently modified.
- The combined relevant suite reports 74/76 passing. Its two failures are stale
  assertions reproduced against the starting `origin/main`: an obsolete text
  phrase in `smart.html` and an obsolete `view:'history-records'` literal. M44
  does not change those contracts or weaken the tests.
- `test-announcement-intent.js` emits 19 failure lines from its unchanged
  `content-search.js` fixtures. M44 changes none of that script, search module or
  announcement data; the pre-existing failures remain visible and unweakened.

## Controlled deployment and live acceptance

1. Review and apply `20261128120000_m44_fx_snapshot_projection.sql`.
2. Deploy the reviewed `gpir-public-intelligence` revision with its existing
   public verification boundary.
3. Deploy `gpir-fx-snapshot` as a public read-only function (`--no-verify-jwt`);
   verify that the service-role credential remains server-side.
4. Deploy the reviewed `gpir-intelligence-publish` and `gpir-reader-summary`
   revisions with their existing JWT boundaries.
5. Merge and publish the reviewed Pages assets through the existing release path.
6. Capture warm/cold relay and FX latency, cache headers, archive growth, FX
   observation growth, card rendering, authenticated ASK citations, the four
   initial country dashboards and billing evidence.
7. Observe one genuine qualifying announcement enter the 12-hour relay, retire
   automatically and remain discoverable in permanent history.

Until those steps occur, no new live URL, responsiveness improvement, archive
growth, country population, ASK response or expenditure outcome is classified as
accepted. Database recovery is
`supabase/rollback/m44-agentic-intelligence.rollback.sql`; Edge recovery is a
redeploy of the preceding reviewed revisions; Pages recovery is a reviewed
revert through the existing release chain.

## Production checkpoint

On 2026-11-28, the owner authorized the release of merged PR #728 at
`252aa000ecb240bbc06c1dcd9e0959a210b33923`. GitHub Pages run
[46087144400](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46087144400)
succeeded and the released ticker and FX Intelligence assets were fetched on
the production domain. The Payload source marker also returned HTTP 200.

Supabase recorded `m44_fx_snapshot_projection` as migration `20261128001856`.
Readback confirmed execute access for `service_role` only. Production function
receipts were `gpir-public-intelligence` v28, `gpir-fx-snapshot` v1,
`gpir-intelligence-publish` v18 and `gpir-reader-summary` v41. A guest call
to the reader summary returned HTTP 401.

Publisher response 10698 at 00:22:14 UTC returned HTTP 200, with all seven
LangGraph OSS 1.7.5 stages, the `deterministic-no-llm` header and a successful
editorial read of 62 entries. A cold scheduled invocation reached the existing
five-second pg_net response timeout before that successful controlled invocation.

The relay returned HTTP 200 in 1,526 ms, compared with the 2,553 ms baseline
single probe. History still reported 6,652 records. The last qualifying source
item, `6b6ffb23-87ba-4dae-9e7a-618797b628eb`, was automatically published
at 09:50:03 UTC on 2026-11-27 with confidence 100 and the exact source
timestamp of 09:00:53 UTC. It was past its 21:00:53 UTC expiry at the production
check and remained approved in the archive. This is audit and retirement
evidence for a pre-release article. A new article observed through the deployed
relay remains pending.

The public FX endpoint served observations through 27 November, but returned
only 42 pairs because the REST gateway capped the 3,248-row projection.
The archive retained 16,846 rows (15,908 dated) and all 134 pairs. The
follow-up migration returns at most two observed dates per pair. A read-only
production query returned 268 rows, all 134 archive pairs and zero missing
pairs. The corrective migration requires the governed review and release.
Account billing and signed-in FX browser performance remain unverified.

## Production acceptance after PR #731

The owner merged PR #731 as `b5334c033a98aa1f2e45c5889d43a89697dc58e3`.
The PostgreSQL and Security and Integrity checks passed, and Pages run
46088055991 succeeded. Supabase applied the reviewed SQL as
`20261128003206 m44_fx_projection_pair_coverage`.

The production RPC returned 268 records, exactly two per pair, for all 134
configured pairs. The public HTTP response matched the 134-pair universe
with no missing or extra pair. USD/INR returned 92.520426 for 27 November
and a previous close of 92.345212 for 26 November. The homepage displayed
USD/INR at 92.5204 (+0.19%) in its 26-pair featured ticker. Currency Explorer
also displayed the non-featured USD/NGN pair through the existing selectors.

The archive contained 16,846 rows before and after the migration. A digest
over all pre-existing rows ordered by ID was unchanged
(`3a8c397175b30b583fe78199be4c0843`). RPC execution remained service-role
only and the unauthenticated reader endpoint returned 401. No Smart Card
assets were changed in PR #731. The signed-in timing requires an authenticated
reader session.

ASK GPIR and history each returned announcement
`6b6ffb23-87ba-4dae-9e7a-618797b628eb` as historical and archived with
the cited source and exact timestamp `2026-11-27T09:00:53Z`. The audit
records automatic publication at `2026-11-27T09:50:03.235621Z` at
confidence 100. A live observation of a post-release article is pending.

The production HTTP receipts for the 00:20 and 00:30 UTC scheduled publisher
calls timed out at the inherited five-second limit despite successful SQL
queueing. The existing job 4 gained an explicit `timeout_milliseconds :=
120000`. A reverse-replacement digest comparison confirmed that the
timeout was the only command change. Its ten-minute cadence, request body
and Vault authorization were preserved. The original command is recovered
by removing the exact added timeout argument under the same job and digest
guards. No new cron job or additional SQL migration was used for this
configuration correction.

From 06:10 to 11:30 IST on 28 November, while ChatGPT Work was unavailable,
Supabase matched 33 of 33 ten-minute cron runs to HTTP 200 responses from
LangGraph OSS 1.7.5 in `deterministic-no-llm` mode. There were zero HTTP
timeouts and zero new publications. The first and last cron run IDs were
73716 and 74744, matching response IDs 10702 and 10772. The final receipt
reported all seven graph stages and a successful read of 62 editorial
entries. No manual publisher call was used in this interval.

## Agent integration and supplementary FX review

The reviewed branch uses the deployed LangGraph dependency to run the
existing publisher operations in separate stages. Editorial candidate reads
are batched in groups of 40. The existing audit and publication RPCs remain
authoritative. The research graph ranks phrase and keyword matches in one
ASK GPIR request after the existing entitlement split. Country risk profiles
can attach up to three cited repository records by explicit country
geography. A source's domicile alone does not attach a record to a country.

The relay keeps its single-query empty path. A non-empty result includes
predecessor records within the existing grouping horizon. This allows the
earliest report to determine retirement when a later report corroborates it.

On 28 November at 06:29–06:32 UTC, production had 16,980 FX archive
rows, up 134 since the previous receipt, and 392 approved announcement rows.
Public history returned 6,652 records in 10.16 seconds. In the preceding
12 hours, 84 successful source runs reported 41 discoveries, including
repeated discoveries. Four new PYMNTS candidates scored 50, 70, 70 and 85
and stayed in review. The relay had no qualifying publication during
the check.

Read-only supplier review on 28 November concluded:

- **Twelve Data.** Basic offers 8 credits per minute and 800 per day, with
  Forex coverage described for 140 currencies across the product.
  The free tier is internal and non-display. Public redistribution requires a
  separate agreement. [Pricing](https://twelvedata.com/pricing-business) ·
  [Licensing](https://support.twelvedata.com/en/articles/5332349-commercial-and-personal-usage).
- **ExchangeRate-API.** GPIR already uses the keyless Open Access feed.
  Its daily response contained 166 currency codes and covered all 134 GPIR
  pairs. Keyed Free offers 1,500 calls per month. Standard terms allow
  attributed end-use and caching but prohibit public redistribution and
  programmatic re-serving. Account-specific permission for GPIR's public
  snapshot was not available in the release evidence. [Open Access](https://www.exchangerate-api.com/docs/free) ·
  [Terms](https://www.exchangerate-api.com/terms).
- **Alpha Vantage.** The standard free allowance is 25 requests per day.
  Pair-specific endpoints offer historical FX series, so the standard quota
  cannot cover all 134 pairs daily by individual lookup. Commercial use
  requires written agreement. [Allowance](https://www.alphavantage.co/support/) ·
  [FX endpoints](https://www.alphavantage.co/documentation/#fx) ·
  [Terms](https://www.alphavantage.co/terms_of_service/).
- **CurrencyFreaks.** The free keyed plan offers 1,000 requests monthly and
  daily USD-base updates. The separate keyless fair-use Open Rates endpoint
  returned 170 quote codes on 28 November. All 134 GPIR pairs are derivable
  when the USD base is treated as an identity rate. Its standard terms
  describe restricted end-user reference display. Rights for public API
  redistribution and an append-only public archive remain unverified.
  [Pricing](https://currencyfreaks.com/pricing) ·
  [Open Rates](https://currencyfreaks.com/open-rates-api) ·
  [Terms](https://currencyfreaks.com/tos).

No proposed provider was enabled or given a credential. Existing
ECB/Frankfurter coverage, the 134-pair contract and the FX archive were
preserved. Account billing evidence was unavailable.

## Production release after PR #744 — 28 November 2026

Owner-merged commit `80447b2fbf612dbeae8b6a0a3b043a4f1359f323`
released through [Pages run 46117397875](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46117397875).
Both live browser assets matched their approved source. Supabase activated
publisher v19 at 12:09:44 IST with JWT verification and public intelligence
v29 at 12:10:03 IST with the existing public gateway setting. Those were
the only two Edge Function version changes. Guest publisher and reader
requests returned HTTP 401.

The published bundle digests were
`12c085fec411fa3d9985766d8facb4bd269dbf14906cdf87a9ae12ed60e77d2c`
for the publisher and
`57041f8b49d52cb5a1a16bf802f87313426f1de4e5b0963766fdb37d7c94f8b8`
for public intelligence.

At 12:10 IST, existing cron job 4 produced run `74872` and HTTP response
`10780`. The response returned HTTP 200 with `langgraph-oss-1.7.5`,
`deterministic-no-llm`, all seven stage markers, 62 editorial entries read
and zero publications. Edge logs tied execution
`d037d6aa-d7ad-4b1f-b67c-8b9de9f80c52` to publisher v19.
At 12:20 IST, job 4 run `74905` returned HTTP 200 in response `10783`
with the same deterministic mode, 62 editorial entries read and zero
publications. Edge execution `e9e612cf-e8ea-434c-8f8e-d686f206234f`
confirmed v19 again. Neither invocation timed out.

[Ranked ASK](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?view=ask&match=ranked&q=AI%20Helps%20Merchants%20Stop%20Holiday%20Fraud&term=merchants&term=fraud&limit=5)
returned the original PYMNTS citation first in a 4.68-second guest-preview
request. [Singapore evidence](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?view=ask&match=ranked&geo=Singapore&geo=SG&limit=3)
returned three cited results in 2.31 seconds. Australia, Japan, Brazil
and Nigeria returned zero guest-preview citations. Signed-in display and
the full-entitlement route were outside this readback.

The genuine PYMNTS item `6b6ffb23-87ba-4dae-9e7a-618797b628eb` had source
time 14:30:53 IST on 27 November. It was acquired at 15:15:04 IST and
published at 15:20:03 IST with confidence 100. Its 12-hour cutoff was
02:30:53 IST on 28 November. Ranked ASK and public history returned it as
`ARCHIVED`. Public history held 6,652 records, including this item.
The database held 392 approved announcements. The live relay returned
zero qualifying items during the release check. The 12:15 and 12:20 IST
PYMNTS and FinTech News Singapore acquisitions succeeded with zero new
candidates. The database still had zero eligible live items at 12:20 IST.
A new live-to-archive observation remains open.

The existing [FX snapshot](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-fx-snapshot)
returned exactly the configured 134 pairs with zero missing or extra.
Requests measured 1,489 ms on a cache miss and 59 ms on a cache hit.
The FX archive held 16,980 observations, including 134 on 28 November.
The existing Smart Intelligence Cards feed returned three cited records
in 1.98 seconds. No supplier, subscription, credit,
or infrastructure purchase accompanied this release. Account billing
evidence was unavailable.

## Production growth checkpoint — 28 November 2026

The production registry had a blank official authority URL for
`TEST-RBA-01`. Applied only the reviewed RBA assignment from [PR #518](https://github.com/krishnan-vishal/krishnan-vishal.github.io/pull/518).
The readback confirmed `https://www.rba.gov.au` and the existing media
RSS, GREEN status, T1, acquisition method A and parser profile. Restoring
the previous value would require changing only this row's authority URL
back to NULL under the same source and feed guards.

One invocation of the existing authenticated acquisition returned
HTTP 200 under pg_net ID `10786` at 12:34 IST. It discovered one intake
link already recorded and inserted zero rows. That prior record remained
rejected by the existing Gate 2 score. The production readback at 12:44
IST showed zero new publications and zero live-eligible items.

The existing scheduled [Contentful BCP run 46110186124](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46110186124)
retained authenticated verification of 1,219 recovery records in
[artifact 15249462533](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46110186124/artifacts/15249462533).
This reconciled the existing edition. The separate governed batch
[retry 46116934360, attempt 2](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46116934360/attempts/2)
reached the published Payload intake after the reviewed Worker fix, then
returned HTTP 409 `INTAKE_CHAPTER_CANONICAL_CONFLICT`. It emitted no
new edition or batch-specific BCP receipt. The existing canonical chapter
and the approved distribution mapping require reconciliation before retry.

The working branch offers a 30-second cache for underlying historical
evidence, concurrent bounded queries using existing database filters,
and five reviewed-source references in the existing country risk
profile slots. Reader entitlements are evaluated on every request.
The relay reads its own live projection and evaluates lifecycle time
independently. The branch also surfaces the separate archive provenance
inside the FX Card brief and source tier on Smart Intelligence evidence.
These code changes require controlled release and live measurement.

## Production release after PR #746 — 28 November 2026

Owner-merged PR #746 commit `503076c07465440c09e38e32a3cf6554d9ec73b4`
released through [Pages run 46121161680](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46121161680).
Supabase activated public intelligence v30 at 13:00:23 IST with its existing
gateway setting. Bundle digest
`e969f978bd90a3e6bb9e55e1b31972c1b8af65d641e3910acdb16c634c96ec43`.
The preceding v29 bundle is the Edge recovery point.

Matched direct requests from the same client on either side of the Edge
release returned the same ASK result count (16), leading citation and
history total (6,652). The first ASK response took 4,363 ms before and
5,219 ms after. The next two took 1,324–1,486 ms before and 69–71 ms
after. The first history call took 9,821 ms before and 11,034 ms after.
The next two took 5,336–5,502 ms before and 120–1,145 ms after. These are
three requests per route per version. They verify repeat-response gains
in this sample. The first responses were slower.

The live Pages assets matched the approved country dataset and country,
FX and Smart Intelligence browser modules. Five citations were served for
Australia, Japan, Brazil and Nigeria. Ranked ASK retained the guest preview
and private response header. The signed-out browser reached the reader
gate. The protected reader endpoint returned 401, and unsigned Payload
intake returned 403. Authenticated card rendering remains unverified.

## Payload Stablecoins chapter reconciliation — 28 November 2026

The approved two-level Stablecoins mapping names the slug used by the
existing CMS chapter `chapter:VK-GPIR-P-000000000018-2`. The CMS row and
[public canonical route](https://fintechoisis.com/stablecoins-cbdcs-tokenized-money-digital-asset-payments-gpir-research-fintechoisis/)
use the root publication URL. The legacy short chapter page points to
that root URL. Intake had derived a different `/pages/chapters/…html`
URL for the approved slug. The narrowly scoped correction requires the
existing chapter's exact canonical identity, slug and root URL. Missing
or ambiguous results retain the existing rejection path. Media reuse and
publication signing stay on their existing paths.

Exact approved source-hash readback found 37 CMS research rows marked
published, CURRENT, PASS and ENTITLED, each with a media relationship.
Creation times place them inside the previously failed retry. Four
sampled canonical candidate URLs returned HTTP 404. The run stopped
before producing an immutable edition or paired Contentful receipt.
The correction requires an owner-approved Worker release before the
existing authorized batch can resume.

## Live 43-record Payload edition — 28 November 2026

PR #749's Worker release `46122848956` preserved migrated chapter
canonical URLs. The approved intake brought the batch to 43 published,
validated, subscriber-entitled Payload records. Exact source-hash and
creation-time readback confirmed the original 37 and six additional
records. The signed manifest retained all 43 in snapshot
`a23e522a6597ce41b1a64b4e29d42a178aaed0c4e3caba08e6ba2214abc37e1c`.
Owner-merged [PR #754](https://github.com/krishnan-vishal/krishnan-vishal.github.io/pull/754)
and [Pages run 46136146634](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46136146634)
served the matching snapshot. All 43 public routes returned HTTP 200
with the expected canonical URL and GPIR publication ID.

[Contentful BCP run 46134860271](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46134860271)
verified at least 40 new or revised recovery records before a Contentful
HTTP 500 on the first attempt. The exact deployed snapshot was submitted
again through the existing recovery-safe workflow. Completion requires
that attempt's verified recovery receipt.

PR #748 resolves against main while retaining PR #749's general
legacy chapter reuse. The approved two-level Stablecoins mapping keeps
its exact identity and root URL check. The existing Smart Intelligence
source-tier label now flows through the in-use timeline, lead card and
selected-alert rendering. These branch changes await owner release.

## PR #748 Pages release and matching edition recovery — 28 November 2026

Owner-merged PR #748 released through
[Pages run 46144960926](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46144960926).
The live Smart Intelligence page requested the new versioned module.
Both matched the reviewed bytes. The active timeline code rendered a
real governed record as `PYMNTS · Source tier T3 · Global`. The
authenticated browser view remains a separate acceptance check.

The existing Atlas and FinTech News Singapore acquisition mechanisms
covered the next bounded interval after 22 November 03:40:42 UTC
through 28 November 00:00 UTC. HTTP receipts `10859` and `10860`
returned 200. They found 1 and 16 links respectively, with zero
unseen links and zero new raw rows.

The four edition-specific BCP attempts did not complete. Attempt 3
verified 220 recovery deltas against the immutable baseline before
Contentful returned HTTP 500. Attempt 4 reached editorial export and
hit three 60-second read deadlines before Contentful writes.
The follow-up branch adds recovery mode to the same guarded workflow.
It verifies the requested snapshot against the reviewed source lock
and served Pages marker, skips reconstruction and publication, and
allows up to 120 seconds per existing editorial-export read.
Content-addressed Contentful objects and the complete recovery
readback remain required. The recovery change awaits controlled release.

## Adaptive acquisition and evidence reuse — 28 November 2026

Existing production acquisition receipt `10875` added two official
Hyperswitch records from the 9–28 November window, [release v1.131.0](https://github.com/juspay/hyperswitch/releases/tag/v1.131.0)
and [connector change 35ed24332854](https://github.com/juspay/hyperswitch/commit/35ed24332854f3473249aef7074b516b14198850).
The [public technical archive](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&collection=technical&limit=3)
returned both canonical IDs, 163 total technical references and a sampled
1,746 ms response. The [full historical repository](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&limit=1)
returned 6,654 records, up from 6,652, with a sampled 7,096 ms response.
Neither record entered the announcement or Global Alerts classes.

MAS `10871` failed DNS resolution for its registered feed and FinTech
Futures `10872` received upstream HTTP 403. FinTech News Singapore `10873`
found 59 known links in September 2026 and no unseen articles. Mojaloop
`10874` had zero additions. BIS `10877` returned no matching policy-rate
data for the requested window and country filter. These runs added zero
announcement publications. They used existing project resources and made
no purchases or new service commitments. Account billing was unavailable.

The release candidate uses the existing LangGraph invocation and ingestion
claims, runs and canonical deduplication. It selects due registry-approved
sources by oldest attempt, observes a source backoff and continues after an
empty result or failure. It resumes uncovered historical intervals and
subdivides capped intervals. Independent T1 matches become review evidence
only. The existing publication gates, precise timestamps and alert window
remain authoritative, and transient archive failures can be retried.

Four verified citations for Australia, Japan, Brazil and Nigeria extend
the existing country evidence dataset. The FX brief reuses those references
for the selected currency jurisdictions after rendering rates and history.
ASK requests for technical releases and changes can use the canonical
technical archive under the existing entitlement check. Payload edition
distribution and Contentful recovery remain on their governed paths.
The code and country citations await owner-approved Pages and Edge release.
Rollback uses the preceding three Edge bundles and a reviewed Pages revert.
The production technical records retain their canonical archive identities.


## Owner revocation of Hyperswitch as an intelligence source — 28 November 2026

The owner rejected `HYPERSWITCH-OSS-001` because GitHub repository commits and software discussions are not validated GPIR global payments intelligence. The existing Supabase production source registry was changed from `GREEN` to `DISABLED`; historical raw ingestion rows (165 at the review checkpoint) remain intact for audit and deduplication, not editorial readership. The public archive must no longer count them as qualifying intelligence. The M44 corrective release removes the source from autonomous rotation, denies direct intake, prevents public historical projection even if a registry entry is re-enabled, and removes new registration and technical ASK prioritization. Mojaloop, other approved sources, the 95% alert threshold, 12-hour lifecycle, 134 FX pairs, M43 and CMS controls remain unchanged. The Hyperswitch open-source *software* may still be independently evaluated later for a separate M45 payment-orchestration product, but not treated as an intelligence authority. No historical audit rows are deleted. Live readback and CI are required after deployment.

## Authoritative reference growth and recovery target — 29 November 2026

The [live repository](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&limit=3)
increased from 6,495 to 6,519 after the approved BIS policy-rate adapter
added eight observations each for Australia, Japan and Brazil. Supabase
receipts `11017`, `11018` and `11020` recorded 24 inserts and zero
duplicates. The [Monetary policy collection](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&category=Monetary%20policy&limit=30)
returned 165 records and included the new country series in a 574 ms
sample. The full repository response measured 8,117 ms.

OFAC receipt `11019` validated two snapshots and five dated recent
actions. The notices lacked exact publication times. The public relay
had zero eligible entries at 05:24 IST. Unattended adaptive receipt
`11010` recorded another DNS failure on the approved MAS feed and zero
publications. Statistical observations and date-only regulatory evidence
remain distinct from alerts and approved CMS editions.

The old Contentful HTTP 500 was followed by authenticated
[readback for 1,409 records](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46193959759/artifacts/15283830633)
on snapshot `f8f9a19b12292fb4395220076f4d87264b0fe7d70c02cd89b7f7d1b5330e5837`.
Pages and the reviewed source lock agreed on
`a23e522a6597ce41b1a64b4e29d42a178aaed0c4e3caba08e6ba2214abc37e1c`.
The scheduled BCP correction checks that source lock against live Pages
before recovering through the existing signed Payload and immutable
Contentful checkpoint. Recovery for the live edition awaits controlled
execution and authenticated readback.

The superseded [M21 PR #321](https://github.com/krishnan-vishal/krishnan-vishal.github.io/pull/321)
was closed. Its [fallback proposal branch](https://github.com/krishnan-vishal/krishnan-vishal.github.io/tree/automation/intelligence-candidates)
remains available at `66f39a23ff336d075441f8e4a5a323e5992bf58a`. The
workflow correction retains discovery, validation, branch updates and
owner-reviewed fallback delivery, and removes automated PR management.
Production LangGraph publication continues separately. The correction
requires the normal owner merge. Rollback is a reviewed workflow revert.

## Priority 1 production acquisition — 29 November 2026

The [live history](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&limit=4)
increased from 6,519 to 6,549. BIS receipts `11024` and `11026` added
24 monthly Japan observations for 2024–25 and six daily US observations
through 24 November 2026, with zero duplicates. The live
[Japan 2024 collection](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&year=2024&category=Monetary%20policy&q=Japan&limit=15)
returned 12 records in 240 ms. The [US collection](https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&category=Monetary%20policy&q=United%20States&limit=8)
returned six in 370 ms. The full archive sample took 9,823 ms.
These are statistical references and retain BIS provenance.

Receipt `11027` wrote a validated 29 November UN Security Council
consolidated-list snapshot with date-only precision. FATF receipt `11025`
recorded upstream HTTP 403. No publication gate was changed. The new
reference records do not count as announcement publications or live alerts.

## Authenticated reader and source network evidence — 29 November 2026

The [source network](https://fintechoisis.com/pages/intelligence/trusted-source-network.html)
showed 96 distinct catalog records, of which three are marked approved.
Its six matrix memberships overlap. The separate static trusted-source
registry lists 113 records, including 43 active configured discovery
sources. The production Supabase registry contains 26 rows, with 20
GREEN, one AMBER and five DISABLED. Fourteen GREEN sources logged
attempts over the last 24 hours and 11 logged a success. Five of the
eight source profiles in the adaptive LangGraph rotation are GREEN.
Existing scheduled acquisition also runs through its approved source
jobs. The 96-record catalog does not represent the autonomous source
count. The [reviewed FinTech Australia URL](https://github.com/krishnan-vishal/krishnan-vishal.github.io/pull/518)
was applied to production row `AS-APAC-004` and read back from the
update. Its separate discovery-only restriction remains in force.

The signed-in account listed 43 authorized publications and reported
no active recurring subscription. Research publication
[`VK-GPIR-P-000000000099-2`](https://fintechoisis.com/vk-gpir-stbl-c2c-2026-001/)
rendered its protected dashboard image. The separate canonical
[Stablecoins chapter](https://fintechoisis.com/stablecoins-cbdcs-tokenized-money-digital-asset-payments-gpir-research-fintechoisis/)
showed its authorization gate. Its exact policy is
`ENTITLED / ACTIVE / OWNER_REVIEW`. Among 32 legacy shells missing
the standard reader scripts, 27 have owner-review policies and five
have public evidenced policies. No release decision was changed.

[USD/JPY](https://fintechoisis.com/pages/fx/intelligence.html?base=USD&quote=JPY&period=M)
showed 7,146 ECB/Frankfurter observations and the existing cited BIS
turnover context. [Smart Intelligence](https://fintechoisis.com/pages/intelligence/smart.html?period=YTD)
showed the public PYMNTS source tier. The
[Japan risk profile](https://fintechoisis.com/pages/risk/global-country-risk-monitor.html#country-japan)
displayed two Bank of Japan citations. The reader archive returned
zero for Japan policy rates and the in-page ASK returned unrelated
announcements for the specific BIS question. The independently
validated BIS records remain archived statistical references.

The correction makes the statistical collection selectable in the
existing archive and available to ranked ASK and the existing FX and
country evidence panels. It keeps fixed 10% previews before query
filtering. Statistical records still remain outside the alert relay.
The legacy shells use the reviewed reader scripts and the existing
server authorization. The source network labels identify catalog counts.
There are no policy, source-tier, scheduling or database changes in
the release candidate. Rollback is a reviewed Pages revert and the
preceding public-intelligence Edge revision if deployed.

## Production release after PR #762 — 29 November 2026

Owner merge `c9867f32b8e82b5364c67ce69e48e52e1b82e699` shipped in
[Pages run 46211310028](https://github.com/krishnan-vishal/krishnan-vishal.github.io/actions/runs/46211310028).
Supabase activated public intelligence v33 from seven files at that
commit with its existing gateway and in-handler entitlement settings.
Bundle SHA-256 is
`e1d8a3d19b67056fccb67ca533a09a7847392b25a7921958f3a587dc384cc4ff`.
The preceding v32 remains the reviewed recovery reference.

The signed-in [statistical archive](https://fintechoisis.com/intelligence-repository/?collection=statistics&category=Monetary+policy)
displayed six US policy-rate rows and 12 Japan rows for 2024. The
[Smart Intelligence](https://fintechoisis.com/pages/intelligence/smart.html?period=YTD)
ASK panel returned ten sourced Japan observations. The
[USD/JPY card](https://fintechoisis.com/pages/fx/intelligence.html?base=USD&quote=JPY&period=M)
rendered both countries' BIS values alongside ECB history. Australia,
Brazil, Japan and the United States profiles displayed their BIS citations.
The [Bill Payments chapter](https://fintechoisis.com/global-cross-border-bill-payments-family-financial-services-gpir-research-fintechoisis/)
rendered its authorized body. The same exact identity gave anonymous
HTTP 401 `SESSION_REQUIRED` at the body endpoint. Statistics ASK guest
preview was 622 of 6,228 records. FX readback returned 134 pairs and the
relay returned zero items with a 12-hour window.

Three successful full-history responses were 6,043, 208 and 247 ms.
The prior single sample was 8,639 ms. The archive count stayed at 6,549.
The existing publisher receipt `11049` returned all seven stages
and zero new publications. FinTech News Singapore receipt `11048`
closed the 1–22 October window with 48 known links and zero inserts.
OFAC request `11047` hit the caller's 55-second deadline. The ingestion
checkpoint recorded SUCCESS and confirmed five duplicate notices after
64.9 seconds. The separate manual BIS window was unavailable under the
existing production approval boundary.
