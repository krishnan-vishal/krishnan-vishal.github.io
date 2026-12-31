import { acquireVacancyCycle } from '../_shared/gpir-open-positions-cycle.mjs';
import { discoverVacancyRegulators, readCbuaeSnapshot } from '../_shared/gpir-open-positions-regulators.mjs';
import vacancyRegistry from '../../../assets/data/open-positions-sources.json' with { type: 'json' };
import vacancyCountries from '../../../assets/data/fx/country-currency-registry.json' with { type: 'json' };
import postgres from "npm:postgres@3.4.7";
import { stageRawRecord, scopedStagingUrl } from "../_shared/gpir-m31-stage-raw.mjs";
import { institutionalDiscoveryTarget, isRegistryGenericSource, isRegistrySourceUrl, supplementaryArticleUrl } from "../_shared/gpir-adaptive-acquisition.mjs";
import { articleContent, publisherRetryAt, sourcePublicationDate } from "../_shared/gpir-intelligence-validation.mjs";
// ============================================================
// GPIR M33-F2 — CONTROLLED INTELLIGENCE ACQUISITION
// Phase 1: SFA-APAC-001 only
//
// PURPOSE
// source_registry -> external source -> RAW staging
//
// SAFETY
// - Only explicit SFA recovery can amend verified date evidence on approved rows
// - DOES NOT publish to GPIR
// - DOES NOT approve candidates
// - DOES NOT schedule cron
// - Restricted to one test source
// ============================================================

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "jsr:@supabase/server@^1";
import {
  BIS_DATAFLOWS,
  BIS_TERMS_URL,
  GITHUB_TECHNICAL_SOURCES,
  buildBisDataUrl,
  buildBisReleaseCalendarUrl,
  discoverRegistryFeed,
  registryPublicationPath,
  buildGdeltQueryUrl,
  matchGdeltPublisherSource,
  parseBisReleaseCalendarCsv,
  parseBisSdmxCsv,
  parseGdeltDiscovery,
} from "../_shared/gpir-public-source-adapters.mjs";
import { discoverSfaNewsCards, loadSfaListingEvidence, recoverSfaPublicationDates, SFA_SOURCE_ID, verifySfaPublicationDate } from "../_shared/gpir-sfa-publication-recovery.mjs";
import { fetchTechnicalHistory } from "../_shared/gpir-github-technical.mjs";
import { articleSpecificDescription, collapseOfficialPathSlashes } from "../_shared/gpir-official-evidence.mjs";
import { canonicalMasDiscoveryUrl, isApprovedMasOfficialUrl } from "../_shared/gpir-mas-source.mjs";
import { governedInstitutionalDiscovery, institutionalDocumentProvenance } from "../_shared/gpir-institutional-discovery.mjs";
import { qualifyAmberDocument, verifiedAmberInstitution, qualificationEvidence, rankQualificationRetries, qualifyAcquiredSourceDocument, qualificationDocumentKey } from "../_shared/gpir-source-qualification.mjs";
import { officialBinaryUrl, pdfRecoveryLead, rankDocumentRecovery, binaryParentCandidates } from "../_shared/gpir-m44-recovery.mjs";
import { binaryWorkerAction } from "../_shared/gpir-binary-worker.mjs";
import { documentFormat, extractOfficialDocument, documentEvidenceHtml, discoverOfficialAttachments, discoverFeedAttachments, isDeferredMediaUrl } from "../_shared/gpir-document-evidence.mjs";
import { extractOfficialPdf, extractDiscoveredPdf, extractQualificationPdf, pdfEvidenceHtml } from "../_shared/gpir-pdf-evidence.mjs";
import {
  PAYMENTS_PUBLISHER_IDS,
  buildPaymentsPublisherDiscoveryUrl,
  discoverPaymentsPublisherLinks,
  isApprovedPaymentsPublisherRegistry,
  selectUnseenItems,
} from "../_shared/gpir-payments-publishers.mjs";

const TEST_SOURCE_ID = SFA_SOURCE_ID;
const RBI_SOURCE_ID = "CB-APAC-010";
const FINTECH_FUTURES_SOURCE_ID = "FS-GLOBAL-003";
const PYMNTS_SOURCE_ID = "PYMNTS-GLOBAL-004";
const MAS_SOURCE_ID = "CB-APAC-002";
const ECB_SOURCE_ID = "CB-EUR-001";
const RBA_SOURCE_ID = "TEST-RBA-01";
const GDELT_SOURCE_ID = "GDELT-GLOBAL-001";
const BIS_SOURCE_ID = "BIS-GLOBAL-001";
// Owner-revoked Hyperswitch cannot be ingested even if a registry entry is re-enabled.
const TECHNICAL_SOURCE_IDS = ["MOJALOOP-OSS-001"] as const;
// Official MAS and ECB sources use their own approved publication indexes; all existing governance gates remain unchanged.
const CONTROLLED_SOURCE_IDS = [TEST_SOURCE_ID, RBI_SOURCE_ID, PYMNTS_SOURCE_ID, FINTECH_FUTURES_SOURCE_ID, RBA_SOURCE_ID, MAS_SOURCE_ID, ECB_SOURCE_ID, GDELT_SOURCE_ID, BIS_SOURCE_ID, ...TECHNICAL_SOURCE_IDS, ...PAYMENTS_PUBLISHER_IDS] as const;
const RBA_MEDIA_RSS = "https://www.rba.gov.au/rss/rss-cb-media-releases.xml";
const MAX_DISCOVERED_LINKS = 40;
const MAX_PAGE_FETCHES = 5;
const MAX_BACKFILL_PAGE_FETCHES = 20;
const PAGE_FETCH_CONCURRENCY = 5;
// A write-mode claim has a finite lease so a crashed Edge invocation cannot
// strand a source. Dry runs never obtain a claim and remain write-free.
const SOURCE_RUN_CLAIM_TTL_SECONDS = 900;

const SFA_NEWS_INDEX = "https://singaporefintech.org/news/";

type SourceRecord = {
  source_id: string;
  source_name: string | null;
  official_url: string | null;
  feed_or_index_url: string | null;
  acquisition_method: string | null;
  parser_profile: string | null;
  source_status: string | null;
  trust_tier?: string | null;
  country?: string | null;
  category?: string | null;
};

type DiscoveredItem = {
  title: string;
  url: string;

  // Optional source publication date discovered from an index/listing page.
  indexPublishedAt?: string | null;
  discovery?: Record<string, unknown> | null;
  publisherSource?: SourceRecord;
  supplementary?: boolean;
};

async function fetchSupplementaryArticle(url: string, source: SourceRecord, options: RequestInit): Promise<Response> {
  const signal = AbortSignal.timeout(6000);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetch(url, { ...options, redirect: "manual", signal });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    await response.body?.cancel();
    const next = location && supplementaryArticleUrl(new URL(location, url).href, source);
    if (!next) throw new Error("SUPPLEMENTARY_REDIRECT_NOT_APPROVED");
    url = next;
  }
  throw new Error("SUPPLEMENTARY_REDIRECT_LIMIT");
}

async function fetchGdeltArticle(url: string, source: SourceRecord, options: RequestInit): Promise<Response> {
  const signal = AbortSignal.timeout(6000);
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!matchGdeltPublisherSource(url, [source])) throw new Error("GDELT_REDIRECT_NOT_APPROVED");
    const response = await fetch(url, { ...options, redirect: "manual", signal });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) throw new Error("GDELT_REDIRECT_NOT_APPROVED");
    url = new URL(location, url).href;
  }
  throw new Error("GDELT_REDIRECT_LIMIT");
}

async function fetchOfficialInstitutionalArticle(url: string, source: SourceRecord, options: RequestInit): Promise<Response> {
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!isRegistrySourceUrl(url, source.official_url || "")) throw new Error("INSTITUTIONAL_REDIRECT_NOT_APPROVED");
    const response = await fetch(url, {
      ...options,
      redirect: "manual",
      signal: AbortSignal.timeout(6000),
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      if (!isRegistrySourceUrl(response.url || url, source.official_url || "")) {
        await response.body?.cancel();
        throw new Error("INSTITUTIONAL_RESPONSE_ORIGIN_NOT_APPROVED");
      }
      return response;
    }
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) throw new Error("INSTITUTIONAL_REDIRECT_NOT_APPROVED");
    url = new URL(location, url).href;
  }
  throw new Error("INSTITUTIONAL_REDIRECT_LIMIT");
}

async function readSupplementaryHtml(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let bytes = 0;
  let html = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return html + decoder.decode();
      bytes += value.byteLength;
      if (bytes > 2_000_000) throw new Error("SUPPLEMENTARY_DOCUMENT_TOO_LARGE");
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

function cleanText(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#8217;/g, "’")
    .replace(/&#8216;/g, "‘")
    .replace(/&#8220;/g, "“")
    .replace(/&#8221;/g, "”")
    .replace(/&#8211;/g, "–")
    .replace(/&#8212;/g, "—")
    .replace(/&#039;/g, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function absoluteUrl(href: string, base: string): string | null {
  try {
    const url = new URL(href, base);

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }

    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}


 // AA Stage 01: bounded official-origin discovery for unqualified sources.
 // No cross-origin redirect, no trust promotion, no changes to GREEN routes.
 async function scoutAmberIndex(source: SourceRecord, initial: string): Promise<{response: Response; url: string; attempts: string[]}> {
   const attempts: string[] = [];
   const queue = [initial];
   const seen = new Set<string>();
   const official = source.official_url || "";
   const deadline = Date.now() + 18000;
   let last = new Response("", {status: 502});
   let lastUrl = initial;
   const enqueue = (url: string) => {
     if (isRegistrySourceUrl(url, official) && !seen.has(url) && !queue.includes(url)) queue.push(url);
   };
   while (queue.length && attempts.length < 6 && Date.now() < deadline) {
     const url = queue.shift()!;
     if (seen.has(url) || !isRegistrySourceUrl(url, official)) continue;
     seen.add(url);
     attempts.push(url);
     lastUrl = url;
     try {
       const response = await fetch(url, {
         redirect: "manual",
         signal: AbortSignal.timeout(Math.min(3500, Math.max(1, deadline - Date.now()))),
         headers: {"User-Agent":"GPIR-ResearchBot/1.0 (+https://fintechoisis.com)", Accept:"application/rss+xml,application/atom+xml,text/html,application/xml;q=0.9"},
       });
       if ([301,302,303,307,308].includes(response.status)) {
         const location = response.headers.get("location");
         await response.body?.cancel();
         if (location) { const next = absoluteUrl(location, url); if (next) enqueue(next); }
         continue;
       }
       if (!response.ok) {
         last = new Response("", {status:response.status, headers:response.headers});
         await response.body?.cancel();
         // Do not circumvent explicit publisher access restrictions.
         if ([401,403,429].includes(response.status)) return {response:last,url,attempts};
         continue;
       }
       const type = response.headers.get("content-type") || "";
       if (/application\/pdf/i.test(type)) { await response.body?.cancel(); continue; }
       const html = await readSupplementaryHtml(response);
       const items = discoverRegistryFeed(html,url,(u: string)=>isRegistrySourceUrl(u,official),MAX_DISCOVERED_LINKS)
         ?? discoverLinks(html,url,official);
       // Prefer declared feed and publication navigation over guessed paths.
       const links = html.match(/<(?:a|link)\b[^>]*>/gi) || [];
       for (const tag of links) {
         const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
         if (!href) continue;
         const next = absoluteUrl(href,url);
         if (!next) continue;
         if (/rss|atom|feed|newsroom|press[-_/ ]?releases|publications|notifications|circulars|announcements|media[-_/ ]?releases|regulatory|\/news\/?$|\/blog\/?$/i.test(next)) enqueue(next);
       }
       if (items.some((item: DiscoveredItem)=>isRegistrySourceUrl(item.url,official))) {
         // Preserve response URL for relative-link resolution in existing parser.
         return {response:new Response(html,{status:200,headers:response.headers}),url,attempts};
       }
       last = new Response(html,{status:200,headers:response.headers});
     } catch { last = new Response("",{status:502}); }
     if (attempts.length === 1) {
       const base = new URL(initial);
       base.hostname = base.hostname.startsWith("www.") ? base.hostname.slice(4) : "www."+base.hostname;
       enqueue(base.href);
       for (const path of ["/news","/press-releases","/publications"]) enqueue(new URL(path,initial).href);
     }
   }
   return {response:last,url:lastUrl,attempts};
 }

function looksLikeUsefulPath(url: string): boolean {
  try {
    const u = new URL(url);
    const path = u.pathname.toLowerCase().replace(/\/+$/, "");

    // --------------------------------------------------------
    // Reject known section/index/container pages.
    // These are discovery surfaces, not intelligence records.
    // --------------------------------------------------------
    const containerPaths = new Set([
      "",
      "/news",
      "/event",
      "/events",
      "/publications",
      "/publication",
      "/newsroom",
      "/press",
      "/press-releases",
    ]);

    if (containerPaths.has(path)) {
      return false;
    }

    // --------------------------------------------------------
    // Individual content candidates.
    // --------------------------------------------------------
    if (path.includes("/news/")) return true;
    if (path.includes("/event/")) return true;
    if (path.includes("/events/")) return true;
    if (path.includes("/publication/")) return true;
    if (path.includes("/publications/")) return true;

    if (/\.(?:pdf|docx|pptx|xlsx|txt|vtt|srt|jpe?g|png|webp|mp4|m4a|mp3|wav|webm|mkv|ogg)$/.test(path)) return true;

    return false;
  } catch {
    return false;
  }
}

function discoverLinks(html: string, baseUrl: string, registryOrigin?: string | null): DiscoveredItem[] {
  const results: DiscoveredItem[] = [];
  const seen = new Set<string>();

  const anchorRegex =
    /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(html)) !== null) {
    const href = match[1]?.trim();
    const rawTitle = match[2] ?? "";

    if (!href) continue;

    const url = absoluteUrl(href, baseUrl);
    if (!url) continue;

    if (registryOrigin && !isRegistrySourceUrl(url, registryOrigin)) continue;
    if (!looksLikeUsefulPath(url) && !(registryOrigin && registryPublicationPath(url))) continue;

    const title = cleanText(rawTitle);

    // Empty titles are useless at this discovery stage.
    if (!title) continue;

    if (seen.has(url)) continue;
    seen.add(url);

    results.push({
      title,
      url,
    });

    if (results.length >= MAX_DISCOVERED_LINKS) break;
  }

  return results;
}

function discoverNewsLinks(html: string, baseUrl: string): DiscoveredItem[] {
  return discoverSfaNewsCards(html, baseUrl, MAX_DISCOVERED_LINKS)
    .map(({ title, url, date }) => ({ title, url, indexPublishedAt: date ? date + "T00:00:00.000Z" : null }));
}

// RBA: parse official RSS items only; never treat index containers as articles.

// Conservative official RBA media-release body extraction. Missing body stays
// missing: a summary or page chrome must not become publication evidence.
function extractRbaArticleBody(html: string): string | null {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  const article = main?.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
    main?.match(/<div\b[^>]*class=["'][^"']*(?:media-release|article-body|content-body)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1];
  const rbaContent = html.match(/<div\b[^>]*class=["'][^"']*\brss-mr-content\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1];
  const bodyContent = article || rbaContent;
  if (!bodyContent) return null;
  const withoutNoise = bodyContent
    .replace(/<(script|style|nav|aside|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const body = cleanText(withoutNoise);
  return body.length >= 200 ? body.slice(0, 12000) : null;
}

function discoverRbaMediaLinks(xml: string): DiscoveredItem[] {
  const results: DiscoveredItem[] = [];
  const seen = new Set<string>();
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const item of items) {
    const field = (name: string) => {
      const match = item.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + name + ">", "i"));
      return match?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, "").trim() || "";
    };
    const title = cleanText(field("title"));
    const url = absoluteUrl(field("link"), "https://www.rba.gov.au/");
    const rawDate = field("pubDate") || field("dc:date");
    const date = rawDate ? new Date(rawDate) : null;
    if (!url || !title || !date || Number.isNaN(date.getTime())) continue;
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      parsed.hostname !== "www.rba.gov.au" || !parsed.pathname.startsWith("/media-releases/")) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    results.push({ title, url, indexPublishedAt: date.toISOString() });
    if (results.length >= MAX_DISCOVERED_LINKS) break;
  }
  return results;
}

// ECB press RSS provides dated publication links. Existing page verification,
// evidence validation, scoring and publication controls remain unchanged.
function discoverEcbPressLinks(xml: string): DiscoveredItem[] {
  const results: DiscoveredItem[] = [];
  const seen = new Set<string>();
  for (const item of xml.match(/<item\b[\s\S]*?<\/item>/gi) || []) {
    const field = (name: string) => item.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + name + ">", "i"))?.[1]
      ?.replace(/<!\[CDATA\[|\]\]>/g, "").trim() || "";
    const title = cleanText(field("title"));
    const dateText = field("pubDate");
    const date = dateText ? new Date(dateText) : null;
    if (!title || !date || Number.isNaN(date.getTime())) continue;
    let url: URL;
    try { url = new URL(field("link")); } catch { continue; }
    if (url.protocol !== "https:" || url.hostname !== "www.ecb.europa.eu" || url.username || url.password) continue;
    url.pathname = url.pathname.replace(/\/{2,}/g, "/");
    if (!url.pathname.startsWith("/press/")) continue;
    url.hash = "";
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    results.push({ title, url: url.href, indexPublishedAt: date.toISOString() });
    if (results.length >= MAX_DISCOVERED_LINKS) break;
  }
  return results;
}

function isOfficialRbiUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "rbi.org.in" || host.endsWith(".rbi.org.in");
  } catch {
    return false;
  }
}

function isRbiRegulatoryOrPaymentsTitle(title: string): boolean {
  return /notification|circular|press release|payment|settlement|digital rupee|cbdc|upi|prepaid|card|licen[cs]|authori[sz]|kyc|aml|cross-border|remittance|fintech|payment system/i.test(title);
}

function isRbiLeafRecordUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    if (path.endsWith(".pdf")) return true;
    // RBI index/navigation pages are discovery surfaces only. An individual
    // record uses a stable detail identifier exposed by the official listing.
    if (!parsed.searchParams.has("Id") && !parsed.searchParams.has("id") && !parsed.searchParams.has("prid")) return false;
    return /notificationuser\.aspx|pressreleasedisplay\.aspx|mastercirculardetails\.aspx|viewmastercirculardetails\.aspx|circular/i.test(path);
  } catch {
    return false;
  }
}

function normalizeRbiUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.hostname.toLowerCase() === "www.rbi.org.in") parsed.hostname = "rbi.org.in";
  parsed.hash = "";
  return parsed.toString();
}

function discoverRbiLinks(html: string, baseUrl: string): DiscoveredItem[] {
  const results: DiscoveredItem[] = [];
  const seen = new Set<string>();
  const add = (rawTitle: string, href: string, publishedAt?: string | null) => {
    const url = absoluteUrl(href.trim(), baseUrl);
    const title = cleanText(rawTitle);
    if (!url || !title || !isOfficialRbiUrl(url) || !isRbiLeafRecordUrl(url) || !isRbiRegulatoryOrPaymentsTitle(title)) return;
    const normalized = normalizeRbiUrl(url);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    const parsedDate = publishedAt ? new Date(publishedAt) : null;
    results.push({ title, url: normalized, indexPublishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null });
  };

  // Official RSS/current-listing items are preferred over generic navigation.
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let item: RegExpExecArray | null;
  while ((item = itemRegex.exec(html)) !== null && results.length < MAX_DISCOVERED_LINKS) {
    const body = item[1] || "";
    const title = (body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "");
    const href = (body.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || body.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "");
    const publishedAt = (body.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "");
    add(title, href, publishedAt);
  }

  // Stable official HTML listing fallback, still excluding generic/promotional links.
  const anchorRegex = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let anchor: RegExpExecArray | null;
  while ((anchor = anchorRegex.exec(html)) !== null && results.length < MAX_DISCOVERED_LINKS) add(anchor[2] || "", anchor[1] || "");
  return results;
}

function isOfficialFintechFuturesUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "fintechfutures.com" || host === "www.fintechfutures.com";
  } catch {
    return false;
  }
}

function normalizeFintechFuturesUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.hostname.toLowerCase() === "www.fintechfutures.com") parsed.hostname = "fintechfutures.com";
  parsed.hash = "";
  return parsed.toString();
}

function isFintechFuturesArticleUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase().replace(/\/+$/, "");
    if (!isOfficialFintechFuturesUrl(url) || !path) return false;
    if (path === "/category/payment" || path === "/category/payments") return false;
    return !/^\/(?:category|tag|author|page|advertise|about|contact)(?:\/|$)/.test(path) && !parsed.searchParams.has("paged");
  } catch {
    return false;
  }
}

function isFintechFuturesRelevantTitle(title: string): boolean {
  return /payment|cross-border|remittance|banking|card|wallet|real-time|stablecoin|digital asset|cbdc|digital rupee|fintech|infrastructure|settlement|regulation/i.test(title);
}

function discoverFintechFuturesLinks(html: string, baseUrl: string): DiscoveredItem[] {
  const results: DiscoveredItem[] = [];
  const seen = new Set<string>();
  const anchorRegex = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let anchor: RegExpExecArray | null;

  while ((anchor = anchorRegex.exec(html)) !== null && results.length < MAX_DISCOVERED_LINKS) {
    const url = absoluteUrl(anchor[1] || "", baseUrl);
    const title = cleanText(anchor[2] || "");
    if (!url || !title || !isFintechFuturesArticleUrl(url) || !isFintechFuturesRelevantTitle(title)) continue;
    const normalized = normalizeFintechFuturesUrl(url);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    results.push({ title, url: normalized });
  }

  return results;
}

function isOfficialPymntsUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "pymnts.com" || host === "www.pymnts.com";
  } catch {
    return false;
  }
}

function normalizePymntsUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.hostname.toLowerCase() === "www.pymnts.com") parsed.hostname = "pymnts.com";
  parsed.hash = "";
  parsed.search = "";
  return parsed.toString();
}

function isPymntsLeafArticleUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase().replace(/\/+$/, "");
    if (!isOfficialPymntsUrl(url) || !path || path === "/feed") return false;
    if (/^\/(?:tag|category|author|page|feed|about|contact|subscribe)(?:\/|$)/.test(path)) return false;
    return path.split("/").filter(Boolean).length >= 2;
  } catch {
    return false;
  }
}

function discoverPymntsLinks(html: string, baseUrl: string): DiscoveredItem[] {
  const results: DiscoveredItem[] = [];
  const seen = new Set<string>();
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let item: RegExpExecArray | null;

  while ((item = itemRegex.exec(html)) !== null && results.length < MAX_DISCOVERED_LINKS) {
    const body = item[1] || "";
    const rawTitle = (body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "");
    const rawUrl = (body.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "");
    const rawDate = (body.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "");
    const url = absoluteUrl(cleanText(rawUrl), baseUrl);
    const title = cleanText(rawTitle);
    if (!url || !title || !isPymntsLeafArticleUrl(url)) continue;
    const normalized = normalizePymntsUrl(url);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const parsedDate = rawDate ? new Date(cleanText(rawDate)) : null;
    results.push({ title, url: normalized, indexPublishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null });
  }

  return results;
}

