"""Isolated deterministic RSS relay; no FX or existing graph dependencies."""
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
from urllib.parse import urlparse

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
}
PATTERNS = {k: re.compile(r"\b(?:" + v + r")\b", re.I) for k,v in KEYWORDS.items()}
CONTEXT = re.compile(r"\b(?:payments?|banking|banks?|fintech|remittances?|money transfers?|financial services|stablecoins?|cbdcs?|digital wallets?)\b", re.I)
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
        return True, [{"entry": dict(e), "name": name, "region": config["region"]}
                      for e in feed.entries]
    except Exception as exc:
        logging.warning("Feed %s unavailable: %s", name, type(exc).__name__)
        return False, []

def observe_feeds(state: RelayState):
    sources = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(lambda item: fetch_one(*item), sources.items()))
    count = sum(ok for ok, _ in results)
    if not count:
        raise RuntimeError("No successful RSS acquisitions")
    return {"observed": [row for _, rows in results for row in rows],
            "successful_feeds": count}

OFFICIAL_DOMAINS = ("bis.org", "ecb.europa.eu", "federalreserve.gov",
                    "mas.gov.sg", "rbi.org.in", "bankofengland.co.uk", "bcb.gov.br")

def official_domain(url):
    parsed = urlparse(url or "")
    host = (parsed.hostname or "").lower().rstrip(".")
    return parsed.scheme == "https" and not parsed.username and not parsed.password and any(
        host == domain or host.endswith("." + domain) for domain in OFFICIAL_DOMAINS)

def publisher_key(name):
    return re.sub(r"[^\w]+", "", unicodedata.normalize("NFKC", name).casefold())

def validate_and_tag(state: RelayState):
    now = datetime.now(timezone.utc)
    unique = {}
    outlets = {}
    official = {}
    for item in state["observed"]:
        entry = item["entry"]
        headline = clean(entry.get("title"))
        summary = clean(entry.get("summary"))
        url = entry.get("link", "")
        stamp = entry.get("published_parsed")
        parsed = urlparse(url)
        if not headline or parsed.scheme != "https" or not parsed.hostname or parsed.username:
            continue
        try:
            published = datetime.fromtimestamp(calendar.timegm(stamp), timezone.utc) if stamp else now
        except (ValueError, OverflowError, TypeError):
            continue
        if not now - timedelta(hours=168) <= published <= now:
            continue
        content = headline + " " + summary
        matches = [k for k,p in PATTERNS.items() if p.search(content)]
        if not matches:
            continue
        region = next((k for k,p in REGIONS.items() if re.search(r"\b(?:" + p + r")\b", content, re.I)), item["region"])
        source = entry.get("source") or {}
        publisher = clean(source.get("title")) if isinstance(source, dict) else ""
        publisher = publisher or item["name"]
        if item["name"].startswith("Google News ") and headline.casefold().endswith((" - " + publisher).casefold()):
            headline = headline[:-(len(publisher) + 3)].strip()
        digest = hashlib.sha256(unicodedata.normalize("NFKC", headline).casefold().encode()).hexdigest()
        if not publisher.startswith("Google News "):
            source_link = source.get("href", "") if isinstance(source, dict) else ""
            source_host = (urlparse(source_link or url).hostname or "").lower()
            source_host = source_host.removeprefix("www.")
            key = publisher_key(publisher)
            if key and source_host and source_host != "news.google.com":
                outlets.setdefault(digest, {})[key] = (publisher, source_host)
            if official_domain(url):
                official.setdefault(digest, set()).add(publisher)
        row = dict(headline_hash=digest, region=region, category=matches[0],
                   matched_keywords=matches, headline=headline, summary=summary[:500],
                   source_name=publisher, source_url=url, published_at=published.isoformat())
        if digest not in unique or row["published_at"] > unique[digest]["published_at"]:
            unique[digest] = row
    for digest, row in unique.items():
        evidence = list(outlets.get(digest, {}).values())
        names = sorted({name for name, _ in evidence})
        hosts = {host for _, host in evidence}
        if official.get(digest):
            label = "[VALIDATED]"
            basis = "Official source: " + ", ".join(sorted(official[digest]))
        elif len(names) >= 2 and len(hosts) >= 2:
            label = "[VALIDATED]"
            basis = "Matching headlines from distinct publisher names and domains: " + ", ".join(names) + ". Syndication and editorial independence not independently established"
        else:
            label = "[DEVELOPING]"
            basis = "Single-source or insufficient corroboration"
        row["summary"] = (label + " " + basis + ". " + row["summary"])[:500]
        row["source_name"] = label + " " + row["source_name"]
    return {"alerts": sorted(unique.values(), key=lambda r:r["published_at"], reverse=True)}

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
    for offset in range(0, len(rows), 100):
        response = requests.post(endpoint, params={"on_conflict":"headline_hash"},
                                 headers=headers, json=rows[offset:offset+100], timeout=(5,30))
        response.raise_for_status()
    cutoff = (datetime.now(timezone.utc)-timedelta(hours=168)).isoformat()
    response = requests.get(endpoint, headers=headers, params={
        "select":"headline_hash,region,category,matched_keywords,headline,summary,source_name,source_url,published_at",
        "published_at":"gte."+cutoff,"order":"published_at.desc,headline_hash.asc","limit":"50"}, timeout=(5,30))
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
    graph.add_node("validate_and_tag", validate_and_tag)
    graph.add_node("publish_and_backup", publish_and_backup)
    graph.add_edge(START, "observe_feeds")
    graph.add_edge("observe_feeds", "validate_and_tag")
    graph.add_edge("validate_and_tag", "publish_and_backup")
    graph.add_edge("publish_and_backup", END)
    graph.compile().invoke({"observed": [], "alerts": [], "successful_feeds": 0})
