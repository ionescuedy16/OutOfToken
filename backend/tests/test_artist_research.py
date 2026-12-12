import json
import os
import socket
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import patch

import httpx

from backend.models.contracts import ArtistEvidence, DataStatus
from backend.models.research import ManualArtist, ResearchRequest
from backend.providers.artists import LastFMProvider, LocalDatasetProvider, ManualInputProvider, MusicBrainzProvider, TicketmasterProvider
from backend.providers.http import ProviderError, ProviderHttp, RequestBudget
from backend.providers.soundcharts import SoundchartsProvider
from backend.models.forecast import FestivalMarket, ForecastSettings
from backend.services.forecast_evidence import artist_reach, distributions, observations
from datetime import date
from backend.providers.local_model import LocalModelClient
from backend.providers.search import (
    DDGSSearchProvider, SearchHit, SearxngSearchProvider, build_search_provider, research_queries,
)
from backend.providers.web_research import (
    ExtractedAppearance, ExtractedLabels, ExtractedObservation, Extraction, PageExtraction, WebResearchProvider,
    matches_number, supported_period,
)
from backend.providers.website import PublicWebsiteProvider, SitePolicy, WebsitePage, public_address, robots_policy
from backend.services.artist_research import ArtistResearchService, IdentitySelectionRequired, ResearchBusy, ROOT
from backend.services.history import read_history
from backend.services.research_store import ResearchStore

MBID = "7e84f845-14b1-42eb-a1a2-c9ca934fbd64"
OTHER = "aa84f845-14b1-42eb-a1a2-c9ca934fbd64"


class ResearchTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.store = ResearchStore(Path(temporary.name) / "research.sqlite3")
        self.demo = LocalDatasetProvider(ROOT / "data" / "artist_demo.json")
        self.manual = ManualInputProvider(self.store)
        self.calls = []

    def make_service(self, handler, *, lastfm=False, ticketmaster=False):
        def record(request):
            self.calls.append(request)
            return handler(request)
        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(record))
        enrichers = []
        if lastfm:
            enrichers.append(("Last.fm", LastFMProvider(http, "test-secret")))
        if ticketmaster:
            enrichers.append(("Ticketmaster", TicketmasterProvider(http, "test-secret")))
        return ArtistResearchService(self.store, MusicBrainzProvider(http), self.demo, self.manual, enrichers)

    def test_demo_matches_and_research_cache_are_available_offline(self):
        service = self.make_service(lambda request: httpx.Response(503))
        with patch("backend.providers.http.time.sleep"):
            matches = service.search("Neon Tide")
            with self.assertRaises(IdentitySelectionRequired):
                service.research(ResearchRequest(name="neon tide", country="RO"))
        self.assertEqual(len(matches.candidates), 2)
        self.assertTrue(all(item.status == DataStatus.DEMO for item in matches.candidates))
        body = ResearchRequest(artist_id="demo:neon-tide", country="ro")
        first = service.research(body)
        self.assertFalse(first.cached)
        self.assertEqual(first.profile.target_country, "RO")
        self.assertEqual(first.profile.metrics["geographic_audience_share"].status, DataStatus.DEMO)
        self.assertIsNone(first.profile.metrics["venue_capacity"].value)
        second = service.research(body)
        self.assertTrue(second.cached)
        self.assertEqual(second.profile, first.profile)
        self.assertFalse(service.research(body, refresh=True).cached)
        self.assertIsNone(service.cached(body.artist_id, "GB"))
        self.assertEqual(len(self.calls), 3)

    def test_metadata_uses_selected_mbid_and_lastfm_preserves_source_fields(self):
        def handler(request):
            if request.url.host == "musicbrainz.org":
                self.assertEqual(request.url.params["inc"], "url-rels+aliases")
                return httpx.Response(200, json={"name": "Same Name", "id": MBID, "country": "GB", "relations": [
                    {"type": "official homepage", "url": {"resource": "https://same.example/"}},
                    {"type": "wikidata", "url": {"resource": "https://www.wikidata.org/wiki/Q123"}},
                ], "aliases": [{"name": "A Stage Name", "type": "Artist name"}, {"name": "Search Only", "type": "Search hint"}]})
            self.assertEqual(request.url.params["mbid"], MBID)
            return httpx.Response(200, json={"artist": {
                "mbid": MBID, "url": "https://www.last.fm/music/Same+Name",
                "stats": {"listeners": "12345", "playcount": "56789"},
                "tags": {"tag": [{"name": "electronica"}]},
                "similar": {"artist": [{"name": "A Related Artist"}]},
            }})
        service = self.make_service(handler, lastfm=True)
        request = ResearchRequest(artist_id=f"mb:{MBID}", country="RO")
        profile = service.research(request).profile
        self.assertEqual(profile.country, "GB")
        self.assertEqual(profile.target_country, "RO")
        self.assertEqual(profile.identifiers["wikidata"], "Q123")
        self.assertEqual(profile.intelligence.aliases, ["A Stage Name"])
        item = profile.metrics["lastfm_listeners"]
        self.assertIsInstance(item, ArtistEvidence)
        self.assertEqual(item.value, 12345)
        self.assertEqual(item.status, DataStatus.VERIFIED)
        self.assertEqual(item.metric, "platform_listeners")
        self.assertEqual(item.geographic_scope, "Worldwide (Last.fm)")
        self.assertEqual(item.source.url.host, "www.last.fm")
        body = service.cached(request.artist_id, "RO").model_dump_json()
        self.assertNotIn("test-secret", body)
        self.assertIn("evidence_excerpt", body)
        self.assertEqual(profile.similar_artists, ["A Related Artist"])

    def test_live_homonyms_are_not_automatically_selected(self):
        records = [
            {"id": MBID, "name": "Same Name", "country": "GB", "disambiguation": "singer"},
            {"id": OTHER, "name": "Same Name", "country": "RO", "disambiguation": "DJ"},
        ]
        service = self.make_service(lambda _: httpx.Response(200, json={"artists": records}))
        with self.assertRaises(IdentitySelectionRequired) as error:
            service.research(ResearchRequest(name="Same Name", country="RO"))
        self.assertEqual({candidate.id for candidate in error.exception.candidates}, {f"mb:{MBID}", f"mb:{OTHER}"})
        self.assertEqual(len(self.calls), 1)

    def test_lastfm_identity_mismatch_is_skipped(self):
        def handler(request):
            if request.url.host == "musicbrainz.org":
                return httpx.Response(200, json={"name": "Same Name", "id": MBID})
            return httpx.Response(200, json={"artist": {"mbid": OTHER, "stats": {"listeners": 99999}}})
        profile = self.make_service(handler, lastfm=True).research(
            ResearchRequest(artist_id=f"mb:{MBID}", country="RO"),
        )
        self.assertIsNone(profile.profile.metrics["platform_listeners"].value)
        self.assertTrue(profile.notices)

    def test_manual_identity_and_linked_ticketmaster_event(self):
        def handler(request):
            self.assertEqual(request.url.params["attractionId"], "A123")
            self.assertEqual(request.url.params["countryCode"], "RO")
            embedded = {"attractions": [{"id": "A123"}], "venues": [{"name": "Venue", "country": {"countryCode": "RO"}}]}
            return httpx.Response(200, json={"_embedded": {"events": [
                {"name": "Matched", "url": "https://www.ticketmaster.com/event/123",
                 "dates": {"start": {"localDate": "2026-07-14"}}, "_embedded": embedded},
                {"name": "Unlinked", "url": "https://www.ticketmaster.com/event/456",
                 "_embedded": {**embedded, "attractions": [{"id": "wrong"}]}},
            ]}})
        service = self.make_service(handler, ticketmaster=True)
        candidate = service.manual.create(ManualArtist.model_validate({
            "name": "Organizer Artist", "ticketmaster_attraction_id": "A123",
            "observations": [{"metric": "venue_capacity", "value": 500, "unit": "people",
                              "geographic_scope": "Example Venue, RO", "period": "2025",
                              "evidence_excerpt": "Venue limit is 500."}],
        }))
        result = service.research(ResearchRequest(artist_id=candidate.id, country="RO"))
        self.assertEqual(result.profile.profile_status, DataStatus.USER_PROVIDED)
        self.assertEqual(result.profile.metrics["manual_0_venue_capacity"].value, 500)
        self.assertEqual([appearance.name for appearance in result.profile.appearances], ["Matched"])

    def test_research_slots_reject_excess_requests(self):
        service = self.make_service(lambda _: httpx.Response(200, json={}))
        for _ in range(4):
            self.assertTrue(service.slots.acquire(blocking=False))
        with self.assertRaises(ResearchBusy):
            service.research(ResearchRequest(name="Same Name", country="RO"))

    def test_csv_maintains_separate_event_totals_and_daily_attendance(self):
        events = read_history((ROOT / "data" / "history_example.csv").read_bytes())
        event = events[0]
        self.assertEqual(len(events), 1)
        self.assertEqual(event.lineup, ["Neon Tide", "Harbor Static"])
        self.assertEqual(event.artist_ids, [])
        self.assertEqual(event.metrics["actual_tickets_sold"].value, 9500)
        self.assertEqual([item.value for item in event.daily_attendance.values()], [8100, 8750])
        self.assertEqual(event.metrics["venue_capacity"].value, 10000)
        self.assertIn("whole event", event.model_dump_json())
        broken = (ROOT / "data" / "history_example.csv").read_bytes().replace(b"9500", b"12001")
        with self.assertRaisesRegex(ValueError, "exceed ticket inventory"):
            read_history(broken)


class WebsiteTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.store = ResearchStore(Path(temporary.name) / "research.sqlite3")
        self.policy = SitePolicy(
            terms_url="https://example.org/terms", license_url="https://example.org/license",
            reviewed_on=datetime.now(UTC), allowed_path_prefixes=["/artists"], allow_ai=True,
        )

    def test_blocks_unapproved_urls_and_mixed_private_dns(self):
        provider = PublicWebsiteProvider(None, self.store, {"example.org": self.policy})
        for url in (
            "https://example.org.evil.test/artists/a", "https://example.org:8080/artists/a",
            "https://other@example.org/artists/a", "https://example.org/artists/../private",
            "https://example.org/artists/%2Fprivate", "https://example.org/artists-private",
            "http://example.org/artists/a", "https://spotify.com/artists/a",
        ):
            with self.subTest(url=url), self.assertRaises(ProviderError):
                provider.approved_url(url)
        self.assertEqual(provider.approved_url("https://example.org/artists/a#chart"), "https://example.org/artists/a")
        # Romanian diacritics are percent-encoded; encoded ASCII such as dots stays forbidden.
        encoded = "https://example.org/artists/Subcarpa%C8%9Bi_(forma%C8%9Bie)"
        self.assertEqual(provider.approved_url("https://example.org/artists/Subcarpați_(formație)"), encoded)
        self.assertEqual(provider.approved_url("https://example.org/artists/Subcarpa%c8%9bi_(forma%c8%9bie)"), encoded)
        for url in ("https://example.org/artists/%2e%2e/private", "https://example.org/artists/%C8", "https://example.org/artists/a b"):
            with self.subTest(url=url), self.assertRaises(ProviderError):
                provider.approved_url(url)
        records = [
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 443)),
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("127.0.0.1", 443)),
        ]
        with patch("backend.providers.website.socket.getaddrinfo", return_value=records):
            with self.assertRaises(ProviderError):
                public_address("example.org")

    def test_robots_and_connection_pinning(self):
        self.assertFalse(robots_policy("User-agent: *\nDisallow: /art%69sts/*/archive$", "/artists/x/archive")[0])
        self.assertTrue(robots_policy("User-agent: *\nDisallow: /\nAllow: /artists/", "/artists/x")[0])
        seen = []
        def handler(request):
            seen.append(request)
            content = "User-agent: *\nDisallow: /artists/blocked" if request.url.path == "/robots.txt" else "<main>Artist</main>"
            kind = "text/plain" if request.url.path == "/robots.txt" else "text/html"
            return httpx.Response(200, text=content, headers={"Content-Type": kind})
        provider = PublicWebsiteProvider(
            ProviderHttp("CROWDOS-test", httpx.MockTransport(handler)), self.store, {"example.org": self.policy},
        )
        with patch("backend.providers.website.public_address", return_value="8.8.8.8"), \
             patch.object(provider, "extract_text", return_value="Artist"), \
             patch("backend.providers.http.time.sleep"):
            budget = RequestBudget(3)
            with self.assertRaises(ProviderError):
                provider.download("https://example.org/artists/blocked", budget)
            page = provider.download("https://example.org/artists/a", budget)
            self.assertEqual(provider.download(page.url, budget), page)
        self.assertEqual([request.url.host for request in seen], ["8.8.8.8", "8.8.8.8"])
        self.assertTrue(all(request.headers["Host"] == "example.org" for request in seen))
        self.assertTrue(all(request.extensions["sni_hostname"] == "example.org" for request in seen))

    def lmstudio(self, extraction, seen, *, models=("qwen/qwen3.5-4b",), field="content"):
        def handler(request):
            self.assertEqual(request.url.host, "127.0.0.1")
            if request.url.path == "/v1/models":
                return httpx.Response(200, json={"data": [{"id": model} for model in models]})
            seen.append(json.loads(request.content))
            message = {"role": "assistant", "content": "", "reasoning_content": ""}
            message[field] = json.dumps(extraction)
            return httpx.Response(200, json={"choices": [{"message": message}]})
        return LocalModelClient(ProviderHttp("CROWDOS-test", httpx.MockTransport(handler)))

    def test_ddgs_discovery_and_local_extraction_are_bounded_and_grounded(self):
        url = "https://example.org/artists/neon"
        page_text = "Neon Tide are 42% of streaming listeners in Romania in 2026 and played Untold 2025 in Cluj."
        page = WebsitePage(url=url, text=page_text, retrieved_at=datetime.now(UTC), digest="x")
        correct = {
            "metric": "geographic_audience_share", "value": 42, "platform": "Sample Stream",
            "geographic_scope": "Romanian streaming listeners", "period": "2026", "excerpt": page_text,
        }
        extraction = {
            "observations": [correct, {**correct, "value": 43}, {**correct, "excerpt": "Invented 42% figure"}],
            "labels": [], "appearances": [],
        }
        seen = []
        model = self.lmstudio(extraction, seen)
        search = FakeSearch({url: "duckduckgo", "https://unapproved.test/neon": "duckduckgo"})
        website = PublicWebsiteProvider(None, self.store, {"example.org": self.policy})
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        provider = WebResearchProvider(search, website, model, max_queries=4)
        with patch.object(website, "download", return_value=page) as download:
            self.assertTrue(provider.enrich(artist))
            # A second run reuses the cached extraction instead of calling the model again.
            self.assertTrue(provider.enrich(artist.model_copy(deep=True)))
        download.assert_called()
        self.assertEqual({call.args[0] for call in download.call_args_list}, {url})
        self.assertEqual(len(search.queries), 8)  # Four planned queries per run.
        self.assertEqual({language for _, language in search.queries}, {"ro", "en"})
        self.assertEqual(len(seen), 1)
        body = seen[0]
        self.assertTrue(body["response_format"]["json_schema"]["strict"])
        self.assertEqual((body["temperature"], body["reasoning_effort"], body["max_tokens"]), (0, "none", 900))
        self.assertNotIn("url", json.dumps(body["response_format"]["json_schema"]["schema"]["$defs"]["PageObservation"]))
        added = [item for key, item in artist.metrics.items() if key.startswith("web_")]
        self.assertEqual([item.value for item in added], [42])
        self.assertEqual(added[0].status, DataStatus.ESTIMATED)
        self.assertEqual(str(added[0].source.url), url)
        self.assertIn("ddgs/duckduckgo", added[0].source.label)
        self.assertTrue(Extraction.model_json_schema()["additionalProperties"] is False)

    def test_missing_lmstudio_model_stops_before_search(self):
        search = FakeSearch({})
        model = self.lmstudio({}, [], models=("some/other-model",))
        website = PublicWebsiteProvider(None, self.store, {"example.org": self.policy})
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        with self.assertRaisesRegex(ProviderError, "does not list"):
            WebResearchProvider(search, website, model).enrich(artist)
        self.assertEqual(search.queries, [])
        unreachable = LocalModelClient(ProviderHttp("CROWDOS-test", httpx.MockTransport(
            lambda request: (_ for _ in ()).throw(httpx.ConnectError("refused")),
        )))
        with patch("backend.providers.http.time.sleep"), self.assertRaisesRegex(ProviderError, "not reachable"):
            unreachable.ensure_ready()
        with self.assertRaises(ValueError):
            LocalModelClient(None, base_url="http://192.168.1.10:1234/v1")

    def test_reasoning_channel_fallback_and_incomplete_results_stay_unavailable(self):
        model = self.lmstudio({"observations": [], "labels": [], "appearances": []}, [], field="reasoning_content")
        result = model.complete_json("rules", "{}", PageExtraction, name="artist_evidence")
        self.assertEqual(result.observations, [])
        url = "https://example.org/artists/neon"
        page = WebsitePage(url=url, text="Subcarpați au cântat la festival.", retrieved_at=datetime.now(UTC), digest="y")
        website = PublicWebsiteProvider(None, self.store, {"example.org": self.policy})
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        artist.name = "Subcarpati"
        service = ArtistResearchService(
            self.store, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(self.store),
        )
        with patch.object(website, "download", return_value=page):
            self.assertFalse(WebResearchProvider(FakeSearch({url: "wikipedia"}), website, model).enrich(artist))
        service._fill_missing(artist)
        self.assertFalse([key for key in artist.metrics if key.startswith("web_")])
        # Missing evidence is reported as unavailable, never filled with a guess.
        self.assertIsNone(artist.metrics["venue_capacity"].value)
        self.assertEqual(artist.metrics["venue_capacity"].status, DataStatus.UNAVAILABLE)

    def test_organizer_urls_and_wikidata_links_come_before_search(self):
        url = "https://example.org/artists/neon"
        page = WebsitePage(url=url, text="Neon Tide played Untold 2025 in Cluj-Napoca.", retrieved_at=datetime.now(UTC), digest="z")
        wiki = "https://example.org/artists/wiki-neon"
        def wikidata(request):
            self.assertEqual(request.url.host, "www.wikidata.org")
            self.assertEqual(request.url.params["ids"], "Q42")
            return httpx.Response(200, json={"entities": {"Q42": {"sitelinks": {
                "rowiki": {"title": "Neon", "url": wiki}, "enwiki": {"title": "Neon", "url": "https://elsewhere.test/x"},
            }}}})
        website = PublicWebsiteProvider(
            ProviderHttp("CROWDOS-test", httpx.MockTransport(wikidata)), self.store, {"example.org": self.policy},
        )
        search = FakeSearch({})
        provider = WebResearchProvider(search, website, self.lmstudio({"observations": [], "labels": [], "appearances": []}, []))
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        artist.identifiers["wikidata"] = "Q42"
        notes = []
        with patch.object(website, "download", return_value=page) as download:
            provider.enrich(artist, source_urls=[url, "https://unapproved.test/a"], notes=notes)
        order = [call.args[0] for call in download.call_args_list]
        self.assertEqual(order[:2], [url, wiki])
        self.assertTrue(any("unapproved.test has no AI-processing approval" in note for note in notes))
        # The unapproved Wikipedia sitelink is never requested.
        self.assertNotIn("https://elsewhere.test/x", order)

    def test_unsupported_scope_platform_date_venue_and_country_are_unavailable(self):
        url = "https://example.org/artists/neon"
        share = "Neon Tide are 42% of streaming listeners in Romania."
        concert = "The Neon Tide concert had 4,500 people."
        show = "Neon Tide played Untold in Cluj-Napoca."
        page = WebsitePage(url=url, text=f"{share} {concert} {show} Spotify. 2024.", retrieved_at=datetime.now(UTC), digest="v")
        base = {"url": url, "unit": "percent", "confidence_explanation": "c"}
        extracted = Extraction(observations=[
            ExtractedObservation(**base, metric="geographic_audience_share", value=42, platform="Spotify",
                                 geographic_scope="Romanian streaming listeners", period="2026", excerpt=share),
            ExtractedObservation(**{**base, "unit": "people"}, metric="concert_attendance", value=4500,
                                 platform="Live Nation", geographic_scope="Arenele Romane, Bucharest", period="2024",
                                 excerpt=concert),
        ], labels=[], appearances=[ExtractedAppearance(
            name="Untold", event_date="2024-08-03", venue="Central Park", country="US", url=url, excerpt=show,
        )])
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        self.assertTrue(WebResearchProvider.apply(artist, extracted, {url: page}))
        web = {item.metric: item for key, item in artist.metrics.items() if key.startswith("web_")}
        share_item, attendance = web["geographic_audience_share"], web["concert_attendance"]
        # A stated country and population become the forecast scope format.
        self.assertEqual(share_item.geographic_scope, "streaming_listeners:RO")
        self.assertEqual(share_item.period, "Not stated in excerpt")
        self.assertEqual(attendance.geographic_scope, "Not stated in excerpt")
        self.assertEqual(attendance.source.platform, "example.org")
        self.assertNotIn("unique_tickets_sold", web)
        appearance = artist.appearances[-1]
        self.assertEqual((appearance.event_date, appearance.venue, appearance.country), (None, None, ""))
        # Occupations are not genres (live Qwen output returned "American rapper").
        occupation = "Neon Tide is an American rapper whose genre is hip hop."
        page = page.model_copy(update={"text": page.text + " " + occupation})
        WebResearchProvider.apply(artist, Extraction(observations=[], appearances=[], labels=[ExtractedLabels(
            url=url, excerpt=occupation, genres=["American rapper", "hip hop"], subgenres=[], similar_artists=[],
        )]), {url: page})
        self.assertIn("hip hop", artist.genres)
        self.assertNotIn("American rapper", artist.genres)
        # A bare genre word with no artist or genre context is not label evidence.
        genres = list(artist.genres)
        WebResearchProvider.apply(artist, Extraction(observations=[], appearances=[], labels=[ExtractedLabels(
            url=url, excerpt="Spotify", genres=["Spotify"], subgenres=[], similar_artists=[],
        )]), {url: page})
        self.assertEqual(artist.genres, genres)
        # Live Qwen output once labeled record and album sales as plays and a chart as an event.
        sales = "Neon Tide sold 496,000 equivalent album units on the Billboard 200."
        page = page.model_copy(update={"text": page.text + " " + sales})
        before = len(artist.metrics), len(artist.appearances)
        WebResearchProvider.apply(artist, Extraction(observations=[ExtractedObservation(
            metric="platform_playcount", value=496000, unit="plays", platform="Billboard", geographic_scope="US",
            period="2023", url=url, excerpt=sales, confidence_explanation="c",
        )], labels=[], appearances=[ExtractedAppearance(
            name="Billboard 200", event_date=None, venue=None, country="US", url=url, excerpt=sales,
        )]), {url: page})
        self.assertEqual((len(artist.metrics), len(artist.appearances)), before)

    def test_web_attendance_is_never_used_as_ticket_sales_in_forecast(self):
        from backend.services.forecast_evidence import historical_signal
        url = "https://example.org/artists/neon"
        text = "Neon Tide drew 9,000 people in Romania."
        page = WebsitePage(url=url, text=text, retrieved_at=datetime.now(UTC), digest="w")
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        market = FestivalMarket(country="RO", location="Bucharest", forecast_date=date(2027, 2, 1),
                                starts_on=date(2027, 7, 1), ends_on=date(2027, 7, 3), population=500000)
        before = artist_reach(artist, market, ForecastSettings(), distributions(artist, "geographic_audience_share", market.forecast_date))
        WebResearchProvider.apply(artist, Extraction(observations=[ExtractedObservation(
            metric="concert_attendance", value=9000, unit="people", platform="example.org",
            geographic_scope="Romania", period="not stated", url=url, excerpt=text, confidence_explanation="c",
        )], labels=[], appearances=[]), {url: page})
        self.assertEqual([item.metric for key, item in artist.metrics.items() if key.startswith("web_")], ["concert_attendance"])
        after = artist_reach(artist, market, ForecastSettings(), distributions(artist, "geographic_audience_share", market.forecast_date))
        self.assertEqual(before, after)
        self.assertIsNone(historical_signal([], market, 10000).weighted_sell_through)

    def test_romanian_and_english_number_notation(self):
        self.assertTrue(matches_number(1350000, "1.350.000 de ascultători lunari"))
        self.assertTrue(matches_number(1350000, "1,350,000 monthly listeners"))
        self.assertTrue(matches_number(42.5, "42,5% dintre ascultători"))
        self.assertTrue(matches_number(42.5, "42.5% of listeners"))
        self.assertTrue(matches_number(12000, "12 000 de spectatori"))
        self.assertFalse(matches_number(1350000, "1,35 milioane de ascultători"))
        self.assertFalse(matches_number(42, "420 people in 2042"))
        # Infobox genres count only on the artist's own article and after a genre keyword.
        from backend.providers.web_research import about_artist, date_stated, genre_stated
        article = WebsitePage(url="https://ro.wikipedia.org/wiki/Subcarpa%C8%9Bi_(forma%C8%9Bie)",
                              text="| Gen muzical | hip-hop electro rap | Data formării |", retrieved_at=datetime.now(UTC), digest="g")
        artist = SimpleNamespace(name="Subcarpati")
        self.assertTrue(about_artist(article, artist))
        self.assertFalse(about_artist(article.model_copy(update={"url": "https://ro.wikipedia.org/wiki/Untold"}), artist))
        self.assertTrue(genre_stated("hip-hop electro rap", article))
        self.assertFalse(genre_stated("Data formării", article.model_copy(update={"text": "Data formării"})))
        # Event dates need day, month and year in the excerpt (live Qwen output invented a day once).
        self.assertFalse(date_stated(date(2021, 7, 30), "festivalului de muzică Astroworld din 2021"))
        self.assertTrue(date_stated(date(2024, 8, 3), "Pe 3 august 2024, Subcarpați a cântat"))
        self.assertTrue(date_stated(date(2021, 11, 5), "on November 5, 2021, at NRG Park"))
        self.assertTrue(date_stated(date(2024, 8, 3), "03.08.2024 Untold"))
        # A period the excerpt does not state is not carried over from elsewhere on the page.
        self.assertEqual(supported_period("2024-08-03", "Concertul a avut 4.500 de spectatori."), "Not stated in excerpt")
        self.assertEqual(supported_period("2024", "În 2024 concertul a avut 4.500 de spectatori."), "2024")
        self.assertEqual(supported_period("august 2024", "Pe 3 august 2024 au fost 4.500 de spectatori."), "august 2024")

    def test_trafilatura_extracts_main_text_with_bs4_fallback(self):
        article = "<p>" + "Subcarpați au susținut un concert la festivalul Untold din Cluj-Napoca. " * 6 + "</p>"
        html = f"<html><body><nav>Meniu Acasă</nav><article>{article}</article><footer>Contact</footer></body></html>"
        text = PublicWebsiteProvider.extract_text(html, "https://example.org/artists/a")
        self.assertIn("Subcarpați au susținut", text)
        self.assertNotIn("Meniu", text)
        self.assertEqual(PublicWebsiteProvider.extract_text("<main>Neon Tide</main>"), "Neon Tide")


