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

test('stablecoin editions follow their original approved matrix paths', () => {
  const ecosystemStart = nav.indexOf('<strong>Stable Coin &amp; CBDC</strong>');
  const ecosystemEnd = nav.indexOf('<div class="mega-col mega-col--headed">', ecosystemStart);
  const ecosystem = nav.slice(ecosystemStart, ecosystemEnd);
  for (const route of ['/vk-gpir-stbl-c2c-2026-001/', '/vk-gpir-stbl-nonc2c-2026-001/'])
    assert.ok(ecosystem.includes('href="' + route + '"'), route);
  const expected = [
    ['/vk-gpir-bloom-stbl-2026-001/', 'Digital Finance', 'Money Movement Ecosystem', 'Stable Coin &amp; CBDC'],
    ['/uae-p2p-remittances-overview-with-digital-asset-in-out-08-07-2026/', 'Payment &amp; acceptance', 'Money Movement Markets', 'Stable Coin adoption'],
    ['/global-stable-coin-on-ram-off-ramp-dashboard-cy2025-vs-cy-2026-ytd-09-07-2026/', 'Digital Currency', 'Money Movements – Markets', 'Global Stable Coins'],
    ['/stable-coin-global-chain-09-07-2026/', 'Payment &amp; acceptance', 'Payments Intelligence Library', 'Stable Coin adoption']
  ];
  for (const [route, heading, menu, domain] of expected) {
    const head = '<strong>' + heading + '</strong><small>' + menu + '</small>';
    const header = nav.indexOf(head);
    assert.ok(header >= 0, route + ' heading');
    const nextHeader = nav.indexOf('<div class="mega-col-header', header + head.length);
    const group = nav.slice(header, nextHeader < 0 ? undefined : nextHeader);
    assert.ok(group.includes('gpir-approved-domain-label">' + domain), route + ' domain');
    assert.ok(group.includes('href="' + route + '"'), route + ' path');
  }
});

test('approved navigation uses reader labels, not opaque dashboard references', () => {
  for (const item of routes) {
    const anchor = nav.indexOf('href="' + item.route + '"');
    assert.ok(anchor >= 0, item.identity);
    const label = nav.slice(anchor).match(/<strong>([^<]+)<\/strong>/)?.[1] || '';
    assert.ok(label && !/^VK[-_]GPI(?:R)?[-_]/i.test(label), item.route);
  }
});

