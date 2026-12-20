import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSandboxStablecoinSettlement as evaluate } from '../../supabase/functions/_shared/gpir-stablecoin-settlement.mjs';

const policy = { environment: 'SANDBOX', provider: 'FIXTURE', merchantId: 'merchant-1',
  network: 'TEST_NETWORK', settlementCurrency: 'INR' };
const invoice = { environment: 'SANDBOX', id: '10000000-0000-4000-8000-000000000001',
  userId: '10000000-0000-4000-8000-000000000002', offerId: '10000000-0000-4000-8000-000000000003',
  offerType: 'ENTERPRISE_TERM', provider: policy.provider, merchantId: policy.merchantId,
  providerInvoiceId: 'invoice-1', network: policy.network, currency: 'USD',
  amountMinor: 10000, quotedUsdcMicros: 100000000,
  createdAt: '2026-12-20T00:00:00.000Z', expiresAt: '2026-12-20T01:00:00.000Z' };
const receipt = { environment: 'SANDBOX', provider: policy.provider, merchantId: policy.merchantId,
  providerInvoiceId: invoice.providerInvoiceId, invoiceId: invoice.id, userId: invoice.userId,
  offerId: invoice.offerId, paymentId: 'payment-1', settlementId: 'settlement-1',
  bankReference: 'bank-fixture-1', remittanceEvidenceRef: 'remittance-fixture-1',
  paymentAsset: 'USDC', network: policy.network, invoiceCurrency: 'USD',
  invoiceAmountMinor: invoice.amountMinor, paidUsdcMicros: invoice.quotedUsdcMicros,
  fiatSettlementCurrency: 'INR', providerFiatNetMinor: 830000, fiatSettlementMinor: 830000, paymentState: 'CONFIRMED',
  settlementState: 'SETTLED', complianceState: 'CLEARED', reversalState: 'NONE',
  paidAt: '2026-12-20T00:10:00.000Z', settledAt: '2026-12-20T02:00:00.000Z' };
const now = Date.parse('2026-12-20T03:00:00.000Z');
const fixture = overrides => ({ policy, invoice, receipt, now, ...overrides });
test('matched sandbox evidence never grants access', () => {
  const result = evaluate(fixture());
  assert.equal(result.decision, 'SANDBOX_EVIDENCE_MATCH');
  assert.equal(result.grantsAccess, false);
  assert.equal(result.invoiceId, invoice.id);
});
test('API term can be evaluated without granting API entitlement', () => {
  const result = evaluate(fixture({ invoice: {...invoice, offerType: 'API_TERM'} }));
  assert.equal(result.decision, 'SANDBOX_EVIDENCE_MATCH');
  assert.equal(result.grantsAccess, false);
});
test('replays yield stable keys for later atomic uniqueness enforcement', () => {
  assert.deepEqual(evaluate(fixture()), evaluate(fixture()));
});
test('missing receipt and configuration hold', () => {
  assert.equal(evaluate().decision, 'HOLD');
  assert.equal(evaluate(fixture({receipt: null})).decision, 'HOLD');
});
for (const [name, overrides] of [
  ['live policy', {policy: {...policy, environment: 'PRODUCTION'}}],
  ['live invoice', {invoice: {...invoice, environment: 'PRODUCTION'}}],
  ['live receipt', {receipt: {...receipt, environment: 'PRODUCTION'}}],
  ['invalid offer', {invoice: {...invoice, offerType: 'ADMIN'}}],
  ['invalid amount', {invoice: {...invoice, amountMinor: 0}}],
  ['invalid quote', {invoice: {...invoice, quotedUsdcMicros: 0.1}}],
  ['unapproved provider', {receipt: {...receipt, provider: 'OTHER'}}],
  ['wrong merchant', {receipt: {...receipt, merchantId: 'merchant-2'}}],
  ['wrong invoice', {receipt: {...receipt, providerInvoiceId: 'invoice-2'}}],
  ['wrong buyer', {receipt: {...receipt, userId: invoice.offerId}}],
  ['wrong offer', {receipt: {...receipt, offerId: invoice.userId}}],
  ['missing payment reference', {receipt: {...receipt, paymentId: ''}}],
  ['missing bank reference', {receipt: {...receipt, bankReference: ''}}],
  ['missing remittance record', {receipt: {...receipt, remittanceEvidenceRef: ''}}],
  ['USDT not approved', {receipt: {...receipt, paymentAsset: 'USDT'}}],
  ['wrong network', {receipt: {...receipt, network: 'OTHER'}}],
  ['underpayment', {receipt: {...receipt, paidUsdcMicros: 99999999}}],
  ['overpayment', {receipt: {...receipt, paidUsdcMicros: 100000001}}],
  ['wrong invoice price', {receipt: {...receipt, invoiceAmountMinor: 9999}}],
  ['wrong settlement currency', {receipt: {...receipt, fiatSettlementCurrency: 'USDC'}}],
  ['bank credit does not match provider net', {receipt: {...receipt, fiatSettlementMinor: 1}}],
  ['zero settlement', {receipt: {...receipt, fiatSettlementMinor: 0}}],
  ['pending payment', {receipt: {...receipt, paymentState: 'PENDING'}}],
  ['bank settlement pending', {receipt: {...receipt, settlementState: 'PENDING'}}],
  ['compliance pending', {receipt: {...receipt, complianceState: 'PENDING'}}],
  ['reversed', {receipt: {...receipt, reversalState: 'REVERSED'}}],
  ['expired payment', {receipt: {...receipt, paidAt: invoice.expiresAt}}],
  ['future settlement', {receipt: {...receipt, settledAt: '2026-12-21T02:00:00.000Z'}}],
  ['invalid timestamp', {receipt: {...receipt, paidAt: '2026-02-30T00:10:00.000Z'}}],
  ['settlement before payment', {receipt: {...receipt, settledAt: invoice.createdAt}}],
]) {
  test(name + ' holds without granting access', () => {
    const result = evaluate(fixture(overrides));
    assert.equal(result.decision, 'HOLD');
    assert.equal(result.grantsAccess, false);
  });
}
