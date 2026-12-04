'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readerDescription, isInternalAuditProvenance, renderPublicationPage } = require('../../scripts/m35/contentful-publication-renderer.js');
const { adaptPublication } = require('../../scripts/m35/contentful-publication-adapter');
test('regional public description normalizes only typographic entities, not unsafe HTML', () => {
  assert.equal(readerDescription('The other markets &amp;mdash; coming soon &ndash; research'), 'The other markets — coming soon – research');
  assert.equal(readerDescription('<script>alert(1)</script>'), '<script>alert(1)</script>');
});
test('legacy ingestion diagnostics are not reader provenance', () => {
  assert.equal(isInternalAuditProvenance('Source: pages/regions/middle-east.html; SHA-256: abc; Validation: WARN; Warnings: IDENTITY_DERIVED'), true);
  assert.equal(isInternalAuditProvenance('Official central bank report — 2026'), false);
});
test('static renderer hides internal audit trail while retaining Supabase protected gate', () => {
  const publication = {
    identity:'VK-GPIR-P-000000000031-5',
    supabaseRecordId:'00000000-0000-4000-8000-000000000031',
    route:'/middle-east-test/',
    canonicalUrl:'https://fintechoisis.com/middle-east-test/',
    title:'Middle East regional directory',
    summary:'Markets &mdash; coming soon',
    publicDescription:'The other ten markets &amp;mdash; coming soon.',
    publicationType:'Regional Directory',
    accessClass:'ENTITLED',
    direction:'regional',
    topicContext:[],
    researchModules:[],
    provenance:{validationSummary:'Source: pages/regions/middle-east.html; SHA-256: 123; Validation: WARN; Warnings: IDENTITY_DERIVED',legacySourceUrl:'https://example.org/legacy'},
    internal:{asset:{state:'UNRESOLVED'}},
    auth:{authority:'supabase'}
  };
  const html=renderPublicationPage(publication);
  assert.match(html,/The other ten markets — coming soon/);
  assert.doesNotMatch(html, /Source: pages\/regions\/middle-east.html|SHA-256: 123|Legacy source reference/);
  assert.match(html,/data-gpir-entitlement="gpir-publication"/);
  assert.match(html,/gpir-protected-content/);
  assert.doesNotMatch(html,/Executive intelligence<\/h2>/);
});
test('browser helper preserves HTML safety and identifies only legacy audit metadata', async () => {
  const {readerText, internalAuditSummary} = await import('../../assets/js/gpir-protected-publication.mjs');
  assert.equal(readerText('UAE &amp;mdash; Qatar'), 'UAE — Qatar');
  assert.equal(internalAuditSummary('SHA-256: abc'), true);
  assert.equal(internalAuditSummary('Bank of Japan payment statistics'), false);
});
