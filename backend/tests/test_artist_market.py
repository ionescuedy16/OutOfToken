import unittest
from datetime import UTC, date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from backend.models.contracts import ArtistProfile, DataSource, DataStatus
from backend.providers.web_research import ExtractedObservation, Extraction, WebResearchProvider
from backend.providers.website import WebsitePage
from backend.services.artist_market import build_market, imported_market_metrics
from backend.services.market_history import MarketHistory


ROOT = Path(__file__).resolve().parents[2]


class ArtistMarketTests(unittest.TestCase):
    def test_history_keeps_edition_totals_and_disputed_performance_separate(self):
        history = MarketHistory(ROOT / "data")
        for name in ("Travis Scott", "Playboi Carti"):
            artist = history.profile(history.search(name)[0].id, "RO")
            market = build_market(artist, history, [], date(2027, 1, 1))
            self.assertIsNone(market.monthly_listeners)
            self.assertIsNone(market.audience_share)
            self.assertFalse(market.concert_metrics)
            if name == "Travis Scott":
                self.assertEqual(market.relevance.status, DataStatus.ESTIMATED)
                self.assertEqual(market.relevance.completeness, 0.25)
                metrics = {row.metric: row.value for row in market.festival_editions[0].observations}
                self.assertEqual(metrics["cumulative_admissions"], 510_000)
                self.assertEqual(metrics["unique_attendees"], 133_000)
                self.assertEqual(metrics["tickets_sold_presale"], 50_000)
            else:
                self.assertEqual(market.appearances[0].performance_status, "disputed")
                self.assertIsNone(market.relevance.score)
                self.assertFalse(market.co_appearances)
            artist.target_country = "DE"
            self.assertFalse(build_market(artist, history, [], date(2027, 1, 1)).appearances)

    def test_csv_indices_and_ranks_remain_distinct_from_reach(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "market.csv"
            artist = ArtistProfile(id="manual:sample", name="Sample Artist", target_country="RO")
            path.write_text(
                "artist_id,country,metric,value,date,platform,source_url,evidence_excerpt\n"
                "manual:sample,RO,search_interest,60,2020-04-04,Google Trends,https://trends.google.com,Regional index 60\n"
                "manual:sample,RO,chart_position,4,2020-04-04,YouTube Charts,https://charts.youtube.com,Rank 4 in RO\n"
                "manual:sample,RO,search_interest,101,2020-04-04,Google Trends,https://trends.google.com,Invalid index\n"
                "manual:sample,US,chart_position,1,2020-04-04,YouTube Charts,https://charts.youtube.com,Rank 1 in US\n",
                encoding="utf-8",
            )
            artist.metrics.update(dict(imported_market_metrics(path, artist)))
            market = build_market(artist, MarketHistory(Path(folder)), [], date(2021, 1, 1))
            self.assertEqual([item.value for item in market.charts], [4])
            self.assertEqual([item.value for item in market.trends], [60])
            self.assertIsNone(market.monthly_listeners)
            self.assertAlmostEqual(market.relevance.score, 53.8)

    def test_web_checks_artist_and_scope_before_accepting_local_monthly_counts(self):
        artist = ArtistProfile(id="manual:sample", name="Sample Artist", country="RO", target_country="RO")
        source = DataSource(platform="Spotify", url="https://example.org/article")
        url = str(source.url)
        examples = [
            ("Sample Artist has 10,000 monthly Spotify listeners in Romania.", "Spotify listeners Romania", 10_000),
            ("Another Artist has 450 monthly Spotify listeners in Romania.", "Spotify listeners Romania", 450),
            ("Sample Artist from Romania has 20,000 Spotify monthly listeners worldwide.", "Spotify listeners Romania", 20_000),
            ("Sample Artist has 400 Spotify monthly listeners in Bucharest.", "Spotify listeners Bucharest", 400),
        ]
        page = WebsitePage(url=url, text=" ".join(line[0] for line in examples), retrieved_at=datetime.now(UTC), digest="example")
        extraction = Extraction(observations=[
            ExtractedObservation(metric="platform_listeners", value=value, unit="listeners", platform="Spotify",
                                 geographic_scope=scope, period="not stated", url=url, excerpt=excerpt,
                                 confidence_explanation="Checked excerpt")
            for excerpt, scope, value in examples
        ], labels=[], appearances=[])
        self.assertTrue(WebResearchProvider.apply(artist, extraction, {url: page}))
        local = [item.value for item in artist.metrics.values() if item.metric == "local_listener_reach"]
        city = [item.value for item in artist.metrics.values() if item.metric == "city_listener_reach"]
        self.assertEqual(local, [10_000])
        self.assertEqual(city, [400])
