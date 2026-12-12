import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

import {
  visualTheme,
  renderVisualTemplate,
  renderEditorialFramework,
  renderPublishedIntelligence
} from '../scripts/m44-visual-renderer.mjs';

function assertSafeSvg(svg: string) {
  assert.match(svg, /^<svg/);
  assert.match(svg, /<\/svg>\s*$/);
  assert.doesNotMatch(
    svg,
    /<script|<foreignObject|onload\s*=/i
  );
}

test('Governed graphical taxonomy remains operational', () => {
  const cases = [
    ['Fraud and cybersecurity', 'risk'],
    ['Payments licensing', 'regulation'],
    ['Stablecoins', 'currency'],
    ['B2B payments', 'commercial'],
    ['Cross-border payments', 'network']
  ];

  for (const [category, expected] of cases) {
    assert.equal(visualTheme(category), expected);
  }
});

test('ECharts renders without external font preparation', async () => {
  assertSafeSvg(await renderVisualTemplate('Stablecoins'));
  assertSafeSvg(await renderVisualTemplate('Cross-border payments'));
});

test('Editorial approval and entitlement safeguards remain enforced', async () => {
  await assert.rejects(
    renderEditorialFramework({
      status: 'DRAFT',
      accessClass: 'PUBLIC'
    }),
    /BLOG_PUBLIC_APPROVAL_REQUIRED/
  );

  await assert.rejects(
    renderEditorialFramework({
      status: 'APPROVED_PUBLIC_BLOG',
      accessClass: 'ENTITLED'
    }),
    /BLOG_PUBLIC_APPROVAL_REQUIRED/
  );

  await assert.rejects(
    renderEditorialFramework({
      status: 'APPROVED_PUBLIC_BLOG',
      accessClass: 'PUBLIC'
    }),
    /BLOG_VISUAL_FRAMEWORK_INVALID/
  );
});

test('Real approved Blogger artwork renders with complete headings', async () => {
  const manifest = JSON.parse(readFileSync(
    new URL(
      '../../../scripts/m44/blogger-approved-publications.json',
      import.meta.url
    ),
    'utf8'
  ));

  const records = manifest.filter((p: { status: string; accessClass: string; visualFramework?: { nodes: { heading: string; text: string }[] } }) =>
    p.status === 'APPROVED_PUBLIC_BLOG' &&
    p.accessClass === 'PUBLIC' &&
    p.visualFramework
  );

  assert.ok(records.length > 0);

  for (const publication of records) {
    const svg = await renderEditorialFramework(publication);

    assertSafeSvg(svg);

    for (const node of publication.visualFramework.nodes) {
      assert.ok(
        svg.includes(node.heading),
        'Missing heading: ' + node.heading
      );
    }

    assert.match(svg, /not measured performance/);
  }
});

test('Analytical rendering retains evidence gates', async () => {
  const record = {
    id: 'fixture-1',
    title: 'Liquidity implications',
    status: 'GPIR_CLASSIFIED',
    contentStatus: 'SOURCE_VERIFIED',
    category: 'Payments',
    summary: 'Higher funding costs could lead to increased liquidity management expenses for payment providers.',
    publicationDate: '2026-12-01',
    source: {
      name: 'Fixture authority',
      url: 'https://example.org/statement'
    }
  };

  assertSafeSvg(await renderPublishedIntelligence(record));

  await assert.rejects(
    renderPublishedIntelligence({
      ...record,
      contentStatus: 'APPROVED_METADATA'
    }),
    /PUBLIC_INTELLIGENCE_APPROVAL_REQUIRED/
  );

  await assert.rejects(
    renderPublishedIntelligence({
      ...record,
      summary: 'Share LinkedIn Facebook Twitter Copy Link. ' + record.summary
    }),
    /NO_ANALYTICAL_COMPOSITION/
  );
});