import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    MAX_INDUSTRY_RECORDS,
    isSafeIndustrySourceUrl,
    selectIndustryRecords
} from '../assets/js/gpir-industry-card.mjs';

const source = { name: 'Official source', url: 'https://example.org/notice' };

function record(overrides = {}) {
    return {
        status: 'GPIR_CLASSIFIED',
        contentStatus: 'CONTENT_VERIFIED',
        category: 'Cross-Border Payments',
        subCategory: 'Remittances',
        title: 'Published payment development',
        summary: 'A source-attributed summary.',
        publishedDate: '2026-07-30',
        source,
        ...overrides
    };
}

test('selects only published, content-verified industry records with safe cited sources', () => {
    const input = [
        record(),
        record({ contentStatus: 'CONTENT_UNDER_REVIEW' }),
        record({ status: 'PENDING_HUMAN_REVIEW' }),
        record({ source: { name: 'Untrusted', url: 'http://example.org/notice' } }),
        record({ category: 'Unrelated', subCategory: 'Unrelated' })
    ];

    assert.deepEqual(selectIndustryRecords(input), [input[0]]);
});

test('orders by the original source date and caps output without mutating input', () => {
    const input = [
        record({ title: 'March record', publishedDate: '2026-03' }),
        record({ title: 'July record', publishedDate: '2026-07-30' }),
        record({ title: 'May record', publishedDate: '2026-05-01' })
    ];
    const snapshot = input.slice();

    assert.deepEqual(
        selectIndustryRecords(input, 2).map(item => item.title),
        ['July record', 'May record']
    );
    assert.deepEqual(input, snapshot);
    assert.equal(MAX_INDUSTRY_RECORDS, 8);
});

test('rejects unsafe URLs and invalid date shapes', () => {
    for (const url of [
        'http://example.org',
        'https://user:pass@example.org',
        'https://example.org:8443/path',
        'javascript:alert(1)'
    ]) assert.equal(isSafeIndustrySourceUrl(url), false);
    assert.equal(isSafeIndustrySourceUrl('https://example.org/source'), true);
    assert.equal(selectIndustryRecords([record({ publishedDate: '2026-13-01' })]).length, 0);
});

test('Industry Card provides the existing directory and glossary routes', async () => {
    const page = await readFile(new URL('../pages/intelligence/industry.html', import.meta.url), 'utf8');
    assert.match(page, /trusted-source-network\.html\?view=industry/);
    assert.match(page, /global-payments-landscape\.html/);
    assert.match(page, /bis\.org\/committees\/cpmi\/glossary\.htm/);
});
