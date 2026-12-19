"""Collect supplementary RSS discovery leads and maintain their recovery snapshot."""
import base64
import calendar
import hashlib
import html
import json
import logging
import os
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import TypedDict
from urllib.parse import urlparse, parse_qsl, urlencode, urlunparse

import feedparser
import requests
from langgraph.graph import StateGraph, START, END

ROOT = Path(__file__).resolve().parent
KEYWORDS = {
    "Remittances": r"remittances?|money transfers?",
    "Cross-Border": r"cross[- ]border",
    "Payments": r"payments?",
    "Fintech": r"fintech",
    "PAAS": r"paas|payments? as a service",
    "TAAS": r"taas|treasury as a service",
    "SAAS": r"saas|software as a service",
    "CAAS": r"caas|cards? as a service",
    "BAAS": r"baas|banking as a service",
    "POBO": r"pobo|payments? on behalf of",
    "COBO": r"cobo|collections? on behalf of",
    "Aggregators": r"aggregators?",
    "Fintech Licensing": r"fintech licen[cs](?:e|es|ing)",
    "Corporate": r"corporate",
    "Diaspora": r"diaspora",
    "Immigrants/Migrants": r"immigrants?|migrants?",
    "Money Movement": r"money movements?",
    "Digital Wallets": r"digital wallets?|mobile wallets?",
    "Super Apps": r"super[- ]?apps?",
    "BNPL": r"bnpl|buy now[, ]+pay later",
    "APM": r"apms?|alternative payment methods?",
    "Cards": r"cards?",
    "Payment Gateway": r"payment gateways?",
    "Inwards/Outwards Payments": r"(?:inward|outward|inbound|outbound)s? payments?",
    "Blockchain": r"blockchain",
    "Agentic AI": r"agentic ai",
    "Web3": r"web[ -]?3",
    "Checkout": r"checkout",
    "Stablecoins": r"stablecoins?",
    "CBDC": r"cbdcs?|central bank digital currenc(?:y|ies)",
    "Payment Networks": r"payment (?:networks?|rails?|infrastructure)|instant payments?",
    "Banking Associations": r"banking associations?|financial services associations?|neobanks?",
    "Regulation and AML": r"payment (?:regulation|licen[cs]ing|fraud)|anti.money laundering|aml",
    "Settlement and Treasury": r"settlement|treasury|correspondent banking|liquidity management",
    "Digital Assets": r"crypto payments?|tokenized deposits?|tokenised deposits?",
    "Acquiring": r"merchant acquiring|payment processors?",
}
PATTERNS = {k: re.compile(r"\b(?:" + v + r")\b", re.I) for k,v in KEYWORDS.items()}
CONTEXT = re.compile(r"\b(?:payments?|banking|banks?|fintech|remittances?|money transfers?|financial services|stablecoins?|cbdcs?|digital wallets?)\b", re.I)
ZONED_TIME = re.compile(r"\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|GMT|UTC|[+-]\d{2}:?\d{2})$", re.I)
REGIONS = {
    "GCC": r"Saudi Arabia|UAE|United Arab Emirates|Qatar|Kuwait|Bahrain|Oman",
    "SOUTH ASIA": r"India|Pakistan|Bangladesh|Nepal|Sri Lanka|Bhutan|Maldives",
    "CIS": r"Kazakhstan|Kyrgyzstan|Uzbekistan|Tajikistan|Armenia|Belarus|Russia|Azerbaijan",
    "LATAM": r"Brazil|Mexico|Argentina|Chile|Colombia|Peru|Latin America",
    "AFRICA": r"Africa|Kenya|Nigeria|Ghana|South Africa|Uganda|Tanzania",
    "MENA": r"MENA|Egypt|Morocco|Tunisia|Jordan|Lebanon|Middle East",
    "MEA": r"MEA|Middle East and Africa",
    "APAC": r"APAC|Singapore|Malaysia|Indonesia|Thailand|Vietnam|Philippines|Japan|China|Australia|Hong Kong",
    "NORTH AMERICA": r"United States|Canada|North America",
    "EUROPE": r"Europe|European Union|United Kingdom|Germany|France|Italy|Spain",
}
class RelayState(TypedDict, total=False):
    observed: list[dict]
    alerts: list[dict]
    successful_feeds: int

def clean(value):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", str(value or ""))).split())