function extractRbiPressReleaseLeaf(html: string) {
  // RBI press-release leaf pages use a generic HTML title and H1. The record
  // header is instead the adjacent Date/title pair in the official tableheader
  // rows, followed by the tablecontent1 article body.
  const headerMatch = html.match(
    /<td\b[^>]*class=["'][^"']*\btableheader\b[^"']*["'][^>]*>\s*<b>\s*Date\s*:\s*([^<]+)<\/b>\s*<\/td>\s*<\/tr>\s*<tr\b[^>]*>\s*<td\b[^>]*class=["'][^"']*\btableheader\b[^"']*["'][^>]*>\s*<b>([\s\S]*?)<\/b>/i,
  );
  const bodyMatch = html.match(
    /<tr\b[^>]*class=["'][^"']*\btablecontent1\b[^"']*["'][^>]*>([\s\S]*?)<\/tr>/i,
  );
  const dateText = headerMatch?.[1] ? cleanText(headerMatch[1]) : null;
  const parsedDate = dateText ? new Date(dateText) : null;

  return {
    title: headerMatch?.[2] ? cleanText(headerMatch[2]) : null,
    description: bodyMatch?.[1] ? cleanText(bodyMatch[1]).slice(0, 12000) : null,
    sourcePublishedAt: parsedDate && !Number.isNaN(parsedDate.getTime())
      ? parsedDate.toISOString()
      : null,
  };
}

function extractMeta(
  html: string,
  discoveredTitle: string,
  pageUrl: string,
  isRbiLeaf = false,
) {
  const getMeta = (property: string): string | null => {
    const patterns = [
      new RegExp(
        `<meta[^>]+property=["']${property}["'][^>]+content=["']([^"']+)["'][^>]*>`,
        "i",
      ),
      new RegExp(
        `<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${property}["'][^>]*>`,
        "i",
      ),
      new RegExp(
        `<meta[^>]+name=["']${property}["'][^>]+content=["']([^"']+)["'][^>]*>`,
        "i",
      ),
      new RegExp(
        `<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${property}["'][^>]*>`,
        "i",
      ),
    ];

    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match?.[1]) return cleanText(match[1]);
    }

    return null;
  };

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);

  const shellTitle = /^(press releases|notifications|master circulars)\s*\|\s*official website of reserve bank of india$/i;
  const metaTitle = getMeta("og:title");
  const pageTitle = titleMatch?.[1] ? cleanText(titleMatch[1]) : null;
  const rbiLeaf = isRbiLeaf ? extractRbiPressReleaseLeaf(html) : null;
  const title = isRbiLeaf
    ? (rbiLeaf?.title || discoveredTitle || (!shellTitle.test(metaTitle || "") ? metaTitle : null) || (!shellTitle.test(pageTitle || "") ? pageTitle : null))
    : (metaTitle || pageTitle || discoveredTitle);

  const description = rbiLeaf?.description || getMeta("og:description") || getMeta("description");

  const canonicalMatch = html.match(
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["'][^>]*>/i,
  );

  const canonicalUrl =
    canonicalMatch?.[1]
      ? absoluteUrl(canonicalMatch[1], pageUrl)
      : absoluteUrl(getMeta("og:url") || pageUrl, pageUrl);

    // --------------------------------------------------------
  // M33-F5
  // Source publication-date extraction.
  //
  // Priority:
  // 1. Standard/meta publication dates
  // 2. JSON-LD datePublished
  // 3. HTML <time datetime="...">
  //
  // Never substitute GPIR ingestion time for source evidence.
  // --------------------------------------------------------

  const dateCandidates: string[] = rbiLeaf?.sourcePublishedAt ? [rbiLeaf.sourcePublishedAt] : [];

  // 1. Standard machine-readable metadata.
  const metaDateCandidates = [
    getMeta("article:published_time"),
    getMeta("date"),
    getMeta("datePublished"),
    getMeta("publish-date"),
    getMeta("publication_date"),
  ].filter(Boolean) as string[];

  dateCandidates.push(...metaDateCandidates);

  // 2. JSON-LD structured data.
  // Example:
  // "datePublished": "2026-08-03T10:00:00+08:00"
  const jsonLdDateMatches =
    html.matchAll(
      /["']datePublished["']\s*:\s*["']([^"']+)["']/gi,
    );

  for (const match of jsonLdDateMatches) {
    if (match[1]) {
      dateCandidates.push(cleanText(match[1]));
    }
  }

  // 3. HTML <time datetime="...">.
  const timeMatches =
    html.matchAll(
      /<time\b[^>]*datetime=["']([^"']+)["'][^>]*>/gi,
    );

  for (const match of timeMatches) {
    if (match[1]) {
      dateCandidates.push(cleanText(match[1]));
    }
  }

  let sourcePublishedAt: string | null = null;

  for (const candidate of dateCandidates) {
    const parsed = new Date(candidate);

    if (!Number.isNaN(parsed.getTime())) {
      sourcePublishedAt = parsed.toISOString();
      break;
    }
  }


  return {
    title: title ? cleanText(title) : "",
    description: description ? cleanText(description) : null,
    canonicalUrl,
    sourcePublishedAt,
    publicationDateSource: sourcePublishedAt ? (isRbiLeaf ? "RBI_LEAF_RECORD" : "ARTICLE_METADATA") : "UNKNOWN",
  };
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// Trusted coordinator retains its existing service client for run bookkeeping and
// deterministic processing only. RAW staging uses a distinct authenticated login.
let stagingDb: ReturnType<typeof postgres> | undefined;
function scopedRawClient() {
  if (!stagingDb) {
    const url = scopedStagingUrl(Deno.env.get("GPIR_M31_STAGE_DB_URL"), Deno.env.get("SUPABASE_URL"));
    stagingDb = postgres(url, { prepare: false, max: 1, idle_timeout: 10,
      connect_timeout: 5, ssl: { rejectUnauthorized: true } });
  }
  return stagingDb;
}
async function restrictedRawInsert(record: Record<string, unknown>): Promise<string> {
  // Bind serialized JSON as TEXT first; server-inferred JSONB parameters can double-encode a string.
  const stagingDb = scopedRawClient();
  const result = await stagingDb`select gpir_m31_private.insert_raw(${JSON.stringify(record)}::text::jsonb) as id`;
  return result[0]?.id;
}

export default {
  fetch: withSupabase(
    { auth: ["secret"] },
    
    async (req, ctx) => {
      const startedAt = new Date().toISOString();
      let runId: string | null = null;
      let gdeltRetryAfterAt: string | null = null;
      let publisherRetryAfter: string | null = null;
      let publisherRestriction: number | null = null;
      let runSourceId: string | null = null;
      let sourceClaimToken: string | null = null;
      let sourceClaimHeld = false;
      let inserted = 0;
      let skippedExisting = 0;
      let fetchErrors = 0;
      let processingErrors = 0;
      let reviewCount = 0;
      let pendingCandidateCount = 0;
      let gate1RejectedCount = 0;
      let gate2RejectedCount = 0;
      let qualificationProbe = false;
      let dryRun = true;
      let windowCheckpoint: Record<string, unknown> = {};

      try {
        // ----------------------------------------------------
        // 1. Request payload
        // ----------------------------------------------------

        let payload: {
          open_positions_action?: string;
          source_id?: string;
          binary_evidence_action?: string;
          lead?: unknown;
          receipt?: unknown;
          dry_run?: boolean;
          gdelt_topic?: string;
          gdelt_event_anchors?: string[];
          gdelt_event_alert_hash?: string;
          gdelt_publisher_source_id?: string;
          qualification_probe?: boolean;
          start_datetime?: string;
          end_datetime?: string;
          start_date?: string;
          end_date?: string;
          max_pages?: number;
          max_records?: number;
          bis_dataflow?: string;
          start_period?: string;
          end_period?: string;
          country_codes?: string[];
          component_filters?: Record<string, string>;
          last_n_observations?: number;
          max_observations?: number;
          supplementary_article_urls?: unknown[];
          recover_missing_dates?: boolean;
        } = {};

        try {
          if (req.method !== "GET") {
            payload = await req.json();
          }
        } catch {
          payload = {};
        }

        if (payload.open_positions_action !== undefined) {
          if (req.method !== "POST" || payload.open_positions_action !== "cycle" ||
              Object.keys(payload).some(key => key !== "open_positions_action")) return Response.json({error:"VACANCY_ACTION_INVALID"},{status:400});
          try {
            const result = await acquireVacancyCycle({
              sources: vacancyRegistry.sources, prioritySourceIds: vacancyRegistry.prioritySourceIds,
              countryRegistry: vacancyCountries.countries,
              discoverRegulator: (fetchImpl: typeof fetch) => discoverVacancyRegulators(fetchImpl, readCbuaeSnapshot),
              async rpc(name: string, args: Record<string, unknown>) {
                const { data, error } = await ctx.supabaseAdmin.rpc(name, args);
                if (error) throw Error("VACANCY_CORE_UNAVAILABLE");
                return data;
              },
              async stage(batch: Record<string, unknown>) {
                const rows = await scopedRawClient()`select gpir_vacancy_private.stage_cycle(${JSON.stringify(batch)}::text::jsonb) as id`;
                return rows[0]?.id;
              }
            });
            return Response.json(result);
          } catch (error) {
            const code = error instanceof Error ? error.message : "";
            const allowed = ["VACANCY_STATE_WITHHELD","VACANCY_CYCLE_STATE_INVALID","VACANCY_SOURCE_OUT_OF_SCOPE","VACANCY_SOURCE_PLAN_WITHHELD","VACANCY_DATE_SCOPE_WITHHELD","VACANCY_RAW_STAGE_WITHHELD","VACANCY_RAW_RECEIPT_INVALID","VACANCY_CORE_DECISION_WITHHELD","VACANCY_CORE_APPROVAL_REFUSED"];
            return Response.json({error:allowed.includes(code)?code:"VACANCY_CORE_WITHHELD"},{status:503});
          }
        }

        if (payload.binary_evidence_action !== undefined) {
          // Same secret-only governed function; evidence receipt cannot invoke
          // source claims, RAW staging, processor, publisher or reader routes.
          if (req.method !== "POST") return Response.json({error:"METHOD_NOT_ALLOWED"},{status:405});
          const db = ctx.supabaseAdmin;
          const get = async (query: any) => {
            const {data,error} = await query;
            if (error) throw new Error("BINARY_EVIDENCE_STORAGE_ERROR");
            return data || [];
          };
          try {
            const result = await binaryWorkerAction(payload, {
              runs: () => get(db.from("intelligence_ingestion_runs").select("id,source_id,run_status,metadata")
                .in("run_status",["SUCCESS","PARTIAL"]).not("metadata->deferred_media_leads","is",null)
                .gte("completed_at",new Date(Date.now()-7*86400000).toISOString()).order("completed_at",{ascending:false}).limit(30)),
              sources: (ids: string[]) => ids.length ? get(db.from("source_registry").select("source_id,official_url,source_status").in("source_id",ids)) : [],
              history: async (keys: string[]) => {
                const found: Record<string,unknown>[] = [];
                for (let offset=0;offset<keys.length;offset+=50) {
                  const rows=await get(db.from("gpir_m44_binary_evidence").select("lead_key,attempt,status,received_at").in("lead_key",keys.slice(offset,offset+50)));
                  found.push(...rows);
                }
                return found;
              },
              run: async (id: string) => (await get(db.from("intelligence_ingestion_runs").select("id,source_id,run_status,metadata").eq("id",id).limit(1)))[0],
              source: async (id: string) => (await get(db.from("source_registry").select("source_id,official_url,source_status").eq("source_id",id).limit(1)))[0],
              insert: async (row: Record<string,unknown>) => { await get(db.from("gpir_m44_binary_evidence").insert(row)); }
            });
            return Response.json(result,{headers:{"Cache-Control":"no-store"}});
          } catch {
            return Response.json({error:"BINARY_EVIDENCE_WITHHELD"},{status:400,headers:{"Cache-Control":"no-store"}});
          }
        }

        const requestedSource =
          payload.source_id || TEST_SOURCE_ID;

        qualificationProbe = payload.qualification_probe === true;
        dryRun = qualificationProbe ||
          (payload.dry_run === undefined
            ? true
            : Boolean(payload.dry_run));

        // ----------------------------------------------------
        // 2. Hard safety restriction
        // ----------------------------------------------------

        const registryGeneric = qualificationProbe || !CONTROLLED_SOURCE_IDS.includes(requestedSource as typeof CONTROLLED_SOURCE_IDS[number]);
        if (typeof requestedSource !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(requestedSource)) {
          return Response.json(
            {
              ok: false,
              error: "SOURCE_NOT_ALLOWED_IN_M33_G1_6E",
              allowed_sources: CONTROLLED_SOURCE_IDS,
            },
            { status: 400 },
          );
        }

        // ----------------------------------------------------
        // 3. Read source registry
        // ----------------------------------------------------

        const { data: sourceRows, error: sourceError } =
  await ctx.supabaseAdmin
    .from("source_registry")
    .select(
      "source_id,source_name,official_url,feed_or_index_url,acquisition_method,parser_profile,source_status,trust_tier,country,category",
    )
    .eq("source_id", requestedSource)
    .limit(2);

if (sourceError) {
  throw new Error(
    `SOURCE_REGISTRY_ERROR: ${sourceError.message}`,
  );
}

if (!sourceRows || sourceRows.length === 0) {
  throw new Error(
    `SOURCE_NOT_VISIBLE_OR_NOT_FOUND: ${requestedSource}`,
  );
}

if (sourceRows.length > 1) {
  throw new Error(
    `DUPLICATE_SOURCE_ID: ${requestedSource}`,
  );
}

const source = sourceRows[0] as SourceRecord;
        // Explicit service-only dry runs may inspect an AMBER registration.
        // Never persist the proposed profile or change the source's actual status.
        const amberValidation = source.source_status === "AMBER" && (payload.dry_run === true || qualificationProbe);
        if (qualificationProbe && (!amberValidation || !verifiedAmberInstitution(source)))
          throw new Error("QUALIFICATION_INSTITUTION_NOT_VERIFIED");
        const proposedSource = amberValidation && registryGeneric ? {
          ...source,
          source_status: "GREEN",
          acquisition_method: "A",
          parser_profile: qualificationProbe ? "standard-html" : source.parser_profile,
          feed_or_index_url: qualificationProbe && !isRegistrySourceUrl(source.feed_or_index_url, source.official_url)
            ? source.official_url : source.feed_or_index_url || source.official_url,
        } : source;
        if (registryGeneric && !isRegistryGenericSource(proposedSource)) throw new Error("REGISTRY_GENERIC_SOURCE_NOT_APPROVED");
        const gdeltDiscoveryStatus = requestedSource === GDELT_SOURCE_ID &&
          ["AMBER", "GREEN"].includes(source.source_status || "");
        if (source.source_status !== "GREEN" && !gdeltDiscoveryStatus && !amberValidation) {
          throw new Error(
            `SOURCE_NOT_GREEN: ${source.source_status}`,
          );
        }
        if (payload.recover_missing_dates === true) {
          if (requestedSource !== SFA_SOURCE_ID) throw new Error("SFA_RECOVERY_SOURCE_REQUIRED");
          const pending = ctx.supabaseAdmin.from("global_announcements").select("id,canonical_url")
            .eq("source_id", SFA_SOURCE_ID).eq("publication_status", "approved")
            .is("published_at", null).is("publication_date", null)
            .order("id").limit(50);
          const { data: rows, error } = await pending;
          if (error) throw new Error("SFA_RECOVERY_LOOKUP_FAILED");
          const listing = await loadSfaListingEvidence();
          const results = await recoverSfaPublicationDates({ rows: rows || [],
            verify: (url: string) => verifySfaPublicationDate(url, { listing }), apply: dryRun ? null :
            async (row: {id: string; canonical_url: string}, patch: Record<string, unknown>) => {
              const { data, error } = await ctx.supabaseAdmin.from("global_announcements").update(patch)
                .eq("id", row.id).eq("source_id", SFA_SOURCE_ID).eq("canonical_url", row.canonical_url)
                .eq("publication_status", "approved").is("published_at", null).is("publication_date", null).select("id");
              if (error) throw new Error("SFA_RECOVERY_UPDATE_FAILED");
              return Boolean(data?.length);
            }
          });
          return Response.json({ ok: true, mode: dryRun ? "SFA_DATE_PLAN" : "SFA_DATE_RECOVERY", results });
        }
        // A corroborated AMBER source may receive same-origin leads only in a
        // qualification dry-run; its persisted registry status remains AMBER.
        const leadSource = qualificationProbe ? proposedSource : source;
        const supplementary: DiscoveredItem[] = requestedSource === BIS_SOURCE_ID ||
          !Array.isArray(payload.supplementary_article_urls) ? [] :
          [...new Set(payload.supplementary_article_urls.slice(0, MAX_DISCOVERED_LINKS)
            .map((url) => supplementaryArticleUrl(url, leadSource)))]
            .flatMap((url) => url ? [{ url, title: "", supplementary: true }] : []);
        if (requestedSource === GDELT_SOURCE_ID && source.parser_profile !== "gdelt-doc-discovery") throw new Error("GDELT_PARSER_PROFILE_MISMATCH");
        if (requestedSource === BIS_SOURCE_ID && source.parser_profile !== "bis-sdmx-csv-v2") throw new Error("BIS_PARSER_PROFILE_MISMATCH");
        const technicalSource = TECHNICAL_SOURCE_IDS.includes(requestedSource as typeof TECHNICAL_SOURCE_IDS[number]);
        if (technicalSource && (source.parser_profile !== "github-technical-history-v1" || source.acquisition_method !== "A")) throw new Error("TECHNICAL_SOURCE_PROFILE_MISMATCH");
        if (technicalSource) {
          const config = GITHUB_TECHNICAL_SOURCES[requestedSource as keyof typeof GITHUB_TECHNICAL_SOURCES];
          if (source.official_url !== `https://github.com/${config.repository}` || source.feed_or_index_url !== `https://api.github.com/repos/${config.repository}/releases`) throw new Error("TECHNICAL_SOURCE_REGISTRY_MISMATCH");
          if (typeof payload.start_date !== "string" || typeof payload.end_date !== "string")
            throw new Error("GITHUB_CHANGE_WINDOW_INVALID");
          windowCheckpoint = { technical_start_date: payload.start_date, technical_end_date: payload.end_date };
        }
        if (requestedSource === MAS_SOURCE_ID && (source.parser_profile !== "mas-rss" || !isApprovedMasOfficialUrl(source.official_url))) throw new Error("MAS_SOURCE_REGISTRY_MISMATCH");
        if (requestedSource === ECB_SOURCE_ID && (source.parser_profile !== "ecb-rss" || !source.official_url?.startsWith("https://www.ecb.europa.eu"))) throw new Error("ECB_SOURCE_REGISTRY_MISMATCH");
        if (requestedSource === RBA_SOURCE_ID && source.parser_profile !== "rba-rss-profile") {
          throw new Error(`RBA_PARSER_PROFILE_MISMATCH: ${source.parser_profile}`);
        }
        if (requestedSource === RBI_SOURCE_ID && source.parser_profile !== "rbi-rss-profile") {
          throw new Error(`RBI_PARSER_PROFILE_MISMATCH: ${source.parser_profile}`);
        }
        if (requestedSource === FINTECH_FUTURES_SOURCE_ID && source.parser_profile !== "universal-finance") {
          throw new Error(`FINTECH_FUTURES_PARSER_PROFILE_MISMATCH: ${source.parser_profile}`);
        }
        if (requestedSource === PYMNTS_SOURCE_ID && source.parser_profile !== "universal-finance") {
          throw new Error(`PYMNTS_PARSER_PROFILE_MISMATCH: ${source.parser_profile}`);
        }

        if ((PAYMENTS_PUBLISHER_IDS as string[]).includes(requestedSource) &&
          !isApprovedPaymentsPublisherRegistry(requestedSource, source)) {
          throw new Error("PAYMENTS_PUBLISHER_REGISTRY_MISMATCH");
        }
        if ((PAYMENTS_PUBLISHER_IDS as string[]).includes(requestedSource) && payload.start_datetime && payload.end_datetime) {
          windowCheckpoint = { start_datetime: payload.start_datetime, end_datetime: payload.end_datetime };
        }

        if (requestedSource === GDELT_SOURCE_ID) {
          // Persist cooldown in existing ingestion history, including across deployments.
          const { data: priorRuns, error: historyError } = await ctx.supabaseAdmin
            .from("intelligence_ingestion_runs")
            .select("metadata")
            .eq("source_id", GDELT_SOURCE_ID)
            .order("started_at", { ascending: false })
            .limit(5);
          if (historyError) throw new Error("GDELT_COOLDOWN_READ_FAILED: " + historyError.message);
          const activeCooldown = (priorRuns || [])
            .map((run: { metadata?: { gdelt_retry_after_at?: string } }) =>
              Date.parse(run.metadata?.gdelt_retry_after_at || ""))
            .filter((until: number) => Number.isFinite(until) && until > Date.now())
            .sort((a: number, b: number) => b - a)[0];
          if (activeCooldown) {
            return Response.json({
              ok: false, source_id: GDELT_SOURCE_ID,
              outcome: "GDELT_RATE_LIMIT_COOLDOWN",
              retry_after_at: new Date(activeCooldown).toISOString(),
              external_fetch_attempted: false,
            }, { status: 429 });
          }
        }

        if (!dryRun || qualificationProbe) {
          // Claim before creating a run or acquiring external content. The
          // database RPC is atomic per source; a non-owner cannot release it.
          runSourceId = source.source_id;
          sourceClaimToken = crypto.randomUUID();
          const { data: claimRows, error: claimError } = await ctx.supabaseAdmin
            .rpc("gpir_claim_intelligence_source_run", {
              p_source_id: source.source_id,
              p_claim_token: sourceClaimToken,
              p_ttl_seconds: SOURCE_RUN_CLAIM_TTL_SECONDS,
            });
          if (claimError || !Array.isArray(claimRows) || claimRows.length !== 1) {
            throw new Error(`SOURCE_CLAIM_ERROR: ${claimError?.message || "invalid claim response"}`);
          }
          if (!claimRows[0].claimed) {
            return Response.json({
              ok: true,
              milestone: "M33-G1-7A",
              mode: "SKIPPED_OVERLAP",
              outcome: "SOURCE_RUN_ALREADY_ACTIVE",
              source: { source_id: source.source_id, source_name: source.source_name },
              safety: {
                external_fetch_attempted: false,
                raw_records_inserted: 0,
                processor_invoked: false,
                global_announcements_modified: false,
                publication_attempted: false,
                cron_scheduled: false,
              },
              started_at: startedAt,
              completed_at: new Date().toISOString(),
            });
          }
          sourceClaimHeld = true;
          const { data: run, error: runError } = await ctx.supabaseAdmin
            .from("intelligence_ingestion_runs")
            .insert({ source_id: source.source_id, run_status: "RUNNING", metadata: { milestone: "M33-G1-6E", canary: true, source_id: source.source_id, dry_run: dryRun, max_page_fetches: MAX_PAGE_FETCHES, ...(qualificationProbe ? { qualification_probe: true } : {}), ...windowCheckpoint } })
            .select("id")
            .single();
          if (runError || !run) throw new Error(`RUN_CREATE_ERROR: ${runError?.message || "no run returned"}`);
          runId = run.id;
          runSourceId = source.source_id;
        }

        if (technicalSource && payload.start_date && payload.end_date) {
          const result = await fetchTechnicalHistory({ sourceId: requestedSource, since: payload.start_date, until: payload.end_date, maxPages: payload.max_pages ?? 3 });
          if (!dryRun) {
            for (let offset = 0; offset < result.records.length; offset += 100) {
              const batch = result.records.slice(offset, offset + 100);
              const { data: existingRows, error: existingError } = await ctx.supabaseAdmin
                .from("intelligence_raw_ingestion").select("content_hash").in("content_hash", batch.map(record => record.content_hash));
              if (existingError) throw new Error(`TECHNICAL_DEDUP_READ_ERROR: ${existingError.message}`);
              const existingHashes = new Set((existingRows || []).map((row: { content_hash: string }) => row.content_hash));
              const pending = batch.filter(record => !existingHashes.has(record.content_hash)).map(record => ({ ...record, ingestion_run_id: runId }));
              skippedExisting += batch.length - pending.length;
              if (!pending.length) continue;
              const { error: insertError } = await ctx.supabaseAdmin.from("intelligence_raw_ingestion").insert(pending);
              if (insertError) throw new Error(`TECHNICAL_RAW_INSERT_ERROR: ${insertError.message}`);
              inserted += pending.length;
            }
            const { error: completionError } = await ctx.supabaseAdmin.from("intelligence_ingestion_runs").update({
              completed_at: new Date().toISOString(), run_status: "SUCCESS", records_discovered: result.records.length,
              records_candidate: 0, records_rejected: 0, records_published: 0, error_message: null,
              metadata: { milestone: "M39-GATE2-GITHUB-V1", source_id: source.source_id, statistics: result.statistics, ...windowCheckpoint,
                raw_inserted_count: inserted, duplicate_skipped_count: skippedExisting, publication_attempted: false },
            }).eq("id", runId);
            if (completionError) throw new Error(`RUN_COMPLETE_ERROR: ${completionError.message}`);
          }
          return Response.json({ ok: true, milestone: "M39-GATE2-GITHUB-V1",
            mode: dryRun ? "DRY_RUN_NO_DATABASE_WRITES" : "TECHNICAL_REFERENCE_BACKFILL",
            source: { source_id: source.source_id }, statistics: { ...result.statistics, raw_records_inserted: inserted, duplicates_skipped: skippedExisting },
            preview: result.records.slice(0, 10).map(record => ({ title: record.raw_title, url: record.canonical_url, type: record.metadata.record_type, published_at: record.source_published_at })),
            safety: { technical_reference: true, global_announcements_modified: false, publication_attempted: false, alert_eligible: false },
            started_at: startedAt, completed_at: new Date().toISOString() });
        }

        if (requestedSource === BIS_SOURCE_ID) {
          const dataflow = String(payload.bis_dataflow || "").toUpperCase();
          if (!Object.hasOwn(BIS_DATAFLOWS, dataflow)) throw new Error("BIS_APPROVED_DATAFLOW_REQUIRED");
          const flowConfig = BIS_DATAFLOWS[dataflow as keyof typeof BIS_DATAFLOWS];
          const sourceUrl = buildBisDataUrl({
            dataflow,
            startPeriod: payload.start_period,
            endPeriod: payload.end_period,
            countryCodes: payload.country_codes,
            componentFilters: payload.component_filters || {},
            lastNObservations: payload.last_n_observations || 4,
          });
          const response = await fetch(sourceUrl, {
            headers: {
              "User-Agent": "GPIR-ResearchBot/1.0 (+https://fintechoisis.com)",
              Accept: "application/vnd.sdmx.data+csv;version=1.0.0",
            },
          });
          if (!response.ok) throw new Error(`BIS_FETCH_FAILED_HTTP_${response.status}`);
          const csv = await response.text();
          let releaseDates: Record<string, string> = {};
          if (flowConfig.releaseType) {
            const releaseUrl = buildBisReleaseCalendarUrl({
              category: flowConfig.releaseCategory,
              releaseType: flowConfig.releaseType,
              startPeriod: payload.start_period,
              endPeriod: payload.end_period,
            });
            const releaseResponse = await fetch(releaseUrl, {
              headers: {
                "User-Agent": "GPIR-ResearchBot/1.0 (+https://fintechoisis.com)",
                Accept: "application/vnd.sdmx.data+csv;version=1.0.0",
              },
            });
            if (!releaseResponse.ok) throw new Error(`BIS_RELEASE_CALENDAR_FETCH_FAILED_HTTP_${releaseResponse.status}`);
            releaseDates = parseBisReleaseCalendarCsv(await releaseResponse.text(), {
              category: flowConfig.releaseCategory,
              releaseType: flowConfig.releaseType,
            });
          }
          const observations = parseBisSdmxCsv(csv, {
            dataflow,
            sourceUrl,
            maxObservations: Math.max(1, Math.min(2000, Number(payload.max_observations) || 1000)),
            releaseDates,
          });
          const rawRecords = await Promise.all(observations.map(async (observation: Record<string, unknown>) => {
            const dimensions = observation.dimensions as Record<string, string>;
            const title = String(dimensions.TITLE || `${flowConfig.title} — ${observation.period}`).slice(0, 400);
            const identity = JSON.stringify([dataflow, observation.period, Object.entries(dimensions)]);
            const providerReleaseDate = observation.providerReleaseDate as string | null;
            return {
              source_id: source.source_id,
              discovered_url: sourceUrl,
              canonical_url: sourceUrl,
              raw_title: title,
              raw_content: JSON.stringify({
                dataflow, period: observation.period, value: observation.value, dimensions,
                observation_date: observation.observationDate,
                provider_release_date: providerReleaseDate,
              }),
              discovered_at: startedAt,
              source_published_at: providerReleaseDate ? `${providerReleaseDate}T00:00:00Z` : null,
              http_status: response.status,
              content_hash: await sha256(identity),
              ingestion_status: "PROCESSED",
              rejection_reason: null,
              metadata: {
                engine: "M39-BIS-SDMX-V2",
                parser_profile: source.parser_profile,
                acquisition_method: source.acquisition_method,
                provider: "BIS",
                data_class: "STATISTICAL_REFERENCE",
                dataflow,
                dataflow_version: "1.0",
                topic: flowConfig.topic,
                observation_period: observation.period,
                observation_date: observation.observationDate,
                provider_release_date: providerReleaseDate,
                release_date_status: providerReleaseDate
                  ? "VERIFIED_RELEASE_CALENDAR"
                  : flowConfig.releaseType ? "UNAVAILABLE_OR_NOT_YET_RELEASED" : "AMBIGUOUS_BY_RELEASE_TYPE",
                country_dimension: flowConfig.countryDimension,
                country_code: dimensions[flowConfig.countryDimension] || null,
                frequency: dimensions.FREQ || null,
                unit_measure: dimensions.UNIT_MEASURE || null,
                unit_multiplier: dimensions.UNIT_MULT || null,
                dimensions,
                value: observation.value,
                source_url: sourceUrl,
                terms_url: BIS_TERMS_URL,
                publication_eligible: false,
                alert_eligible: false,
                dry_run: dryRun,
              },
            };
          }));

          if (!dryRun) {
            for (let offset = 0; offset < rawRecords.length; offset += 100) {
              const batch = rawRecords.slice(offset, offset + 100);
              const hashes = batch.map(record => record.content_hash);
              const { data: existingRows, error: existingError } = await ctx.supabaseAdmin
                .from("intelligence_raw_ingestion").select("content_hash").in("content_hash", hashes);
              if (existingError) throw new Error(`BIS_DEDUP_READ_ERROR: ${existingError.message}`);
              const existingHashes = new Set((existingRows || []).map((row: { content_hash: string }) => row.content_hash));
              const pending = batch.filter(record => !existingHashes.has(record.content_hash))
                .map(record => ({ ...record, ingestion_run_id: runId }));
              skippedExisting += batch.length - pending.length;
              if (!pending.length) continue;
              const { error: insertError } = await ctx.supabaseAdmin.from("intelligence_raw_ingestion").insert(pending);
              if (insertError) throw new Error(`BIS_RAW_INSERT_ERROR: ${insertError.message}`);
              inserted += pending.length;
            }
            const { error: completionError } = await ctx.supabaseAdmin
              .from("intelligence_ingestion_runs")
              .update({
                completed_at: new Date().toISOString(), run_status: "SUCCESS",
                records_discovered: observations.length, records_candidate: 0,
                records_rejected: 0, records_published: 0, error_message: null,
                metadata: {
                  milestone: "M39-BIS-SDMX-V2", source_id: source.source_id,
                  dataflow, start_period: payload.start_period, end_period: payload.end_period,
                  country_codes: payload.country_codes, raw_inserted_count: inserted,
                  duplicate_skipped_count: skippedExisting, statistical_reference: true,
                  publication_attempted: false,
                },
              }).eq("id", runId);
            if (completionError) throw new Error(`RUN_COMPLETE_ERROR: ${completionError.message}`);
          }
          return Response.json({
            ok: true,
            milestone: "M39-BIS-SDMX-V2",
            mode: dryRun ? "DRY_RUN_NO_DATABASE_WRITES" : "STATISTICAL_REFERENCE_BACKFILL",
            source: { source_id: source.source_id, dataflow, source_url: sourceUrl },
            statistics: { observations_parsed: observations.length, raw_records_inserted: inserted,
              duplicates_skipped: skippedExisting },
            preview: rawRecords.slice(0, 10).map(record => ({
              title: record.raw_title,
              observation_period: record.metadata.observation_period,
              observation_date: record.metadata.observation_date,
              provider_release_date: record.metadata.provider_release_date,
              country_code: record.metadata.country_code,
              value: record.metadata.value,
              unit_measure: record.metadata.unit_measure,
            })),
            safety: { statistical_reference: true, global_announcements_modified: false,
              publication_attempted: false, alert_eligible: false },
            started_at: startedAt, completed_at: new Date().toISOString(),
          });
        }

        const indexUrl =
          qualificationProbe && !isRegistrySourceUrl(source.feed_or_index_url, source.official_url)
            ? source.official_url : source.feed_or_index_url || source.official_url;
        const institutionalIndex=governedInstitutionalDiscovery(source);
        // For these three GREEN institutions, use the official publication
        // discovery endpoint instead of a generic homepage/stale RSS path.
        // Other sources keep their previously authorized registry location.
        const governedIndexUrl = institutionalIndex?.url ||
          (requestedSource === MAS_SOURCE_ID && indexUrl
            ? canonicalMasDiscoveryUrl(indexUrl) : indexUrl);

        const gdeltTopic = String(payload.gdelt_topic || "cross-border-payments");
        const eventAlertHash = payload.gdelt_event_alert_hash;
        if (payload.gdelt_event_anchors && (requestedSource !== GDELT_SOURCE_ID || !/^[a-f0-9]{64}$/.test(eventAlertHash || "")))
          throw new Error("INVALID_GDELT_EVENT_ALERT");
        let gdeltDomain: string | undefined;
        if (requestedSource === GDELT_SOURCE_ID && payload.gdelt_publisher_source_id) {
          if (!/^[A-Za-z0-9_-]{1,100}$/.test(payload.gdelt_publisher_source_id))
            throw new Error("GDELT_INSTITUTIONAL_TARGET_INVALID");
          const { data: targets, error: targetError } = await ctx.supabaseAdmin.from("source_registry")
            .select("source_id,official_url,source_status,trust_tier,country,category")
            .eq("source_id", payload.gdelt_publisher_source_id).limit(2);
          if (targetError) throw new Error(`GDELT_INSTITUTIONAL_TARGET_LOOKUP_FAILED: ${targetError.message}`);
          const target = targets?.length === 1 ? institutionalDiscoveryTarget(targets[0]) : null;
          if (!target) throw new Error("GDELT_INSTITUTIONAL_TARGET_NOT_VERIFIED");
          gdeltDomain = target.domain;
        }
        const paymentsPublisher = (PAYMENTS_PUBLISHER_IDS as string[]).includes(requestedSource);
        const paymentsHistoryWindow = paymentsPublisher && Boolean(payload.start_datetime || payload.end_datetime);
        const paymentsDiscoveryLimit = paymentsHistoryWindow
          ? Math.max(1, Math.min(100, Number(payload.max_records) || 100))
          : MAX_DISCOVERED_LINKS;

          let discoveryUrl =
          requestedSource === GDELT_SOURCE_ID
          ? buildGdeltQueryUrl(gdeltTopic, {
            start: payload.start_datetime,
            end: payload.end_datetime,
            maxRecords: Math.max(1, Math.min(50, Number(payload.max_records) || 20)),
            domain: gdeltDomain,
            eventAnchors: payload.gdelt_event_anchors,
          })
          : requestedSource === TEST_SOURCE_ID
          ? SFA_NEWS_INDEX
          : requestedSource === RBA_SOURCE_ID
          ? RBA_MEDIA_RSS
          : paymentsPublisher
          ? buildPaymentsPublisherDiscoveryUrl(requestedSource, {
            start: payload.start_datetime,
            end: payload.end_datetime,
            maxRecords: paymentsDiscoveryLimit,
          })
          : governedIndexUrl;

        if (!indexUrl) {
          throw new Error("SOURCE_HAS_NO_FETCH_URL");
        }

        // ----------------------------------------------------
        // 4. Fetch source index
        // ----------------------------------------------------

        let amberIndexUnreachable = false;
        const aaScout = amberValidation && registryGeneric && discoveryUrl
          ? await scoutAmberIndex(source, discoveryUrl) : null;
        if (aaScout) discoveryUrl = aaScout.url;
        const indexResponse = aaScout ? aaScout.response : await fetch(discoveryUrl, {
          headers: {
            "User-Agent":
              "GPIR-ResearchBot/1.0 (+https://fintechoisis.com)",
            Accept:
              requestedSource === GDELT_SOURCE_ID
                ? "application/json"
                : "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          },
          redirect: registryGeneric ? "error" : "follow",
          ...(qualificationProbe ? { signal: AbortSignal.timeout(6000) } : {}),
        }).catch((error) => {
          if (amberValidation) {
            amberIndexUnreachable = true;
            return new Response("", { status: 502 });
          }
          if (!supplementary.length || paymentsHistoryWindow) throw error;
          return new Response("", { status: 502 });
        });

        if (amberValidation && !indexResponse.ok) {
          if (qualificationProbe) {
            if (indexResponse.status === 429) publisherRetryAfter = publisherRetryAt(indexResponse.headers);
            throw new Error(`INDEX_FETCH_FAILED_HTTP_${indexResponse.status}`);
          }
          return Response.json({
            ok: false,
            mode: "DRY_RUN_NO_DATABASE_WRITES",
            source: { source_id: source.source_id, index_url: indexUrl, discovery_url: discoveryUrl },
            error: amberIndexUnreachable || (aaScout && indexResponse.status === 502) ? "SOURCE_INDEX_UNREACHABLE" : `INDEX_FETCH_FAILED_HTTP_${indexResponse.status}`,
            validation_outcome: "WITHHELD",
            statistics: { links_discovered: 0, raw_records_inserted: 0, fetch_errors: 1 },
            preview: [],
            aa_stages: aaScout ? ["SCOUT", "VALIDATION_WITHHELD"] : [],
            aa_attempts: aaScout?.attempts || [],
            safety: { global_announcements_modified: false, publication_attempted: false, cron_scheduled: false },
          });
        }

        if (!indexResponse.ok) {
          if (requestedSource === GDELT_SOURCE_ID && indexResponse.status === 429) {
            const retryAfter = indexResponse.headers.get("Retry-After");
            const seconds = retryAfter && /^[0-9]+$/.test(retryAfter.trim())
              ? Number(retryAfter.trim()) : NaN;
            const headerDate = retryAfter && !Number.isFinite(seconds)
              ? Date.parse(retryAfter) : NaN;
            const delayMs = Number.isFinite(seconds) ? seconds * 1000
              : Number.isFinite(headerDate) ? headerDate - Date.now()
              : 60 * 60 * 1000;
            gdeltRetryAfterAt = new Date(Date.now() +
              Math.max(15 * 60 * 1000, Math.min(6 * 60 * 60 * 1000, delayMs))).toISOString();
          }
          if (!supplementary.length || paymentsHistoryWindow ||
              [401, 403, 429].includes(indexResponse.status)) {
            if (supplementary.length && indexResponse.status === 429) {
              publisherRetryAfter = publisherRetryAt(indexResponse.headers);
            }
            throw new Error(`INDEX_FETCH_FAILED_HTTP_${indexResponse.status}`);
          }
        }

        const indexHtml = indexResponse.ok ? await indexResponse.text() : "";
        let windowTruncated = false;
        if (paymentsHistoryWindow) {
          const posts = JSON.parse(indexHtml);
          if (!Array.isArray(posts)) throw new Error("INVALID_WORDPRESS_HISTORY_RESPONSE");
          const declaredPages = Number(indexResponse.headers.get("x-wp-totalpages"));
          windowTruncated = declaredPages > 1 || (!declaredPages && posts.length >= paymentsDiscoveryLimit);
        }

        // ----------------------------------------------------
        // 5. Discover likely intelligence links
        // ----------------------------------------------------

        const discovered: DiscoveredItem[] = !indexResponse.ok ? [] : requestedSource === GDELT_SOURCE_ID
          ? parseGdeltDiscovery(JSON.parse(indexHtml), gdeltTopic, { maxRecords: MAX_DISCOVERED_LINKS }) as DiscoveredItem[]
          : requestedSource === RBA_SOURCE_ID
          ? discoverRbaMediaLinks(indexHtml)
          : requestedSource === ECB_SOURCE_ID
          ? discoverEcbPressLinks(indexHtml)
          : requestedSource === TEST_SOURCE_ID
          ? discoverNewsLinks(indexHtml, indexResponse.url)
          : requestedSource === RBI_SOURCE_ID
          ? discoverRbiLinks(indexHtml, indexResponse.url)
          : requestedSource === FINTECH_FUTURES_SOURCE_ID
          ? discoverFintechFuturesLinks(indexHtml, indexResponse.url)
          : requestedSource === PYMNTS_SOURCE_ID
          ? discoverPymntsLinks(indexHtml, indexResponse.url)
          : paymentsPublisher
          ? discoverPaymentsPublisherLinks(requestedSource, indexHtml, {
            max: paymentsDiscoveryLimit,
            start: payload.start_datetime,
            end: payload.end_datetime,
          }) as DiscoveredItem[]
          : (registryGeneric || requestedSource === MAS_SOURCE_ID)
          ? discoverRegistryFeed(indexHtml, indexResponse.url || discoveryUrl,
            (url: string) => isRegistrySourceUrl(url, source.official_url), MAX_DISCOVERED_LINKS)
            ?? discoverLinks(indexHtml, indexResponse.url || discoveryUrl, source.official_url)
          : discoverLinks(indexHtml, indexResponse.url || discoveryUrl);

        // Explicit, dated official enclosures join the existing queue as discovery
        // hints only. They cannot create qualification proof or bypass validation.
        const enclosureLeads: DiscoveredItem[] = indexResponse.ok && !qualificationProbe &&
          source.source_status === "GREEN" && requestedSource !== GDELT_SOURCE_ID && requestedSource !== RBA_SOURCE_ID
          ? discoverFeedAttachments(indexHtml, indexResponse.url || discoveryUrl, discovered,
            (url: string) => isRegistrySourceUrl(url, source.official_url) &&
              (!new URL(url).pathname.toLowerCase().endsWith(".pdf") || Boolean(officialBinaryUrl(url,source.official_url)) || Boolean(institutionalDiscoveryTarget(source))), 10)
          : [];
        // Media binaries are captured as private discovery leads, never as RAW
        // evidence, until an independent bounded OCR/ASR runtime is approved.
        const deferredMediaLeads: DiscoveredItem[] = indexResponse.ok && !qualificationProbe &&
          source.source_status === "GREEN" && requestedSource !== GDELT_SOURCE_ID && requestedSource !== RBA_SOURCE_ID
          ? discoverFeedAttachments(indexHtml, indexResponse.url || discoveryUrl, discovered,
            (url: string) => Boolean(officialBinaryUrl(url, source.official_url)), 10, true) : [];
        let unmatchedPublisherSources = 0;
        let routedDiscoveries = registryGeneric ? discovered.filter(item => isRegistrySourceUrl(item.url, source.official_url)) : discovered;
        if (requestedSource === GDELT_SOURCE_ID) {
          const approvedSources: SourceRecord[] = [];
          let after: string | null = null;
          while (true) {
            let registryPage = ctx.supabaseAdmin.from("source_registry")
              .select("source_id,source_name,official_url,feed_or_index_url,acquisition_method,parser_profile,source_status")
              .eq("source_status", "GREEN").order("source_id", { ascending: true }).limit(1000);
            if (after) registryPage = registryPage.gt("source_id", after);
            const { data, error } = await registryPage;
            if (error) throw new Error(`GDELT_PUBLISHER_REGISTRY_ERROR: ${error.message}`);
            const page = (data || []) as SourceRecord[];
            approvedSources.push(...page);
            if (page.length < 1000) break;
            const next = page[page.length - 1].source_id;
            if (!next || next === after) throw new Error("GDELT_REGISTRY_PAGINATION_INVALID");
            after = next;
          }
          routedDiscoveries = [];
          for (const item of discovered) {
            const publisherSource = matchGdeltPublisherSource(item.url, approvedSources || []) as SourceRecord | null;
            if (!publisherSource) {
              unmatchedPublisherSources++;
              continue;
            }
            routedDiscoveries.push({ ...item, publisherSource });
          }
        }
        if (!qualificationProbe && !dryRun && source.source_status === "GREEN" &&
            requestedSource !== GDELT_SOURCE_ID && requestedSource !== RBA_SOURCE_ID) {
          const {data: recentRecoveryRuns,error: recoveryLookupError}=await ctx.supabaseAdmin
            .from("intelligence_ingestion_runs").select("source_id,completed_at,metadata")
            .eq("source_id",source.source_id).gte("completed_at",new Date(Date.now()-8*3600000).toISOString())
            .order("completed_at",{ascending:false}).limit(40);
          if (!recoveryLookupError) routedDiscoveries=rankDocumentRecovery(routedDiscoveries,recentRecoveryRuns||[],source.source_id);
        }
        if (!qualificationProbe && source.source_status === "GREEN" &&
            requestedSource !== GDELT_SOURCE_ID && requestedSource !== RBA_SOURCE_ID) {
          // Record direct dated media without spending a fetch on known
          // unsupported binaries. Leave supplementary/qualification work intact.
          routedDiscoveries = routedDiscoveries.filter(item => {
            if (item.supplementary || !isDeferredMediaUrl(item.url)) return true;
            const time=Date.parse(item.indexPublishedAt||"");
            if (Number.isFinite(time) && time<=Date.now() && officialBinaryUrl(item.url,source.official_url) &&
                deferredMediaLeads.length<10 && !deferredMediaLeads.some(lead=>lead.url===item.url)) {
              deferredMediaLeads.push({...item,discovery:{method:"OFFICIAL_MEDIA_INDEX"}});
            }
            // An undated/oversized queue never causes binary bytes to be parsed
            // as HTML, and no date is fabricated for the private lead.
            return false;
          });
        }
        // Recover the official parent of already verified binary evidence via the
        // normal acquisition and publication gates, never stage OCR/ASR as RAW.
        if (!dryRun && !qualificationProbe && source.source_status === "GREEN" &&
            requestedSource !== GDELT_SOURCE_ID && requestedSource !== RBA_SOURCE_ID) {
          try {
            const {data: verifiedBinary,error: binaryError}=await ctx.supabaseAdmin
              .from("gpir_m44_binary_evidence").select("lead_key,source_id,source_url,claimed_publication_date,ingestion_run_id,status")
              .eq("source_id",source.source_id).eq("status","BYTES_VERIFIED_EVIDENCE_ONLY")
              .gte("received_at",new Date(Date.now()-7*86400000).toISOString())
              .order("received_at",{ascending:false}).limit(8);
            if (!binaryError && verifiedBinary?.length) {
              const {data: originals,error: originalError}=await ctx.supabaseAdmin
                .from("intelligence_ingestion_runs").select("id,source_id,metadata")
                .eq("source_id",source.source_id).in("id",[...new Set(verifiedBinary.map(r=>r.ingestion_run_id))]);
              if (!originalError) {
                const parents=binaryParentCandidates(verifiedBinary,originals||[],source) as DiscoveredItem[];
                // Existing page budget remains fixed. A receipt is a discovery hint,
                // not a publication decision. Put it after the first ordinary lead.
                for(const parent of parents) {
                  const existing=routedDiscoveries.find(i=>i.url===parent.url);
                  if(existing && !existing.supplementary && !existing.discovery?.method) existing.discovery=parent.discovery;
                  else if(!existing) routedDiscoveries.push(parent);
                }
              }
            }
          } catch {
            // Binary recovery failure must not stop unrelated acquisition.
          }
        }
        routedDiscoveries = [...routedDiscoveries, ...enclosureLeads];
        const indexURLs = new Set(routedDiscoveries.map(item => supplementaryArticleUrl(item.url, leadSource)));
        let supplementaryOnly = supplementary.filter(item => !indexURLs.has(item.url));
        routedDiscoveries = [...supplementaryOnly, ...routedDiscoveries];

        // Already-ingested article URLs are skipped before the page-fetch cap so new items
        // are never starved by older items that stay at the top of the index.
        const knownUrls = new Set<string>();
        if (requestedSource !== GDELT_SOURCE_ID && routedDiscoveries.length) {
          const urls = [...new Set(routedDiscoveries.map(item => item.url))];
          // Keep URL-filter requests within existing REST gateway limits.
          const batchSize = supplementaryOnly.length || enclosureLeads.length ? 10 : urls.length;
          for (let offset = 0; offset < urls.length; offset += batchSize) {
            const { data: knownRows, error: knownError } = await ctx.supabaseAdmin
              .from("intelligence_raw_ingestion")
              .select("discovered_url")
              .eq("source_id", source.source_id)
              .neq("ingestion_status", "RAW")
              .in("discovered_url", urls.slice(offset, offset + batchSize));
            if (knownError) throw new Error(`KNOWN_URL_LOOKUP_FAILED: ${knownError.message}`);
            for (const row of knownRows || []) knownUrls.add((row as { discovered_url: string }).discovered_url);
          }
        }
        // Qualification dry runs do not insert raw records. Exclude previously proven documents using only persisted, valid proof receipts.
        const priorProofUrls = new Set<string>();
        if (qualificationProbe) {
          // Keep recent failed/empty attempt rotation separate from the
          // persisted successful proof history. A repeatedly empty source must
          // neither hide its previous proof nor reacquire the same document.
          const since = new Date(Date.now() - 30 * 86400000).toISOString();
          const [recent, proven] = await Promise.all([
            ctx.supabaseAdmin.from('intelligence_ingestion_runs')
              .select('id,source_id,completed_at,run_status,metadata')
              .eq('source_id', source.source_id).eq('run_status','SUCCESS')
              .eq('metadata->>qualification_probe','true')
              .order('completed_at', {ascending:false}).limit(12),
            ctx.supabaseAdmin.from('intelligence_ingestion_runs')
              .select('id,source_id,completed_at,run_status,metadata')
              .eq('source_id', source.source_id).eq('run_status','SUCCESS')
              .gte('completed_at', since)
              .contains('metadata', {qualification_probe:true, acquisition_dispositions:[
                {source_qualification:{status:'EVIDENCE_READY_FOR_GOVERNED_REVIEW',publicationEligible:false}}
              ]})
              .order('completed_at', {ascending:false}).limit(128),
          ]);
          if (recent.error || proven.error) throw new Error('QUALIFICATION_PROOF_LOOKUP_FAILED');
          const normalize = (url: string) => qualificationDocumentKey(url) || url;
          const rankingTime = Date.now();
          routedDiscoveries = rankQualificationRetries(routedDiscoveries, recent.data || [], source.source_id, rankingTime, normalize);
          supplementaryOnly = rankQualificationRetries(supplementaryOnly, recent.data || [], source.source_id, rankingTime, normalize);
          for (const proof of qualificationEvidence(source, proven.data || [], rankingTime)) {
            priorProofUrls.add(proof.canonicalUrl);
            priorProofUrls.add(normalize(proof.canonicalUrl));
          }
          for (const item of routedDiscoveries) {
            const normalized = qualificationDocumentKey(item.url);
            if (priorProofUrls.has(item.url) || (normalized && priorProofUrls.has(normalized))) knownUrls.add(item.url);
          }
        }
        const recoveryIndex=routedDiscoveries.findIndex(item=>item.discovery?.method==="OFFICIAL_BINARY_PARENT_RECOVERY"&&!knownUrls.has(item.url));
        if(recoveryIndex>1) routedDiscoveries.splice(1,0,...routedDiscoveries.splice(recoveryIndex,1));
        let unseenDiscoveryCount = new Set(routedDiscoveries.filter((item) => !knownUrls.has(item.url)).map(item => item.url)).size;
        const selectedLeads = selectUnseenItems(supplementaryOnly, knownUrls, 2) as DiscoveredItem[];
        const selected = [...selectedLeads, ...selectUnseenItems(
          routedDiscoveries.filter(item => !item.supplementary),
          new Set([...knownUrls, ...selectedLeads.map(item => item.url)]),
          (paymentsHistoryWindow ? MAX_BACKFILL_PAGE_FETCHES : MAX_PAGE_FETCHES) - selectedLeads.length,
        )] as DiscoveredItem[];

        const preview: unknown[] = [];
        let deferredPdfCount = 0;
        let qualificationBudget = qualificationProbe ? 2 : 1;
        let attemptedPages = 0;
        // ----------------------------------------------------
        // 6. Fetch selected individual pages
        // ----------------------------------------------------

        for (let batchStart = 0; batchStart < selected.length && !publisherRestriction && (!qualificationProbe || qualificationBudget > 0);) {
          const batchSize = qualificationProbe || selected[batchStart].supplementary ? 1 : PAGE_FETCH_CONCURRENCY;
          const batch = selected.slice(batchStart, batchStart + batchSize);
          batchStart += batch.length;
          attemptedPages += batch.length;
          await Promise.all(batch.map(async (item) => {
          const articleSource = item.publisherSource || source;
          try {
            const verifiedInstitutionalPublisher = Boolean(
              institutionalDiscoveryTarget(articleSource) || verifiedAmberInstitution(articleSource)
            );
            const sameOriginInstitutionalUrl = !item.supplementary && verifiedInstitutionalPublisher &&
              isRegistrySourceUrl(item.url, articleSource.official_url || "");
            const sameOriginGreenPdf = !item.supplementary && !qualificationProbe &&
              articleSource.source_status === "GREEN" && requestedSource !== GDELT_SOURCE_ID &&
              requestedSource !== RBA_SOURCE_ID && Boolean(officialBinaryUrl(item.url,articleSource.official_url)) &&
              /\.pdf$/i.test(new URL(item.url).pathname);
            const sameOriginDocumentUrl = !item.supplementary && !qualificationProbe &&
              articleSource.source_status === "GREEN" && requestedSource !== GDELT_SOURCE_ID &&
              Boolean(item.indexPublishedAt) && /\.(?:docx|pptx|xlsx|txt|vtt|srt)$/i.test(new URL(item.url).pathname) &&
              isRegistrySourceUrl(item.url, articleSource.official_url || "");
            const pageOptions: RequestInit = {
              headers: {
                "User-Agent":
                  "GPIR-ResearchBot/1.0 (+https://fintechoisis.com)",
                Accept:
                  "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
              },
              redirect: registryGeneric ? "error" : "follow",
            };
            let pageResponse = item.supplementary
              ? await fetchSupplementaryArticle(item.url, qualificationProbe ? leadSource : articleSource, pageOptions)
              : requestedSource === GDELT_SOURCE_ID
              ? await fetchGdeltArticle(item.url, articleSource, pageOptions)
              : sameOriginInstitutionalUrl || sameOriginDocumentUrl || sameOriginGreenPdf
              ? await fetchOfficialInstitutionalArticle(item.url, articleSource, pageOptions)
              : await fetch(item.url, pageOptions);

            let contentType =
              pageResponse.headers.get("content-type") || "";

            if (!pageResponse.ok) {
              fetchErrors++;
              if ((qualificationProbe || supplementary.length) && [401, 403, 429].includes(pageResponse.status)) {
                publisherRestriction = pageResponse.status;
                if (pageResponse.status === 429) publisherRetryAfter = publisherRetryAt(pageResponse.headers);
              }
              await pageResponse.body?.cancel();
              preview.push({
                discovered_title: item.title,
                url: item.url,
                status: pageResponse.status,
                type: "FETCH_ERROR",
              });
              return;
            }

            // ECB publishes parallel HTML/PDF editions with the same document identifier.
            // Only try the exact official sibling, never a search result or another host.
            if (requestedSource === ECB_SOURCE_ID && pageResponse.ok &&
                contentType.toLowerCase().includes("application/pdf")) {
              const pdfUrl = new URL(pageResponse.url);
              if (pdfUrl.protocol === "https:" && pdfUrl.hostname === "www.ecb.europa.eu" &&
                  !pdfUrl.username && !pdfUrl.password && !pdfUrl.port &&
                  /^\/press\/(?:key|pr)\/date\/\d{4}\/html\/[^/]+\.en\.pdf$/.test(pdfUrl.pathname)) {
                const htmlUrl = new URL(pdfUrl.href);
                htmlUrl.pathname = htmlUrl.pathname.replace(/\.pdf$/, ".html");
                try {
                  const sibling = await fetch(htmlUrl.href, {
                    redirect: "error",
                    signal: AbortSignal.timeout(3000),
                    headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "GPIR-ResearchBot/1.0 (+https://fintechoisis.com)" },
                  });
                  const siblingType = sibling.headers.get("content-type") || "";
                  if (sibling.ok && sibling.url === htmlUrl.href &&
                      /text\/html|application\/xhtml\+xml/i.test(siblingType)) {
                    await pageResponse.body?.cancel();
                    pageResponse = sibling;
                    contentType = siblingType;
                    preview.push({ type: "OFFICIAL_HTML_EQUIVALENT", url: htmlUrl.href, original_pdf: pdfUrl.href });
                  } else {
                    await sibling.body?.cancel();
                  }
                } catch {
                  // The original PDF remains deferred; no unsupported evidence is staged.
                }
              }
            }
            let pdfEvidence: Awaited<ReturnType<typeof extractQualificationPdf>> | null = null;
            let documentEvidence: Awaited<ReturnType<typeof extractOfficialDocument>> | null = null;
            let pageHtml: string;
            const isPdf = contentType.toLowerCase().includes("application/pdf") ||
              pageResponse.url.toLowerCase().endsWith(".pdf");
            if (isPdf && ((verifiedInstitutionalPublisher && sameOriginInstitutionalUrl &&
                (item.indexPublishedAt || (qualificationProbe && dryRun))) || sameOriginGreenPdf) &&
                requestedSource !== GDELT_SOURCE_ID) {
              try {
                pdfEvidence = await (qualificationProbe && dryRun ? extractQualificationPdf :
                  sameOriginGreenPdf && !item.indexPublishedAt ? extractDiscoveredPdf : extractOfficialPdf)(pageResponse, {
                  indexPublishedAt: item.indexPublishedAt,
                  sourceUrl: item.url,
                });
                pageHtml = pdfEvidenceHtml(pdfEvidence, item.title);
              } catch (error) {
                deferredPdfCount++;
                const reason=error instanceof Error ? error.message : "PDF_EXTRACTION_FAILED";
                const recoveryLead=!qualificationProbe && !dryRun ? pdfRecoveryLead(item,articleSource,reason) : null;
                if (recoveryLead && deferredMediaLeads.length < 10 &&
                    !deferredMediaLeads.some(lead => lead.url === item.url)) deferredMediaLeads.push(recoveryLead);
                await pageResponse.body?.cancel();
                preview.push({
                  discovered_title: item.title,
                  url: pageResponse.url,
                  status: pageResponse.status,
                  type: "PDF_DEFERRED",
                  index_published_at: item.indexPublishedAt || null,
                  reason: error instanceof Error ? error.message : String(error),
                });
                return;
              }
            } else if (isPdf) {
              deferredPdfCount++;
              await pageResponse.body?.cancel();
              preview.push({
                discovered_title: item.title,
                url: pageResponse.url,
                status: pageResponse.status,
                type: "PDF_DEFERRED",
                index_published_at: item.indexPublishedAt || null,
              });
              return;
            } else if (documentFormat(contentType, pageResponse.url || item.url)) {
              if (!sameOriginDocumentUrl || articleSource.source_status !== "GREEN" ||
                  qualificationProbe || requestedSource === GDELT_SOURCE_ID || !item.indexPublishedAt ||
                  requestedSource === RBA_SOURCE_ID) {
                await pageResponse.body?.cancel();
                preview.push({ type: "DOCUMENT_DEFERRED", url: item.url, reason: "SOURCE_NOT_ELIGIBLE" });
                return;
              }
              try {
                documentEvidence = await extractOfficialDocument(pageResponse, {
                  sourceUrl: item.url, indexPublishedAt: item.indexPublishedAt
                });
                pageHtml = documentEvidenceHtml(documentEvidence, item.title);
              } catch (error) {
                preview.push({ type: "DOCUMENT_DEFERRED", url: item.url,
                  reason: error instanceof Error ? error.message : "DOCUMENT_EXTRACTION_FAILED" });
                return;
              }
            } else if (contentType && !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
              await pageResponse.body?.cancel();
              preview.push({ type: "DOCUMENT_DEFERRED", url: item.url, reason: "UNSUPPORTED_SOURCE_CONTENT_TYPE" });
              return;
            } else pageHtml = qualificationProbe || item.supplementary || requestedSource === GDELT_SOURCE_ID
              ? await readSupplementaryHtml(pageResponse) : await pageResponse.text();

            if (item.supplementary && !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
              await pageResponse.body?.cancel();
              fetchErrors++;
              return;
            }

            if (requestedSource === GDELT_SOURCE_ID &&
              !matchGdeltPublisherSource(pageResponse.url || item.url, [articleSource])) {
              fetchErrors++;
              preview.push({ discovered_title: item.title, url: item.url, status: pageResponse.status,
                type: "GDELT_PUBLISHER_DOMAIN_MISMATCH", candidate_source_id: articleSource.source_id });
              return;
            }

            const meta = extractMeta(
              pageHtml,
              item.title,
              pageResponse.url,
              requestedSource === RBI_SOURCE_ID,
            );
            if (requestedSource === ECB_SOURCE_ID) {
              meta.canonicalUrl = collapseOfficialPathSlashes(meta.canonicalUrl || pageResponse.url, "www.ecb.europa.eu");
            }
            if (registryGeneric && !isRegistrySourceUrl(meta.canonicalUrl || pageResponse.url, source.official_url)) { fetchErrors++; return; }
            if (item.supplementary && !supplementaryArticleUrl(meta.canonicalUrl || pageResponse.url, qualificationProbe ? leadSource : articleSource)) {
              fetchErrors++;
              return;
            }
            meta.description = articleSpecificDescription(articleSource.source_id, meta.description);
            if (requestedSource === GDELT_SOURCE_ID &&
              !matchGdeltPublisherSource(meta.canonicalUrl || pageResponse.url || item.url, [articleSource])) {
              fetchErrors++;
              preview.push({ discovered_title: item.title, url: item.url, status: pageResponse.status,
                type: "GDELT_CANONICAL_DOMAIN_MISMATCH", candidate_source_id: articleSource.source_id });
              return;
            }
            if (requestedSource === RBA_SOURCE_ID) {
              const canonicalUrl = absoluteUrl(meta.canonicalUrl || pageResponse.url, pageResponse.url);
              const discoveredUrl = absoluteUrl(item.url, pageResponse.url);
              const responseUrl = absoluteUrl(pageResponse.url, item.url);
              const parsedCanonical = canonicalUrl ? new URL(canonicalUrl) : null;
              if (!parsedCanonical || !discoveredUrl || !responseUrl ||
                responseUrl !== discoveredUrl ||
                parsedCanonical.protocol !== "https:" ||
                parsedCanonical.hostname !== "www.rba.gov.au" ||
                parsedCanonical.username || parsedCanonical.password ||
                canonicalUrl !== discoveredUrl) {
                fetchErrors++;
                preview.push({
                  discovered_title: item.title,
                  url: item.url,
                  status: pageResponse.status,
                  type: "RBA_CANONICAL_URL_REJECTED",
                });
                return;
              }
            }

            const rbaArticleBody = requestedSource === RBA_SOURCE_ID
              ? extractRbaArticleBody(pageHtml)
              : null;
            if (requestedSource === RBA_SOURCE_ID && !rbaArticleBody) {
              fetchErrors++;
              preview.push({
                discovered_title: item.title,
                url: item.url,
                status: pageResponse.status,
                type: "RBA_ARTICLE_BODY_REJECTED",
                evidence_extracted: false,
              });
              return;
            }
    // M33-F5
    // Prefer article-page publication metadata.
    // Fall back to publication date discovered from the source index.
          const supplementaryDate = item.supplementary ? sourcePublicationDate(pageHtml) : null;
          const resolvedPublishedAt = item.supplementary ? supplementaryDate?.value ?? null :
            meta.sourcePublishedAt || item.indexPublishedAt || null;
            // A dated original HTML page may expose a direct attachment or its
            // published caption track. Never displace queued GA candidates: use
            // only unused slots in the existing page budget, one link per parent.
            const pageBudget = paymentsHistoryWindow ? MAX_BACKFILL_PAGE_FETCHES : MAX_PAGE_FETCHES;
            if (!pdfEvidence && !documentEvidence && !qualificationProbe && !item.supplementary &&
                requestedSource !== GDELT_SOURCE_ID && requestedSource !== RBA_SOURCE_ID &&
                articleSource.source_status === "GREEN" &&
                /text\/html|application\/xhtml\+xml/i.test(contentType) &&
                isRegistrySourceUrl(item.url, articleSource.official_url) &&
                isRegistrySourceUrl(pageResponse.url, articleSource.official_url) &&
                isRegistrySourceUrl(meta.canonicalUrl || pageResponse.url, articleSource.official_url)) {
              const parentDate = sourcePublicationDate(pageHtml);
              if (parentDate && new Date(parentDate.value).getTime() <= Date.now() &&
                  (!item.indexPublishedAt || parentDate.value.slice(0,10) === new Date(item.indexPublishedAt).toISOString().slice(0,10))) {
                if (deferredMediaLeads.length < 10) {
                  const media = discoverOfficialAttachments(pageHtml, { title: meta.title || item.title,
                    url: pageResponse.url, indexPublishedAt: parentDate.value },
                    (url: string) => Boolean(officialBinaryUrl(url,articleSource.official_url)), 2, true);
                  for (const lead of media) if (deferredMediaLeads.length < 10 &&
                    !deferredMediaLeads.some(existing => existing.url === lead.url)) deferredMediaLeads.push(lead);
                }
                const attachments = discoverOfficialAttachments(pageHtml, { title: meta.title || item.title,
                  url: pageResponse.url, indexPublishedAt: parentDate.value },
                  (url: string) => isRegistrySourceUrl(url, articleSource.official_url) &&
                    (!new URL(url).pathname.toLowerCase().endsWith(".pdf") || Boolean(officialBinaryUrl(url,articleSource.official_url)) || verifiedInstitutionalPublisher), 1);
                for (const attachment of attachments) {
                  if (selected.length >= pageBudget || selected.some(existing => existing.url === attachment.url)) continue;
                  const { data: existingAttachment, error: attachmentLookupError } = await ctx.supabaseAdmin
                    .from("intelligence_raw_ingestion").select("id").eq("source_id", articleSource.source_id)
                    .eq("discovered_url", attachment.url).neq("ingestion_status", "RAW").limit(1);
                  if (!attachmentLookupError && !existingAttachment?.length && selected.length < pageBudget &&
                      !selected.some(existing => existing.url === attachment.url)) { selected.push(attachment); unseenDiscoveryCount++; }
                }
              }
            }
            const fingerprint =
              await sha256(
                [
                  articleSource.source_id,
                  meta.title,
                  meta.canonicalUrl || pageResponse.url,
                ].join("|").toLowerCase(),
              );

            // Reuse the bounded article extractor only for approved publisher pages
            // whose discovered, fetched and canonical hosts match the registry.
            const publisherEvidence = requestedSource !== RBA_SOURCE_ID &&
              matchGdeltPublisherSource(item.url, [articleSource]) &&
              matchGdeltPublisherSource(pageResponse.url, [articleSource]) &&
              matchGdeltPublisherSource(meta.canonicalUrl || pageResponse.url, [articleSource])
              ? extractRbaArticleBody(pageHtml)
              : null;

            // Assess the actual verified AMBER leaf, not a teaser: the previous GREEN-only
            // publisher matcher produced no article body in qualification probes.
            const qualificationBody = qualificationProbe && verifiedInstitutionalPublisher &&
              isRegistrySourceUrl(item.url, source.official_url) &&
              isRegistrySourceUrl(pageResponse.url, source.official_url) &&
              isRegistrySourceUrl(meta.canonicalUrl || pageResponse.url, source.official_url)
              ? articleContent(pageHtml, source.trust_tier === 'T3').slice(0,12000) : null;
            const institutionalRawText=requestedSource===RBA_SOURCE_ID
              ? rbaArticleBody
              : pdfEvidence ? pdfEvidence.pages.map(page => `Page ${page.page}: ${page.text}`).join("\n").slice(0, 12000)
              : documentEvidence ? documentEvidence.parts.map(part => part.text).join("\n").slice(0, 12000)
              : item.supplementary ? articleContent(pageHtml, true).slice(0, 12000) || publisherEvidence
                : qualificationBody || publisherEvidence || meta.description || null;
            if (item.supplementary && (!meta.title || (institutionalRawText?.length || 0) < 600)) {
              fetchErrors++;
              return;
            }
            // This hash identifies evidence actually extracted from the leaf,
            // NOT the URL/title fingerprint used for deduplication.
            const institutionalEvidenceHash=institutionalRawText
              ? await sha256(institutionalRawText) : null;
            const institutionalProvenance=institutionalIndex && institutionalEvidenceHash
              ? institutionalDocumentProvenance({
                  sourceId:articleSource.source_id,
                  sourceUrl:meta.canonicalUrl||pageResponse.url,
                  indexUrl:discoveryUrl,
                  publishedAt:resolvedPublishedAt,
                  contentHash:institutionalEvidenceHash,
                  rawEvidence:institutionalRawText,
                })
              : null;
            const rawRecord = {
              source_id: articleSource.source_id,
              discovered_url: item.url,
              canonical_url:
                meta.canonicalUrl || pageResponse.url,

              raw_title: meta.title,

              // Keep source evidence bounded; preserve the strict RBA path.
              raw_content: institutionalRawText,

              source_published_at:
                resolvedPublishedAt,
              http_status:
                pageResponse.status,

              content_hash:
                fingerprint,

              ingestion_status:
                "RAW",

              metadata: {
                engine: "M33-F5",
                parser_profile: articleSource.parser_profile,
                acquisition_method:
                  articleSource.acquisition_method,
                discovered_title:
                  item.title,
                content_type:
                  contentType,
                ...(documentEvidence ? { document_evidence: documentEvidence.audit } : {}),
                ...(pdfEvidence ? { pdf_evidence: {
                  original_url: pdfEvidence.originalUrl,
                  retrieved_url: pdfEvidence.retrievedUrl,
                  sha256: pdfEvidence.sha256,
                  publication_date: pdfEvidence.date?.date || null,
                  date_page: pdfEvidence.date?.page || null,
                  date_excerpt: pdfEvidence.date?.excerpt || null,
                  pages: pdfEvidence.pageEvidence,
                } } : {}),
                dry_run:
                  dryRun,
                discovery:
                  item.supplementary ? { method: "SUPPLEMENTARY_RSS", table: "gpir_alerts" } : item.discovery || null,
                ...(supplementaryDate ? { publication_precision: supplementaryDate.precision } : {}),
                source_verification_required:
                  item.supplementary === true || requestedSource === GDELT_SOURCE_ID,
                discovery_source_id: requestedSource === GDELT_SOURCE_ID ? GDELT_SOURCE_ID : null,
                ...(requestedSource === GDELT_SOURCE_ID && eventAlertHash && payload.gdelt_event_anchors ? { discovery_event_alert_hash: eventAlertHash } : {}),
                publisher_source_id: articleSource.source_id,
                // RAW remains discovery-only; this additional provenance
                // cannot authorize any downstream editorial claim or ticker.
                ...(institutionalProvenance || {}),
              },
            };

            if (dryRun) {
// --------------------------------------------------------
// M33-F5
// Deterministic intelligence gates.
//
// Gate 1:
// Structural / navigation / malformed-content rejection.
//
// Gate 2:
// Payments / fintech / banking / regulatory intelligence
// relevance assessment.
//
// These RPC calls assess only.
// They do NOT write RAW, candidates or announcements.
// --------------------------------------------------------

const { data: gate1Reason, error: gate1Error } =
  await ctx.supabaseAdmin.rpc(
    "gpir_rejection_reason",
    {
      p_title: rawRecord.raw_title,
      p_url: rawRecord.canonical_url,
    },
  );

if (gate1Error) {
  throw new Error(
    `GATE_1_RPC_ERROR: ${gate1Error.message}`,
  );
}

const gate1Decision =
  gate1Reason ? "REJECT" : "PASS";

let gate2Assessment: unknown = null;
let gate2Decision = "NOT_RUN";

// Gate 2 should only run when structural Gate 1 passes.
if (gate1Decision === "PASS") {
  const {
    data: assessment,
    error: gate2Error,
  } = await ctx.supabaseAdmin.rpc(
    "gpir_intelligence_assessment",
    {
      p_title: rawRecord.raw_title,
      p_url: rawRecord.canonical_url,
      p_summary: rawRecord.raw_content,
    },
  );

  if (gate2Error) {
    throw new Error(
      `GATE_2_RPC_ERROR: ${gate2Error.message}`,
    );
  }

  gate2Assessment = assessment;

  if (
    assessment &&
    typeof assessment === "object" &&
    "decision" in assessment
  ) {
    gate2Decision =
      String(
        (assessment as Record<string, unknown>)
          .decision,
      );
  } else {
    gate2Decision = "UNKNOWN";
  }
}

            let qualification = null;
            if (qualificationProbe && dryRun && amberValidation && qualificationBudget > 0 &&
                gate1Decision === "PASS" &&
                !priorProofUrls.has(rawRecord.canonical_url) &&
                !priorProofUrls.has(supplementaryArticleUrl(rawRecord.canonical_url, leadSource) || '')) {
              qualification = await qualifyAcquiredSourceDocument({
                source, discoveredUrl: item.url, retrievedUrl: pageResponse.url,
                url: rawRecord.canonical_url, title: rawRecord.raw_title, html: pageHtml,
                httpStatus: pageResponse.status, assessment: gate2Assessment, gate1Reason, pdfEvidence,
              });
              if (qualification.status === 'EVIDENCE_READY_FOR_GOVERNED_REVIEW') qualificationBudget = 0;
            } else if (!qualificationProbe && amberValidation && qualificationBudget > 0 && verifiedAmberInstitution(source) &&
                gate1Decision === "PASS" && gate2Decision === "CANDIDATE" &&
                !priorProofUrls.has(rawRecord.canonical_url) &&
                !priorProofUrls.has(supplementaryArticleUrl(rawRecord.canonical_url, leadSource) || '')) {
              const qualificationDate = sourcePublicationDate(pageHtml)?.value || null;
              // Missing dates are still withheld but consume no second-fetch budget.
              if (qualificationDate || !qualificationProbe) qualificationBudget--;
              qualification = await qualifyAmberDocument({
                source, url: rawRecord.canonical_url, title: rawRecord.raw_title,
                publishedAt: qualificationDate,
                assessment: gate2Assessment, gate1Reason,
              });
              if (qualification.status === 'EVIDENCE_READY_FOR_GOVERNED_REVIEW') qualificationBudget = 0;
              if (qualificationProbe && "restriction" in qualification && qualification.restriction) {
                publisherRestriction = qualification.restriction.status;
                publisherRetryAfter = qualification.restriction.retryAfter || null;
                fetchErrors++;
              }
            }
            preview.push({
              ...(qualificationProbe ? { discovery_url: item.url } : {}),
              title:
                rawRecord.raw_title,

              canonical_url:
                rawRecord.canonical_url,

              source_published_at:
                rawRecord.source_published_at,

              publication_date_source:
                meta.sourcePublishedAt
                  ? meta.publicationDateSource
                  : item.indexPublishedAt
                  ? "SOURCE_INDEX_OR_FEED"
                  : "UNKNOWN",

              index_published_at:
                item.indexPublishedAt || null,

              http_status:
                rawRecord.http_status,

              gate_1: {
                decision:
                  gate1Decision,
                reason:
                  gate1Reason || null,
            },

                gate_2: {
                  decision:
                    gate2Decision,
                  assessment:
                    gate2Assessment,
            },

                  ...(qualification ? { source_qualification: qualification } : {}),
                  ...(documentEvidence ? { document_evidence: documentEvidence.audit } : {}),
                  ...(pdfEvidence ? { pdf_evidence: {
                    original_url: pdfEvidence.originalUrl,
                    retrieved_url: pdfEvidence.retrievedUrl,
                    sha256: pdfEvidence.sha256,
                    publication_date: pdfEvidence.date?.date || null,
                    date_page: pdfEvidence.date?.page || null,
                    date_excerpt: pdfEvidence.date?.excerpt || null,
                    pages: pdfEvidence.pageEvidence,
                  } } : {}),
                database_written:
                    false,
        });
            // ------------------------------------------------
            // dry_run=true:
            // fetch and parse only, NO database insert.
            // ------------------------------------------------

            return;
            }

            // M33-G1: retain evidence before processor-owned Gate 1/Gate 2.
            // Check whether this exact content already exists.
            const { data: existing, error: existingError } =
              await ctx.supabaseAdmin
                .from("intelligence_raw_ingestion")
                .select("id,ingestion_status")
                .eq("content_hash", fingerprint)
                .limit(1);

            if (existingError) throw new Error("RAW_LOOKUP_ERROR: " + existingError.message);
            const previousRaw = existing?.[0];
            if (previousRaw && previousRaw.ingestion_status !== "RAW") {
              skippedExisting++;
              return;
            }

            let rawId = previousRaw?.id;
            if (!rawId) {
              rawId = await stageRawRecord(restrictedRawInsert, { ...rawRecord, ingestion_run_id: runId });
              inserted++;
            }
            const { data: processorResult, error: processorError } =
              await ctx.supabaseAdmin.rpc("gpir_process_raw_record", { p_raw_id: rawId });
            if (processorError) {
              processingErrors++;
              throw new Error(`RAW_PROCESS_ERROR: ${processorError.message}`);
            }
            const result = String(processorResult || "UNKNOWN");
            if (result === "REVIEW") reviewCount++;
            if (result === "CANDIDATE") pendingCandidateCount++;
            if (result.startsWith("REJECT:GATE1")) gate1RejectedCount++;
            if (result.startsWith("REJECT:GATE2")) gate2RejectedCount++;

          } catch (pageError) {
            fetchErrors++;

            preview.push({
              url: item.url,
              type: "PAGE_PROCESSING_ERROR",
              error:
                pageError instanceof Error
                  ? pageError.message
                  : String(pageError),
            });
          }
          }));
        }

        if (runId) {
          const rejectedCount = gate1RejectedCount + gate2RejectedCount;
          const completedStatus = fetchErrors || processingErrors ? (inserted || deferredMediaLeads.length ? "PARTIAL" : "FAILED") : "SUCCESS";
          const { error: completionError } = await ctx.supabaseAdmin
            .from("intelligence_ingestion_runs")
            .update({
              completed_at: new Date().toISOString(), run_status: completedStatus,
              records_discovered: selected.length, records_candidate: reviewCount + pendingCandidateCount,
              records_rejected: rejectedCount, records_published: 0,
              error_message: publisherRestriction ? `ARTICLE_FETCH_FAILED_HTTP_${publisherRestriction}` :
                fetchErrors || processingErrors ? `fetch_errors=${fetchErrors}; processing_errors=${processingErrors}` : null,
              metadata: {
                milestone: "M33-G1-6E", canary: true, source_id: runSourceId, dry_run: dryRun,
                ...(qualificationProbe ? { qualification_probe: true } : {}),
                max_page_fetches: paymentsHistoryWindow ? MAX_BACKFILL_PAGE_FETCHES : MAX_PAGE_FETCHES,
                start_datetime: payload.start_datetime || null, end_datetime: payload.end_datetime || null,
                ...(paymentsHistoryWindow ? { window_truncated: windowTruncated } : {}),
                ...(publisherRetryAfter ? { retry_after: publisherRetryAfter } : {}),
                links_discovered: routedDiscoveries.length,
                ...(requestedSource === GDELT_SOURCE_ID && eventAlertHash && payload.gdelt_event_anchors ? {
                  event_alert_hash: eventAlertHash,
                  event_search_leads: discovered.map(item => ({ url: item.url, title: item.title, discovery: item.discovery })),
                  unmatched_publisher_sources: unmatchedPublisherSources,
                } : {}),
                unseen_remaining: Math.max(0, unseenDiscoveryCount - attemptedPages),
                fetched_count: attemptedPages - fetchErrors, raw_inserted_count: inserted,
                pdf_deferred_count: deferredPdfCount,
                ...(deferredMediaLeads.length ? { deferred_media_leads: deferredMediaLeads.map(lead => ({...lead,
                  status: "UNVERIFIED", reason: "GOVERNED_BINARY_EXTRACTION_PENDING"})) } : {}),
                acquisition_dispositions: preview.slice(0, 10),
                review_count: reviewCount, pending_candidate_count: pendingCandidateCount,
                gate1_rejected_count: gate1RejectedCount, gate2_rejected_count: gate2RejectedCount,
                duplicate_skipped_count: skippedExisting, fetch_error_count: fetchErrors,
                processing_error_count: processingErrors,
              },
            }).eq("id", runId);
          if (completionError) throw new Error(`RUN_COMPLETE_ERROR: ${completionError.message}`);
        }

        // ----------------------------------------------------
        // 7. Return controlled diagnostic
        // ----------------------------------------------------

        return Response.json({
          ok: true,

          milestone: "M33-G1-6E",

          mode:
            qualificationProbe ? "QUALIFICATION_PROBE_RUN_RECEIPT" : dryRun
              ? "DRY_RUN_NO_DATABASE_WRITES"
              : "RAW_STAGING_WRITE",

          source: {
            source_id:
              source.source_id,
            source_name:
              source.source_name,
            index_url:
              indexUrl,
            discovery_url:
              discoveryUrl,
            discovery_type:
              "NEWS_INDEX",
            parser_profile:
              source.parser_profile,
          },
          statistics: {
            links_discovered:
              discovered.length,
              unmatched_publisher_sources:
                unmatchedPublisherSources,
            pages_selected:
              selected.length,
            unseen_remaining:
              Math.max(0, unseenDiscoveryCount - attemptedPages),
            ...(paymentsHistoryWindow ? { window_truncated: windowTruncated } : {}),
            raw_records_inserted:
              inserted,
            duplicates_skipped:
              skippedExisting,
            fetch_errors:
              fetchErrors,
          },

          preview,
          aa_stages: aaScout ? ["SCOUT", "INDEPENDENT_VALIDATION"] : [],
          aa_attempts: aaScout?.attempts || [],

          safety: {
            global_announcements_modified:
              false,
            publication_attempted:
              false,
            cron_scheduled:
              false,
          },

          started_at:
            startedAt,

          completed_at:
            new Date().toISOString(),
        });

      } catch (error) {
        if (runId) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          await ctx.supabaseAdmin.from("intelligence_ingestion_runs").update({
            completed_at: new Date().toISOString(), run_status: "FAILED",
            records_published: 0, error_message: errorMessage,
            metadata: { milestone: "M33-G1-6E", canary: true, source_id: runSourceId, dry_run: dryRun, max_page_fetches: MAX_PAGE_FETCHES, ...(qualificationProbe ? { qualification_probe: true } : {}), raw_inserted_count: inserted, duplicate_skipped_count: skippedExisting, fetch_error_count: fetchErrors, processing_error_count: processingErrors, ...windowCheckpoint, ...(gdeltRetryAfterAt ? { gdelt_retry_after_at: gdeltRetryAfterAt } : {}), ...(publisherRetryAfter ? { retry_after: publisherRetryAfter } : {}) },
          }).eq("id", runId);
        }
        console.error("GPIR M33-F5 failure:", error);

        return Response.json(
          {
            ok: false,
            milestone: "M33-G1-6E",
            error:
              error instanceof Error
                ? error.message
                : String(error),
            started_at:
              startedAt,
            failed_at:
              new Date().toISOString(),
          },
          { status: 500 },
        );
      } finally {
        if (sourceClaimHeld && sourceClaimToken && runSourceId) {
          const { error: releaseError } = await ctx.supabaseAdmin.rpc(
            "gpir_release_intelligence_source_run",
            { p_source_id: runSourceId, p_claim_token: sourceClaimToken },
          );
          if (releaseError) {
            // The finite database lease still prevents a permanent block.
            console.error("GPIR M33-G1 source-claim release failure:", releaseError.message);
          }
        }
      }
    },
  ),
};

