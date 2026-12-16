import base64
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

    def test_google_original_url_is_a_lead_not_a_publisher_fetch(self):
        original = "https://rbi.org.in/news/payments"
        data = original.encode()
        token = base64.urlsafe_b64encode(b"\x08\x13\x22" + bytes([len(data)]) + data).decode().rstrip("=")
        self.assertEqual(relay.original_google_article("https://news.google.com/rss/articles/" + token), original)
        self.assertIsNone(relay.original_google_article("https://news.google.com.evil.example/" + token))


if __name__ == "__main__":
    unittest.main()
