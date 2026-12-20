import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSandboxStablecoinSettlement as evaluate, evaluateSandboxReaderSettlementBatch as evaluateBatch } from '../../supabase/functions/_shared/gpir-stablecoin-settlement.mjs';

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

const readerOffer = { id: invoice.offerId, currency: 'USD', amountMinor: 999,
  accessDays: 30, maxAllInFeeMinor: 50 }; // synthetic cap; not an approved tariff
const readerPolicy = { ...policy, readerOffer };
const readerInvoice = { ...invoice, offerType: 'READER_LIBRARY_PASS', amountMinor: 999,
  accessDays: 30, quotedUsdcMicros: 9990000, quotedAllInFeeMinor: 45 };
const readerReceipt = { ...receipt, invoiceAmountMinor: 999, paidUsdcMicros: 9990000,
  allInFeeMinor: 45 };
const readerFixture = overrides => ({ policy: readerPolicy, invoice: readerInvoice,
  receipt: readerReceipt, now, ...overrides });
test('reader 30-day pass at server-owned price matches sandbox evidence only', () => {
  const result = evaluate(readerFixture());
  assert.equal(result.decision, 'SANDBOX_EVIDENCE_MATCH');
  assert.equal(result.grantsAccess, false);
});
for (const [name, overrides, reason] of [
  ['no authorized reader offer', {policy}, 'READER_OFFER_MISMATCH'],
  ['reader price overridden', {invoice: {...readerInvoice, amountMinor: 99}}, 'READER_OFFER_MISMATCH'],
  ['reader duration extended', {invoice: {...readerInvoice, accessDays: 365}}, 'READER_OFFER_MISMATCH'],
  ['reader catalog wrong ID', {policy: {...readerPolicy, readerOffer: {...readerOffer, id: invoice.userId}}}, 'READER_OFFER_MISMATCH'],
  ['reader no approved fee cap', {policy: {...readerPolicy, readerOffer: {...readerOffer, maxAllInFeeMinor: undefined}}}, 'READER_FEE_UNAPPROVED'],
  ['reader fee cap equals revenue', {policy: {...readerPolicy, readerOffer: {...readerOffer, maxAllInFeeMinor: 999}}}, 'READER_FEE_UNAPPROVED'],
  ['reader provider quote exceeds fee cap', {invoice: {...readerInvoice, quotedAllInFeeMinor: 51}}, 'READER_FEE_UNAPPROVED'],
  ['reader negative fee quote', {invoice: {...readerInvoice, quotedAllInFeeMinor: -1}}, 'READER_FEE_UNAPPROVED'],
  ['reader fee evidence missing', {receipt: {...readerReceipt, allInFeeMinor: undefined}}, 'READER_FEE_UNAPPROVED'],
  ['reader actual fees exceed quote', {receipt: {...readerReceipt, allInFeeMinor: 46}}, 'READER_FEE_UNAPPROVED'],
  ['reader fee exceeds price', {invoice: {...readerInvoice, quotedAllInFeeMinor: 1200}}, 'READER_FEE_UNAPPROVED'],
  ['reader production denied', {policy: {...readerPolicy, environment: 'PRODUCTION'}}, 'SANDBOX_ONLY']
]) {
  test(name, () => {
    const result = evaluate(readerFixture(overrides));
    assert.deepEqual(result, {decision: 'HOLD', reason, grantsAccess: false});
  });
}

const batchPolicy = { ...readerPolicy, fiatCurrency: 'USD', fiatAccountId: 'wallet-fixture',
  bankAccountId: 'bank-account-fixture',
  routes: [{ asset: 'USDC', network: 'TEST_NETWORK', assetIdentifier: 'usdc-fixture' }] };
