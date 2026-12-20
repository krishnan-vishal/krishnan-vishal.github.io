// M37 stablecoin billing: non-monetary settlement contract only.
// Not a gateway adapter, webhook handler, entitlement resolver or live checkout.
// Inputs must eventually originate from a server-owned invoice and independently
// authenticated provider/bank readback, never the browser or an autonomous agent.
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const nonnegativeInteger = value => Number.isSafeInteger(value) && value >= 0;
const isUuid = value => typeof value === 'string' && UUID.test(value);
const isId = value => typeof value === 'string' && ID.test(value);
const utc = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : null;
};
const deny = reason => Object.freeze({ decision: 'HOLD', reason, grantsAccess: false });

export function evaluateSandboxStablecoinSettlement({ invoice, receipt, policy, now } = {}) {
  // Production cannot be enabled by a flag. This candidate only models receipts.
  if (policy?.environment !== 'SANDBOX' || invoice?.environment !== 'SANDBOX' ||
      receipt?.environment !== 'SANDBOX') return deny('SANDBOX_ONLY');
  if (!Number.isSafeInteger(now) || !isUuid(invoice?.id) ||
      !isUuid(invoice?.userId) || !isUuid(invoice?.offerId) ||
      !['READER_LIBRARY_PASS', 'ENTERPRISE_TERM', 'API_TERM'].includes(invoice?.offerType) ||
      invoice?.currency !== 'USD' || !positiveInteger(invoice?.amountMinor) ||
      !positiveInteger(invoice?.quotedUsdcMicros) || !isId(invoice?.providerInvoiceId))
    return deny('INVALID_SERVER_INVOICE');
  if (!isId(policy.provider) || !isId(policy.merchantId) || !isId(policy.network) ||
      policy.settlementCurrency !== 'INR' || invoice.provider !== policy.provider ||
      invoice.merchantId !== policy.merchantId || invoice.network !== policy.network)
    return deny('UNAPPROVED_ROUTE');
  if (receipt.provider !== policy.provider || receipt.merchantId !== policy.merchantId ||
      receipt.providerInvoiceId !== invoice.providerInvoiceId || receipt.invoiceId !== invoice.id ||
      receipt.userId !== invoice.userId || receipt.offerId !== invoice.offerId)
    return deny('IDENTITY_MISMATCH');
  // Reader-first pilot: bind the exact 30-day offer to the server-owned catalog
  // and an explicitly approved all-in quote ceiling. The policy is trusted backend
  // input; this module does not obtain or authenticate a quote.
  if (invoice.offerType === 'READER_LIBRARY_PASS') {
    const offer = policy.readerOffer;
    if (!offer || offer.id !== invoice.offerId || offer.currency !== 'USD' ||
        !positiveInteger(offer.amountMinor) || offer.amountMinor !== invoice.amountMinor ||
        offer.accessDays !== 30 || invoice.accessDays !== 30)
      return deny('READER_OFFER_MISMATCH');
    if (!nonnegativeInteger(offer.maxAllInFeeMinor) ||
        offer.maxAllInFeeMinor >= invoice.amountMinor ||
        !nonnegativeInteger(invoice.quotedAllInFeeMinor) ||
        invoice.quotedAllInFeeMinor > offer.maxAllInFeeMinor ||
        !nonnegativeInteger(receipt.allInFeeMinor) ||
        receipt.allInFeeMinor > invoice.quotedAllInFeeMinor)
      return deny('READER_FEE_UNAPPROVED');
  }
  if (!isId(receipt.paymentId) || !isId(receipt.settlementId) ||
      !isId(receipt.bankReference) ||
      !isId(receipt.remittanceEvidenceRef)) return deny('EVIDENCE_MISSING');
  if (receipt.paymentAsset !== 'USDC' || receipt.network !== policy.network ||
      receipt.invoiceCurrency !== invoice.currency || receipt.invoiceAmountMinor !== invoice.amountMinor ||
      receipt.paidUsdcMicros !== invoice.quotedUsdcMicros ||
      receipt.fiatSettlementCurrency !== 'INR' || !positiveInteger(receipt.providerFiatNetMinor) ||
      receipt.fiatSettlementMinor !== receipt.providerFiatNetMinor)
    return deny('AMOUNT_ASSET_OR_ROUTE_MISMATCH');
  if (receipt.paymentState !== 'CONFIRMED' || receipt.settlementState !== 'SETTLED' ||
      receipt.complianceState !== 'CLEARED' || receipt.reversalState !== 'NONE')
    return deny('PAYMENT_NOT_FINAL');
  const created = utc(invoice.createdAt), expires = utc(invoice.expiresAt);
  const paid = utc(receipt.paidAt), settled = utc(receipt.settledAt);
  if ([created, expires, paid, settled].some(value => value === null) ||
      expires <= created || paid < created || paid >= expires || settled < paid || settled > now)
    return deny('INVALID_SETTLEMENT_TIMELINE');

  // A future service-only transactional finalizer must enforce independent UNIQUE
  // constraints on both provider payment and settlement IDs plus invoice ID;
  // neither this function nor its result creates or extends an entitlement.
  return Object.freeze({
    decision: 'SANDBOX_EVIDENCE_MATCH',
    grantsAccess: false,
    invoiceId: invoice.id,
    paymentKey: JSON.stringify([policy.provider, policy.merchantId, receipt.paymentId]),
    settlementKey: JSON.stringify([policy.provider, policy.merchantId, receipt.settlementId])
  });
}

