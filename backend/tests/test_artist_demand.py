"""Deterministic regression scenarios for the Artist Demand Potential score (no network)."""
from datetime import UTC, date, datetime
from pathlib import Path
from unittest import TestCase

from backend.models.contracts import ArtistProfile, DataSource, DataStatus
from backend.providers.artists import observation
from backend.services.artist_demand import DEFAULT_WEIGHTS, forecast_adapter
from backend.services.artist_market import build_market
from backend.services.market_history import MarketHistory

ROOT = Path(__file__).resolve().parents[2]
AS_OF = date(2026, 12, 12)
SOURCE = DataSource(platform="Soundcharts", url="https://app.soundcharts.com/app/artist/x/overview")


def listeners(value, day, key):
    return key, observation("platform_listeners", value, "listeners", SOURCE, DataStatus.VERIFIED,
                            scope="streaming_listeners:WORLD", period="Spotify monthly snapshot",
                            excerpt=f"{value} listeners", explanation="mock",
                            timestamp=datetime.combine(day, datetime.min.time(), UTC))


def chart(rank):
    return "chart", observation("chart_position", rank, "rank", DataSource(platform="Spotify Charts", url="https://charts.spotify.com"),
                                DataStatus.USER_PROVIDED, scope="market:RO", period="2026-12-01",
                                excerpt=f"Rank {rank} in RO", explanation="mock",
                                timestamp=datetime(2026, 12, 1, tzinfo=UTC))


def profile(name, *, related=(), genres=(), metrics=(), artist_id="sc:11111111-2222-3333-4444-555555555555"):
    artist = ArtistProfile(id=artist_id, name=name, country="US", target_country="RO", genres=list(genres),
                           similar_artists=list(related), profile_status=DataStatus.VERIFIED)
    artist.metrics.update(dict(metrics))
    return artist


class DemandPotentialTests(TestCase):
    history = MarketHistory(ROOT / "data")

    def potential(self, artist):
        market = build_market(artist, self.history, [], AS_OF)
        return market, market.demand_potential

    def test_weights_sum_and_factor_reporting(self):
        self.assertAlmostEqual(sum(DEFAULT_WEIGHTS.values()), 1.0)
        _, result = self.potential(profile("Insufficient Artist"))
        self.assertEqual(len(result.factors), 7)
        for factor in result.factors:
            self.assertTrue(factor.explanation)
            self.assertEqual(factor.score is None, factor.status == DataStatus.UNAVAILABLE)

    def test_travis_scott_history_counts_but_attendance_is_not_artist_demand(self):
        artist = self.history.profile(self.history.search("Travis Scott")[0].id, "RO")
        artist.genres = ["hip hop"]
        artist.metrics.update(dict([listeners(70_000_000, AS_OF, "world")]))
        market, result = self.potential(artist)
        factors = {item.kind: item for item in result.factors}
        self.assertIsNotNone(factors["historical_performance"].score)
        self.assertIn("never attributed", factors["historical_performance"].explanation)
        # Festival-wide totals (510,000 admissions etc.) stay edition context; no artist attendance metric appears.
        self.assertTrue(any(item.observations for item in market.festival_editions))
        self.assertFalse(market.concert_metrics)
        self.assertNotIn(510_000, [item.value for item in artist.metrics.values()])

    def test_nicki_minaj_without_history_uses_comparables_and_keeps_potential(self):
        artist = profile("Nicki Minaj", related=["Jason Derulo", "Tyga", "Cardi B"], genres=["hip hop", "pop"],
                         metrics=[listeners(60_000_000, AS_OF, "world")])
        market, result = self.potential(artist)
        factors = {item.kind: item for item in result.factors}
        self.assertFalse([item for item in market.appearances if item.edition_year])
        self.assertIsNone(market.relevance.score)  # The historical relevance score is unavailable...
        self.assertIsNotNone(result.score)  # ...but demand potential is not eliminated.
        self.assertEqual(sorted(result.comparable_artists), ["Jason Derulo", "Tyga"])
        self.assertEqual(factors["historical_performance"].status, DataStatus.UNAVAILABLE)
        self.assertIn("not a measured audience overlap", factors["comparable_artists"].explanation)
        self.assertGreater(result.score, 50)

    def test_current_popularity_raises_score_without_history(self):
        base = profile("Rising Star", genres=["pop"], metrics=[listeners(5_000_000, AS_OF, "world")])
        popular = profile("Rising Star", genres=["pop"], metrics=[listeners(5_000_000, AS_OF, "world"), chart(1)])
        _, quiet = self.potential(base)
        _, hot = self.potential(popular)
        self.assertGreater(hot.score, quiet.score)
        self.assertGreater(hot.coverage, quiet.coverage)
        self.assertEqual({item.kind: item for item in hot.factors}["current_popularity"].status, DataStatus.USER_PROVIDED)

    def test_declining_popularity_lowers_momentum_despite_history(self):
        artist = self.history.profile(self.history.search("Travis Scott")[0].id, "RO")
        artist.metrics.update(dict([listeners(80_000_000, date(2026, 9, 1), "old"),
                                    listeners(40_000_000, AS_OF, "new")]))
        _, result = self.potential(artist)
        momentum = {item.kind: item for item in result.factors}["momentum"]
        self.assertLess(momentum.score, 0.5)
        self.assertIn("-50.0%", momentum.explanation)

    def test_insufficient_evidence_lowers_confidence_instead_of_zero(self):
        _, result = self.potential(profile("Unknown Act"))
        self.assertIsNone(result.score)
        self.assertEqual(result.status, DataStatus.UNAVAILABLE)
        self.assertEqual(result.coverage, 0)
        self.assertTrue(all(item.score is None for item in result.factors))
        self.assertTrue(any("withheld" in item for item in result.limitations))
        # Sparse but present evidence stays near the neutral prior with low confidence.
        _, sparse = self.potential(profile("Sparse Act", genres=["jazz"], metrics=[listeners(1_000, AS_OF, "w")]))
        self.assertLess(sparse.confidence, 0.4)
        self.assertEqual(forecast_adapter(sparse)["used"], False)
