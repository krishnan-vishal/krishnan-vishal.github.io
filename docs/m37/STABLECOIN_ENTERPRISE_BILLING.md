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