/**
 * Reader -> stablecoin -> provider USD fiat credit -> consolidated INR payout.
 * This is a SYNTHETIC contract, not an executable payment/entitlement rail.
 * All amounts use integer minor/atomic units and all data must come from trusted
 * independent server-side invoice, provider and bank evidence in the eventual
 * adapter. Provider-specific token/network identifiers are never inferred.
 */
export function evaluateSandboxReaderSettlementBatch({ policy, batch, rows, now } = {}) {
  if (policy?.environment !== 'SANDBOX' || batch?.environment !== 'SANDBOX')
    return deny('SANDBOX_ONLY');
  if (!Number.isSafeInteger(now) || !Array.isArray(rows) || !rows.length || rows.length > 1000)
    return deny('INVALID_BATCH');
  const offer = policy.readerOffer;
  if (!isUuid(offer?.id) || offer.currency !== 'USD' || offer.accessDays !== 30 ||
      !positiveInteger(offer.amountMinor) || !nonnegativeInteger(offer.maxAllInFeeMinor) ||
      offer.maxAllInFeeMinor >= offer.amountMinor)
    return deny('READER_OFFER_OR_FEE_UNAPPROVED');
  if (!isId(policy.provider) || !isId(policy.merchantId) || !isId(policy.fiatAccountId) ||
      !isId(policy.bankAccountId) || policy.fiatCurrency !== 'USD' ||
      policy.settlementCurrency !== 'INR' || !Array.isArray(policy.routes) ||
      !policy.routes.length || policy.routes.length > 20 ||
      policy.routes.some(route => !['USDC', 'USDT', 'EURC'].includes(route?.asset) ||
        !isId(route.network) || !isId(route.assetIdentifier)) ||
      batch.provider !== policy.provider || batch.merchantId !== policy.merchantId ||
      batch.fiatAccountId !== policy.fiatAccountId || batch.bankAccountId !== policy.bankAccountId ||
      batch.debitCurrency !== 'USD' || batch.payoutCurrency !== 'INR')
    return deny('UNAPPROVED_ROUTE');
  if (!isId(batch.payoutId) || !isId(batch.bankReference) || !isId(batch.remittanceEvidenceRef))
    return deny('PAYOUT_EVIDENCE_MISSING');
  if (batch.settlementState !== 'SETTLED' || batch.complianceState !== 'CLEARED' ||
      batch.reversalState !== 'NONE')
    return deny('PAYOUT_NOT_FINAL');
  if (!positiveInteger(batch.walletDebitUsdMinor) || !nonnegativeInteger(batch.payoutCostUsdMinor) ||
      batch.payoutCostUsdMinor >= batch.walletDebitUsdMinor ||
      !positiveInteger(batch.providerInrNetMinor) || batch.bankInrMinor !== batch.providerInrNetMinor)
    return deny('PAYOUT_AMOUNT_MISMATCH');
  const settled = utc(batch.settledAt);
  if (settled === null || settled > now) return deny('INVALID_SETTLEMENT_TIMELINE');

  const seenInvoice = new Set(), seenProviderInvoice = new Set();
  const seenPayment = new Set(), seenCredit = new Set();
  const scoped = id => JSON.stringify([policy.provider, policy.merchantId, id]);
  const batchKey = scoped(batch.payoutId);
  const allocations = [];
  let usd = 0, inr = 0, costs = 0;
  for (const row of rows) {
    const invoice = row?.invoice, receipt = row?.receipt, allocation = row?.allocation;
    if (invoice?.environment !== 'SANDBOX' || receipt?.environment !== 'SANDBOX' ||
        allocation?.environment !== 'SANDBOX') return deny('SANDBOX_ONLY');
    if (!isUuid(invoice.id) || !isUuid(invoice.userId) || invoice.offerId !== offer.id ||
        invoice.offerType !== 'READER_LIBRARY_PASS' || invoice.amountMinor !== offer.amountMinor ||
        invoice.currency !== 'USD' || invoice.accessDays !== 30 ||
        invoice.provider !== policy.provider || invoice.merchantId !== policy.merchantId ||
        !isId(invoice.providerInvoiceId) || !positiveInteger(invoice.quotedAssetAtomic))
      return deny('READER_OFFER_MISMATCH');
    if (!policy.routes.some(route => route.asset === invoice.asset && route.network === invoice.network &&
        route.assetIdentifier === invoice.assetIdentifier))
      return deny('TOKEN_ROUTE_UNAPPROVED');
    if (receipt.provider !== policy.provider || receipt.merchantId !== policy.merchantId ||
        receipt.fiatAccountId !== policy.fiatAccountId || receipt.invoiceId !== invoice.id ||
        receipt.userId !== invoice.userId || receipt.offerId !== invoice.offerId ||
        receipt.providerInvoiceId !== invoice.providerInvoiceId ||
        !isId(receipt.paymentId) || !isId(receipt.fiatCreditId) ||
        allocation.payoutId !== batch.payoutId || allocation.fiatCreditId !== receipt.fiatCreditId)
      return deny('IDENTITY_MISMATCH');
    if (receipt.paymentState !== 'CONFIRMED' || receipt.fiatCreditState !== 'CREDITED' ||
        receipt.complianceState !== 'CLEARED' || receipt.reversalState !== 'NONE')
      return deny('PAYMENT_NOT_FINAL');
    if (receipt.asset !== invoice.asset || receipt.network !== invoice.network ||
        receipt.assetIdentifier !== invoice.assetIdentifier ||
        receipt.paidAssetAtomic !== invoice.quotedAssetAtomic ||
        receipt.fiatCurrency !== 'USD' || receipt.fiatGrossUsdMinor !== invoice.amountMinor ||
        !nonnegativeInteger(receipt.collectionCostUsdMinor) ||
        !positiveInteger(receipt.fiatCreditUsdMinor) ||
        receipt.fiatCreditUsdMinor !== receipt.fiatGrossUsdMinor - receipt.collectionCostUsdMinor ||
        allocation.walletDebitUsdMinor !== receipt.fiatCreditUsdMinor ||
        !positiveInteger(allocation.inrNetMinor) || !nonnegativeInteger(allocation.payoutCostUsdMinor))
      return deny('COLLECTION_OR_ALLOCATION_MISMATCH');
    const totalCost = receipt.collectionCostUsdMinor + allocation.payoutCostUsdMinor;
    if (!nonnegativeInteger(totalCost) || !nonnegativeInteger(invoice.quotedAllInFeeMinor) ||
        invoice.quotedAllInFeeMinor > offer.maxAllInFeeMinor ||
        totalCost > invoice.quotedAllInFeeMinor)
      return deny('READER_FEE_UNAPPROVED');
    const created = utc(invoice.createdAt), expires = utc(invoice.expiresAt);
    const paid = utc(receipt.paidAt), credit = utc(receipt.creditedAt);
    if ([created, expires, paid, credit].some(value => value === null) ||
        expires <= created || paid < created || paid >= expires || credit < paid || settled < credit)
      return deny('INVALID_SETTLEMENT_TIMELINE');
    if (seenInvoice.has(invoice.id) || seenProviderInvoice.has(invoice.providerInvoiceId) ||
        seenPayment.has(receipt.paymentId) || seenCredit.has(receipt.fiatCreditId))
      return deny('DUPLICATE_COLLECTION');
    seenInvoice.add(invoice.id); seenProviderInvoice.add(invoice.providerInvoiceId);
    seenPayment.add(receipt.paymentId); seenCredit.add(receipt.fiatCreditId);
    usd += allocation.walletDebitUsdMinor;
    inr += allocation.inrNetMinor;
    costs += allocation.payoutCostUsdMinor;
    if (![usd, inr, costs].every(nonnegativeInteger)) return deny('UNSAFE_BATCH_TOTAL');
    allocations.push(Object.freeze({ invoiceId: invoice.id, paymentKey: scoped(receipt.paymentId),
      fiatCreditKey: scoped(receipt.fiatCreditId),
      allocationKey: JSON.stringify([policy.provider, policy.merchantId, batch.payoutId, receipt.fiatCreditId]) }));
  }
  if (usd !== batch.walletDebitUsdMinor || inr !== batch.bankInrMinor ||
      costs !== batch.payoutCostUsdMinor) return deny('BATCH_TOTAL_MISMATCH');
  // Many distinct payments may share one batch; a later atomic service-only
  // finalizer must enforce persistent cross-batch uniqueness of invoice/payment/
  // fiat credit and payout evidence, record one batch and one allocation per
  // paid invoice, and grant at most one term per invoice. No access here.
  return Object.freeze({ decision: 'SANDBOX_BATCH_EVIDENCE_MATCH', grantsAccess: false,
    batchKey, bankEvidenceKey: JSON.stringify([policy.bankAccountId, batch.bankReference]),
    allocationCount: allocations.length, allocations: Object.freeze(allocations) });
}
