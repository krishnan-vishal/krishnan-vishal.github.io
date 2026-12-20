import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sandboxPreflight } from '../../scripts/m37/nowpayments-sandbox-preflight.mjs';

const responses = () => [{ currencies: ['usdcmatic'] }, { min_amount: 1 },
    { currency_from: 'usd', currency_to: 'usdcmatic', amount_from: 9.99, estimated_amount: 9.98 }];
const probe = async (data = responses(), key = 'test-only-placeholder') => {
    const calls = [];
    const result = await sandboxPreflight({ key, request: async (url, init) => {
        calls.push({ url, init });
        const value = data[calls.length - 1];
        if (value instanceof Error) throw value;
        return { ok: !value?.http, status: value?.http, json: async () => value };
    } });
    return { result, calls };
};
test('read-only fixed sandbox requests and sanitized above-minimum report', async () => {
    const { result, calls } = await probe();
    assert.equal(result.result, 'SANDBOX_QUOTE_ABOVE_MINIMUM');
    assert.equal(result.grantsAccess, false);
    assert.equal(result.actualPaymentCreated, false);
    assert.equal(result.fiatSettlementVerified, false);
    assert.equal(JSON.stringify(result).includes('test-only-placeholder'), false);
    assert.deepEqual(calls.map(c => c.url.pathname), ['/v1/currencies','/v1/min-amount','/v1/estimate']);
    for (const { url, init } of calls) {
        assert.equal(url.origin, 'https://api-sandbox.nowpayments.io');
        assert.equal(init.method, 'GET');
        assert.equal(init.redirect, 'error');
    }
    assert.equal(calls[1].url.search, '?currency_from=usdcmatic&currency_to=usdcmatic');
    assert.equal(calls[2].url.searchParams.get('amount'), '9.99');
});
test('missing key never contacts provider', async () => {
    const { result, calls } = await probe(responses(), '');
    assert.equal(result.reason, 'SANDBOX_KEY_REQUIRED');
    assert.equal(calls.length, 0);
});
test('asset not returned stops discovery', async () => {
    const { result, calls } = await probe([{ currencies: ['usdc'] }]);
    assert.equal(result.reason, 'SANDBOX_ASSET_NOT_LISTED');
    assert.equal(calls.length, 1);
});
test('minimum too high denies diagnostic', async () => {
    const data = responses(); data[1].min_amount = 20;
    assert.equal((await probe(data)).result.reason, 'BELOW_MINIMUM');
});
test('malformed or mismatched provider quote fails closed', async () => {
    for (const patch of [{ currency_to: 'usdc' }, { amount_from: 10 }, { estimated_amount: 'oops' }]) {
        const data = responses(); Object.assign(data[2], patch);
        assert.equal((await probe(data)).result.reason, 'ESTIMATE_UNVERIFIED');
    }
});
test('HTTP and network errors are sanitized and the probe stops', async () => {
    for (const [value, reason] of [[{ http: 401 }, 'CURRENCIES_HTTP_401'], [new Error('private-data'), 'CURRENCIES_NETWORK_OR_SCHEMA_ERROR']]) {
        const { result, calls } = await probe([value]);
        assert.equal(result.reason, reason);
        assert.equal(JSON.stringify(result).includes('private-data'), false);
        assert.equal(calls.length, 1);
    }
});
