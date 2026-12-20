// Bounded, inert extraction. No Office application, external resources or executable content.
const MAX_BYTES = 2_000_000, MAX_EXPANDED = 4_000_000, MAX_TEXT = 100_000;
const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain', vtt: 'text/vtt', srt: 'application/x-subrip'
};
const fail = code => { throw new Error('DOCUMENT_' + code); };
const decode = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
export function documentFormat(contentType, url) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  const ext = new URL(url).pathname.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (ext && MIME[ext] === type) return ext;
  return null;
}
async function readBounded(stream, max, deadline) {
  if (!stream) fail('BODY_MISSING');
  const reader = stream.getReader(), chunks = [];
  let total = 0;
  try {
    while (true) {
      let timer;
      const remaining = deadline - Date.now();
      if (remaining <= 0) fail('TIMEOUT');
      let result;
      try {
        result = await Promise.race([reader.read(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('DOCUMENT_TIMEOUT')), remaining);
        })]);
      } finally { clearTimeout(timer); }
      if (result.done) break;
      total += result.value.byteLength;
      if (total > max) fail('SIZE_LIMIT');
      chunks.push(result.value);
    }
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}
function xmlText(xml, prefix) {
  if (/<!|<\?[^x]|\b(?:TargetMode\s*=\s*["']External)/i.test(xml)) fail('XML_UNSAFE');
  // Only literal text runs from the selected main document/slide, never relationships.
  const nodes = [...xml.matchAll(new RegExp('<' + prefix + ':t(?:\\s[^>]*?)?>([^<]*)</' + prefix + ':t>', 'g'))];
  return nodes.map(m => m[1].replace(/&(amp|lt|gt|quot|apos);/g, (_, key) =>
    ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[key])).join(' ');
}
async function officeParts(bytes, format, deadline) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = p => view.getUint16(p, true), u32 = p => view.getUint32(p, true);
  // Standard single-disk ZIP only; locate the exact end-of-central-directory record.
  let end = bytes.length - 22;
  for (; end >= Math.max(0, bytes.length - 65557); end--) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
  }
  if (end < 0 || end < bytes.length - 65557 || u32(end) !== 0x06054b50 ||
      u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10)) fail('ZIP_INVALID');
  const count = u16(end + 10), start = u32(end + 16);
  if (!count || count > 256 || start + u32(end + 12) !== end) fail('ZIP_LIMIT');
  let pos = start, expanded = 0;
  const names = new Set(), parts = [];
  for (let n = 0; n < count; n++) {
    if (Date.now() > deadline || pos + 46 > end || u32(pos) !== 0x02014b50) fail('ZIP_INVALID');
    const flags = u16(pos + 8), method = u16(pos + 10), packed = u32(pos + 20), size = u32(pos + 24);
    const nl = u16(pos + 28), xl = u16(pos + 30), cl = u16(pos + 32), local = u32(pos + 42);
    if (pos + 46 + nl + xl + cl > end || flags & 1 || ![0, 8].includes(method) ||
        u16(pos + 34) || (expanded += size) > MAX_EXPANDED) fail('ZIP_LIMIT');
    const name = decode(bytes.subarray(pos + 46, pos + 46 + nl));
    if (!name || names.has(name) || /(^\/|\\|(?:^|\/)\.\.(?:\/|$)|vbaProject|embeddings\/)/i.test(name)) fail('ZIP_UNSAFE');
    names.add(name);
    pos += 46 + nl + xl + cl;
    const wanted = format === 'docx' ? name === 'word/document.xml' : /^ppt\/slides\/slide[1-9]\d*\.xml$/.test(name);
    if (!wanted) continue;
    if (parts.length >= 20 || local + 30 > start || u32(local) !== 0x04034b50 ||
        u16(local + 6) !== flags || u16(local + 8) !== method) fail('ZIP_INVALID');
    const localNameLength = u16(local + 26);
    const data = local + 30 + localNameLength + u16(local + 28);
    if (data + packed > start || decode(bytes.subarray(local + 30, local + 30 + localNameLength)) !== name) fail('ZIP_INVALID');
    const compressed = bytes.slice(data, data + packed);
    const raw = method === 0 ? compressed : await readBounded(
      new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw')), size, deadline);
    if (raw.length !== size) fail('ZIP_INVALID');
    parts.push({ locator: name, text: xmlText(decode(raw), format === 'docx' ? 'w' : 'a') });
  }
  if (pos !== end || !names.has('[Content_Types].xml') || !parts.length) fail('ZIP_INVALID');
  return parts.sort((a, b) => a.locator.localeCompare(b.locator, 'en', { numeric: true }));
}
export async function extractOfficialDocument(response, { sourceUrl, indexPublishedAt } = {}) {
  const a = new URL(sourceUrl), b = new URL(response.url || sourceUrl);
  if ([a,b].some(u => u.protocol !== 'https:' || u.username || u.password || u.port) ||
      a.hostname.replace(/^www\./,'') !== b.hostname.replace(/^www\./,'') ||
      a.pathname !== b.pathname || a.search !== b.search) fail('ORIGIN_INVALID');
  const format = documentFormat(response.headers.get('content-type'), b.href);
  if (!format) fail('TYPE_UNSUPPORTED');
  const length = response.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) fail('SIZE_LIMIT');
  const deadline = Date.now() + 8000;
  const bytes = await readBounded(response.body, MAX_BYTES, deadline);
  let parts;
  if (format === 'docx' || format === 'pptx') parts = await officeParts(bytes, format, deadline);
  else {
    const content = decode(bytes);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(content) || /<\s*(?:html|script|!doctype)/i.test(content)) fail('TEXT_INVALID');
    if (format === 'vtt' && !/^\uFEFF?WEBVTT(?:\s|$)/.test(content)) fail('TEXT_INVALID');
    if (format === 'srt' && !/\d{2}:\d{2}:\d{2},\d{3} --> /.test(content)) fail('TEXT_INVALID');
    parts = [{ locator: 'text', text: content }];
  }
  if (parts.reduce((n,p) => n + p.text.length, 0) > MAX_TEXT || !parts.some(p => p.text.trim())) fail('TEXT_LIMIT');
  const time = Date.parse(indexPublishedAt || '');
  if (!Number.isFinite(time)) fail('DATE_UNCORROBORATED');
  const date = new Date(time).toISOString().slice(0,10);
  const label = /\b(?:published|publication date|date of publication|issued|date of issue)\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]+\s+\d{4}|[A-Za-z]+\s+\d{1,2},?\s+\d{4})\b/ig;
  let locator, excerpt;
  for (const part of parts) {
    for (const match of part.text.matchAll(label)) {
      const parsed = Date.parse(match[1] + ' UTC');
      if (Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0,10) === date) {
        locator = part.locator; excerpt = match[0]; break;
      }
    }
    if (locator) break;
  }
  if (!locator) fail('DATE_UNCORROBORATED');
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2,'0')).join('');
  return { format: format.toUpperCase(), parts, audit: { format: format.toUpperCase(), original_url: a.href,
    retrieved_url: b.href, sha256, publication_date: date, date_locator: locator, date_excerpt: excerpt } };
}
export function documentEvidenceHtml(evidence, title) {
  const escape = value => String(value).replace(/[&<>"]/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[x]);
  return '<html><head><title>' + escape(title) + '</title><link rel="canonical" href="' +
    escape(evidence.audit.retrieved_url) + '"><meta property="article:published_time" content="' +
    evidence.audit.publication_date + '"></head><body><article>' +
    evidence.parts.map(p => '<section>' + escape(p.text) + '</section>').join(' ') + '</article></body></html>';
}