const mkRow = n => {
  const id = '20000000-0000-4000-8000-' + n.toString().padStart(12, '0');
  const userId = '30000000-0000-4000-8000-' + n.toString().padStart(12, '0');
  return { invoice: { ...readerInvoice, id, userId, providerInvoiceId: 'provider-invoice-' + n,
      asset: 'USDC', network: 'TEST_NETWORK', assetIdentifier: 'usdc-fixture',
      quotedAssetAtomic: 9990000 },
    receipt: { environment: 'SANDBOX', provider: policy.provider, merchantId: policy.merchantId,
      fiatAccountId: batchPolicy.fiatAccountId, invoiceId: id, userId, offerId: readerOffer.id,
      providerInvoiceId: 'provider-invoice-' + n, paymentId: 'payment-' + n,
      fiatCreditId: 'credit-' + n, asset: 'USDC', network: 'TEST_NETWORK', assetIdentifier: 'usdc-fixture',
      paidAssetAtomic: 9990000, fiatCurrency: 'USD', fiatGrossUsdMinor: 999,
      collectionCostUsdMinor: 30, fiatCreditUsdMinor: 969, paymentState: 'CONFIRMED',
      fiatCreditState: 'CREDITED', complianceState: 'CLEARED', reversalState: 'NONE',
      paidAt: invoice.createdAt.slice(0, 11) + '00:10:00.000Z', creditedAt: '2026-12-20T00:11:00.000Z' },
    allocation: { environment: 'SANDBOX', payoutId: 'payout-1', fiatCreditId: 'credit-' + n,
      walletDebitUsdMinor: 969, inrNetMinor: 80000, payoutCostUsdMinor: 15 } };
};
const twoRows = [mkRow(1), mkRow(2)];
const mkBatch = count => ({ environment: 'SANDBOX', provider: policy.provider, merchantId: policy.merchantId,
  fiatAccountId: batchPolicy.fiatAccountId, bankAccountId: batchPolicy.bankAccountId,
  payoutId: 'payout-1', bankReference: 'bank-fixture', remittanceEvidenceRef: 'remittance-fixture',
  debitCurrency: 'USD', payoutCurrency: 'INR', walletDebitUsdMinor: 969 * count,
  payoutCostUsdMinor: 15 * count, providerInrNetMinor: 80000 * count,
  bankInrMinor: 80000 * count, settlementState: 'SETTLED', complianceState: 'CLEARED',
  reversalState: 'NONE', settledAt: '2026-12-20T02:00:00.000Z' });
