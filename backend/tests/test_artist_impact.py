"""Counterfactual artist impact (Scenario B − Scenario A) with deterministic mocked profiles. No network, no AI."""
from datetime import UTC, date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase

from backend.models.contracts import ArtistProfile, DataSource, DataStatus, ProviderMeasurement
from backend.models.forecast import ArtistImpactRequest, FestivalMarket, ForecastSettings
from backend.providers.artists import observation
from backend.services.artist_market import build_market
from backend.services.festival_state import FestivalStore
from backend.services.forecast_service import ForecastService
from backend.services.market_history import MarketHistory

ROOT = Path(__file__).resolve().parents[2]
SOURCE = DataSource(platform="Soundcharts", url="https://app.soundcharts.com/app/artist/x/overview")
IDS = {
    "Travis Scott": "sc:11111111-0000-0000-0000-000000000001", "Nicki Minaj": "sc:11111111-0000-0000-0000-000000000002",
    "Wiz Khalifa": "sc:11111111-0000-0000-0000-000000000003", "Ian": "sc:11e81bcd-6ed9-eb76-9c69-a0369fe50396",
    "Lineup Rapper": "sc:11111111-0000-0000-0000-000000000005",
}


def evidence(metric, value, scope, check=None):
    item = observation(metric, value, "listeners", SOURCE, DataStatus.VERIFIED, scope=scope,
                       period="Spotify monthly snapshot", excerpt=f"{value}", explanation="mock",
                       timestamp=datetime(2026, 12, 1, tzinfo=UTC))
    if check:
        item.provider_measurement = ProviderMeasurement(endpoint="/mock", field="items[].value", reported_at="2026-12-01", check=check)
    return item


def profile(name, genres, metrics=()):
    artist = ArtistProfile(id=IDS[name], name=name, country="US", target_country="RO", genres=list(genres),
                           profile_status=DataStatus.VERIFIED, metrics=dict(metrics))
    artist.market = build_market(artist, MarketHistory(ROOT / "data"), [], date(2026, 12, 12))
    return artist


class FakeResearch:
    """Only cached profiles: artist impact must never trigger research or OpenAI requests."""

    def __init__(self, profiles):
        self.profiles = {item.id: item for item in profiles}
        self.store = SimpleNamespace(list=lambda *args, **kwargs: [])

    def cached(self, artist_id, country):
        item = self.profiles.get(artist_id)
        return SimpleNamespace(profile=item) if item else None


class ArtistImpactTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = FestivalStore(Path(folder.name) / "festival.json")
        self.profiles = [
            profile("Travis Scott", ["hip hop", "trap"]),
            profile("Nicki Minaj", ["hip hop", "pop"], [("w", evidence("platform_listeners", 60_000_000, "streaming_listeners:WORLD", "provider_reported"))]),
            profile("Wiz Khalifa", ["hip hop"], [("ro", evidence("local_listener_reach", 400_000, "streaming_listeners:RO"))]),
            # Ian: covered-city reach above the worldwide total is a provider conflict and must be excluded.
            profile("Ian", ["trap"], [("covered", evidence("local_listener_reach", 303_227, "streaming_listeners:RO", "conflict")),
                                      ("w", evidence("platform_listeners", 284_723, "streaming_listeners:WORLD", "conflict"))]),
            profile("Lineup Rapper", ["hip hop", "trap"]),
        ]
        self.service = ForecastService(self.store, FakeResearch(self.profiles))
        self.market = FestivalMarket(country="RO", location="Bucharest", forecast_date=date(2027, 1, 10),
                                     starts_on=date(2027, 7, 1), ends_on=date(2027, 7, 3), population=1_800_000)

    def impact(self, name, lineup=("Lineup Rapper",), festival=None, **settings):
        request = ArtistImpactRequest(market=settings.pop("market", self.market), settings=ForecastSettings(**settings),
                                      lineup_artist_ids=[IDS[item] for item in lineup], artist_id=IDS[name])
        return self.service.artist_impact(request, festival=festival)

    def test_all_regression_artists_get_ordered_bounded_numbers(self):
        for name in ("Travis Scott", "Nicki Minaj", "Wiz Khalifa", "Ian"):
            with self.subTest(name=name):
                result = self.impact(name)
                low, base, high = result.scenarios
                self.assertLessEqual(low.additional_tickets_sold, base.additional_tickets_sold)
                self.assertLessEqual(base.additional_tickets_sold, high.additional_tickets_sold)
                self.assertGreater(base.additional_ticket_demand, 0)  # No history does not mean zero demand.
                for case in result.scenarios:
                    self.assertLessEqual(case.additional_tickets_sold, result.remaining_inventory_before + 1e-6)
                    self.assertLessEqual(case.total_tickets_sold, result.maximum_inventory + 1e-6)
                    self.assertLessEqual(case.additional_unique_attendees, case.additional_tickets_sold + 1e-6)
                self.assertEqual(result.status, "experimental_uncalibrated")

    def test_reach_anchoring_and_contradictory_data_exclusion(self):
        wiz, nicki, ian = self.impact("Wiz Khalifa"), self.impact("Nicki Minaj"), self.impact("Ian")
        self.assertEqual((wiz.prior_driven, wiz.reliability, wiz.reach_source), (False, "evidence_anchored", "VERIFIED"))
        # Worldwide listeners alone are not national reach: Nicki stays prior-driven with a wider spread.
        self.assertTrue(nicki.prior_driven)
        self.assertEqual(nicki.scenarios[0].additional_ticket_demand, 0)
        self.assertGreater(wiz.scenarios[0].additional_ticket_demand, 0)
        # Ian's conflicting Soundcharts snapshot is excluded; the estimate falls back to the labeled prior.
        self.assertTrue(ian.prior_driven)
        self.assertEqual(ian.reach_source, "UNAVAILABLE")

    def test_overlap_population_conversion_and_inventory_sensitivity(self):
        independent = self.impact("Travis Scott", overlap_strength=0.0)
        overlapping = self.impact("Travis Scott", overlap_strength=1.0)
        self.assertLess(overlapping.scenarios[1].additional_ticket_demand, independent.scenarios[1].additional_ticket_demand)
        bigger = self.impact("Travis Scott", market=self.market.model_copy(update={"population": 3_600_000}))
        self.assertGreater(bigger.scenarios[1].additional_ticket_demand, self.impact("Travis Scott").scenarios[1].additional_ticket_demand)
        converting = self.impact("Travis Scott", artist_conversion=0.4)
        self.assertGreater(converting.scenarios[1].additional_ticket_demand, self.impact("Travis Scott").scenarios[1].additional_ticket_demand)
        festival = self.store.read()
        festival.ticket_inventory.value = festival.tickets_sold.value + 300
        tight = self.impact("Travis Scott", festival=festival)
        self.assertLessEqual(tight.scenarios[2].additional_tickets_sold, 300 + 1e-6)
        self.assertLessEqual(tight.scenarios[2].total_tickets_sold, tight.maximum_inventory + 1e-6)

    def test_duplicate_artist_is_not_counted_twice(self):
        result = self.impact("Travis Scott", lineup=("Lineup Rapper", "Travis Scott"))
        self.assertTrue(result.already_in_lineup)
        self.assertNotIn(IDS["Travis Scott"], result.reference_lineup)
        self.assertEqual(result.compared_lineup.count(IDS["Travis Scott"]), 1)
        self.assertEqual(result.scenarios, self.impact("Travis Scott").scenarios)

    def test_historical_attendance_is_never_artist_demand(self):
        result = self.impact("Travis Scott")
        self.assertNotIn(125_000, [round(case.additional_tickets_sold) for case in result.scenarios])
        self.assertTrue(any("never converted" in item for item in result.limitations))
