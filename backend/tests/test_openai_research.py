"""Mocked tests for OpenAI research, modes, budget protection and identity safety.

No network: OpenAI is a fake client and Soundcharts an httpx MockTransport.
These tests are not live verification (see scripts/openai_research_check.py).
"""
import json
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import httpx

from backend.models.forecast import FestivalMarket, ForecastSettings
from backend.models.research import ResearchDiagnostics, ResearchRequest
from backend.providers.artists import LocalDatasetProvider, ManualInputProvider, MusicBrainzProvider
from backend.providers.http import ProviderError, ProviderHttp
from backend.providers.openai_research import OpenAIResearchProvider, ResearchAnswer, strict_schema
from backend.providers.soundcharts import SoundchartsProvider
from backend.services.artist_research import ROOT, ArtistResearchService, IdentitySelectionRequired
from backend.services.forecast_evidence import artist_reach, observations
from backend.services.identity import spotify_artist_id
from backend.services.research_budget import BudgetExceeded, UsageLedger
from backend.services.research_store import ResearchStore
from backend.tests.test_artist_research import soundcharts_handler

IAN = "11e81bcd-6ed9-eb76-9c69-a0369fe50396"
OTHER_IAN = "d4bb3a88-361b-474a-a2ca-a01bcfd52d28"
ARTICLE = "https://www.example-ro-news.ro/muzica/ian-concert"
OTHER = "https://www.example-festival.ro/lineup?utm_source=x"


def answer(**overrides):
    body = {
        "identity": {"verdict": "same", "evidence": [
            {"claim": "Ian is a Romanian trap artist who works with Azteca and Amuly", "source_url": ARTICLE}]},
        "observations": [
            {"metric": "concert_attendance", "value": 5000, "platform": "Example RO News",
             "geographic_scope": "Arenele Romane", "period": "2024", "source_url": ARTICLE,
             "quote": "Ian a susținut un concert la Arenele Romane din București în fața a 5.000 de spectatori în 2024."},
            {"metric": "platform_listeners", "value": 100000, "platform": "Spotify", "geographic_scope": "Romania",
             "period": "2024", "source_url": "https://uncited.example.org/ian",
             "quote": "Ian are 100.000 de ascultători lunari în România."},
            {"metric": "concert_attendance", "value": 133000, "platform": "Festival", "geographic_scope": "Romania",
             "period": "2024", "source_url": OTHER,
             "quote": "Festivalul Beach, Please! a avut 133.000 de participanți, iar Ian a cântat acolo."},
            {"metric": "platform_listeners", "value": 300000, "platform": "Spotify", "geographic_scope": "Romania",
             "period": "2024", "source_url": ARTICLE, "quote": "Ian este foarte popular în România."},
            {"metric": "platform_listeners", "value": 80, "platform": "Google Trends", "geographic_scope": "Romania",
             "period": "2024", "source_url": ARTICLE, "quote": "Ian are un scor Google Trends de 80 în România."},
        ],
        "appearances": [{"event_name": "Beach, Please!", "event_date": "2022-07-08", "venue": None, "country": "RO",
                         "source_url": OTHER, "quote": "Ian a cântat la festivalul Beach, Please! din Costinești în 2022."}],
        "labels": [{"genres": ["trap"], "related_artists": [], "source_url": ARTICLE,
                    "quote": "Genul muzical al lui Ian este trap."}],
        "contradictions": [{"claim": "Romanian press describes Ian as a Romanian rapper; the provider lists US.",
                            "source_url": ARTICLE}],
        "demand_signals": [
            {"kind": "fan_community", "claim": "Romanian fans request more Ian shows in Bucharest", "source_url": ARTICLE,
             "quote": "Romanian fans request more Ian shows in Bucharest."},
            {"kind": "popularity", "claim": "Ian has 2 million fans in Romania", "source_url": ARTICLE},
            {"kind": "momentum", "claim": "Ian's new album is trending", "source_url": "https://uncited.example.org/x"},
        ],
        "limitations": ["No nationwide listener count was published"],
        "facts": [
            {"category": "performance", "attribute": "typical_set_minutes", "value": "75 minutes", "number": 75,
             "unit": "minutes", "scope": "RO", "platform": None, "observed_on": "2024",
             "source_url": ARTICLE, "quote": "Ian a cântat 75 de minute la Arenele Romane."},
            {"category": "popularity", "attribute": "youtube_subscribers", "value": "1 million", "number": 1_000_000,
             "unit": "subscribers", "scope": "WORLD", "platform": "YouTube", "observed_on": None,
             "source_url": ARTICLE, "quote": "Ian is very popular on YouTube."},
            {"category": "audience", "attribute": "audience_age_share", "value": "60%", "number": 60, "unit": "percent",
             "scope": "RO", "platform": None, "observed_on": None, "source_url": ARTICLE,
             "quote": "60% dintre fanii lui Ian sunt tineri."},
            {"category": "crowd", "attribute": "crowd_behavior_observed", "value": "mosh pits", "number": None,
             "unit": None, "scope": "RO", "platform": None, "observed_on": "2024",
             "source_url": "https://uncited.example.org/ian", "quote": "Ian concerts have mosh pits."},
            {"category": "performance", "attribute": "invented_metric", "value": "x", "number": None, "unit": None,
             "scope": "RO", "platform": None, "observed_on": None, "source_url": ARTICLE, "quote": "Ian x"},
        ],
        "relationships": [
            {"name": "Azteca", "kind": "collaboration", "source_url": ARTICLE, "quote": "Ian și Azteca au o colaborare nouă."},
            {"name": "Amuly", "kind": "similar", "source_url": ARTICLE, "quote": "Ian sounds like Amuly."},
        ],
        "not_found": ["nationwide Spotify listeners in Romania"],
    }
    body.update(overrides)
    return body