def fetch_one(name, config):
    try:
        url = config["url"]
        if urlparse(url).scheme != "https":
            raise ValueError("HTTPS required")
        with requests.get(url, timeout=(5, 20), stream=True,
                          headers={"User-Agent": "GPIR-Alerts/1.0"}) as response:
            response.raise_for_status()
            body = bytearray()
            for chunk in response.iter_content(65536):
                body.extend(chunk)
                if len(body) > 5_000_000:
                    raise ValueError("Feed exceeds size limit")
        feed = feedparser.parse(bytes(body))
        if not feed.version:
            raise ValueError("Not a recognized RSS/Atom feed")
        return True, [{"entry": dict(e), "name": name, "region": config["region"],
                       "history_start": config.get("history_start"), "history_end": config.get("history_end")}
                      for e in feed.entries]
    except Exception as exc:
        logging.warning("Feed %s unavailable: %s", name, type(exc).__name__)
        return False, []

def institutional_discovery_sources(sources, registry, slot):
    topics = sorted((name, config) for name, config in sources.items()
                    if name.startswith("Google News GLOBAL P1 ") and config.get("p1_discovery")
                    and not config.get("p1_editorial_focus"))
    targets = set()
    for source in registry:
        if (source.get("sourceTrustStatus") != "VERIFIED_OFFICIAL"
                or not isinstance(source.get("country"), str) or not source["country"].strip()
                or not re.search(r"central bank|regulator|regulatory|monetary authority",
                                 source.get("sourceType", ""), re.I)):
            continue
        for domain in source.get("officialDomains") or []:
            if (isinstance(domain, str) and len(domain) <= 253
                    and re.fullmatch(r"[a-z][a-z0-9.-]*\.[a-z]{2,}", domain, re.I)
                    and ".." not in domain and not re.search(r"\.(?:local|internal|test|invalid)$", domain, re.I)):
                targets.add((source["country"], domain.lower()))
    targets = sorted(targets)
    if not targets or not topics:
        return []
    selected = []
    for offset in range(2):
        index = slot * 2 + offset
        country, domain = targets[(index // len(topics)) % len(targets)]
        name, config = topics[index % len(topics)]
        parsed = urlparse(config["url"])
        if parsed.scheme != "https" or parsed.netloc != "news.google.com":
            raise ValueError("Institutional search requires the configured Google News endpoint")
        params = dict(parse_qsl(parsed.query))
        params["q"] = f'({params["q"]}) site:{domain}'
        selected.append((name + " institutional", dict(config,
                         url=urlunparse(parsed._replace(query=urlencode(params))),
                         jurisdiction=country)))
    return selected

def rotating_slice(items, slot, width):
    if not items or width <= 0:
        return []
    return [items[(slot * width + offset) % len(items)]
            for offset in range(min(width, len(items)))]

def history_discovery_sources(items, slot, width, months):
    if not items or width <= 0 or months <= 0:
        return []
    selected = []
    for offset in range(min(width, len(items))):
        index = slot * width + offset
        name, cfg = items[index % len(items)]
        month = (index // len(items)) % months
        start = datetime(2025 + month // 12, month % 12 + 1, 1, tzinfo=timezone.utc)
        end = datetime(2025 + (month + 1) // 12, (month + 1) % 12 + 1, 1, tzinfo=timezone.utc)
        parsed = urlparse(cfg["url"])
        params = dict(parse_qsl(parsed.query))
        params["q"] += f" after:{(start-timedelta(days=1)).date()} before:{end.date()}"
        selected.append((name + " HISTORY", dict(cfg,
            url=urlunparse(parsed._replace(query=urlencode(params))),
            history_start=start.isoformat(), history_end=end.isoformat())))
    return selected

def scheduled_discovery_sources(sources, registry, now):
    # The original eight additional live and four historical slots remain the
    # hard limits. Reuse the current rotation for explicit dashboard subjects.
    # All other direct and worldwide feeds remain active/rotational.
    slot = int(now.timestamp()) // 1200
    broad = sorted((name, cfg) for name, cfg in sources.items()
                   if cfg.get("p1_discovery") and not cfg.get("p1_editorial_focus"))
    editorial = sorted((name, cfg) for name, cfg in sources.items()
                       if cfg.get("p1_discovery") and cfg.get("p1_editorial_focus"))
    active = [(name, cfg) for name, cfg in sources.items() if not cfg.get("p1_discovery")]
    institutional = institutional_discovery_sources(sources, registry, slot)
    focused = rotating_slice(editorial, slot, min(2, len(editorial)))
    active.extend(rotating_slice(broad, slot, 8 - len(institutional) - len(focused)))
    active.extend(focused)
    active.extend(institutional)
    months = (now.year - 2025) * 12 + now.month - 1
    focus_history_width = min(2, len(editorial))
    active.extend(history_discovery_sources(broad, slot, 4 - focus_history_width, months))
    active.extend(history_discovery_sources(editorial, slot, focus_history_width, months))
    return active

def observe_feeds(state: RelayState):
    sources = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    registry = json.loads((ROOT / "assets/data/trusted-sources.json").read_text(encoding="utf-8"))["registry"]
    active = scheduled_discovery_sources(sources, registry, datetime.now(timezone.utc))
    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(lambda item: fetch_one(*item), active))
    count = sum(ok for ok, _ in results)
    if not count:
        raise RuntimeError("No successful RSS acquisitions")
    return {"observed": [row for _, rows in results for row in rows],
            "successful_feeds": count}

def tag_discoveries(state: RelayState):
    now = datetime.now(timezone.utc)
    unique = {}
    for item in state["observed"]:
        entry = item["entry"]
        headline = clean(entry.get("title"))
        summary = clean(entry.get("summary"))
        url = entry.get("link", "")
        declared = str(entry.get("published") or "").strip()
        stamp = entry.get("published_parsed") if ZONED_TIME.search(declared) else None
        parsed = urlparse(url)
        if not headline or parsed.scheme != "https" or not parsed.hostname or parsed.username:
            continue
        if parsed.hostname == "news.google.com":
            # Use an explicit article link when supplied. A publisher homepage
            # and an opaque aggregator reference cannot identify the article.
            for link in entry.get("links", []):
                alternative = urlparse(link.get("href", ""))
                if (link.get("rel") == "alternate" and alternative.scheme == "https"
                    and alternative.hostname not in (None, "news.google.com")
                    and not alternative.username and alternative.path.strip("/")):
                    url = alternative.geturl()
                    break
        try:
            published = datetime.fromtimestamp(calendar.timegm(stamp), timezone.utc) if stamp else None
        except (ValueError, OverflowError, TypeError):
            continue
        if item.get("history_start"):
            if not published or not datetime.fromisoformat(item["history_start"]) <= published < datetime.fromisoformat(item["history_end"]):
                continue
        elif published and not now - timedelta(hours=168) <= published <= now:
            continue
        content = headline + " " + summary
        matches = [k for k,p in PATTERNS.items() if p.search(content)]
        if not matches:
            # Preserve direct official/feed documents for downstream content-level
            # qualification; a missing headline keyword is not a relevance verdict.
            if parsed.hostname == "news.google.com" and not item.get("history_start"):
                continue
            matches = ["Unclassified"]
        region = next((k for k,p in REGIONS.items() if re.search(r"\b(?:" + p + r")\b", content, re.I)), item["region"])
        source = entry.get("source") or {}
        publisher = clean(source.get("title")) if isinstance(source, dict) else ""
        publisher = publisher or item["name"]
        if item["name"].startswith("Google News ") and headline.casefold().endswith((" - " + publisher).casefold()):
            headline = headline[:-(len(publisher) + 3)].strip()
        # Distinct publisher URLs must survive even when headlines are identical.
        identity = unicodedata.normalize("NFKC", urlparse(url)._replace(fragment="").geturl())
        digest = hashlib.sha256(identity.encode()).hexdigest()
        row = dict(headline_hash=digest, region=region, category=matches[0],
                   matched_keywords=matches, headline=headline, summary=summary[:500],
                   source_name="[DEVELOPING] " + publisher, source_url=url,
                   published_at=published.isoformat() if published else None)
        if digest not in unique or (row["published_at"] or "") > (unique[digest]["published_at"] or ""):
            unique[digest] = row
    return {"alerts": sorted(unique.values(), key=lambda r:r["published_at"] or "", reverse=True)}


def original_google_article(url):
    """Resolve only Google-controlled responses; never fetch arbitrary redirect targets."""
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.netloc != "news.google.com":
        return None
    def leaf(value):
        try:
            u = urlparse(value)
            if (u.scheme == "https" and u.hostname and not u.username and not u.password
                    and not u.port and u.hostname != "news.google.com"
                    and not u.hostname.endswith(".google.com")
                    and re.fullmatch(r"[a-z][a-z0-9.-]*\.[a-z]{2,}", u.hostname)
                    and not re.search(r"\.(local|internal|localhost|test|invalid)$", u.hostname)
                    and u.path.strip("/")):
                return u._replace(fragment="").geturl()
        except ValueError:
            pass
        return None
    # Older Google News identifiers include the publisher URL in a protobuf field.
    token = parsed.path.rstrip("/").rsplit("/", 1)[-1]
    try:
        decoded = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
        if decoded.startswith(b"\x08\x13\x22"):
            pos, length, shift = 3, 0, 0
            while pos < len(decoded) and shift < 28:
                byte = decoded[pos]
                pos += 1
                length |= (byte & 127) << shift
                if not byte & 128:
                    break
                shift += 7
            candidate = leaf(decoded[pos:pos+length].decode("utf-8"))
            if candidate:
                return candidate
    except (ValueError, UnicodeError):
        pass
    # Respect rate limits and access restrictions. Do not follow a publisher
    # redirect here; the existing governed fetcher independently checks it.
    try:
        with requests.get(url, timeout=(3, 5), allow_redirects=False, stream=True,
                          headers={"User-Agent": "GPIR-Alerts/1.0"}) as response:
            if response.status_code in (301, 302, 303, 307, 308):
                return leaf(response.headers.get("Location", ""))
            if response.status_code == 200:
                # Some public article pages expose the original link as
                # canonical or og:url metadata. Read bounded HTML only.
                content = bytearray()
                for chunk in response.iter_content(16384):
                    content.extend(chunk)
                    if len(content) >= 262144:
                        break
                from html.parser import HTMLParser
                class PublisherMetadata(HTMLParser):
                    def __init__(self):
                        super().__init__()
                        self.urls = []
                    def handle_starttag(self, tag, attrs):
                        values = dict(attrs)
                        if tag == "link" and "canonical" in values.get("rel", "").lower().split():
                            self.urls.append(values.get("href", ""))
                        if tag == "meta" and values.get("property", "").lower() == "og:url":
                            self.urls.append(values.get("content", ""))
                parser = PublisherMetadata()
                parser.feed(content.decode("utf-8", errors="replace"))
                candidates = {candidate for value in parser.urls if (candidate := leaf(value))}
                if len(candidates) == 1:
                    return candidates.pop()
    except requests.RequestException:
        pass
    return None

def headline_identity(value):
    # Exact normalized headline matching is a retrieval hint, never corroboration.
    return " ".join(re.findall(r"\w+", unicodedata.normalize("NFKC", value).casefold()))

def resolve_from_direct_feeds(row, direct):
    key = headline_identity(row["headline"])
    if len(key.split()) < 5:
        return None
    # A direct feed's original link is more useful than an intermediary URL.
    # Keep each publisher's own source name and date; never transplant the
    # aggregator timestamp onto a different publisher article.
    return direct.get((key, headline_identity(row["source_name"])))

def resolve_discovery_batch(rows):
    # Preserve opaque leads on failure; resolved URLs remain discovery only.
    # Cap network work so a blocked provider cannot stall the existing cycle.
    opaque = [row for row in rows if urlparse(row["source_url"]).hostname == "news.google.com"]
    direct = {}
    for row in rows:
        u = urlparse(row["source_url"])
        if u.hostname != "news.google.com" and u.scheme == "https" and u.path.strip("/"):
            direct.setdefault((headline_identity(row["headline"]), headline_identity(row["source_name"])), row)
    matched = [row for row in opaque if resolve_from_direct_feeds(row, direct)]
    logging.info("Alternative direct-feed matches: %d/%d", len(matched), len(opaque))
    opaque = [row for row in opaque if not resolve_from_direct_feeds(row, direct)]
    current = [row for row in opaque if row.get("published_at") and
               row["published_at"] >= (datetime.now(timezone.utc)-timedelta(days=7)).isoformat()]
    historical = [row for row in opaque if row not in current]
    # Rotate retry selection within the bounded backlog; opaque failures must not starve later leads.
    slot = int(datetime.now(timezone.utc).timestamp()) // 1200
    def rotating(items):
        if not items:
            return []
        start = slot * 12 % len(items)
        return (items[start:] + items[:start])[:12]
    selected = rotating(current) + rotating(historical)
    with ThreadPoolExecutor(max_workers=6) as pool:
        resolved = list(pool.map(lambda row: original_google_article(row["source_url"]), selected))
    additions = []
    for row, url in zip(selected, resolved):
        if not url:
            continue
        additions.append(dict(row, source_url=url,
            headline_hash=hashlib.sha256(unicodedata.normalize("NFKC", url).encode()).hexdigest()))
    logging.info("Publisher resolution: %d/%d discovery leads resolved", len(additions), len(selected))
    return list({row["headline_hash"]: row for row in rows + additions}.values())

def publish_and_backup(state: RelayState):
    base = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if urlparse(base).scheme != "https" or not key:
        raise RuntimeError("Invalid Supabase configuration")
    endpoint = base + "/rest/v1/gpir_alerts"
    headers = {"apikey": key, "Authorization": "Bearer " + key,
               "Content-Type": "application/json",
               "Prefer": "resolution=ignore-duplicates,return=minimal"}
    rows = state["alerts"]
    # Include previously persisted opaque leads in the same bounded resolver.
    # Read both opaque and original publisher leads, independently. A fixed
    # oldest-200 slice starves later discoveries; rotate the bounded page.
    # Existing direct leads provide exact-title alternatives even if their feed
    # is unavailable in the current cycle.
    cutoff = (datetime.now(timezone.utc)-timedelta(days=7)).isoformat()
    fields = "headline_hash,region,category,matched_keywords,headline,summary,source_name,source_url,published_at"
    slot = int(datetime.now(timezone.utc).timestamp()) // 1200
    opaque_rows = []
    direct_rows = []
    for operator, target in [("like", opaque_rows), ("not.like", direct_rows)]:
        params = {"select": fields,
                  "source_url": operator+".https://news.google.com/*",
                  "discovered_at": "gte."+cutoff,
                  "order": "discovered_at.desc,headline_hash.asc", "limit": "200"}
        read_headers = dict(headers, Prefer="count=exact")
        response = requests.get(endpoint, headers=read_headers, params=params, timeout=(5, 15))
        response.raise_for_status()
        total = response.headers.get("Content-Range", "").rsplit("/", 1)[-1]
        if total.isdigit() and int(total) > 200:
            pages = (int(total)+199)//200
            page = slot % pages
            if page:
                response = requests.get(endpoint, headers=headers,
                    params=dict(params, offset=str(page*200)), timeout=(5, 15))
                response.raise_for_status()
        target.extend(response.json())
    backlog_rows = opaque_rows + direct_rows
    combined = list({r["headline_hash"]: r for r in backlog_rows+rows}.values())
    resolved = resolve_discovery_batch(combined)
    # Do not reinsert the previously persisted opaque backlog on every cycle.
    backlog_keys = {r["headline_hash"] for r in backlog_rows}
    new_keys = {r["headline_hash"] for r in rows}
    rows = [r for r in resolved if r["headline_hash"] not in backlog_keys or r["headline_hash"] in new_keys]
    for offset in range(0, len(rows), 100):
        response = requests.post(endpoint, params={"on_conflict":"headline_hash"},
                                 headers=headers, json=rows[offset:offset+100], timeout=(5,30))
        response.raise_for_status()
    cutoff = (datetime.now(timezone.utc)-timedelta(hours=168)).isoformat()
    response = requests.get(endpoint, headers=headers, params={
        "select": "headline_hash,region,category,matched_keywords,headline,summary,source_name,source_url,published_at,discovered_at",
        "or": f"(discovered_at.gte.{cutoff},and(discovered_at.is.null,published_at.gte.{cutoff}))",
        "order": "discovered_at.desc.nullslast,published_at.desc.nullslast,headline_hash.asc",
        "limit": "50",
    }, timeout=(5,30))
    response.raise_for_status()
    backup = ROOT / "backup-alerts.json"
    temporary = backup.with_suffix(".tmp")
    temporary.write_text(json.dumps(response.json(), ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
    temporary.replace(backup)
    logging.info("Matched %d alerts; %d feeds succeeded", len(rows), state["successful_feeds"])
    return {"alerts": rows}

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    graph = StateGraph(RelayState)
    graph.add_node("observe_feeds", observe_feeds)
    graph.add_node("tag_discoveries", tag_discoveries)
    graph.add_node("publish_and_backup", publish_and_backup)
    graph.add_edge(START, "observe_feeds")
    graph.add_edge("observe_feeds", "tag_discoveries")
    graph.add_edge("tag_discoveries", "publish_and_backup")
    graph.add_edge("publish_and_backup", END)
    graph.compile().invoke({"observed": [], "alerts": [], "successful_feeds": 0})
