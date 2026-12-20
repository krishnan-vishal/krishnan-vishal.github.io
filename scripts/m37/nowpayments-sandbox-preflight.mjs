// Owner-run, read-only sandbox probe. Never used by the website or Edge Functions.
// No production host, payment creation, wallet writes, payouts or access grants.
import { pathToFileURL } from 'node:url';

// Provider's official sandbox collection uses a hyphen, not a dot.
const BASE = 'https://api-sandbox.nowpayments.io/v1';
const ASSET = 'usdcmatic';
const USD = 9.99;
const decimal = value => {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (!/^\d+(?:\.\d+)?$/.test(String(value))) return null;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
};
const lower = value => typeof value === 'string' ? value.toLowerCase() : '';

export async function sandboxPreflight({ key, request = globalThis.fetch } = {}) {
    const report = { environment: 'SANDBOX', asset: ASSET, priceUsd: USD,
        grantsAccess: false, actualPaymentCreated: false, fiatSettlementVerified: false };
    if (typeof key !== 'string' || !key || /\s/.test(key))
        return { ...report, result: 'HOLD', reason: 'SANDBOX_KEY_REQUIRED' };

    // Only these three specific GETs; prevent redirecting a credential elsewhere.
    async function get(path, query = {}) {
        const url = new URL(`${BASE}/${path}`);
        for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
        try {
            const response = await request(url, { method: 'GET', redirect: 'error',
                headers: { 'x-api-key': key, Accept: 'application/json' },
                signal: AbortSignal.timeout(10000) });
            if (!response.ok) return { error: `HTTP_${response.status}` };
            return { data: await response.json() };
        } catch { return { error: 'NETWORK_OR_SCHEMA_ERROR' }; }
    }

    const currencies = await get('currencies');
    if (currencies.error) return { ...report, result: 'HOLD', reason: `CURRENCIES_${currencies.error}` };
    if (!Array.isArray(currencies.data?.currencies) ||
        !currencies.data.currencies.some(value => lower(value) === ASSET))
        return { ...report, result: 'HOLD', reason: 'SANDBOX_ASSET_NOT_LISTED' };

    const min = await get('min-amount', { currency_from: ASSET, currency_to: ASSET });
    if (min.error) return { ...report, result: 'HOLD', reason: `MINIMUM_${min.error}` };
    const minimumToken = decimal(min.data?.min_amount);
    if (minimumToken === null || (min.data?.currency_from && lower(min.data.currency_from) !== ASSET) ||
        (min.data?.currency_to && lower(min.data.currency_to) !== ASSET))
        return { ...report, result: 'HOLD', reason: 'MINIMUM_UNVERIFIED' };

    const estimate = await get('estimate', { amount: String(USD), currency_from: 'usd', currency_to: ASSET });
    if (estimate.error) return { ...report, result: 'HOLD', reason: `ESTIMATE_${estimate.error}` };
    const estimatedToken = decimal(estimate.data?.estimated_amount);
    if (estimatedToken === null || lower(estimate.data?.currency_from) !== 'usd' ||
        lower(estimate.data?.currency_to) !== ASSET || decimal(estimate.data?.amount_from) !== USD)
        return { ...report, result: 'HOLD', reason: 'ESTIMATE_UNVERIFIED' };

    // Diagnostic only; no fee cap, token identity, USD credit or INR settlement approved.
    return { ...report, minimumToken, estimatedToken,
        result: estimatedToken >= minimumToken ? 'SANDBOX_QUOTE_ABOVE_MINIMUM' : 'HOLD',
        reason: estimatedToken >= minimumToken ? 'PROVIDER_QUOTE_DIAGNOSTIC_ONLY' : 'BELOW_MINIMUM' };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    if (process.argv.length !== 2) {
        console.error('No command-line credentials or parameters accepted.');
        process.exitCode = 2;
    } else {
        const report = await sandboxPreflight({ key: process.env.NOWPAYMENTS_SANDBOX_API_KEY });
        console.log(JSON.stringify(report));
        if (report.result === 'HOLD') process.exitCode = 1;
    }
}
