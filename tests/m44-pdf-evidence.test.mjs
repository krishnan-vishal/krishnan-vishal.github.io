import assert from 'node:assert/strict';
import test from 'node:test';
import { extractOfficialPdf, pdfEvidenceHtml } from '../supabase/functions/_shared/gpir-pdf-evidence.mjs';
import { validateCandidateSource } from '../supabase/functions/_shared/gpir-intelligence-validation.mjs';

const publishedAt = '2026-12-14T00:00:00.000Z';
const sourceUrl = 'https://authority.example/notices/payment-circular.pdf';
const retrievedUrl = 'https://www.authority.example/notices/payment-circular.pdf';
const bytes = new TextEncoder().encode('%PDF-1.7\nfixture');

function response(data = bytes, url = sourceUrl) {
  const result = new Response(data, { headers: { 'content-type': 'application/pdf' } });
  Object.defineProperty(result, 'url', { value: url });
  return result;
}

function loader(pages) {
  return async () => ({
    async getDocumentProxy(documentBytes) {
      assert.equal(new TextDecoder().decode(documentBytes.slice(0, 5)), '%PDF-');
      return {
        numPages: pages.length,
        async getPage(page) {
          return { async getTextContent() {
            return { items: pages[page - 1].split(' ').map(str => ({ str })) };
          } };
        },
        loadingTask: { async destroy() {} }
      };
    }
  });
}

const pageText = 'The authority requires regulated payment providers to report cross-border settlement activity and complete transaction monitoring before activation.';

test('official PDF extraction retains the source URL, content hash, corroborated date and page evidence', async () => {
  const evidence = await extractOfficialPdf(response(bytes, retrievedUrl), {
    indexPublishedAt: publishedAt,
    sourceUrl,
    loadPdf: loader([pageText, `Published 14 December 2026 ${pageText}`])
  });
  const expectedHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
  assert.equal(evidence.originalUrl, sourceUrl);
  assert.equal(evidence.retrievedUrl, retrievedUrl);
  assert.equal(evidence.sha256, expectedHash);
  assert.deepEqual(evidence.date, { date: '2026-12-14', page: 2, excerpt: 'Published 14 December 2026' });
  assert.deepEqual(evidence.pageEvidence.map(page => page.page), [1, 2]);
  assert.match(pdfEvidenceHtml(evidence, 'Payment <notice>'), /Payment &lt;notice&gt;/);
  assert.match(pdfEvidenceHtml(evidence, 'Payment notice'), /data-pdf-page="2"/);
  assert.match(pdfEvidenceHtml(evidence, 'Payment notice'), /article:published_time/);
});

test('official PDF is deferred when its printed date is missing or disagrees with the source index', async () => {
  await assert.rejects(extractOfficialPdf(response(), {
    indexPublishedAt: publishedAt, loadPdf: loader([pageText])
  }), /PDF_DATE_UNCORROBORATED/);
  await assert.rejects(extractOfficialPdf(response(), {
    indexPublishedAt: publishedAt, loadPdf: loader([`Published 13 December 2026 ${pageText}`])
  }), /PDF_DATE_UNCORROBORATED/);
});

test('official PDF bounds page count and defers scanned or invalid-origin documents', async () => {
  await assert.rejects(extractOfficialPdf(response(), {
    indexPublishedAt: publishedAt, loadPdf: loader(Array(21).fill(pageText))
  }), /PDF_PAGE_LIMIT/);
  await assert.rejects(extractOfficialPdf(response(), {
    indexPublishedAt: publishedAt, loadPdf: loader([''])
  }), /PDF_UNREADABLE/);
  await assert.rejects(extractOfficialPdf(response(bytes, 'http://authority.example/file.pdf'), {
    indexPublishedAt: publishedAt, loadPdf: loader([pageText])
  }), /PDF_ORIGIN_INVALID/);
  await assert.rejects(extractOfficialPdf(response(), {
    indexPublishedAt: publishedAt,
    sourceUrl: 'https://authority.evil.example/file.pdf',
    loadPdf: loader([pageText])
  }), /PDF_ORIGIN_INVALID/);
  const oversized = new Uint8Array(2_000_001);
  oversized.set(new TextEncoder().encode('%PDF-1.7'));
  await assert.rejects(extractOfficialPdf(response(oversized), {
    indexPublishedAt: publishedAt, loadPdf: loader([pageText])
  }), /PDF_TOO_LARGE/);
});

test('PDF publication validation retains page provenance and still enforces the T1 threshold', async () => {
  const date = '2026-12-15T00:00:00.000Z';
  const currentPdfUrl = 'https://authority.example/notices/current.pdf';
  const body = [
    'Published 15 December 2026.',
    'The authority announced that regulated payment providers will extend cross-border settlement services to businesses and households across participating markets.',
    'Participating banks must complete settlement testing and fraud controls before the payment network allows transfers across the newly approved international corridors.',
    'The regulator published operational rules requiring each provider to reconcile merchant payouts and report payments activity throughout the phased implementation.',
    'The programme specifies independent audits and transaction monitoring requirements for all licensed institutions operating the new settlement infrastructure.'
  ].join(' ');
  const fetchImpl = async () => {
    const result = response(bytes, currentPdfUrl);
    return result;
  };
  const loadPdf = async () => ({
    getDocumentProxy: async () => ({
      numPages: 1,
      getPage: async () => ({ getTextContent: async () => ({
        items: body.split(' ').map(str => ({str}))
      }) }),
      loadingTask: { destroy: async () => {} }
    })
  });
  const source = {source_id:'CB-T1',source_name:'Payments Authority',official_url:'https://authority.example',
    source_status:'GREEN',trust_tier:'T1'};
  const candidate = {id:'pdf-candidate',source_id:source.source_id,canonical_url:currentPdfUrl,
    title:'Payment settlement framework',published_at:date,confidence_score:70};
  const accepted = await validateCandidateSource({candidate,source,fetchImpl,loadPdf,now:()=>Date.parse(date)});
  assert.equal(accepted.decision,'PUBLISHED');
  assert.equal(accepted.validationPayload.pdf_evidence.date_page,1);
  assert.equal(accepted.validationPayload.pdf_evidence.original_url,currentPdfUrl);
  const belowThreshold = await validateCandidateSource({
    candidate:{...candidate,confidence_score:69},source,fetchImpl,loadPdf,now:()=>Date.parse(date)
  });
  assert.equal(belowThreshold.decision,'REVIEW');
  assert.equal(belowThreshold.reasonCode,'AUTO_PUBLICATION_THRESHOLD_NOT_MET');
});
