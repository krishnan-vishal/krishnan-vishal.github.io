const MAX_BYTES = 2_000_000;
const MAX_PAGES = 20;
const MAX_TEXT = 100_000;
const TIMEOUT_MS = 8_000;

async function bounded(promise, deadline, code) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error(code);
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(code)), remaining); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readBytes(response, deadline) {
  const length = response.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) throw new Error('PDF_TOO_LARGE');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('PDF_BODY_MISSING');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await bounded(reader.read(), deadline, 'PDF_TIMEOUT');
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error('PDF_TOO_LARGE');
      chunks.push(value);
    }
  } finally {
    try {
      await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error('PDF_SIGNATURE_INVALID');
  return bytes;
}

// Discovery may establish a missing date from an unambiguous printed publication
// label; publication still independently repeats the original-date check.
function publicationDate(pages, indexPublishedAt, discoveryOnly=false, now=Date.now()) {
  const indexTime = Date.parse(indexPublishedAt || '');
  if (!Number.isFinite(indexTime) && (!discoveryOnly || indexPublishedAt)) return null;
  const expected = Number.isFinite(indexTime) ? new Date(indexTime).toISOString().slice(0, 10) : null;
  const label = /\b(?:published|publication date|date of publication|issued|date of issue)\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]+\s+\d{4}|[A-Za-z]+\s+\d{1,2},?\s+\d{4})\b/ig;
  const matches = [];
  for (const page of pages) {
    for (const match of page.text.matchAll(label)) {
      const parsed = Date.parse(`${match[1]} UTC`);
      if (!Number.isFinite(parsed)) continue;
      const date = new Date(parsed).toISOString().slice(0, 10);
      if (expected === date) return { date, page: page.page, excerpt: match[0] };
      if (!expected) {
        const raw=match[1],parts=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const verbal=raw.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/)||raw.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
        const claimedDay=parts?Number(parts[3]):verbal?Number(/^\d/.test(verbal[1])?verbal[1]:verbal[2]):NaN;
        if(claimedDay!==new Date(parsed).getUTCDate()||(parts&&raw!==date))continue;
        matches.push({date, page: page.page, excerpt: match[0], future:parsed>now});
      }
    }
  }
  // Do not infer date from a filename, download time, or report period.
  if (!discoveryOnly || expected || new Set(matches.map(m=>m.date)).size!==1 || matches.some(m=>m.future)) return null;
  const first=matches.find(m=>m.page<=2);
  return first ? {date:first.date,page:first.page,excerpt:first.excerpt} : null;
}

/** @param {Response} response
 * @param {{indexPublishedAt?: string|null, sourceUrl?: string, loadPdf?: () => Promise<any>, qualificationOnly?: boolean, discoveryOnly?: boolean, now?: number}} [options]
 */
async function extractPdfEvidence(response, { indexPublishedAt, sourceUrl, loadPdf, qualificationOnly = false, discoveryOnly = false, now = Date.now() } = {}) {
  const deadline = Date.now() + TIMEOUT_MS;
  const resolvedUrl = new URL(response.url);
  const originalUrl = new URL(sourceUrl || response.url);
  for (const url of [originalUrl, resolvedUrl]) {
    if (url.protocol !== 'https:' || url.username || url.password || url.port)
      throw new Error('PDF_ORIGIN_INVALID');
  }
  const host = url => url.hostname.toLowerCase().replace(/^www\./, '');
  if (host(originalUrl) !== host(resolvedUrl)) throw new Error('PDF_ORIGIN_INVALID');
  const bytes = await readBytes(response, deadline);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const api = await bounded(loadPdf ? loadPdf() : import('npm:unpdf@3.1.0'), deadline, 'PDF_TIMEOUT');
  const pdf = await bounded(api.getDocumentProxy(bytes, { maxImageSize: 1_000_000 }), deadline, 'PDF_TIMEOUT');
  try {
    if (!Number.isInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > MAX_PAGES)
      throw new Error('PDF_PAGE_LIMIT');
    const pages = [];
    let length = 0;
    for (let page = 1; page <= pdf.numPages; page++) {
      const documentPage = await bounded(pdf.getPage(page), deadline, 'PDF_TIMEOUT');
      const content = await bounded(documentPage.getTextContent(), deadline, 'PDF_TIMEOUT');
      const text = content.items.map(item => typeof item.str === 'string' ? item.str : '').join(' ')
        .replace(/\s+/g, ' ').trim();
      length += text.length;
      if (length > MAX_TEXT) throw new Error('PDF_TEXT_LIMIT');
      pages.push({ page, text });
    }
    if (!pages.some(page => page.text.length >= 60)) throw new Error('PDF_UNREADABLE');
    const date = publicationDate(pages, indexPublishedAt, discoveryOnly, now);
    if (!date && !qualificationOnly) throw new Error('PDF_DATE_UNCORROBORATED');
    return {
      originalUrl: originalUrl.href,
      retrievedUrl: resolvedUrl.href,
      sha256: hash,
      pages,
      date,
      pageEvidence: pages.map(({ page, text }) => ({ page, excerpt: text.slice(0, 2000) }))
    };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** Existing publication API always Returns corroborated dates.
 * @param {Response} response
 * @param {{indexPublishedAt?: string|null, sourceUrl?: string, loadPdf?: () => Promise<any>}} [options]
 */
export async function extractOfficialPdf(response, options = {}) {
  const evidence = await extractPdfEvidence(response, {...options, qualificationOnly:false, discoveryOnly:false});
  if (!evidence.date) throw new Error('PDF_DATE_UNCORROBORATED');
  return {...evidence, date:evidence.date};
}

// Same bounded parser, only for a GREEN source discovery with no index date.
// The normal publisher independently uses extractOfficialPdf with the staged date.
export async function extractDiscoveredPdf(response, options = {}) {
  const evidence = await extractPdfEvidence(response, {...options, qualificationOnly:false, discoveryOnly:true});
  if (!evidence.date) throw new Error('PDF_DATE_UNCORROBORATED');
  return {...evidence, date:evidence.date};
}

/** Only for non-publication source qualification dry runs.
 * @param {Response} response
 * @param {{indexPublishedAt?: string|null, sourceUrl?: string, loadPdf?: () => Promise<any>}} [options]
 */
export async function extractQualificationPdf(response, options = {}) {
  return extractPdfEvidence(response, {...options, qualificationOnly:true, discoveryOnly:false});
}

export function pdfEvidenceHtml(evidence, title) {
  const escape = value => String(value).replace(/[&<>"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
  })[character]);
  return `<html><head><title>${escape(title)}</title>` +
    `<link rel="canonical" href="${escape(evidence.retrievedUrl)}">` +
    (evidence.date ? `<meta property="article:published_time" content="${escape(evidence.date.date)}">` : '') + '</head>' +
    `<body><article>${evidence.pages.map(page =>
      `<section data-pdf-page="${page.page}">${escape(page.text)}</section>`).join(' ')}</article></body></html>`;
}