class FakeSearch:
    def __init__(self, results):
        self.results = results
        self.queries = []

    def search(self, query, *, language="en", max_results=None):
        self.queries.append((query, language))
        return [SearchHit(
            url=url, title="t", snippet="s", provider="ddgs", backend=backend, query=query,
            language=language, rank=rank, retrieved_at=datetime.now(UTC),
        ) for rank, (url, backend) in enumerate(self.results.items(), start=1)]


class FakeDDGS:
    def __init__(self, outcomes):
        self.outcomes = outcomes
        self.calls = []

    def text(self, query, **options):
        self.calls.append((query, options))
        outcome = self.outcomes[options["backend"]]
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


class DDGSProviderTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.store = ResearchStore(Path(temporary.name) / "research.sqlite3")

    def test_only_explicit_backends_are_permitted(self):
        for backends in (("auto",), ("all",), ("duckduckgo", "not-an-engine"), ()):
            with self.subTest(backends=backends), self.assertRaises(ValueError):
                DDGSSearchProvider(self.store, backends)
        self.assertEqual(DDGSSearchProvider(self.store, ("DuckDuckGo", " wikipedia ")).backends,
                         ("duckduckgo", "wikipedia"))

    def test_results_keep_provenance_cache_and_back_off(self):
        from ddgs.exceptions import RatelimitException
        fake = FakeDDGS({
            "duckduckgo": RatelimitException("202 Ratelimit"),
            "wikipedia": [
                {"title": "Subcarpați", "href": "https://ro.wikipedia.org/wiki/Subcarpați_(formație)#Istorie", "body": "Trupă"},
                {"title": "Redirect", "href": "/go/v1/tracking", "body": ""},
                {"title": "Script", "href": "javascript:alert(1)", "body": ""},
            ],
        })
        provider = DDGSSearchProvider(self.store, ("duckduckgo", "wikipedia"), interval=0, client=fake)
        hits = provider.search("Subcarpați trupă", language="ro")
        self.assertEqual([hit.url for hit in hits], ["https://ro.wikipedia.org/wiki/Subcarpați_(formație)"])
        hit = hits[0]
        self.assertEqual((hit.provider, hit.backend, hit.language, hit.rank), ("ddgs", "wikipedia", "ro", 1))
        self.assertEqual(fake.calls[0][1]["region"], "ro-ro")
        self.assertTrue(all(options["backend"] in {"duckduckgo", "wikipedia"} for _, options in fake.calls))
        # The rate-limited backend cools down; the cached query makes no new calls.
        calls = len(fake.calls)
        self.assertEqual(provider.search("Subcarpați trupă", language="ro"), hits)
        self.assertEqual(len(fake.calls), calls)
        provider.search("Subcarpati band", language="en")
        self.assertEqual([options["backend"] for _, options in fake.calls[calls:]], ["wikipedia"])
        self.assertEqual(fake.calls[-1][1]["region"], "us-en")
        with self.assertRaises(ProviderError):
            provider.search("x", language="de")

    def test_all_backends_failing_is_a_provider_error(self):
        from ddgs.exceptions import TimeoutException
        fake = FakeDDGS({"duckduckgo": TimeoutException("slow"), "wikipedia": ValueError("parser broke")})
        provider = DDGSSearchProvider(self.store, ("duckduckgo", "wikipedia"), interval=0, client=fake)
        with self.assertRaisesRegex(ProviderError, "unavailable"):
            provider.search("Neon Tide", language="en")

    def test_bot_challenge_cooldown_survives_restart_and_wikipedia_is_default(self):
        from ddgs.exceptions import DDGSException
        fake = FakeDDGS({"duckduckgo": DDGSException("No results found."), "wikipedia": []})
        provider = DDGSSearchProvider(self.store, ("duckduckgo",), interval=0, client=fake)
        provider.search("a", language="en")
        with self.assertRaisesRegex(ProviderError, "unavailable"):
            provider.search("b", language="en")
        restarted = DDGSSearchProvider(self.store, ("duckduckgo",), interval=0, client=fake)
        calls = len(fake.calls)
        with self.assertRaises(ProviderError):
            restarted.search("c", language="en")
        self.assertEqual(len(fake.calls), calls)
        with patch.dict("os.environ", {"CROWDOS_SEARCH_PROVIDER": "ddgs"}, clear=False):
            os.environ.pop("CROWDOS_DDGS_BACKENDS", None)
            default = build_search_provider(None, self.store)
        self.assertEqual(default.backends, ("wikipedia",))
        self.assertTrue(default.entity_only)
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        planned = research_queries(artist, ("ro", "en"), ("example.org",), 6, entity_only=True)
        self.assertEqual([query for query, _ in planned][:2], ["Neon Tide musician", "Neon Tide formație"])
        self.assertFalse(any("site:" in query or '"' in query for query, _ in planned))

    def test_bilingual_query_plan(self):
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        queries = research_queries(artist, ("ro", "en"), ("example.org",), limit=6)
        self.assertIn("România ascultători Spotify", queries[0][0])
        self.assertIn("Romania festival", queries[1][0])
        self.assertTrue(any("site:example.org" in query for query, _ in queries))
        self.assertEqual({language for _, language in queries}, {"ro", "en"})
        self.assertTrue(any("România" in query for query, _ in queries))
        self.assertEqual(len(queries), 6)
        self.assertTrue(all(language == "en" for _, language in research_queries(artist, ("en",), (), 8)))

    def test_searxng_is_optional_and_engine_restricted(self):
        def handler(request):
            self.assertEqual(request.url.params["format"], "json")
            self.assertEqual(request.url.params["engines"], "wikipedia")
            return httpx.Response(200, json={"results": [
                {"url": "https://en.wikipedia.org/wiki/Neon", "title": "Neon", "content": "x", "engine": "wikipedia"},
                {"url": "https://other.test/", "title": "Other", "content": "y", "engine": "google"},
            ]})
        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler))
        provider = SearxngSearchProvider(http, self.store, "http://127.0.0.1:8888", ("wikipedia",))
        self.assertEqual([hit.backend for hit in provider.search("Neon Tide")], ["wikipedia"])
        with self.assertRaises(ValueError):
            SearxngSearchProvider(http, self.store, "http://127.0.0.1:8888", ())
        with patch.dict("os.environ", {"CROWDOS_SEARCH_PROVIDER": "none"}):
            self.assertIsNone(build_search_provider(http, self.store))
        with patch.dict("os.environ", {"CROWDOS_SEARCH_PROVIDER": "ddgs", "CROWDOS_DDGS_BACKENDS": "auto"}), \
                self.assertRaises(ValueError):
            build_search_provider(http, self.store)