def api_response(body, *, urls=(ARTICLE, OTHER), searches=2, status="completed"):
    calls = [{"type": "web_search_call", "action": {"type": "search", "query": "q", "sources": [
        {"type": "url", "url": url} for url in urls] if index == 0 else []}} for index in range(searches)]
    return {
        "status": status, "incomplete_details": None if status == "completed" else {"reason": "max_output_tokens"},
        "usage": {"input_tokens": 12_000, "input_tokens_details": {"cached_tokens": 2_000}, "output_tokens": 900},
        "output": [*calls, {"type": "message", "content": [{"type": "output_text", "text": json.dumps(body),
                                                             "annotations": [{"type": "url_citation", "url": ARTICLE}]}]}],
    }


class FakeOpenAI:
    def __init__(self, *responses):
        self.responses = self
        self.queue = list(responses)
        self.calls = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        item = self.queue.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class LedgerTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = ResearchStore(Path(folder.name) / "r.sqlite3")

    def test_cost_math_reservation_and_persistent_limits(self):
        ledger = UsageLedger(self.store, budget_usd=0.2, max_requests=2)
        self.assertAlmostEqual(ledger.cost(input_tokens=12_000, cached_input_tokens=2_000, output_tokens=900,
                                           web_searches=2), 0.0346)
        # Worst case: 40k input, 2,500 output, 5 searches = 0.04 + 0.0125 + 0.05.
        self.assertAlmostEqual(ledger.worst_case(5, 2500), 0.1025)
        token = ledger.reserve(5, 2500)
        with self.assertRaises(BudgetExceeded):
            ledger.reserve(5, 2500)  # The in-flight reservation counts against the budget.
        ledger.record(token, model="m", artist_id="a", input_tokens=12_000, cached_input_tokens=2_000,
                      output_tokens=900, web_searches=2, status="completed")
        restarted = UsageLedger(self.store, budget_usd=0.2, max_requests=2)
        self.assertEqual(restarted.totals()["requests"], 1)
        self.assertAlmostEqual(restarted.totals()["spent_usd"], 0.0346)
        restarted.record(restarted.reserve(1, 500), model="m", artist_id="b", input_tokens=0, cached_input_tokens=0,
                         output_tokens=0, web_searches=0, status="completed")
        with self.assertRaisesRegex(BudgetExceeded, "request limit"):
            restarted.reserve(1, 500)


class OpenAIProviderTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = ResearchStore(Path(folder.name) / "r.sqlite3")
        self.artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        self.artist.name, self.artist.id, self.artist.metrics = "Ian", f"sc:{IAN}", {}

    def provider(self, *responses, budget=5.0):
        fake = FakeOpenAI(*responses)
        return OpenAIResearchProvider(self.store, UsageLedger(self.store, budget_usd=budget), "test-key",
                                      model="gpt-6.1-terra", client=fake), fake

    def test_request_is_bounded_romania_first_and_strict(self):
        provider, fake = self.provider(api_response(answer()))
        provider.research(self.artist, ["nationwide streaming audience in RO"], {})
        call = fake.calls[0]
        # STANDARD depth: at most 4 searches within a $0.10 worst-case ceiling.
        self.assertEqual(call["max_tool_calls"], 4)
        self.assertEqual(call["max_output_tokens"], 3600)
        self.assertLessEqual(provider.ledger.worst_case(4, 3600), 0.10)
        deep, fake_deep = self.provider(api_response(answer()))
        deep.research(self.artist, ["nationwide streaming audience in RO"], {}, depth="deep")
        self.assertEqual(fake_deep.calls[0]["max_tool_calls"], 10)
        self.assertLessEqual(deep.ledger.worst_case(10, fake_deep.calls[0]["max_output_tokens"]), 0.25)
        self.assertIn("F musical and performance", fake_deep.calls[0]["instructions"])
        with patch.dict("os.environ", {"CROWDOS_DEPTH_DEEP": "10,0.05,4000"}):
            capped, fake_capped = self.provider(api_response(answer()))
            with self.assertRaises(BudgetExceeded):
                capped.research(self.artist, ["other"], {}, depth="deep")
            self.assertEqual(fake_capped.calls, [])
        self.assertFalse(call["store"])
        self.assertEqual(call["tools"][0]["type"], "web_search")
        self.assertEqual(call["tools"][0]["user_location"]["country"], "RO")
        self.assertIn("web_search_call.action.sources", call["include"])
        self.assertIn("Romanian and English", call["instructions"])
        self.assertNotIn("test-key", json.dumps(call))
        schema = call["text"]["format"]["schema"]
        self.assertTrue(call["text"]["format"]["strict"])

        def check(node):
            if isinstance(node, dict):
                if node.get("type") == "object" and "properties" in node:
                    self.assertEqual(set(node["required"]), set(node["properties"]))
                    self.assertFalse(node["additionalProperties"])
                for value in node.values():
                    check(value)
            elif isinstance(node, list):
                for value in node:
                    check(value)
        check(schema)
        self.assertEqual(strict_schema(ResearchAnswer), schema)

    def test_only_cited_literal_evidence_is_kept(self):
        provider, _ = self.provider(api_response(answer()))
        result, urls, usage, cached = provider.research(self.artist, ["gap"], {})
        self.assertFalse(cached)
        self.assertAlmostEqual(usage["cost_usd"], 0.0346)
        self.assertEqual(usage["web_searches"], 2)
        accepted, warnings = provider.apply(self.artist, result, urls)
        self.assertTrue(accepted)
        kept = {key: item for key, item in self.artist.metrics.items() if key.startswith("openai_")}
        # Uncited URL, missing number, Google Trends-as-listeners and festival-wide attendance are rejected.
        self.assertEqual([item.value for item in kept.values()], [5000])
        item = next(iter(kept.values()))
        self.assertEqual((item.metric, item.geographic_scope, item.status.value, item.validation_status),
                         ("concert_attendance", "concert:RO", "ESTIMATED", "cited_quote"))
        self.assertEqual(str(item.source.url), ARTICLE)
        self.assertIn("trap", self.artist.genres)
        appearance = self.artist.appearances[-1]
        self.assertEqual((appearance.name, appearance.event_date, appearance.country), ("Beach, Please!", None, "RO"))
        self.assertEqual(warnings[0].code, "openai_cited_contradiction")
        # Intelligence facts: only the cited quote with a literal number survives; unsupported numbers (YouTube),
        # demographic shares without an age band, uncited URLs and unknown attributes are rejected.
        facts = {fact.attribute: fact for fact in self.artist.intelligence.facts}
        self.assertEqual(list(facts), ["typical_set_minutes"])
        self.assertEqual((facts["typical_set_minutes"].number, facts["typical_set_minutes"].status.value), (75, "ESTIMATED"))
        self.assertEqual([(item.name, item.kind) for item in self.artist.intelligence.relationships], [("Azteca", "collaboration")])
        # Only the cited, number-free qualitative signal is kept.
        self.assertEqual([(item.kind, item.status.value) for item in self.artist.research_signals],
                         [("fan_community", "ESTIMATED")])

    def test_schema_recovery_and_diagnostics_distinguish_candidates_from_sources(self):
        candidate = answer()["observations"][0]
        response = api_response({"observations": [candidate, {"metric": "unsupported"}]})
        provider, _ = self.provider(response)
        parsed, urls, entry, _ = provider.research(self.artist, ["local shows"], {})
        self.assertEqual((entry["status"], entry["invalid_rows"], len(parsed.observations)), ("invalid_output", 1, 1))
        diagnostics = ResearchDiagnostics(outcome="invalid_output", retrieved_sources=len(urls))
        provider.apply(self.artist, parsed, urls, diagnostics=diagnostics)
        self.assertEqual((diagnostics.retrieved_sources, diagnostics.accepted["observations"]), (2, 1))

    def test_exact_release_title_and_semantic_relationship_recover_older_results(self):
        quote = 'Ian a lansat piesa „Un titlu nou”, o colaborare cu Azteca.'
        body = answer(observations=[], facts=[{"category": "release", "attribute": "recent_release",
                      "value": "Un titlu nou, a collaboration with Azteca", "number": None, "unit": None,
                      "scope": "WORLD", "platform": None, "observed_on": None, "source_url": ARTICLE, "quote": quote}],
                      relationships=[{"name": "Azteca", "kind": "Recording collaboration", "source_url": ARTICLE, "quote": quote}])
        provider, _ = self.provider(api_response(body))
        parsed, urls, _, _ = provider.research(self.artist, ["releases"], {})
        diagnostics = ResearchDiagnostics(outcome="no_candidates", retrieved_sources=len(urls))
        provider.apply(self.artist, parsed, urls, diagnostics=diagnostics)
        self.assertEqual(self.artist.intelligence.facts[0].value, "Un titlu nou")
        self.assertEqual(self.artist.intelligence.relationships[0].kind, "collaboration")
        self.assertEqual((diagnostics.accepted["observations"], diagnostics.accepted["facts"],
                          diagnostics.accepted["relationships"]), (0, 1, 1))

    def test_overlap_requires_a_directional_listener_denominator(self):
        claim = {"name": "Azteca", "kind": "measured_overlap", "source_url": ARTICLE,
                 "shared_listener_percent": 12.5, "platform": "Spotify", "period": "November 2026"}
        body = answer(relationships=[
            {**claim, "quote": "In November 2026, 12.5% of Ian's Spotify listeners also listened to Azteca."},
            {**claim, "quote": "In November 2026, 12.5% of Azteca's Spotify listeners also listened to Ian."},
        ])
        provider, _ = self.provider(api_response(body))
        parsed, urls, _, _ = provider.research(self.artist, ["audience overlap"], {})
        diagnostics = ResearchDiagnostics(outcome="no_candidates", retrieved_sources=len(urls))
        provider.apply(self.artist, parsed, urls, diagnostics=diagnostics)
        self.assertEqual(diagnostics.accepted["relationships"], 1)
        self.assertEqual(diagnostics.rejected["relationship_support_missing"], 1)
        overlap, = self.artist.intelligence.relationships
        self.assertEqual((overlap.shared_listener_percent, overlap.platform, overlap.period), (12.5, "Spotify", "November 2026"))

    def test_cache_budget_and_failures_are_bounded(self):
        provider, fake = self.provider(api_response(answer()))
        provider.research(self.artist, ["gap"], {})
        provider.research(self.artist, ["gap"], {})
        self.assertEqual(len(fake.calls), 1)  # Duplicate request served from SQLite.
        blocked, fake = self.provider(api_response(answer()), budget=0.05)
        with self.assertRaises(BudgetExceeded):
            blocked.research(self.artist, ["other gap"], {})
        self.assertEqual(fake.calls, [])  # Refused before sending anything.
        failing, _ = self.provider(api_response(answer(), status="incomplete"))
        incomplete, _, usage, from_cache = failing.research(self.artist, ["third gap"], {})
        self.assertEqual(usage["status"], "incomplete")
        self.assertFalse(from_cache)
        self.assertEqual(len(incomplete.observations), 5)
        self.assertIsNone(self.store.get("openai_research", failing.cache_key(self.artist, ["third gap"])))
        self.assertEqual(failing.ledger.totals()["requests"], 2)  # Usage is still recorded.
        broken, _ = self.provider(TimeoutError("slow"))
        with self.assertRaisesRegex(ProviderError, "TimeoutError"):
            broken.research(self.artist, ["fourth gap"], {})
        self.assertEqual(broken.ledger.reserved, {})


class ModeAndIdentityTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = ResearchStore(Path(folder.name) / "r.sqlite3")

    def service(self, handler, *responses, openai=True):
        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler))
        soundcharts = SoundchartsProvider(http, client_id="cid", client_secret="secret")
        self.fake = FakeOpenAI(*responses)
        provider = OpenAIResearchProvider(self.store, UsageLedger(self.store), "test-key", client=self.fake) if openai else None
        return ArtistResearchService(
            self.store, MusicBrainzProvider(http), LocalDatasetProvider(ROOT / "data" / "artist_demo.json"),
            ManualInputProvider(self.store), soundcharts=soundcharts, openai=provider,
        )

    @staticmethod
    def ian_handler():
        snapshot = {"date": "2026-01-10", "value": 284723,
                    "countryPlots": [{"countryCode": "RO", "value": 303227}],
                    "cityPlots": [{"countryCode": "RO", "cityName": "Bucharest", "value": 140000}]}
        related = {IAN: ["Azteca", "Amuly", "Rava", "Oscar", "Marko Glass"], OTHER_IAN: ["Phoebe Bridgers", "Bon Iver"]}

        def handler(request):
            path = request.url.path
            uuid = next((item for item in related if item in path), None)
            if path.startswith("/api/v2/artist/search/"):
                return httpx.Response(200, json={"items": [
                    {"uuid": IAN, "name": "Ian", "countryCode": "US"}, {"uuid": OTHER_IAN, "name": "ian"}]})
            if path.endswith("/related"):
                return httpx.Response(200, json={"items": [{"name": name} for name in related[uuid]]})
            if path.endswith("/streaming/spotify"):
                return httpx.Response(200, json={"items": [snapshot]})
            if path.startswith("/api/v2.9/artist/") and uuid:
                return httpx.Response(200, json={"object": {
                    "uuid": uuid, "name": "Ian" if uuid == IAN else "ian", "countryCode": "US" if uuid == IAN else None}})
            return soundcharts_handler()(request)
        return handler

    def test_ian_homonyms_are_never_merged_and_evidence_links_history(self):
        service = self.service(self.ian_handler(), openai=False)
        with patch("backend.providers.http.time.sleep"):
            found = service.search("Ian", "RO")
            ids = [candidate.id for candidate in found.candidates]
            self.assertIn(f"sc:{IAN}", ids)
            self.assertIn(f"sc:{OTHER_IAN}", ids)
            self.assertTrue(any("share this name" in notice for notice in found.notices))
            with self.assertRaises(IdentitySelectionRequired):
                service.research(ResearchRequest(name="Ian", country="RO", mode="quick"))
            romanian = service.research(ResearchRequest(artist_id=f"sc:{IAN}", country="RO", mode="quick"))
            other = service.research(ResearchRequest(artist_id=f"sc:{OTHER_IAN}", country="RO", mode="quick"))
        profile = romanian.profile
        self.assertEqual(profile.country, "US")  # Preserved, not silently corrected.
        self.assertEqual(romanian.identity.status, "corroborated")
        self.assertTrue(any("Oscar, Rava" in item for item in romanian.identity.evidence))
        self.assertTrue(any(warning.code == "identity_conflict" for warning in profile.data_quality_warnings))
        self.assertTrue(any(item.edition_year == 2022 and item.name == "Beach, Please!" for item in profile.market.appearances))
        # The other "ian" gets no archive history and no contradiction-free Romanian evidence.
        self.assertEqual(other.identity.status, "uncertain")
        self.assertFalse([item for item in other.profile.market.appearances if item.edition_year])
        # Covered-city reach above the worldwide total stays a conflict and never reaches the forecast.
        local = profile.metrics["soundcharts_covered_RO"]
        self.assertEqual((local.value, local.validation_status), (303227, "provider_conflict"))
        self.assertIsNone(profile.market.monthly_listeners)
        market = FestivalMarket(country="RO", location="Bucharest", forecast_date=date(2026, 2, 1),
                                starts_on=date(2026, 7, 1), ends_on=date(2026, 7, 3), population=500000)
        self.assertEqual(list(observations(profile, "platform_listeners", "listeners", market.forecast_date)), [])
        self.assertIsNone(artist_reach(profile, market, ForecastSettings(), {}).estimated_local_listeners)
        # A confirmed mapping persists and resolves the name without another selection.
        service.confirm_identity("Ian", "RO", f"sc:{IAN}")
        with patch("backend.providers.http.time.sleep"):
            again = service.research(ResearchRequest(name="Ian", country="RO", mode="quick"))
        self.assertEqual((again.profile.id, again.identity.status), (f"sc:{IAN}", "confirmed"))

    def test_modes_cache_and_partial_results(self):
        service = self.service(self.ian_handler(), api_response(answer()))
        request = ResearchRequest(artist_id=f"sc:{IAN}", country="RO")
        with patch("backend.providers.http.time.sleep"):
            quick = service.research(request.model_copy(update={"mode": "quick"}))
            self.assertEqual((quick.executed_depth, quick.profile.intelligence.depth), ("quick", "quick"))
            self.assertEqual(self.fake.calls, [])
            self.assertFalse(any(key.startswith("openai_") for key in quick.profile.metrics))
            events = []
            hybrid = service.research(request, progress=events.append)  # Default mode is HYBRID.
            self.assertEqual((hybrid.requested_depth, hybrid.executed_depth, hybrid.profile.intelligence.depth),
                             ("standard", "standard", "standard"))
            self.assertEqual(len(self.fake.calls), 1)
            self.assertEqual(hybrid.mode, "hybrid")
            self.assertEqual([event["stage"] for event in events],
                             ["identify", "provider", "history", "research", "validate", "build"])
            self.assertEqual(hybrid.usage.web_searches, 2)
            self.assertAlmostEqual(hybrid.usage.estimated_cost_usd, 0.0346)
            self.assertIn("openai_1_concert_attendance", hybrid.profile.metrics)
            self.assertEqual({item.provider: item.status for item in hybrid.providers}["OpenAI web search"], "ok")
            self.assertEqual(hybrid.profile.market.concert_metrics[0].value, 5000)
            cached = service.research(request)
            self.assertTrue(cached.cached)
            self.assertEqual(cached.providers[0].status, "cached")
            self.assertEqual(len(self.fake.calls), 1)
            # A refresh reuses the stored OpenAI answer instead of paying again.
            refreshed = service.research(request.model_copy(update={"mode": "ai"}))
            self.assertTrue(refreshed.usage.cached)
            self.assertEqual(len(self.fake.calls), 1)
            local = service.research(request.model_copy(update={"mode": "local"}))
            self.assertEqual({item.provider: item.status for item in local.providers}["Local Qwen pipeline"], "not_configured")
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = ResearchStore(Path(folder.name) / "fresh.sqlite3")  # No cached OpenAI answer.
        failing = self.service(self.ian_handler(), RuntimeError("network down"))
        with patch("backend.providers.http.time.sleep"):
            partial = failing.research(ResearchRequest(artist_id=f"sc:{IAN}", country="RO", mode="ai"))
        statuses = {item.provider: item.status for item in partial.providers}
        self.assertEqual((statuses["Soundcharts"], statuses["OpenAI web search"]), ("ok", "failed"))
        self.assertTrue(any("Partial results" in notice for notice in partial.notices))
        self.assertIn("soundcharts_platform_listeners", partial.profile.metrics)

    def test_spotify_url_resolves_through_soundcharts(self):
        spotify = "4q3ewBCX7sLwd24euuV69X"
        self.assertEqual(spotify_artist_id(f"https://open.spotify.com/intl-ro/artist/{spotify}?si=abc"), spotify)
        self.assertEqual(spotify_artist_id(f"spotify:artist:{spotify}"), spotify)
        self.assertIsNone(spotify_artist_id("https://evil.example/artist/" + spotify))
        seen = []

        def handler(request):
            seen.append(request.url.path)
            if "/by-platform/spotify/" in request.url.path:
                return httpx.Response(200, json={"object": {"uuid": IAN, "name": "Ian", "countryCode": "US"}})
            return self.ian_handler()(request)
        service = self.service(handler, openai=False)
        with patch("backend.providers.http.time.sleep"):
            result = service.research(ResearchRequest(spotify_url=f"https://open.spotify.com/artist/{spotify}",
                                                      country="RO", mode="quick"))
        self.assertEqual(result.profile.id, f"sc:{IAN}")
        self.assertEqual(result.profile.identifiers["spotify"], spotify)
        self.assertIn(f"/api/v2.9/artist/by-platform/spotify/{spotify}", seen)

    def test_stream_endpoint_emits_stages_and_result(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from backend.research_routes import build_research_router
        service = self.service(self.ian_handler(), openai=False)
        app = FastAPI()
        app.include_router(build_research_router(service))
        with patch("backend.providers.http.time.sleep"), TestClient(app) as client:
            response = client.post("/api/artists/research/stream", json={"artist_id": f"sc:{IAN}", "country": "RO"})
            events = [json.loads(line) for line in response.text.splitlines()]
            self.assertEqual(events[0]["stage"], "identify")
            self.assertEqual(events[-1]["type"], "result")
            self.assertEqual(events[-1]["data"]["mode"], "hybrid")
            statuses = {item["provider"]: item["status"] for item in events[-1]["data"]["providers"]}
            self.assertEqual(statuses["OpenAI web search"], "not_configured")
            ambiguous = client.post("/api/artists/research/stream", json={"name": "Ian", "country": "RO"})
            last = json.loads(ambiguous.text.splitlines()[-1])
            self.assertEqual((last["type"], last["status"]), ("error", 409))
            self.assertFalse(client.get("/api/research/usage").json()["configured"])
