import base64
import json
from datetime import datetime, timedelta, timezone
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlparse

root = Path(__file__).resolve().parents[1]
sys.modules.setdefault("feedparser", types.ModuleType("feedparser"))
sys.modules.setdefault("requests", types.ModuleType("requests"))
graph = types.ModuleType("langgraph.graph")
graph.StateGraph = object
graph.START = "START"
graph.END = "END"
sys.modules.setdefault("langgraph", types.ModuleType("langgraph"))
sys.modules.setdefault("langgraph.graph", graph)
spec = importlib.util.spec_from_file_location("alerts_relay_graph", root / "alerts_relay_graph.py")
relay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(relay)


class InstitutionalDiscoveryTest(unittest.TestCase):
    def setUp(self):
        self.sources = {
            "Google News GLOBAL P1 Regulation": {
                "region": "GLOBAL", "p1_discovery": True,
                "url": "https://news.google.com/rss/search?q=payment+licensing",
            },
            "Google News GLOBAL P1 Digital assets": {
                "region": "GLOBAL", "p1_discovery": True,
                "url": "https://news.google.com/rss/search?q=stablecoin+OR+CBDC",
            },
        }
        self.registry = [
            {"sourceTrustStatus": "VERIFIED_OFFICIAL", "sourceType": "Central Bank",
             "country": "India", "officialDomains": ["rbi.org.in"]},
            {"sourceTrustStatus": "VERIFIED_OFFICIAL", "sourceType": "Regulator",
             "country": "Singapore", "officialDomains": ["mas.gov.sg"]},
            {"sourceTrustStatus": "DISCOVERY_ONLY", "sourceType": "Central Bank",
             "country": "A", "officialDomains": ["spoof.gov"]},
            {"sourceTrustStatus": "VERIFIED_OFFICIAL", "sourceType": "Central Bank",
             "country": "A", "officialDomains": ["spoof.gov.evil.test"]},
        ]

    def test_domain_and_topic_rotate_without_promoting_index_results(self):
        first = relay.institutional_discovery_sources(self.sources, self.registry, 0)
        second = relay.institutional_discovery_sources(self.sources, self.registry, 1)
        self.assertEqual(len(first), 2)
        self.assertEqual({cfg["jurisdiction"] for _, cfg in first}, {"India"})
        self.assertEqual({cfg["jurisdiction"] for _, cfg in second}, {"Singapore"})
        queries = [parse_qs(urlparse(cfg["url"]).query)["q"][0] for _, cfg in first]
        self.assertTrue(all("site:rbi.org.in" in query for query in queries))
        self.assertTrue(any("CBDC" in query for query in queries))
        self.assertTrue(any("licensing" in query for query in queries))
        self.assertTrue(all(cfg["p1_discovery"] for _, cfg in first))

    def test_dashboard_subject_rotation_preserves_existing_live_and_history_budgets(self):
        sources = json.loads((root / "sources.json").read_text(encoding="utf-8"))
        focused = {name for name, cfg in sources.items() if cfg.get("p1_editorial_focus")}
        self.assertEqual(len(focused), 14)
        base = {name for name, cfg in sources.items() if not cfg.get("p1_discovery")}
        seen = set()
        seen_history = set()
        beginning = datetime(2026, 12, 19, tzinfo=timezone.utc)
        for cycle in range(7):
            active = relay.scheduled_discovery_sources(
                sources, self.registry, beginning + timedelta(minutes=20 * cycle))
            live = [(name, cfg) for name, cfg in active if cfg.get("p1_discovery") and not cfg.get("history_start")]
            historical = [(name, cfg) for name, cfg in active if cfg.get("history_start")]
            self.assertEqual(len(live), 8)
            self.assertEqual(len(historical), 4)
            self.assertTrue(base.issubset({name for name, _ in active}))
            self.assertEqual(sum(bool(cfg.get("jurisdiction")) for _, cfg in live), 2)
            self.assertEqual(sum(bool(cfg.get("p1_editorial_focus")) for _, cfg in live), 2)
            self.assertEqual(sum(bool(cfg.get("p1_editorial_focus")) for _, cfg in historical), 2)
            seen.update(name for name, cfg in live if cfg.get("p1_editorial_focus"))
            seen_history.update(name.removesuffix(" HISTORY") for name, cfg in historical if cfg.get("p1_editorial_focus"))
            for name, cfg in historical:
                self.assertGreaterEqual(cfg["history_start"], "2025-01-01")
                self.assertLess(cfg["history_start"], cfg["history_end"])
                self.assertIn(" after:", parse_qs(urlparse(cfg["url"]).query)["q"][0])
                self.assertIn(" before:", parse_qs(urlparse(cfg["url"]).query)["q"][0])
        self.assertEqual(seen, focused)
        self.assertEqual(seen_history, focused)

    def test_google_original_url_is_a_lead_not_a_publisher_fetch(self):
        original = "https://rbi.org.in/news/payments"
        data = original.encode()
        token = base64.urlsafe_b64encode(b"\x08\x13\x22" + bytes([len(data)]) + data).decode().rstrip("=")
        self.assertEqual(relay.original_google_article("https://news.google.com/rss/articles/" + token), original)
        self.assertIsNone(relay.original_google_article("https://news.google.com.evil.example/" + token))


    def test_exact_title_alternative_requires_same_publisher(self):
        row = {"headline": "New cross border payment service launches today",
               "source_name": "[DEVELOPING] Publisher A"}
        direct = {(relay.headline_identity(row["headline"]),
                   relay.headline_identity(row["source_name"])): {"source_url": "https://publisher.example/news/story"}}
        self.assertIsNotNone(relay.resolve_from_direct_feeds(row, direct))
        self.assertIsNone(relay.resolve_from_direct_feeds(dict(row, source_name="[DEVELOPING] Publisher B"), direct))

    def test_public_metadata_resolution_remains_discovery_only(self):
        from unittest.mock import patch, MagicMock
        response = MagicMock()
        response.status_code = 200
        response.iter_content.return_value = [b'<link rel="canonical" href="https://publisher.example/news/story">']
        response.__enter__.return_value = response
        with patch.object(relay.requests, "get", return_value=response, create=True):
            self.assertEqual(relay.original_google_article("https://news.google.com/rss/articles/new-style"),
                             "https://publisher.example/news/story")


if __name__ == "__main__":
    unittest.main()