const batchFixture = overrides => ({ policy: batchPolicy, batch: mkBatch(2), rows: twoRows, now, ...overrides });
test('100 reader invoices into one USD wallet/INR payout preserve distinct allocations, no grant', () => {
  const result = evaluateBatch(batchFixture({ rows: Array.from({length: 100}, (_, n) => mkRow(n+1)), batch: mkBatch(100) }));
  assert.equal(result.decision, 'SANDBOX_BATCH_EVIDENCE_MATCH');
  assert.equal(result.allocationCount, 100);
  assert.equal(result.grantsAccess, false);
  assert.equal(new Set(result.allocations.map(row => row.paymentKey)).size, 100);
  assert.equal(new Set(result.allocations.map(row => row.allocationKey)).size, 100);
});
test('replayed batch gives deterministic evidence keys, not an additional access grant', () => {
  assert.deepEqual(evaluateBatch(batchFixture()), evaluateBatch(batchFixture()));
});
const changeRow = (part, changes) => [{...twoRows[0], [part]: {...twoRows[0][part], ...changes}}, twoRows[1]];
for (const [name, overrides, reason] of [
  ['production batch', {batch: {...mkBatch(2), environment:'PRODUCTION'}}, 'SANDBOX_ONLY'],
  ['production invoice', {rows: changeRow('invoice', {environment:'PRODUCTION'})}, 'SANDBOX_ONLY'],
  ['unapproved token', {rows: changeRow('invoice', {asset:'USDT'})}, 'TOKEN_ROUTE_UNAPPROVED'],
  ['unapproved token identity', {rows: changeRow('invoice', {assetIdentifier:'counterfeit'})}, 'TOKEN_ROUTE_UNAPPROVED'],
  ['wrong actual token identity', {rows: changeRow('receipt', {assetIdentifier:'counterfeit'})}, 'COLLECTION_OR_ALLOCATION_MISMATCH'],
  ['wrong amount', {rows: changeRow('receipt', {paidAssetAtomic:9989999})}, 'COLLECTION_OR_ALLOCATION_MISMATCH'],
  ['wrong user', {rows: changeRow('receipt', {userId: twoRows[1].invoice.userId})}, 'IDENTITY_MISMATCH'],
  ['wrong wallet', {rows: changeRow('receipt', {fiatAccountId:'other'})}, 'IDENTITY_MISMATCH'],
  ['wrong bank', {batch: {...mkBatch(2), bankAccountId:'other'}}, 'UNAPPROVED_ROUTE'],
  ['credit pending', {rows: changeRow('receipt', {fiatCreditState:'PENDING'})}, 'PAYMENT_NOT_FINAL'],
  ['payout pending', {batch: {...mkBatch(2),settlementState:'PENDING'}}, 'PAYOUT_NOT_FINAL'],
  ['receipt reversed', {rows: changeRow('receipt', {reversalState:'REVERSED'})}, 'PAYMENT_NOT_FINAL'],
  ['payout reversed', {batch: {...mkBatch(2),reversalState:'REVERSED'}}, 'PAYOUT_NOT_FINAL'],
  ['settlement evidence missing', {batch: {...mkBatch(2),remittanceEvidenceRef:''}}, 'PAYOUT_EVIDENCE_MISSING'],
  ['unmatched bank amount', {batch: {...mkBatch(2),bankInrMinor:159999}}, 'PAYOUT_AMOUNT_MISMATCH'],
  ['wallet credit short', {rows: changeRow('receipt', {fiatCreditUsdMinor:968})}, 'COLLECTION_OR_ALLOCATION_MISMATCH'],
  ['wallet debit totals mismatch', {batch: {...mkBatch(2),walletDebitUsdMinor:1939}}, 'BATCH_TOTAL_MISMATCH'],
  ['allocation INR totals mismatch', {rows: changeRow('allocation', {inrNetMinor:79999})}, 'BATCH_TOTAL_MISMATCH'],
  ['allocation cost totals mismatch', {batch: {...mkBatch(2),payoutCostUsdMinor:31}}, 'BATCH_TOTAL_MISMATCH'],
  ['allocation cost over reader quote', {rows: changeRow('allocation', {payoutCostUsdMinor:16})}, 'READER_FEE_UNAPPROVED'],
  ['same invoice twice', {rows:[twoRows[0],twoRows[0]]}, 'DUPLICATE_COLLECTION'],
  ['same payment twice', {rows: changeRow('receipt', {paymentId:twoRows[1].receipt.paymentId})}, 'DUPLICATE_COLLECTION'],
  ['same credit twice', {rows:[{...twoRows[0],receipt:{...twoRows[0].receipt,fiatCreditId:twoRows[1].receipt.fiatCreditId},
    allocation:{...twoRows[0].allocation,fiatCreditId:twoRows[1].receipt.fiatCreditId}},twoRows[1]]}, 'DUPLICATE_COLLECTION'],
  ['payout before credit', {batch:{...mkBatch(2),settledAt:'2026-12-20T00:10:30.000Z'}}, 'INVALID_SETTLEMENT_TIMELINE'],
  ['quote expires', {rows: changeRow('receipt', {paidAt:readerInvoice.expiresAt})}, 'INVALID_SETTLEMENT_TIMELINE'],
]) {
  test('consolidated: '+name, () => assert.deepEqual(evaluateBatch(batchFixture(overrides)),
    {decision:'HOLD', reason, grantsAccess:false}));
}
test('explicitly approved EURC route uses exact distinct quoted atomic amount, no dollar peg assumption', () => {
  const first = mkRow(1);
  const token = {asset:'EURC',network:'TEST_NETWORK',assetIdentifier:'eurc-fixture'};
  Object.assign(first.invoice, token, {quotedAssetAtomic:9200000});
  Object.assign(first.receipt, token, {paidAssetAtomic:9200000});
  const result = evaluateBatch(batchFixture({policy:{...batchPolicy,routes:[...batchPolicy.routes,token]},rows:[first,twoRows[1]]}));
  assert.equal(result.decision,'SANDBOX_BATCH_EVIDENCE_MATCH');
  assert.equal(result.grantsAccess,false);
});
