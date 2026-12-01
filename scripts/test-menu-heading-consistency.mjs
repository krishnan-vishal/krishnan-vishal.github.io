#!/usr/bin/env node
// Homepage mega-menu integrity: fail a release when an iconless subheading
// silently loses its shared left-alignment contract.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html = read('index.html'), css = read('assets/css/header.css');
const expected = [
  'Global B2B Payments (SME &amp; Trade)',
  'Global B2C &amp; C2B Payments',
  'Bill Payments',
  'High-Risk Payments',
  'Regional Structure'
];
const menus = [...html.matchAll(/<div class="mega-menu [^"]*">/g)];
assert.ok(menus.length >= 3, 'homepage navigation is present');
const headers = [...html.matchAll(/<div class="mega-col-header(?: [^"]+)?">([\s\S]*?)<\/div>/g)];
assert.ok(headers.length >= 40, 'all existing homepage menu headers examined');
const iconless = headers.filter(x => !x[1].includes('mega-col-icon'));
assert.equal(iconless.length, expected.length, 'unexpected iconless heading: use the shared heading class');
for(const [_, inner] of iconless){
  const title = inner.match(/<strong>([^<]+)<\/strong>/)?.[1];
  assert.ok(expected.includes(title), 'unexpected iconless heading: '+title);
}
for(const title of expected){
  const tag = '<div class="mega-col-header gpir-money-markets-subheading"><span class="mega-col-heading"><strong>'+title+'</strong>';
  assert.ok(html.includes(tag),'unaligned heading: '+title);
}
assert.ok(css.includes('#main-nav .gpir-money-markets-menu .mega-col-header.gpir-money-markets-subheading'));
assert.match(css,/\.gpir-money-markets-subheading\s*\{[^}]*padding-inline-start:\s*44px/s);
assert.equal((html.match(/Global B2B Cross-Border Payments<\/strong>/g)||[]).length,1);
assert.ok(html.includes('href="/global-b2b-cross-border-money-movement-dashboard-10-07-2026/"'));
assert.ok(html.includes('href="/pages/chapters/bill-payments.html"'));
assert.ok(html.includes('href="/pages/chapters/gaming-payments.html"'));
assert.ok(html.includes('href="/pages/chapters/government-payments.html"'));
console.log('GPIR_MENU_HEADING_CONSISTENCY_VERIFIED');
