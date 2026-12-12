import json
import socket
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import httpx

from backend.models.contracts import ArtistEvidence, DataStatus
from backend.models.research import ManualArtist, ResearchRequest
from backend.providers.artists import LastFMProvider, ListenBrainzProvider, LocalDatasetProvider, ManualInputProvider, MusicBrainzProvider, TicketmasterProvider
from backend.providers.http import ProviderError, ProviderHttp, RequestBudget
from backend.providers.web_research import Extraction, WebResearchProvider
from backend.providers.website import PublicWebsiteProvider, SitePolicy, WebsitePage, public_address, robots_policy
from backend.services.artist_research import ArtistResearchService, IdentitySelectionRequired, ResearchBusy, ROOT, build_artist_service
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

    def make_service(self, handler, *, lastfm=False, ticketmaster=False, listenbrainz=False):
        def record(request):
            self.calls.append(request)
            return handler(request)
        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(record))
        enrichers = []
        if listenbrainz:
            enrichers.append(("ListenBrainz", ListenBrainzProvider(http)))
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
                return httpx.Response(200, json={"name": "Same Name", "id": MBID, "country": "GB"})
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
        item = profile.metrics["lastfm_listeners"]
        self.assertIsInstance(item, ArtistEvidence)
        self.assertEqual(item.value, 12345)
        self.assertEqual(item.status, DataStatus.VERIFIED)
        self.assertEqual(item.metric, "lastfm_listeners")
        self.assertEqual(item.geographic_scope, "Worldwide (Last.fm)")
        self.assertEqual(item.source.url.host, "www.last.fm")
        body = service.cached(request.artist_id, "RO").model_dump_json()
        self.assertNotIn("test-secret", body)
        self.assertIn("evidence_excerpt", body)
        self.assertEqual(profile.similar_artists, ["A Related Artist"])

    def test_old_travis_scott_profile_collects_catalog_and_public_play_counts(self):
        travis = "e4a51f17-a57b-47b1-b37b-f552d0f8e9e6"

        def handler(request):
            if request.url.host == "musicbrainz.org":
                self.assertEqual(request.url.path, f"/ws/2/artist/{travis}")
                self.assertIn("release-groups", request.url.params["inc"])
                return httpx.Response(200, json={
                    "id": travis, "name": "Travis Scott", "country": "US",
                    "genres": [{"name": "hip hop"}],
                    "aliases": [{"name": "Travi$ Scott"}],
                    "release-groups": [{
                        "id": OTHER, "title": "UTOPIA", "first-release-date": "2023-07-28",
                        "artist-credit": [{"artist": {"id": travis, "name": "Travis Scott"}}],
                    }],
                })
            self.assertEqual(request.url.host, "api.listenbrainz.org")
            self.assertEqual(request.method, "POST")
            self.assertEqual(request.url.path, "/1/popularity/artist")
            self.assertEqual(json.loads(request.content), {"artist_mbids": [travis]})
            return httpx.Response(200, json=[
                {"artist_mbid": travis, "total_user_count": 123, "total_listen_count": 456},
            ])

        def record(request):
            self.calls.append(request)
            return handler(request)
        transport = ProviderHttp("CROWDOS-test", httpx.MockTransport(record))
        with patch.dict("os.environ", {"CROWDOS_OFFLINE": "0"}, clear=True):
            with patch("backend.services.artist_research.ProviderHttp", return_value=transport):
                service = build_artist_service(self.store)
        request = ResearchRequest(artist_id=f"mb:{travis}", country="RO")
        key = service.profile_key(request.artist_id, request.country)
        self.store.put("artist_profile", key, {"profile": {"id": request.artist_id, "name": "Travis Scott"}, "cached": False})
        result = service.research(request)
        self.assertFalse(result.cached)
        self.assertEqual(result.profile.genres, ["hip hop"])
        self.assertIn("UTOPIA", [claim.value for claim in result.profile.catalog_claims])
        self.assertEqual(result.profile.metrics["listenbrainz_platform_listeners"].value, 123)
        self.assertEqual(result.profile.metrics["listenbrainz_platform_playcount"].value, 456)
        self.assertEqual(result.profile.metrics["listenbrainz_platform_listeners"].geographic_scope,
                         "Worldwide ListenBrainz contributors")
        self.assertNotIn("platform_listeners", result.missing_fields)
        self.assertIn("geographic_audience_share", result.missing_fields)
        self.assertTrue(service.research(request).cached)
        self.assertEqual(len(self.calls), 2)

    def test_listenbrainz_no_data_or_wrong_identity_keeps_metrics_unavailable(self):
        for artist_id, count in ((MBID, None), (OTHER, 123)):
            with self.subTest(artist_id=artist_id):
                def handler(request):
                    if request.url.host == "musicbrainz.org":
                        return httpx.Response(200, json={"id": MBID, "name": "Same Name"})
                    return httpx.Response(200, json=[
                        {"artist_mbid": artist_id, "total_user_count": count, "total_listen_count": count},
                    ])
                service = self.make_service(handler, listenbrainz=True)
                with patch("backend.providers.http.time.sleep"):
                    result = service.research(ResearchRequest(artist_id=f"mb:{MBID}", country="RO"), refresh=True)
                self.assertIsNone(result.profile.metrics["platform_listeners"].value)
                self.assertIn("platform_listeners", result.missing_fields)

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

    def test_responses_discovery_and_extraction_are_bounded_and_grounded(self):
        url = "https://example.org/artists/neon"
        page_text = "Neon Tide reports 42% of streaming listeners are in Romania in 2026."
        page = WebsitePage(url=url, text=page_text, retrieved_at=datetime.now(UTC), digest="x")
        correct = {
            "metric": "geographic_audience_share", "value": 42, "unit": "percent",
            "platform": "Sample Stream", "geographic_scope": "Romanian streaming listeners",
            "period": "2026", "url": url, "excerpt": page_text, "confidence_explanation": "Reported percentage.",
        }
        seen = []
        def handler(request):
            seen.append(json.loads(request.content))
            if len(seen) == 1:
                return httpx.Response(200, json={"output": [
                    {"type": "web_search_call", "action": {"sources": [{"url": url}, {"url": url}]}},
                ]})
            extracted = {
                "observations": [correct, {**correct, "value": 43}, {**correct, "url": "https://elsewhere.test/"}],
                "labels": [], "appearances": [], "claims": [],
            }
            return httpx.Response(200, json={"output": [{"type": "message", "content": [
                {"type": "output_text", "text": json.dumps(extracted)},
            ]}]})
        self.assertTrue(Extraction.model_json_schema()["additionalProperties"] is False)
        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler))
        website = PublicWebsiteProvider(http, self.store, {"example.org": self.policy})
        artist = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
        with patch.object(website, "download", return_value=page) as download, patch("backend.providers.http.time.sleep"):
            self.assertTrue(WebResearchProvider(http, website, "secret", "configured-model").enrich(artist))
        download.assert_called_once()
        self.assertEqual(seen[0]["max_tool_calls"], 4)
        self.assertNotIn("tools", seen[1])
        self.assertTrue(seen[1]["text"]["format"]["strict"])
        added = [item for key, item in artist.metrics.items() if key.startswith("web_")]
        self.assertEqual([item.value for item in added], [42])
        self.assertEqual(added[0].status, DataStatus.ESTIMATED)
