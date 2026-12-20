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