test('country-first regional navigation groups published C2C editions by country and direction', () => {
  const regionCountries = {
    APAC: ['Australia', 'Cambodia', 'China', 'Hong Kong', 'India', 'Indonesia',
      'Japan', 'Macao', 'Mongolia', 'North Korea', 'Philippines', 'South Korea',
      'Taiwan', 'Thailand', 'Timor-Leste'],
    'Middle East': ['Lebanon', 'Qatar', 'Saudi Arabia', 'United Arab Emirates']
  };
  for (const [region, countries] of Object.entries(regionCountries)) {
    const regionHeader = '<strong>' + region + '</strong><small>Money Movement Markets</small>';
    const start = nav.indexOf(regionHeader);
    const end = nav.indexOf('<div class="mega-col-header', start + regionHeader.length);
    assert.ok(start >= 0 && end > start, region);
    const regionHtml = nav.slice(start, end);
    const positions = countries.map(country =>
      regionHtml.indexOf('data-gpir-country="' + country + '"'));
    assert.ok(positions.every(p => p >= 0), region + ' missing a country');
    assert.deepEqual(positions, [...positions].sort((a, b) => a - b), region + ' country order');
    for (let i = 0; i < countries.length; i++) {
      const section = regionHtml.slice(positions[i], positions[i + 1] ?? regionHtml.length);
      assert.match(section, /gpir-approved-direction-label">Inwards -C2C</, countries[i]);
      assert.match(section, /class="gpir-approved-editions"><li><a href="/, countries[i]);
    }
  }
  const apacStart = nav.indexOf('<strong>APAC</strong><small>Money Movement Markets</small>');
  const thailand = nav.indexOf('data-gpir-country="Thailand"', apacStart);
  const timor = nav.indexOf('data-gpir-country="Timor-Leste"', thailand);
  assert.ok(thailand > apacStart && timor > thailand);
  assert.ok(nav.slice(thailand, timor).includes('href="/thailand-cross-border-money-movement-ver1-10-07-2026/"'));
  const middleEast = nav.indexOf('<strong>Middle East</strong><small>Money Movement Markets</small>');
  const uae = nav.indexOf('data-gpir-country="United Arab Emirates"', middleEast);
  const uaeSegment = nav.slice(uae, nav.indexOf('<div class="mega-col-header', uae));
  assert.ok(uaeSegment.includes('gpir-approved-direction-label">Inwards -C2C'));
  assert.ok(uaeSegment.includes('gpir-approved-direction-label">Outwards -C2C'));
  assert.ok(uaeSegment.includes('/vk-gpi-mea-uae-2026-002/'));
  assert.ok(uaeSegment.includes('/uae-p2p-outwards-flows-and-the-fy24-25-trend-captured-08-07-2026/'));
});

test('regional overview records remain regional, with no invented B2B links', () => {
  assert.ok(nav.includes('gpir-approved-region-overview'));
  assert.ok(nav.includes('href="/vk-gpir-intl-apac-c2c-2026-001/"'));
  assert.ok(nav.includes('href="/vk-gpi-glb-2026-001-v1/"'));
  assert.equal((nav.match(/gpir-approved-direction-label">(?:B2B|C2B)/g) || []).length, 0);
});

test('each published country group is a native nested disclosure under its region', () => {
  const regionalCountrySections = [...nav.matchAll(/<li class="gpir-approved-domain gpir-approved-country" data-gpir-country="([^"]+)"><details class="gpir-country-disclosure"><summary class="gpir-approved-domain-label">([^<]+)<\/summary>([\s\S]*?)<\/details><\/li>/g)];
  assert.equal(regionalCountrySections.length, 19);
  for (const [, country, label, content] of regionalCountrySections) {
    assert.equal(country, label);
    assert.ok(content.includes('class="gpir-approved-country-direction"'));
    assert.ok(content.includes('gpir-approved-direction-label'));
    assert.ok(content.includes('class="gpir-approved-editions"'));
    assert.ok(content.includes('href="/'));
  }
  assert.equal((nav.match(/<details class="gpir-country-disclosure">/g) || []).length, 19);
  assert.equal((nav.match(/<\/details>/g) || []).length, 19);
});

test('all approved publications remain under their matrix header and subheader, not loose menu columns', () => {
  const normalize = value => String(value || '').replace(/&amp;/g, '&').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const topMenu = [...nav.matchAll(/<li class="nav-item-mega"><a[^>]*class="nav-mega-trigger"[^>]*><span>([^<]+)/g)]
    .map(match => ({ index: match.index, label: match[1] }));
  const subheaders = [...nav.matchAll(/<div class="mega-col-header[^"]*">[\s\S]*?<span class="mega-col-heading"><strong>([^<]+)<\/strong>/g)]
    .map(match => ({ index: match.index, label: match[1] }));
  const topAliases = new Map([
    ['moneymovementmarkets', 'Money Movement Markets'],
    ['moneymovementecosystem', 'Money Movement Ecosystem'],
    ['paymenstintelligencelibrary', 'Payments Intelligence Library'],
    ['paymentsintelligencelibrary', 'Payments Intelligence Library'],
    ['globalriskregulationrisklicensing', 'Regulation, Risk & Licensing'],
    ['strategicintelligence', 'Payments Intelligence Library']
  ]);
  const subAliases = new Map([
    ['paymnetflows', 'Payment Flows'],
    ['globalcorrospentbanking', 'Global Correspondent Banking']
  ]);
  for (const item of routes) {
    const location = nav.indexOf('href="' + item.route + '"');
    const group = topMenu.filter(x => x.index < location).at(-1);
    const sub = subheaders.filter(x => x.index < location).at(-1);
    const path = item.categoryPath;
    const approvedTop = topAliases.get(normalize(path[0])) || path[0];
    const approvedSub = normalize(path[0]) === 'strategicintelligence'
      ? 'Strategic Intelligence' : subAliases.get(normalize(path[1])) || path[1];
    assert.equal(normalize(group?.label), normalize(approvedTop), item.route + ' header');
    assert.equal(normalize(sub?.label), normalize(approvedSub), item.route + ' subheader');
  }
});

test('every approved matrix subheader-2 remains the actual enclosing domain or direction', () => {
  const normalize = value => String(value || '').replace(/&amp;/g, '&').toLowerCase().replace(/[^a-z0-9]+/g, '');
  for (const item of routes) {
    const path = item.categoryPath;
    if (!path?.[2]) continue;
    const location = nav.indexOf('href="' + item.route + '"');
    const preceding = [...nav.slice(0, location).matchAll(/(?:gpir-approved-domain-label|gpir-approved-direction-label)">([^<]+)</g)];
    const actual = preceding.at(-1)?.[1];
    const expected = normalize(path[0]) === 'strategicintelligence'
      ? path.slice(1).join(' / ') : path[2];
    assert.equal(normalize(actual), normalize(expected), item.route + ' matrix subheader-2');
  }
});

test('all 43 approved dashboard links are physically contained within their approved subheader section', () => {
  const normal = value => String(value || '').replace(/&amp;/g, '&').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const alias = new Map([
    ['paymnetflows', 'Payment Flows'],
    ['globalcorrospentbanking', 'Global Correspondent Banking']
  ]);
  const sections = [...nav.matchAll(/<section class="gpir-approved-taxonomy-section" aria-label="([^"]+)">([\s\S]*?)<\/section>/g)];
  assert.equal(sections.length, 18, '18 approved subheader containers');
  const seen = new Set();
  for (const [, sectionTitle, contents] of sections) {
    assert.match(contents, /^<div class="mega-col-header/);
    assert.match(contents, /<ul class="mega-col-desc-list/);
    for (const entry of routes) {
      if (!contents.includes('href="' + entry.route + '"')) continue;
      assert.equal(seen.has(entry.route), false, 'duplicate structural placement: ' + entry.route);
      seen.add(entry.route);
      const expected = normal(entry.categoryPath?.[0]) === 'strategicintelligence'
        ? 'Strategic Intelligence' : alias.get(normal(entry.categoryPath?.[1])) || entry.categoryPath?.[1];
      assert.equal(normal(sectionTitle), normal(expected), 'wrong subheader container: ' + entry.route);
      const path = entry.categoryPath || [];
      if (path[2]) {
        const preceding = contents.slice(0, contents.indexOf('href="' + entry.route + '"'));
        const labels = [...preceding.matchAll(/(?:gpir-approved-domain-label|gpir-approved-direction-label)">([^<]+)</g)];
        assert.equal(normal(labels.at(-1)?.[1]),
          normal(normal(path[0]) === 'strategicintelligence' ? path.slice(1).join(' / ') : path[2]),
          'wrong third-level classification: ' + entry.route);
      }
    }
  }
  assert.equal(seen.size, 43, 'all 43 approved routes enclosed in matrix sections');
});
