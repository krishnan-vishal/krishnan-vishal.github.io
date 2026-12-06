import { canonicalUrl, cleanText, sourcePublicationDate } from './gpir-intelligence-validation.mjs';

export const SFA_SOURCE_ID = 'SFA-APAC-001';
const SFA_HOSTS = new Set(['singaporefintech.org', 'www.singaporefintech.org',
  'directory.singaporefintech.org', 'jobs.singaporefintech.org']);


export function discoverSfaNewsCards(html, base, limit = Infinity) {
  const cards = new Map();
  for (const [, card] of html.matchAll(/<div\b[^>]*class=["'][^"']*\bnews-item\b[^"']*["'][^>]*>([\s\S]*?)(?=<div\b[^>]*class=["'][^"']*\bnews-item\b|$)/gi)) {
    const anchor = card.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>([^<]*)/i);
    if (!anchor) continue;
    let url;
    try { url = new URL(anchor[1], base); } catch { continue; }
    if (url.origin !== 'https://singaporefintech.org' || !/^\/news\/[a-z0-9-]+\/?$/i.test(url.pathname) ||
        url.username || url.password || url.search) continue;
    url.hash = '';
    const title = cleanText(anchor[2]);
    if (title.length < 8) continue;
    const match = anchor[3].trim().match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
    const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
    const month = match ? months.indexOf(match[1].toLowerCase()) + 1 : 0;
    const value = month ? match[3] + '-' + String(month).padStart(2, '0') + '-' + match[2].padStart(2, '0') : null;
    const date = value && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value ? value : null;
    if (cards.has(url.href)) {
      if (cards.get(url.href).date !== date) cards.get(url.href).date = null;
    } else if (cards.size < limit) cards.set(url.href, { title, url: url.href, date });
  }
  return [...cards.values()];
}

async function contentDigest(html) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function loadSfaListingEvidence(fetchImpl = fetch) {
  const url = 'https://singaporefintech.org/news/';
  try {
    const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok || !/text\/html/i.test(response.headers.get('content-type') || '')) return null;
    const html = await response.text();
    if (html.length > 2_000_000) return null;
    return { url, hash: await contentDigest(html),
      dates: new Map(discoverSfaNewsCards(html, url).filter(card => card.date).map(card => [card.url, card.date])) };
  } catch {
    return null;
  }
}

/** @param {string} url
 * @param {{fetchImpl?: typeof fetch, now?: () => number, listing?: Awaited<ReturnType<typeof loadSfaListingEvidence>>}} options
 */
export async function verifySfaPublicationDate(url, { fetchImpl = fetch, now = Date.now, listing = null } = {}) {
  let target;
  try { target = new URL(url); } catch { return { status: 'UNAPPROVED_URL' }; }
  if (target.protocol !== 'https:' || !SFA_HOSTS.has(target.hostname) ||
      target.username || target.password || target.port || target.hash)
    return { status: 'UNAPPROVED_URL' };
  try {
    const response = await fetchImpl(target.href, {
      redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: { accept: 'text/html,application/xhtml+xml' }
    });
    if (!response.ok) return { status: 'PUBLISHER_HTTP_' + response.status };
    if (!/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type') || ''))
      return { status: 'NON_HTML_EVIDENCE' };
    const html = await response.text();
    if (html.length > 2_000_000 || canonicalUrl(html, target.href, true) !== target.href ||
        (response.url && response.url !== target.href)) return { status: 'CANONICAL_NOT_VERIFIED' };
    const publisherDate = sourcePublicationDate(html);
    const listed = listing?.dates.get(target.href);
    const date = publisherDate || (listed ? { value: listed, precision: 'DATE_ONLY' } : null);
    const checkedAt = now();
    const time = Date.parse(date?.value || '');
    if (!Number.isFinite(time) || time > checkedAt) return { status: 'PUBLICATION_DATE_NOT_VERIFIED' };
    return { status: 'VERIFIED', value: date.value, precision: date.precision, evidence: {
      method: publisherDate ? 'SFA_CANONICAL_PUBLISHER_HTML' : 'SFA_CANONICAL_NEWS_CARD', source_url: target.href,
      ...(publisherDate ? {} : { listing_url: listing.url, listing_sha256: listing.hash }), retrieved_at: new Date(checkedAt).toISOString(),
      precision: date.precision, value: date.value,
      content_sha256: await contentDigest(html)
    } };
  } catch {
    return { status: 'PUBLISHER_UNAVAILABLE' };
  }
}

/** @param {{rows: {id: string, canonical_url: string}[],
 * apply?: ((row: {id: string, canonical_url: string}, patch: Record<string, unknown>) => Promise<boolean>) | null,
 * verify?: typeof verifySfaPublicationDate}} options */
export async function recoverSfaPublicationDates({ rows, apply = null, verify = verifySfaPublicationDate }) {
  const seen = new Map();
  const results = [];
  for (let start = 0; start < rows.length; start += 5) {
    results.push(...await Promise.all(rows.slice(start, start + 5).map(async row => {
      if (!seen.has(row.canonical_url)) seen.set(row.canonical_url, verify(row.canonical_url));
      const verified = await seen.get(row.canonical_url);
      if (verified.status !== 'VERIFIED')
        return { id: row.id, url: row.canonical_url, ...verified };
      const exact = verified.precision === 'EXACT';
      const changed = apply && await apply(row, {
        published_at: exact ? verified.value : null,
        publication_date: exact ? null : verified.value,
        publication_date_evidence: verified.evidence,
        ticker_eligible: false
      });
      return { id: row.id, url: row.canonical_url, ...verified,
        status: apply ? changed ? 'RECOVERED' : 'ALREADY_UPDATED' : 'VERIFIED' };
    })));
  }
  return results;
}