@skipUnless(os.getenv("CROWDOS_LIVE_SEARCH") == "1", "Set CROWDOS_LIVE_SEARCH=1 to query live DDGS backends")
class LiveDDGSTests(TestCase):
    """Live search only. Needs network access, not LM Studio."""

    def test_live_romanian_and_english_search(self):
        with TemporaryDirectory() as folder:
            store = ResearchStore(Path(folder) / "research.sqlite3")
            backends = tuple(os.getenv("CROWDOS_DDGS_BACKENDS", "wikipedia").split(","))
            provider = DDGSSearchProvider(store, backends)
            for query, language in (("Subcarpați", "ro"), ("Travis Scott", "en")):
                with self.subTest(language=language):
                    hits = provider.search(query, language=language, max_results=5)
                    self.assertTrue(hits, f"No live results for {query}")
                    self.assertTrue(all(hit.url.startswith(("https://", "http://")) for hit in hits))
                    self.assertTrue(all(hit.backend in provider.backends for hit in hits))


SC_UUID = "11111111-2222-3333-4444-555555555555"
SC_OTHER = "99999999-8888-7777-6666-555555555555"


def soundcharts_handler(**overrides):
    """A default Soundcharts mock for Travis Scott with optional per-path overrides."""
    pages = {
        "token": lambda: httpx.Response(200, json={"access_token": "tok", "token_type": "bearer", "expires_in": 3600}),
        "search": lambda: httpx.Response(200, json={"items": [
            {"uuid": SC_UUID, "name": "Travis Scott", "countryCode": "US", "type": "person"},
        ], "page": {"offset": 0, "total": 1}}),
        "metadata": lambda: httpx.Response(200, json={"object": {
            "uuid": SC_UUID, "name": "Travis Scott", "countryCode": "US",
            "genres": [{"root": "Hip-Hop", "sub": ["Trap"]}],
        }}),
        "listening": lambda: httpx.Response(200, json={"items": [{"date": "2026-01-10T00:00:00+00:00", "value": 45000000}]}),
        "local": lambda: httpx.Response(200, json={"items": [{
            "date": "2026-01-10T00:00:00+00:00", "value": 45000000,
            "countryPlots": [
                {"countryCode": "US", "countryName": "United States", "value": 13500000},
                {"countryCode": "RO", "countryName": "Romania", "value": 1350000},
            ],
            "cityPlots": [
                {"countryCode": "US", "cityName": "Houston", "value": 900000},
                {"countryCode": "RO", "cityName": "Bucharest", "value": 400000},
            ],
        }]}),
        "related": lambda: httpx.Response(200, json={"items": [{"name": "Playboi Carti"}, {"name": "Don Toliver"}]}),
    }
    pages.update(overrides)

    def handler(request):
        path = request.url.path
        if path == "/oauth/token":
            return pages["token"]()
        if path.startswith("/api/v2/artist/search/"):
            return pages["search"]()
        if path.startswith("/api/v2.9/artist/"):
            return pages["metadata"]()
        if path.endswith("/streaming/spotify/listening"):
            return pages["listening"]()
        if path.endswith("/streaming/spotify"):
            return pages["local"]()
        if path.endswith("/related"):
            return pages["related"]()
        return httpx.Response(404)
    return handler


class SoundchartsTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.store = ResearchStore(Path(temporary.name) / "research.sqlite3")
        self.demo = LocalDatasetProvider(ROOT / "data" / "artist_demo.json")
        self.manual = ManualInputProvider(self.store)
        self.calls = []

    def provider(self, handler, **credentials):
        def record(request):
            self.calls.append(request)
            return handler(request)
        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(record))
        if not credentials:
            credentials = {"client_id": "cid", "client_secret": "secret-value"}
        return SoundchartsProvider(http, **credentials)

    def service(self, handler, **credentials):
        soundcharts = self.provider(handler, **credentials)
        return ArtistResearchService(
            self.store, MusicBrainzProvider(soundcharts.http), self.demo, self.manual,
            soundcharts=soundcharts,
        )

    def test_token_auth_search_profile_and_forecast_scopes(self):
        provider = self.provider(soundcharts_handler())
        with patch("backend.providers.http.time.sleep"):
            candidates = provider.search("Travis Scott")
            self.assertEqual(candidates[0].id, f"sc:{SC_UUID}")
            self.assertEqual(candidates[0].identifiers["soundcharts"], SC_UUID)
            self.assertEqual(candidates[0].status, DataStatus.VERIFIED)
            profile = provider.profile(f"sc:{SC_UUID}", "RO")
        self.assertEqual(profile.genres, ["Hip-Hop"])
        self.assertEqual(profile.subgenres, ["Trap"])
        self.assertEqual(profile.similar_artists, ["Playboi Carti", "Don Toliver"])
        listeners = profile.metrics["soundcharts_platform_listeners"]
        self.assertEqual(listeners.value, 45000000)
        self.assertEqual(listeners.status, DataStatus.VERIFIED)
        self.assertEqual(listeners.geographic_scope, "streaming_listeners:WORLD")
        self.assertEqual(listeners.metric, "platform_listeners")
        self.assertIsNotNone(listeners.source.url)
        local = profile.metrics["soundcharts_covered_RO"]
        self.assertEqual((local.metric, local.value, local.status), ("covered_city_listener_reach", 1350000, DataStatus.VERIFIED))
        self.assertEqual(local.geographic_scope, "streaming_listeners:RO")
        share = profile.metrics["soundcharts_covered_share_RO"]
        self.assertEqual((share.value, share.status), (3.0, DataStatus.ESTIMATED))
        self.assertEqual(share.geographic_scope, "streaming_listeners:RO")
        self.assertEqual(profile.metrics["soundcharts_city_RO_Bucharest"].geographic_scope,
                         "streaming_listeners:RO:Bucharest")
        # Origin country stays separate from audience geography.
        self.assertEqual(profile.country, "US")
        self.assertEqual(listeners.period, share.period)
        market = FestivalMarket(country="RO", location="Bucharest", forecast_date=date(2026, 2, 1),
                                starts_on=date(2026, 7, 1), ends_on=date(2026, 7, 3), population=500000)
        reach = artist_reach(profile, market, ForecastSettings(),
                             distributions(profile, "geographic_audience_share", market.forecast_date))
        # A compatible city can anchor a scenario. The country plot cannot supply national reach.
        self.assertIsNone(reach.estimated_local_listeners)
        self.assertEqual((reach.audience_basis, reach.modeled_market_audience), ("city_proxy", 400_000))
        # The token is exchanged once and reused across subsequent calls.
        self.assertEqual(sum(1 for call in self.calls if call.url.path == "/oauth/token"), 1)

    def test_listener_history_uses_existing_request_and_keeps_momentum_as_context(self):
        handler = soundcharts_handler(local=lambda: httpx.Response(200, json={"items": [
            {"date": "2026-01-10", "value": 50_000}, {"date": "2026-01-02", "value": 40_000},
            {"date": "2026-01-01", "value": 42_000}, {"date": "2026-01-01", "value": 44_000},
        ]}))
        service = self.service(handler)
        with patch("backend.providers.http.time.sleep"):
            result = service.research(ResearchRequest(artist_id=f"sc:{SC_UUID}", country="RO", mode="quick"))
        self.assertNotIn("soundcharts_spotify_history_2026-01-01", result.profile.metrics)
        self.assertEqual(result.profile.metrics["soundcharts_spotify_history_2026-01-02"].value, 40_000)
        growth, = [fact for fact in result.profile.intelligence.facts if fact.attribute == "listener_growth_percent"]
        self.assertEqual((growth.number, growth.observed_on, growth.usage), (25, "2026-01-10", ["forecast_context"]))
        self.assertEqual(sum(call.url.path.endswith("/streaming/spotify") for call in self.calls), 1)

    def test_no_secret_is_exposed_in_profile(self):
        provider = self.provider(soundcharts_handler())
        with patch("backend.providers.http.time.sleep"):
            profile = provider.profile(f"sc:{SC_UUID}", "RO")
        body = profile.model_dump_json()
        self.assertNotIn("secret-value", body)
        self.assertNotIn("tok", body.replace("Soundcharts", ""))

    def test_invalid_credentials_raise_provider_error(self):
        handler = soundcharts_handler(token=lambda: httpx.Response(401, json={"error": "invalid_client"}))
        provider = self.provider(handler)
        with patch("backend.providers.http.time.sleep"), self.assertRaises(ProviderError):
            provider.search("Travis Scott")

    def test_legacy_app_id_api_key_headers(self):
        seen = {}
        def handler(request):
            seen.update(request.headers)
            return soundcharts_handler()(request)
        provider = self.provider(handler, app_id="app-123", api_key="legacy-key")
        with patch("backend.providers.http.time.sleep"):
            provider.search("Travis Scott")
        self.assertEqual(seen.get("x-app-id"), "app-123")
        self.assertEqual(seen.get("x-api-key"), "legacy-key")
        self.assertNotIn("/oauth/token", [call.url.path for call in self.calls])

    def test_expired_token_is_refreshed(self):
        handler = soundcharts_handler(
            token=lambda: httpx.Response(200, json={"access_token": "tok", "expires_in": -1}),
        )
        provider = self.provider(handler)
        with patch("backend.providers.http.time.sleep"):
            provider.search("Travis Scott")
            provider.search("Travis Scott")
        # A non-positive lifetime forces a fresh token on the next call.
        self.assertEqual(sum(1 for call in self.calls if call.url.path == "/oauth/token"), 2)

    def test_identity_collision_requires_selection(self):
        handler = soundcharts_handler(search=lambda: httpx.Response(200, json={"items": [
            {"uuid": SC_UUID, "name": "Oscar", "countryCode": "GB"},
            {"uuid": SC_OTHER, "name": "Oscar", "countryCode": "RO"},
        ]}))
        service = self.service(handler)
        with patch("backend.providers.http.time.sleep"), self.assertRaises(IdentitySelectionRequired) as error:
            service.research(ResearchRequest(name="Oscar", country="RO"))
        self.assertEqual(
            {candidate.id for candidate in error.exception.candidates}, {f"sc:{SC_UUID}", f"sc:{SC_OTHER}"},
        )

    def test_metadata_identity_mismatch_rejected(self):
        handler = soundcharts_handler(metadata=lambda: httpx.Response(200, json={"object": {
            "uuid": SC_OTHER, "name": "Someone Else",
        }}))
        provider = self.provider(handler)
        with patch("backend.providers.http.time.sleep"), self.assertRaises(ProviderError):
            provider.profile(f"sc:{SC_UUID}", "RO")

    def test_missing_demographics_stay_unavailable_and_are_not_zeroed(self):
        handler = soundcharts_handler(
            local=lambda: httpx.Response(403, json={"errors": [{"code": 403, "message": "plan"}]}),
            listening=lambda: httpx.Response(200, json={"items": []}),
        )
        service = self.service(handler)
        with patch("backend.providers.http.time.sleep"):
            result = service.research(ResearchRequest(artist_id=f"sc:{SC_UUID}", country="RO"))
        metrics = result.profile.metrics
        self.assertIsNone(metrics["age_demographic_share"].value)
        self.assertEqual(metrics["age_demographic_share"].status, DataStatus.UNAVAILABLE)
        self.assertIsNone(metrics["platform_listeners"].value)
        self.assertNotIn("soundcharts_geo_RO", metrics)

    def test_incomplete_response_is_tolerated(self):
        handler = soundcharts_handler(local=lambda: httpx.Response(200, json={"items": [{
            "date": "2026-01-10T00:00:00+00:00", "value": 45000000,
            "countryPlots": [
                {"countryCode": "RO", "value": 1350000}, {"value": 5}, {"countryCode": "ZZZ", "value": 9},
                "not-a-dict", {"countryCode": "US", "value": -1}, {"countryCode": "GB"},
            ],
            "cityPlots": [{"countryCode": "RO"}, {"cityName": "Nowhere", "value": 3}],
        }]}))
        provider = self.provider(handler)
        with patch("backend.providers.http.time.sleep"):
            profile = provider.profile(f"sc:{SC_UUID}", "RO")
        geo_keys = [key for key in profile.metrics if key.startswith("soundcharts_covered_")]
        self.assertEqual(sorted(geo_keys), ["soundcharts_covered_RO", "soundcharts_covered_share_RO"])
        self.assertFalse([key for key in profile.metrics if key.startswith("soundcharts_city_")])

    def test_listener_total_falls_back_when_local_audience_is_not_in_plan(self):
        handler = soundcharts_handler(local=lambda: httpx.Response(403))
        provider = self.provider(handler)
        with patch("backend.providers.http.time.sleep"):
            profile = provider.profile(f"sc:{SC_UUID}", "RO")
        self.assertEqual(profile.metrics["soundcharts_platform_listeners"].value, 45000000)
        self.assertNotIn("soundcharts_covered_RO", profile.metrics)

    def test_ian_snapshot_conflict_preserves_counts_and_blocks_estimates(self):
        uuid = "11e81bcd-6ed9-eb76-9c69-a0369fe50396"
        snapshot = {
            "date": "2026-01-10", "value": 284723,
            "countryPlots": [{"countryCode": "RO", "value": 303227}, {"countryCode": "GR", "value": 13403}],
            "cityPlots": [{"countryCode": "RO", "cityName": "Bucharest", "value": 140000}],
        }
        handler = soundcharts_handler(
            metadata=lambda: httpx.Response(200, json={"object": {"uuid": uuid, "name": "Ian", "countryCode": "US"}}),
            local=lambda: httpx.Response(200, json={"items": [snapshot]}),
        )
        service = self.service(handler)
        with patch("backend.providers.http.time.sleep"):
            result = service.research(ResearchRequest(artist_id=f"sc:{uuid}", country="RO"))
        profile = service.cached(f"sc:{uuid}", "RO").profile
        self.assertEqual(profile.country, "US")
        self.assertEqual(profile, result.profile)
        world = profile.metrics["soundcharts_platform_listeners"]
        local = profile.metrics["soundcharts_covered_RO"]
        self.assertEqual((world.value, local.value), (284723, 303227))
        self.assertEqual(local.status, DataStatus.VERIFIED)
        self.assertEqual(local.provider_measurement.reported_at, snapshot["date"])
        self.assertEqual(local.provider_measurement.field, "items[].countryPlots[].value")
        self.assertEqual(world.provider_measurement.check, "conflict")
        self.assertEqual(local.provider_measurement.check, "conflict")
        self.assertFalse(any(key.startswith("soundcharts_covered_share_") for key in profile.metrics))
        self.assertEqual(profile.data_quality_warnings[0].code, "soundcharts_geography_exceeds_total")
        self.assertIsNone(profile.market.monthly_listeners)
        self.assertIsNone(profile.market.audience_share)
        self.assertFalse(any(signal.kind == "city_listeners" for signal in profile.market.relevance.signals))
        market = FestivalMarket(country="RO", location="Bucharest", forecast_date=date(2026, 2, 1),
                                starts_on=date(2026, 7, 1), ends_on=date(2026, 7, 3), population=500000)
        self.assertEqual(list(observations(profile, "platform_listeners", "listeners", market.forecast_date)), [])
        self.assertIsNone(artist_reach(profile, market, ForecastSettings(), {}).estimated_local_listeners)

    def test_older_geography_is_paired_only_with_its_own_world_count(self):
        handler = soundcharts_handler(local=lambda: httpx.Response(200, json={"items": [
            {"date": "2026-01-11", "value": 284723},
            {"date": "2026-01-10", "value": 350000, "countryPlots": [
                {"countryCode": "RO", "value": 303227},
                {"countryCode": "GR", "value": 13403, "date": "2026-01-09"},
                {"countryCode": "MD", "value": 500000, "metric": "streams"},
            ]},
        ]}))
        with patch("backend.providers.http.time.sleep"):
            profile = self.provider(handler).profile(f"sc:{SC_UUID}", "RO")
        self.assertEqual(profile.metrics["soundcharts_platform_listeners"].value, 284723)
        self.assertEqual(profile.metrics["soundcharts_geographic_worldwide"].value, 350000)
        self.assertEqual(profile.metrics["soundcharts_covered_share_RO"].value, round(100 * 303227 / 350000, 4))
        self.assertNotIn("soundcharts_covered_share_GR", profile.metrics)
        self.assertEqual(profile.metrics["soundcharts_covered_GR"].provider_measurement.check, "incompatible")
        self.assertEqual(profile.metrics["soundcharts_covered_MD"].provider_measurement.check, "incompatible")
        self.assertEqual({warning.code for warning in profile.data_quality_warnings}, {
            "soundcharts_separate_snapshots", "soundcharts_geography_window_unconfirmed",
        })

    def test_provider_outage_does_not_block_research(self):
        handler = soundcharts_handler(related=lambda: httpx.Response(503))
        service = self.service(handler)
        with patch("backend.providers.http.time.sleep"):
            result = service.research(ResearchRequest(artist_id=f"sc:{SC_UUID}", country="RO"))
        # Listener and geography data still resolved; only related artists are absent.
        self.assertEqual(result.profile.metrics["soundcharts_platform_listeners"].value, 45000000)
        self.assertEqual(result.profile.similar_artists, [])

    def test_rate_limit_cooldown_surfaces_as_provider_error(self):
        handler = soundcharts_handler(search=lambda: httpx.Response(429, headers={"Retry-After": "30"}))
        provider = self.provider(handler)
        with patch("backend.providers.http.time.sleep"), self.assertRaises(ProviderError):
            provider.search("Travis Scott")

    def test_cached_research_avoids_additional_api_calls(self):
        service = self.service(soundcharts_handler())
        with patch("backend.providers.http.time.sleep"):
            first = service.research(ResearchRequest(artist_id=f"sc:{SC_UUID}", country="RO"))
            calls_after_first = len(self.calls)
            second = service.research(ResearchRequest(artist_id=f"sc:{SC_UUID}", country="RO"))
        self.assertFalse(first.cached)
        self.assertTrue(second.cached)
        self.assertEqual(len(self.calls), calls_after_first)
        # Bound the initial live verification to a small number of external requests.
        self.assertLessEqual(calls_after_first, 20)

    def test_offline_mode_ignores_soundcharts(self):
        service = ArtistResearchService(self.store, None, self.demo, self.manual, soundcharts=None)
        result = service.search("Travis Scott")
        self.assertTrue(any("Offline" in notice for notice in result.notices))
        self.assertTrue(result.candidates)
        self.assertTrue(all(candidate.id.startswith("history:") for candidate in result.candidates))

    def test_linked_identity_is_enriched_from_soundcharts(self):
        # A MusicBrainz identity that carries a Soundcharts UUID picks up audience data.
        def handler(request):
            if request.url.host == "musicbrainz.org":
                return httpx.Response(200, json={"name": "Travis Scott", "id": MBID, "country": "US"})
            return soundcharts_handler()(request)
        soundcharts = self.provider(handler)
        service = ArtistResearchService(
            self.store, MusicBrainzProvider(soundcharts.http), self.demo, self.manual, soundcharts=soundcharts,
        )
        with patch("backend.providers.http.time.sleep"):
            artist = service.musicbrainz.profile(f"mb:{MBID}", "RO")
            artist.identifiers["soundcharts"] = SC_UUID
            enriched, notices = service._enrich(artist, False)
        self.assertEqual(enriched.metrics["soundcharts_platform_listeners"].value, 45000000)
        self.assertEqual(enriched.metrics["soundcharts_covered_share_RO"].geographic_scope, "streaming_listeners:RO")
