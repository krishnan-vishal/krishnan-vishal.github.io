import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [html, manifest, approval] = await Promise.all([
  readFile(new URL('../../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../../routes.json', import.meta.url), 'utf8').then(JSON.parse),
  readFile(new URL('../../assets/data/approved-dashboard-catalog.json', import.meta.url), 'utf8').then(JSON.parse)
]);
const approved = new Set(approval.identities);
const routes = manifest.routes.filter(item => approved.has(item.identity));
const nav = html.slice(html.indexOf('id="main-nav"'), html.indexOf('</nav>', html.indexOf('id="main-nav"')));

test('all 43 approved dashboards have exactly one homepage navigation link', () => {
  assert.equal(approval.recordCount, 43);
  assert.equal(approved.size, 43);
  assert.equal(routes.length, 43);
  for (const item of routes) {
    assert.ok(item.route && /^\/[a-z0-9-]+\/$/.test(item.route), item.identity);
    const match = nav.match(new RegExp('href="' + item.route.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&') + '"', 'g')) || [];
    assert.equal(match.length, 1, item.identity + ' ' + item.route);
  }
});

test('stablecoin publications are nested under the existing Stable Coin & CBDC heading', () => {
  const start = nav.indexOf('<strong>Stable Coin &amp; CBDC</strong>');
  const end = nav.indexOf('<div class="mega-col mega-col--headed">', start);
  assert.ok(start >= 0 && end > start);
  const group = nav.slice(start, end);
  const stablecoinRoutes = [
    '/vk-gpir-stbl-c2c-2026-001/',
    '/vk-gpir-stbl-nonc2c-2026-001/',
    '/vk-gpir-bloom-stbl-2026-001/',
    '/uae-p2p-remittances-overview-with-digital-asset-in-out-08-07-2026/',
    '/global-stable-coin-on-ram-off-ramp-dashboard-cy2025-vs-cy-2026-ytd-09-07-2026/',
    '/stable-coin-global-chain-09-07-2026/'
  ];
  for (const route of stablecoinRoutes) assert.ok(group.includes('href="' + route + '"'), route);
  assert.ok(group.includes('gpir-approved-domain-label'));
});

test('approved navigation uses reader labels, not opaque dashboard references', () => {
  for (const item of routes) {
    const anchor = nav.indexOf('href="' + item.route + '"');
    assert.ok(anchor >= 0, item.identity);
    const label = nav.slice(anchor).match(/<strong>([^<]+)<\/strong>/)?.[1] || '';
    assert.ok(label && !/^VK[-_]GPI(?:R)?[-_]/i.test(label), item.route);
  }
});
