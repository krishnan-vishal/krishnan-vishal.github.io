// Bounded, inert extraction. No Office application, external resources or executable content.
const MAX_BYTES = 2_000_000, MAX_EXPANDED = 4_000_000, MAX_TEXT = 100_000;
const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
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
function assertInertXml(xml) {
  if (/<!|<\?[^x]|\b(?:TargetMode\s*=\s*["']External)/i.test(xml)) fail('XML_UNSAFE');
}
function xmlText(xml, prefix) {
  assertInertXml(xml);
  // Only literal text runs from the selected main document/slide, never relationships.
  const nodes = [...xml.matchAll(new RegExp('<' + (prefix ? prefix + ':' : '') + 't(?:\\s[^>]*?)?>([^<]*)</' + (prefix ? prefix + ':' : '') + 't>', 'g'))];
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
  let sharedStrings = null;
  const sheets = [];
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
    const wanted = format === 'docx' ? name === 'word/document.xml' : format === 'pptx'
      ? /^ppt\/slides\/slide[1-9]\d*\.xml$/.test(name)
      : name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet[1-9]\d*\.xml$/.test(name);
    if (!wanted) continue;
    if (parts.length + sheets.length >= 20 || local + 30 > start || u32(local) !== 0x04034b50 ||
        u16(local + 6) !== flags || u16(local + 8) !== method) fail('ZIP_INVALID');
    const localNameLength = u16(local + 26);
    const data = local + 30 + localNameLength + u16(local + 28);
    if (data + packed > start || decode(bytes.subarray(local + 30, local + 30 + localNameLength)) !== name) fail('ZIP_INVALID');
    const compressed = bytes.slice(data, data + packed);
    const raw = method === 0 ? compressed : await readBounded(
      new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw')), size, deadline);
    if (raw.length !== size) fail('ZIP_INVALID');
    const xml = decode(raw);
    if (format === 'xlsx') {
      assertInertXml(xml);
      if (name === 'xl/sharedStrings.xml') {
        sharedStrings = [...xml.matchAll(/<si(?:\s[^>]*?)?>([\s\S]*?)<\/si>/g)].map(m => xmlText(m[1], ''));
      } else sheets.push({ locator: name, xml });
    } else parts.push({ locator: name, text: xmlText(xml, format === 'docx' ? 'w' : 'a') });
  }
  // Only actually referenced literal cell strings. No formula evaluation, numeric
  // interpretation, external links, inferred tables or unused shared-string date.
  let cellTextLength = 0;
  for (const sheet of sheets) {
    const rows = [];
    for (const row of sheet.xml.matchAll(/<row(?:\s[^>]*?)?>([\s\S]*?)<\/row>/g)) {
      const values = [];
      const add = value => {
        cellTextLength += value.length + 1;
        if (cellTextLength > MAX_TEXT || Date.now() > deadline) fail('TEXT_LIMIT');
        if (value) values.push(value);
      };
      for (const cell of row[1].matchAll(/<c(?:\s([^>]*?))?(?<!\/)>([\s\S]*?)<\/c>/g)) {
        if (/<f(?:\s|\/|>)/.test(cell[2])) continue;
        const kind = cell[1]?.match(/(?:^|\s)t=["']([^"']+)["']/)?.[1];
        if (kind === 'inlineStr') add(xmlText(cell[2], ''));
        if (kind === 's') {
          const index = cell[2].match(/<v>(\d+)<\/v>/)?.[1];
          if (index === undefined || !sharedStrings || !Number.isSafeInteger(Number(index)) ||
              Number(index) >= sharedStrings.length) fail('XLSX_REFERENCE_INVALID');
          add(sharedStrings[Number(index)]);
        }
      }
      if (values.length) rows.push(values.join(' '));
    }
    if (rows.length) parts.push({ locator: sheet.locator, text: rows.join('.\n') });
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
  if (['docx','pptx','xlsx'].includes(format)) parts = await officeParts(bytes, format, deadline);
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

// Discovery hints only. A linked document must independently corroborate its
// publication date and pass the existing production source/publication gates.
const ATTACHMENT_PATH = /\.(?:pdf|docx|pptx|xlsx|txt|vtt|srt)$/i;
const DEFERRED_MEDIA_PATH = /\.(?:jpe?g|png|webp|mp4|m4a|mp3|wav|webm|mkv|ogg)$/i;
export function isDeferredMediaUrl(value) {
  try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password && !u.port && DEFERRED_MEDIA_PATH.test(u.pathname); } catch { return false; }
}
function attachmentUrl(raw, base, approveUrl, mediaOnly = false) {
  try {
    const u = new URL(raw.replace(/&amp;/gi, '&'), base);
    u.hash = '';
    if (u.protocol !== 'https:' || u.username || u.password || u.port ||
        u.hostname.replace(/^www\./,'') !== new URL(base).hostname.replace(/^www\./,'') ||
        !(mediaOnly ? DEFERRED_MEDIA_PATH : ATTACHMENT_PATH).test(u.pathname) || !approveUrl(u.href)) return null;
    return u.href;
  } catch { return null; }
}
const attribute = (tag, name) => tag.match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*["\']([^"\']+)["\']', 'i'))?.[1];
export function discoverOfficialAttachments(html, parent, approveUrl, limit=1, mediaOnly=false) {
  if (!parent?.indexPublishedAt || !Number.isFinite(Date.parse(parent.indexPublishedAt)) ||
      !approveUrl(parent.url) || typeof html !== 'string' || html.length > 2_000_000) return [];
  if (limit <= 0) return [];
  const seen = new Set([parent.url]), results = [];
  // Do not interpret scripts, style, comments or inactive templates as anchors.
  const inert = html.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  for (const match of inert.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>|<track\b([^>]*)>|<(?:audio|video|source)\b([^>]*)>/gi)) {
    if (match[4] && !mediaOnly) continue;
    const raw = match[4] ? attribute(match[4], 'src') : match[3] ? attribute(match[3], 'src') : attribute(match[1], 'href');
    if (!raw) continue;
    if (match[3] && !['captions','subtitles'].includes(attribute(match[3],'kind')?.toLowerCase())) continue;
    const url = attachmentUrl(raw, parent.url, approveUrl, mediaOnly);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const label = (match[2] || '').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
    results.push({title: label.length >= 12 ? label.slice(0,180) : parent.title + ' — source attachment',
      url, indexPublishedAt: parent.indexPublishedAt, discovery:{method:'OFFICIAL_ATTACHMENT',parent_url:parent.url}});
    if (results.length >= Math.min(2,limit)) break;
  }
  return results;
}
// Only associate an enclosure with an already parsed, dated official entry.
// This leaves existing feed parsing, qualification order and discovery budgets intact.
export function discoverFeedAttachments(xml, base, datedItems, approveUrl, limit=10, mediaOnly=false) {
  if (typeof xml !== 'string' || xml.length > 2_000_000 || !/<(?:rss|feed)\b/i.test(xml)) return [];
  if (limit <= 0) return [];
  const parents = new Map(datedItems.filter(i=>i.indexPublishedAt && approveUrl(i.url)).map(i=>[i.url,i]));
  const seen = new Set(datedItems.map(i=>i.url)), results = [];
  for (const [entry] of xml.matchAll(/<(item|entry)\b[^>]*>[\s\S]*?<\/\1\s*>/gi)) {
    const rss = entry.match(/<link\b[^>]*(?<!\/)>([\s\S]*?)<\/link\s*>/i)?.[1]?.trim();
    const alt = [...entry.matchAll(/<link\b[^>]*>/gi)].find(([tag])=>attribute(tag,'rel')?.toLowerCase()==='alternate');
    const href = rss || (alt && attribute(alt[0],'href'));
    if (!href) continue;
    let parentUrl;
    try { const u=new URL(href.replace(/&amp;/gi,'&'),base);u.hash='';parentUrl=u.href; } catch { continue; }
    const parent = parents.get(parentUrl);
    if (!parent) continue;
    for(const [tag] of entry.matchAll(/<(?:enclosure|link)\b[^>]*>/gi)) {
      if (/^<link\b/i.test(tag) && attribute(tag,'rel')?.toLowerCase()!=='enclosure') continue;
      const raw = attribute(tag,'url') || attribute(tag,'href');
      if (!raw) continue;
      const url=attachmentUrl(raw,parentUrl,approveUrl,mediaOnly);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      results.push({title:parent.title+' — source attachment',url,indexPublishedAt:parent.indexPublishedAt,
        discovery:{method:'OFFICIAL_FEED_ENCLOSURE',parent_url:parentUrl}});
      if(results.length>=Math.min(10,limit)) return results;
    }
  }
  return results;
}
