import assert from 'node:assert/strict';
import test from 'node:test';
import { hasSubstantiveExecutiveSummary, showReaderProvenance, isImportOnlyEditorialBody }
  from '../../assets/js/gpir-protected-publication.mjs';

const dashboard = { role: 'PRIMARY_PUBLICATION_DASHBOARD', src: 'blob:https://fintechoisis.com/test' };
test('generic research import metadata does not create empty executive/provenance panels', () => {
  const publication = {
    summary: 'Approved GPIR research dashboard covering C2C.',
    primaryDashboard: dashboard,
    provenance: { validationSummary: 'PASS: SHA-256 verified', legacySourceUrl: '/legacy/' }
  };
  assert.equal(hasSubstantiveExecutiveSummary(publication), false);
  assert.equal(showReaderProvenance(publication), false);
});
test('real executive intelligence remains visible and governed records remain untouched', () => {
  const publication = {
    summary: 'Payment settlement architecture spans multiple networks and rails.',
    primaryDashboard: dashboard,
    provenance: { validationSummary: 'PASS: SHA-256 verified' }
  };
  assert.equal(hasSubstantiveExecutiveSummary(publication), true);
  assert.equal(showReaderProvenance(publication), false);
  assert.equal(publication.provenance.validationSummary, 'PASS: SHA-256 verified');
});
test('legacy research without dashboard retains useful provenance and substantive summary', () => {
  const publication = {
    summary: 'A research chapter on trade settlement infrastructure.',
    provenance: { legacySourceUrl: 'https://example.org/source' }
  };
  assert.equal(hasSubstantiveExecutiveSummary(publication), true);
  assert.equal(showReaderProvenance(publication), true);
});

test('generic B2B/C2C summaries are recognized even with extra whitespace or a trailing period', () => {
  for (const category of ['B2B', 'C2C', 'B2C', 'C2B']) {
    assert.equal(hasSubstantiveExecutiveSummary({
      summary: 'Approved GPIR research dashboard covering  ' + category + '.',
      primaryDashboard: dashboard
    }), false);
  }
});
test('progressive authorized rendering does not reveal placeholder text or audit receipts before media arrives', () => {
  const publication = {
    summary: 'Approved GPIR research dashboard covering C2C.',
    hasProtectedDashboard: true,
    primaryDashboard: null,
    provenance: { validationSummary: 'SHA-256 internal release evidence' }
  };
  assert.equal(hasSubstantiveExecutiveSummary(publication), false);
  assert.equal(showReaderProvenance(publication), false);
});

test('suppress import-only editorial metadata while retaining real research prose', () => {
  const paragraph = value => ({ nodeType: 'paragraph', content: [{ nodeType: 'text', value }] });
  const source = { primaryDashboard: dashboard, body: { nodeType: 'document', content: [
    paragraph('Repository reference: VK-GPI-GLB-BNK-2026-001_example.png'),
    paragraph('Approved placement: Money Movement Ecosystem / Global Correspondent Banking')
  ] } };
  assert.equal(isImportOnlyEditorialBody(source), true);
  source.body.content.push(paragraph('An evidence-backed explanation of interbank settlement.'));
  assert.equal(isImportOnlyEditorialBody(source), false);
});
