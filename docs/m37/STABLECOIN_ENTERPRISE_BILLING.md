# M37 stablecoin billing — enterprise and API access (2026-12-20)

**Status: local non-monetary settlement contract validated; provider onboarding, adapter, actual sandbox checkout and production activation OPEN.** Owner confirmed an India-registered merchant or individual and permits transaction-only fees subject to approval of final tariff. No merchant account, external credentials, fees, chain transfer, entitlement or deployment authorized by this checkpoint.

## Provider eligibility and commercial decision

- Xflow is the first candidate, not an approved provider: its [USDC-to-INR description](https://www.xflowpay.com/tools/stablecoin-converter/usdc-to-inr) describes overseas stablecoin conversion and INR payout via an AD Category I bank with e-FIRA; its [evaluation guide](https://www.xflowpay.com/blog/how-to-evaluate-a-stablecoin-off-ramp-for-indian-businesses) identifies pilot availability. Obtain written confirmation of availability for GPIR's exact entity/individual, digital intelligence and API exports, hosted checkout or invoice reference support, USDC network and token identity, fees (including FX, gas, off-ramp, tax, refunds), no recurring/minimum/setup charge, and settlement documentation. Published general pricing is not a confirmed stablecoin tariff. See [pricing](https://www.xflowpay.com/pricing).
- Coinbase Commerce cannot be a new integration: [official sunset notice](https://help.coinbase.com/en/transitioning-from-coinbase-commerce-to-coinbase-business) states March 31, 2026 and Coinbase Business migration for US/Singapore merchants. Reassess actual eligible merchant products only if circumstances change.
- BVNK [pricing policy](https://www.bvnk.com/eu/pricing-policy) permits onboarding, monthly and minimum commitment fees; no zero-fixed-fee or Indian merchant eligibility assumption. BoomFi has not established India export settlement or a binding final tariff; leave unapproved.
- India legal/financial gate: [RBI export/import direction effective October 1, 2026](https://rbi.org.in/scripts/NotificationUser.aspx?Id=13278&Mode=0). Obtain AD bank and Indian tax/legal professional confirmation of the exact export proceeds route, purpose code, documentation, GST/tax and refunds. Provider marketing is not legal authorization. GPIR must not receive or custody tokens; only approved fiat proceeds to the merchant bank. No payouts, transfers, wallets, trading or on-ramp feature, and no attempt to bypass restrictions.

## Protected sequence

1. Existing Supabase Auth identifies the reader/enterprise billing account. Server-owned offer ID and USD amount define an invoice; explicitly distinguish enterprise reader term and scoped API term. No price, entitlement or merchant identity accepted from browser. Preserve existing PayPal recurring and one-time plans unchanged.
2. Once an approved gateway is configured, a service-side create adapter produces a unique invoice/hosted checkout with approved USDC network and amount including a quote expiry. No wallet custody or private keys in GPIR. No client-generated checkout URL.
3. Customer pays the hosted gateway; webhook is authenticated using provider documentation and raw-body signature, timestamp and replay checks. Treat browser redirects and event claims as untrusted. Independently read back provider payment and settlement; verify invoice/user/offer/merchant/network/token/amount/quote and compliance state; reconcile fiat bank credit and remittance documentation.
4. A future service-only transactional RPC records immutable receipt, invoice, payment and settlement uniqueness, and grants exactly one bounded term from the existing entitlement authority only after approved settlement criteria. Pending, declined, partially paid, overpaid, late, reversed or unverified records never grant access; refunds/adjustments must revoke or reconcile as governed. Use out-of-order event handling and atomic idempotency; no client writes, service-role secrets in browser, or autonomous ingestion authority.
5. My GPIR receives status through its existing authenticated summary; no premium body in public receipt. API product scope and quota require explicit approved mapping to the existing MCP OAuth reader boundary, no blanket scopes or direct database access. Provider calls are checkout/reconciliation only, never on the reader-facing request path. Payload Primary/Secondary, M31, M44, all publication governance, schedules and existing provider paths remain unchanged.

## Implemented bounded checkpoint

- `supabase/functions/_shared/gpir-stablecoin-settlement.mjs` models a normalized **synthetic sandbox-only** evidence gate. It checks exact IDs, permitted offer category, server invoice amount and USDC quote in integer units, merchant/provider/network, final payment, cleared compliance, matched INR bank/provider net, bank and remittance references, and timestamps. It rejects production input unconditionally. It returns deterministic prospective uniqueness keys, **never access**. It does not authenticate an actual webhook or prove real settlement; these normalized inputs must eventually come from authenticated independent readbacks. The module has no runtime import, route, data write or network call.
- `tests/m37/stablecoin-settlement-contract.test.mjs` passes 34/34 local Node tests, including wrong merchant/buyer/offer, stale quote, wrong token/network/amount, missing evidence, pending settlement and reversal. Replay keys are deterministic; database uniqueness is not implemented or verified.
- Existing M37 non-monetary PR workflow is extended to include these fixtures. Hosted CI pending. No new scheduler, dependency, cloud service, database or frontend change.

## Remaining acceptance gates (consolidated)

| Gate | Exit criterion | Proposed target |
|---|---|---|
| Merchant approval | Exact legal entity accepted, signed no-fixed-fee tariff and approved AD-bank/CA settlement flow; owner selects provider | dependency-driven; not promised |
| Actual sandbox adapter | Provider sandbox checkout + signed event + independent API readback using official stablecoin API; no production key | 2–3 working days once access and contract supplied |
| Existing entitlement extension | Transactional unique evidence -> bounded reader/API term; negative tests for forged/replayed events, cross-account access, reversal and expiration; API scopes/quotas unchanged unless approved | 2–3 working days |
| Controlled release | Existing CI green; owner-authorized activation; authorized pilot and real fiat/remittance readback, exact access and audit receipt | bank/provider dependent |
| Operational SLA | Settlement event processing p95 <= 30 s after complete provider/bank evidence received; no extra calls on reader traffic; no duplicate access grant. Actual fiat settlement is provider/bank dependent, not seconds-guaranteed. | measure in sandbox and pilot |

No production readiness claim until actual gateway and entitlement tests pass. No real payment test without owner authorization. Incremental engineering spend for this isolated checkpoint USD 0.00; future processing charges require approved tariff. Recovery: discard/review-revert this additive candidate; no live mutation to undo.

References: [Xflow test mode](https://docs.xflowpay.com/guides/test-mode), [webhook documentation](https://docs.xflowpay.com/guides/webhooks). General API documentation does not establish stablecoin pilot adapter availability.


## 2026-12-20 — Owner-directed reader-first continuation

First release is now the **existing individual reader Premium Library pass** (one-time 30-day term, existing USD 9.99 offer), not enterprise/API access or additional APMs. Preserve the earlier synthetic enterprise/API checks as non-runtime work; defer their live implementation. Begin with USDC; USDT/EURC and additional networks require separate gateway capability validation and owner approval. No automatic wallet debits, new price, marketing claim or live checkout button.

Added 13 local reader-specific fixtures (47 total) for exact server catalog ID, current price, 30-day duration and monetary guard: require an explicitly approved all-in fee ceiling below invoice revenue, validate quote against that ceiling and actual fees against the quote. The synthetic 50-cent ceiling/45-cent fee are test data only and are **not** the owner's tariff decision. No fees or real entitlements are created. Prior exact-head CI on PR #1085 succeeded in M37 Production Non-Monetary Gate, M37 Restricted USD1 Checkout Tests and GPIR Security and Integrity; new head hosted CI pending.

Commercial blocker: Xflow's [published general pricing](https://www.xflowpay.com/pricing) shows $12 flat for smaller export invoices (not an approved stablecoin-pilot rate), greater than a $9.99 reader pass. Do not use it for small individual reader payments without a specific low-value fee schedule and explicit consumer-payer eligibility. Xflow's [general checkout API](https://docs.xflowpay.com/reference) documents cards and UPI, not stablecoin checkout; never fabricate a crypto payment-method enum or call the general route as if stablecoin pilot were supported. Obtain exact merchant onboarding, written stablecoin API/sandbox documentation, supported customer types, binding no-fixed-fee tariff and compliant India bank settlement. Xflow's [FAQ](https://www.xflowpay.com/faqs) says independent professionals are eligible to apply for general exports, subject to terms; that is not approval for the stablecoin pilot. Provider activation is external and owner-controlled.

Next gate is a genuine hosted sandbox payment experience plus signature and provider readback, one idempotent settled payment to one existing reader pass, with actual fee/reconciliation evidence. Keep provider calls outside the reader-facing read path. Do not conflate a sandbox fixture with a provider transaction or live reader access.


## 2026-12-20 — Consolidated reader collection and fiat settlement mandate (superseding scope)

**Single outcome:** an overseas individual reader pays the existing USD 9.99 / 30-day Premium Library offer via an eligible stablecoin method; the external approved collection provider converts the token to USD fiat, records an attributable merchant fiat credit, consolidates eligible receipts into an approved INR bank payout, matches the actual bank credit and inward-remittance evidence, and records one appropriately scoped reader pass through existing Supabase authority. No GPIR custody, personal remittance or gift labeling; individual-to-individual describes participant types only. Report commercial digital subscription/service-export proceeds with provider/bank-confirmed classification and applicable documentation. Existing prior accomplishments are retained by reference (AGENTS, Red Book, M31/MCP, current M37 PayPal and reader entitlements, M44, Primary/Secondary Payload). No reopening or modification of those contracts.

### Binding release acceptance (one assignment, PR #1085)

| Stage | Required evidence |
|---|---|
| G1 — Merchant and tariff | Provider accepts Indian-resident individual selling paid digital content to overseas consumers; supports USD 9.99 reader payments, allowed tokens/networks, no fixed platform/subscription/minimum fee, explicit owner-approved all-in collection/conversion/batch payout fee cap, USD fiat credit and lawful consolidated INR settlement. Obtain AD bank/tax/legal confirmation. |
| G2 — Genuine sandbox | Existing server-owned offer/reader identity -> one provider-hosted sandbox payment -> signature-authenticated event and independent official provider readback. Exact token identity, quote/expiry, invoice, merchant, reader and amount; no unverified client-side state. Start USDC; USDT and EURC only if explicitly approved by provider and owner; EURC conversion must be quote based. |
| G3 — Consolidated payout | Receive USD fiat credit per invoice, consolidate payments without losing individual references, reconcile exact debit/fees and payout allocations to provider payout and actual bank evidence. Never treat payout as one reader payment; reject duplicate cross-batch credit/payment/invoice, tampering, pending/reversed or mismatched evidence. |
| G4 — Entitlement and lifecycle | One approved commercial receipt -> one 30-day existing reader entitlement through deterministic service-only transaction, including persistent unique constraints, renewal/expiry, reversal/refund, audit and access isolation. No access before the existing approved evidence gate; any faster activation based on guaranteed provider funds requires explicit owner approval. |
| G5 — Production outcome | Owner review/CI/controlled activation; one authorized real reader payment and matching INR settlement/bank documentation, verified entitlement and denial of duplicate/unauthorized access; no regression to existing routes or reader latency. Report actual net fee, FX and processing latency. No fixed charges or additional infrastructure. |
| G6 — Volume evidence | Use existing billing authority for distinct paid readers, net USD collections, fees and INR payout totals by period and geography where lawful; no confidential subscriber data public. Direct PSP negotiation only after sufficient verified business volume; not part of initial launch. |

### Consolidated technical checkpoint
The existing non-runtime sandbox module adds a batch-evidence evaluator. A 100-reader synthetic fixture reconciles 100 independent USD 9.99 invoices to 100 distinct payment/fiat credit/allocation keys, one USD wallet debit and one INR bank payout. It rejects non-sandbox data, unapproved asset/network/token identity, quote/price mismatch, missing/pending or reversed evidence, wrong merchant/reader/wallet/bank, unapproved all-in fees, mismatched USD and INR totals, and duplicate payments/credits in the same batch. A synthetic explicitly permitted EURC route tests exact separately quoted atomic units, not parity with USD. It returns no entitlement. Persistent cross-batch dedupe and actual provider/bank evidence authentication are still required. 28 additional focused local cases; 75 total local tests pass. The prior head had all three required hosted workflows pass; latest head CI pending. No live checkout, gateway, account, wallet, SQL, credentials, real transaction or production entitlement created.

**Single closure criterion**: G1–G5 jointly evidenced in a controlled real deployment. A passing fixture/CI, PR merge or architectural plan is not production acceptance. G6 is a subsequent commercial measurement using the same governed data. Continue this PR rather than separate changes. No private account or subscriber information in the repository.


### 2026-12-20 — M37 NOWPayments sandbox preparation (PR #1085)
Owner reports production account, 2FA, rotated credential, provider settlement inquiry and separate sandbox registration/2FA complete. Dashboard shows USDC Polygon available in sandbox; candidate only, no production route approved. Added owner-run `scripts/m37/nowpayments-sandbox-preflight.mjs`: three hard-coded sandbox GETs (currencies, same-token minimum and USD 9.99 estimate); no redirects, redacted results, no payment creation, payout, fiat proof or entitlement. Six focused mock tests pass locally; no credentialed provider call yet. Existing CI extended to these offline tests; no new workflow or runtime dependency. G1 merchant/fiat routing, tariff and bank confirmation, G2 actual signed sandbox event/independent readback and G3–G5 remain open. PayPal fiat collections retained unchanged, live checkout disabled. Owner completes sandbox-only wallet and keys; no secrets in repository or chat. See `docs/m37/STABLECOIN_ENTERPRISE_BILLING.md`. Reviewed revert of this checkpoint recovers prior non-runtime contract.

#### One-time owner sandbox preflight
Complete sandbox-only empty wallet (USDC Polygon), API key and IPN secret. The signed callback endpoint is not deployed: leave callback URL blank. PowerShell from an authenticated checkout of the PR branch (do not paste secrets into commands or transcripts):

```powershell
$secure = Read-Host "NOWPayments SANDBOX API key" -AsSecureString
try {
  $env:NOWPAYMENTS_SANDBOX_API_KEY = [System.Net.NetworkCredential]::new('', $secure).Password
  node scripts/m37/nowpayments-sandbox-preflight.mjs
} finally {
  Remove-Item Env:NOWPAYMENTS_SANDBOX_API_KEY -ErrorAction SilentlyContinue
  $secure.Dispose()
}
```

Share only the sanitized JSON result. Above-minimum is a sandbox price diagnostic, not approval of fees, token contract, fiat credit or bank settlement. A HOLD must not trigger alternate production calls. [Official sandbox docs](https://documenter.getpostman.com/view/7907941/T1LSCRHC?version=latest) warn sandbox is not maintained in sync since 2025. [Provider API endpoints](https://nowpayments.zendesk.com/hc/en-us/articles/21345824322717-API-and-endpoint-description) and [Polygon USDC code](https://nowpayments.io/supported-coins/usdcmatic-payments) inform the probe; actual sandbox responses must establish compatibility. No unattended jobs, payout credentials or AI financial authority. Do not use real funds or production keys in sandbox.


### 2026-12-20 — M37 sandbox connectivity correction (PR #1085)
Owner's first credentialed probe could not resolve the incorrectly transcribed dot hostname (no provider connection or payment). [Official sandbox API reference](https://documenter.getpostman.com/view/7907941/T1LSCRHC?version=latest) directly documents `https://api-sandbox.nowpayments.io/v1/` (hyphen) and unauthenticated `/status`; correct literal sandbox origin and use documented minimum pair parameters only. Six focused offline tests passed; actual corrected endpoint response still pending owner readback. No production fallback, account/key changes, payouts, payments, grant or deployment. G1–G5 remain open, existing PayPal unchanged.
