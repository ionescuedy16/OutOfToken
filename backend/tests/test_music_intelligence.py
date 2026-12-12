from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.models.contracts import DataStatus
from backend.models.forecast import FestivalMarket, ForecastSettings
from backend.models.research import ResearchRequest
from backend.providers.artists import ManualInputProvider, MusicBrainzProvider
from backend.providers.http import ProviderError, ProviderHttp
from backend.providers.music_intelligence import ChartmetricProvider, SpotifyProvider, YouTubeProvider
from backend.providers.soundcharts import SoundchartsProvider
from backend.services.artist_research import ArtistResearchService
from backend.services.festival_state import FestivalStore
from backend.services.forecast_evidence import artist_reach, distributions
from backend.services.research_store import ResearchStore

SC_UUID = "11111111-2222-3333-4444-555555555555"
MBID = "11111111-1111-1111-1111-111111111111"
SP_ID = "0Y5tJX1MQlPlqiwlOH1tJY"
CM_ID = "206557"


def soundcharts_handler(**overrides):
    pages = {
        "token": lambda: httpx.Response(200, json={"access_token": "tok", "token_type": "bearer", "expires_in": 3600}),
        "search": lambda: httpx.Response(200, json={"items": [
            {"uuid": SC_UUID, "name": "Travis Scott", "countryCode": "US", "type": "person"},
        ]}),
        "metadata": lambda: httpx.Response(200, json={"object": {
            "uuid": SC_UUID, "name": "Travis Scott", "countryCode": "US",
            "imageUrl": "https://assets.soundcharts.com/artist/travis.jpg",
            "genres": [{"root": "Hip-Hop", "sub": ["Trap"]}],
        }}),
        "local": lambda: httpx.Response(200, json={"items": [
            {
                "date": "2026-01-01T00:00:00+00:00", "value": 42000000,
            },
            {
                "date": "2026-01-10T00:00:00+00:00", "value": 45000000,
                "countryPlots": [
                    {"countryCode": "US", "countryName": "United States", "value": 13500000},
                    {"countryCode": "RO", "countryName": "Romania", "value": 1350000},
                ],
                "cityPlots": [
                    {"countryCode": "US", "cityName": "Houston", "value": 900000},
                    {"countryCode": "RO", "cityName": "Bucharest", "value": 400000},
                ],
            },
        ]}),
        "listening": lambda: httpx.Response(200, json={"items": [{"date": "2026-01-10T00:00:00+00:00", "value": 45000000}]}),
        "stats": lambda: httpx.Response(200, json={"object": {
            "spotify": {"followers": 38000000},
            "youtube": {"followers": 19000000, "views": 12000000000},
            "instagram": {"followers": 58000000},
            "tiktok": {"followers": 9500000},
        }}),
        "popularity": lambda: httpx.Response(200, json={"items": [{"date": "2026-01-10T00:00:00+00:00", "value": 92}]}),
        "demographics": lambda: httpx.Response(200, json={"object": {
            "platform": "instagram",
            "date": "2026-01-10T00:00:00+00:00",
            "ages": [{"label": "18-24", "percent": 44.5}, {"label": "25-34", "percent": 31.2}],
            "genders": [{"label": "male", "percent": 61.0}, {"label": "female", "percent": 39.0}],
        }}),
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
        if path.endswith("/current/stats"):
            return pages["stats"]()
        if path.endswith("/popularity/spotify"):
            return pages["popularity"]()
        if path.endswith("/audience-report/latest"):
            return pages["demographics"]()
        if path.endswith("/related"):
            return pages["related"]()
        return httpx.Response(404)
    return handler


class MultiProviderIntelligenceTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.tmp = Path(temporary.name)
        self.store = ResearchStore(self.tmp / "research.sqlite3")
        self.manual = ManualInputProvider(self.store)

    def test_soundcharts_full_profile_history_and_forecast_compatibility(self):
        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(soundcharts_handler()))
        sc = SoundchartsProvider(http, client_id="cid", client_secret="sec")
        service = ArtistResearchService(self.store, None, None, self.manual, soundcharts=sc, http=http)
        with patch("backend.providers.http.time.sleep"):
            result = service.research(ResearchRequest(artist_id=f"sc:{SC_UUID}", country="RO"))

        p = result.profile
        self.assertEqual(p.metrics["spotify_monthly_listeners"].value, 45000000)
        self.assertEqual(p.metrics["soundcharts_spotify_followers"].value, 38000000)
        self.assertEqual(p.metrics["soundcharts_spotify_popularity"].value, 92)
        self.assertEqual(p.metrics["soundcharts_youtube_subscribers"].value, 19000000)
        self.assertEqual(p.metrics["soundcharts_instagram_followers"].value, 58000000)
        self.assertEqual(p.metrics["soundcharts_tiktok_followers"].value, 9500000)
        self.assertEqual(p.metrics["soundcharts_local_RO"].value, 1350000)
        self.assertAlmostEqual(p.metrics["soundcharts_geo_RO"].value, 3.0, places=2)
        self.assertEqual(p.metrics["soundcharts_age_instagram_18-24"].value, 44.5)
        self.assertEqual(p.metrics["soundcharts_gender_instagram_male"].value, 61.0)
        self.assertEqual(p.similar_artists, ["Playboi Carti", "Don Toliver"])

        # Time-series history persisted without overwriting earlier snapshots
        history = self.store.get_metric_history(f"sc:{SC_UUID}", metric_name="spotify_monthly_listeners")
        self.assertGreaterEqual(len(history), 2)
        self.assertEqual([h["metric_value"] for h in history[:2]], [42000000.0, 45000000.0])

        # Compatible with forecast_evidence local reach
        today = date.today()
        market = FestivalMarket(
            country="RO", location="Bucharest", forecast_date=today,
            starts_on=today + timedelta(days=90), ends_on=today + timedelta(days=92), population=1_000_000,
        )
        reach = artist_reach(p, market, ForecastSettings(), distributions(p, "geographic_audience_share", today))
        self.assertEqual(reach.estimated_local_listeners, 1350000)

    def test_soundcharts_plan_403_falls_back_gracefully(self):
        handler = soundcharts_handler(
            local=lambda: httpx.Response(403),
            stats=lambda: httpx.Response(403),
            demographics=lambda: httpx.Response(403),
        )
        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler))
        sc = SoundchartsProvider(http, app_id="app", api_key="key")
        with patch("backend.providers.http.time.sleep"):
            p = sc.profile(f"sc:{SC_UUID}", "RO")
        self.assertEqual(p.metrics["spotify_monthly_listeners"].value, 45000000)
        self.assertNotIn("soundcharts_local_RO", p.metrics)
        self.assertNotIn("soundcharts_age_instagram_18-24", p.metrics)

    def test_chartmetric_jwt_auth_and_profile(self):
        def handler(request):
            if request.url.path == "/api/token":
                return httpx.Response(200, json={"token": "jwt-123", "expires_in": 3600})
            if request.url.path == "/api/search":
                return httpx.Response(200, json={"obj": {"artists": [{"id": int(CM_ID), "name": "Travis Scott", "code2": "US"}]}})
            if request.url.path == f"/api/artist/{CM_ID}":
                return httpx.Response(200, json={"obj": {
                    "id": int(CM_ID), "name": "Travis Scott", "code2": "US",
                    "sp_artist_id": SP_ID,
                    "cm_statistics": {"sp_monthly_listeners": 46000000, "sp_followers": 39000000, "tiktok_followers": 9700000},
                }})
            if request.url.path.endswith("/where-people-listen"):
                return httpx.Response(200, json={"obj": {"cities": {"Bucharest": [{"code2": "RO", "listeners": 390000}]}}})
            if request.url.path.endswith("/similar"):
                return httpx.Response(200, json={"obj": [{"name": "Future"}]})
            return httpx.Response(404)

        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler))
        cm = ChartmetricProvider(http, refresh_token="refresh-tok")
        found = cm.search("Travis Scott")
        self.assertEqual(found[0].id, f"cm:{CM_ID}")
        profile = cm.profile(f"cm:{CM_ID}", "RO")
        self.assertEqual(profile.metrics["chartmetric_spotify_monthly_listeners"].value, 46000000)
        self.assertEqual(profile.metrics["chartmetric_city_RO_Bucharest"].value, 390000)
        self.assertIn("Future", profile.similar_artists)

    def test_spotify_never_fabricates_monthly_listeners(self):
        def handler(request):
            if request.url.host == "accounts.spotify.com":
                return httpx.Response(200, json={"access_token": "sp-tok", "expires_in": 3600})
            if request.url.path == f"/v1/artists/{SP_ID}":
                return httpx.Response(200, json={
                    "id": SP_ID, "name": "Travis Scott", "genres": ["rap", "hip hop"],
                    "followers": {"total": 38500000}, "popularity": 91,
                })
            return httpx.Response(404)

        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler))
        sp = SpotifyProvider(http, client_id="cid", client_secret="csec")
        profile = sp.profile(f"sp:{SP_ID}", "RO")
        self.assertEqual(profile.metrics["spotify_followers"].value, 38500000)
        self.assertEqual(profile.metrics["spotify_popularity"].value, 91)
        self.assertNotIn("spotify_monthly_listeners", profile.metrics)

    def test_youtube_resolves_official_channel_excluding_topic(self):
        def handler(request):
            if request.url.path.endswith("/search"):
                return httpx.Response(200, json={"items": [
                    {"id": {"channelId": "UCtopic1234567890"}, "snippet": {"channelTitle": "Travis Scott - Topic"}},
                    {"id": {"channelId": "UCtxdfwb9wfkoGocVUAJ-Bmg"}, "snippet": {"channelTitle": "Travis Scott"}},
                ]})
            if request.url.path.endswith("/channels"):
                self.assertEqual(request.url.params["id"], "UCtxdfwb9wfkoGocVUAJ-Bmg")
                return httpx.Response(200, json={"items": [{
                    "snippet": {"title": "Travis Scott"},
                    "statistics": {"subscriberCount": "19500000", "viewCount": "12500000000", "hiddenSubscriberCount": False},
                }]})
            return httpx.Response(404)

        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler))
        yt = YouTubeProvider(http, api_key="yt-key")
        sc_http = ProviderHttp("CROWDOS-test", httpx.MockTransport(soundcharts_handler(stats=lambda: httpx.Response(404))))
        artist = SoundchartsProvider(sc_http, client_id="c", client_secret="s").profile(f"sc:{SC_UUID}", "RO")
        enriched = yt.enrich(artist)
        self.assertEqual(enriched.metrics["youtube_subscribers"].value, 19500000)
        self.assertEqual(enriched.metrics["youtube_total_views"].value, 12500000000)

    def test_auth_401_not_retried_and_circuit_breaker_opens(self):
        attempts = 0

        def handler(request):
            nonlocal attempts
            attempts += 1
            return httpx.Response(401)

        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler), breaker_threshold=2, breaker_timeout=60.0)
        with self.assertRaises(ProviderError) as ctx:
            http.fetch("GET", "https://api.example.com/a", key="api.example.com", attempts=3, interval=0)
        self.assertEqual(ctx.exception.category, "auth_error")
        self.assertEqual(attempts, 1)  # Must NOT retry permanent 401!

        # Second failure trips circuit breaker
        with self.assertRaises(ProviderError):
            http.fetch("GET", "https://api.example.com/a", key="api.example.com", attempts=1, interval=0)
        self.assertEqual(http.health_snapshot()["api.example.com"]["state"], "open")

        # Third request is short-circuited without hitting transport
        before = attempts
        with self.assertRaises(ProviderError) as ctx2:
            http.fetch("GET", "https://api.example.com/a", key="api.example.com", attempts=1, interval=0)
        self.assertEqual(attempts, before)
        self.assertIn("circuit breaker is open", str(ctx2.exception))

    def test_stale_cache_fallback_and_api_endpoints(self):
        fail_live = False

        def handler(request):
            if fail_live:
                return httpx.Response(503)
            return soundcharts_handler()(request)

        http = ProviderHttp("CROWDOS-test", httpx.MockTransport(handler))
        sc = SoundchartsProvider(http, client_id="cid", client_secret="super-secret-value")
        service = ArtistResearchService(self.store, None, None, self.manual, soundcharts=sc, http=http)
        app = create_app(store=FestivalStore(self.tmp / "festival.json"), research=service)
        client = TestClient(app)

        with patch("backend.providers.http.time.sleep"):
            # Initial live fetch succeeds
            r1 = client.post("/api/artists/research", json={"artist_id": f"sc:{SC_UUID}", "country": "RO"})
            self.assertEqual(r1.status_code, 200)
            self.assertFalse(r1.json()["stale"])

            # Now simulate Soundcharts outage during forced refresh -> stale cache fallback!
            fail_live = True
            r2 = client.post("/api/artists/refresh", json={"artist_id": f"sc:{SC_UUID}", "country": "RO"})
            self.assertEqual(r2.status_code, 200)
            self.assertTrue(r2.json()["stale"])
            self.assertTrue(r2.json()["cached"])

            # Provider status endpoint never leaks credentials
            status_res = client.get("/api/providers/status")
            self.assertEqual(status_res.status_code, 200)
            self.assertNotIn("super-secret-value", status_res.text)
            sc_row = next(p for p in status_res.json()["providers"] if p["provider"] == "Soundcharts")
            self.assertTrue(sc_row["configured"])

            # History endpoint returns persisted time-series
            hist_res = client.get(f"/api/artists/history/sc:{SC_UUID}")
            self.assertEqual(hist_res.status_code, 200)
            self.assertGreaterEqual(len(hist_res.json()), 2)
