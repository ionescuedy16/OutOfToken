"""Adaptive artist reach regression cases.

Fixtures use the observed worldwide listener counts (Nicki Minaj 44,816,759; Ice Spice 10,999,565;
Doja Cat 56,929,227). All other evidence is synthetic. These are mocked fixtures, not live forecasts.
"""
from datetime import UTC, date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from backend.models.contracts import DataSource, DataStatus
from backend.models.forecast import ArtistImpactRequest, FestivalMarket, ForecastRequest, ForecastSettings
from backend.providers.artists import observation
from backend.services.adaptive_reach import global_contribution
from backend.services.forecast_evidence import artist_reach, distributions
from backend.services.forecast_service import ForecastService
from backend.services.festival_state import FestivalStore
from backend.tests.test_artist_impact import IDS, FakeResearch, evidence, profile

IDS.update({"Ice Spice": "sc:11111111-0000-0000-0000-000000000006", "Doja Cat": "sc:11111111-0000-0000-0000-000000000007",
            "Local Hero": "sc:11111111-0000-0000-0000-000000000008", "Weak Act": "sc:11111111-0000-0000-0000-000000000009"})
MARKET = FestivalMarket(country="RO", location="Costinești", forecast_date=date(2027, 1, 10),
                        starts_on=date(2027, 7, 1), ends_on=date(2027, 7, 4), population=360_000)
WORLD = "streaming_listeners:WORLD"


def chart(rank):
    item = observation("chart_position", rank, "rank", DataSource(platform="Spotify Charts", url="https://charts.spotify.com/charts/view/regional-ro-weekly/latest"),
                       DataStatus.USER_PROVIDED, scope="market:RO", period="2026-W48", excerpt=f"Rank {rank} in Romania",
                       explanation="fixture", timestamp=datetime(2026, 12, 1, tzinfo=UTC))
    return "chart", item


def fixtures():
    rap = ["hip hop", "rap"]
    return [
        profile("Nicki Minaj", rap, [("w", evidence("platform_listeners", 44_816_759, WORLD, "provider_reported"))]),
        profile("Ice Spice", rap, [("w", evidence("platform_listeners", 10_999_565, WORLD, "provider_reported"))]),
        profile("Doja Cat", rap, [("w", evidence("platform_listeners", 56_929_227, WORLD, "provider_reported"))]),
        profile("Local Hero", rap, [("w", evidence("platform_listeners", 800_000, WORLD, "provider_reported")),
                                    ("ro", evidence("local_listener_reach", 160_000, "streaming_listeners:RO")), chart(1)]),
        profile("Weak Act", rap, [("w", evidence("platform_listeners", 3_000_000, WORLD, "provider_reported"))]),
        profile("Travis Scott", ["hip hop", "trap"]),
        profile("Wiz Khalifa", rap, [("ro", evidence("local_listener_reach", 400_000, "streaming_listeners:RO")),
                                     ("w", evidence("platform_listeners", 90_000_000, WORLD, "provider_reported"))]),
        profile("Ian", ["trap"], [("w", evidence("platform_listeners", 284_723, WORLD, "conflict")),
                                  ("c", evidence("city_listener_reach", 140_000, "streaming_listeners:RO:Bucharest", "conflict"))]),
        profile("Lineup Rapper", rap),
    ]


class AdaptiveReachTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.research = FakeResearch(fixtures())
        self.service = ForecastService(FestivalStore(Path(folder.name) / "festival.json"), self.research)

    def reach(self, name, **settings):
        return artist_reach(self.research.profiles[IDS[name]], MARKET, ForecastSettings(**settings), {})

    def impact(self, name, **settings):
        return self.service.artist_impact(ArtistImpactRequest(
            market=settings.pop("market", MARKET), settings=ForecastSettings(**settings),
            lineup_artist_ids=[IDS["Lineup Rapper"], IDS["Travis Scott"]], artist_id=IDS[name]))

    def test_normalization_distinguishes_audience_tiers_and_saturates(self):
        values = [global_contribution(v, 5_000_000) for v in (100_000, 1_000_000, 10_000_000, 50_000_000, 100_000_000)]
        self.assertEqual(values, sorted(values))
        self.assertTrue(all(b - a > 0.05 for a, b in zip(values, values[1:])))
        self.assertTrue(all(-1 < v < 1 for v in values))

    def test_nicki_and_doja_differ_and_popularity_is_monotonic_and_bounded(self):
        nicki, ice, doja = self.reach("Nicki Minaj"), self.reach("Ice Spice"), self.reach("Doja Cat")
        self.assertNotEqual(nicki.reach_strength, doja.reach_strength)
        self.assertGreater(doja.reach_strength, nicki.reach_strength)
        self.assertGreater(nicki.reach_strength, ice.reach_strength)
        self.assertAlmostEqual(doja.reach_strength, 56_929_227 * 0.0025 / MARKET.population)
        self.assertIsNone(doja.estimated_local_listeners)
        self.assertEqual(doja.audience_basis, "world_share_scenario")
        self.assertEqual(nicki.evidence_level, "globally_informed")
        self.assertNotEqual(self.impact("Nicki Minaj").scenarios[1].additional_tickets_sold,
                            self.impact("Doja Cat").scenarios[1].additional_tickets_sold)

    def test_local_evidence_beats_global_size_and_measured_reach_takes_precedence(self):
        self.assertGreater(self.reach("Local Hero").reach_strength, self.reach("Doja Cat").reach_strength)
        self.assertEqual(self.reach("Local Hero").audience_basis, "national")
        wiz = self.reach("Wiz Khalifa")
        self.assertEqual((wiz.evidence_level, wiz.estimated_local_listeners), ("measured_local", 400_000))
        self.assertEqual(wiz.reach_strength, 1.0)

    def test_contradictions_missing_data_and_fixed_mode_fall_back_to_prior(self):
        ian, travis = self.reach("Ian"), self.reach("Travis Scott")
        self.assertEqual((ian.reach_strength, ian.evidence_level), (0.35, "prior"))
        self.assertEqual(travis.reach_strength, 0.35)  # No history in fixture: no penalty, no adjustment.
        fixed = self.reach("Doja Cat", reach_model="fixed")
        self.assertEqual((fixed.reach_strength, fixed.evidence_level), (0.35, "prior"))
        self.assertEqual(self.reach("Doja Cat", reach_model="legacy", adaptive_strength=0).reach_strength, 0.35)
        festival = {item.factor: item for item in self.reach("Doja Cat", reach_model="legacy").adjustments}["festival_compatibility"]
        self.assertEqual((festival.weight, festival.logit_shift), (0.0, 0.0))  # Genre already in segment preferences.

    def test_weak_evidence_widens_range_and_prior_still_matters(self):
        weak, local = self.impact("Weak Act"), self.impact("Wiz Khalifa")
        self.assertEqual(weak.scenarios[0].additional_ticket_demand, 0)
        self.assertGreater(local.scenarios[0].additional_ticket_demand, 0)
        self.assertLess(self.reach("Weak Act").reach_strength, 0.03)
        low, high = self.impact("Doja Cat", assumed_market_listener_share=0.001), self.impact("Doja Cat", assumed_market_listener_share=0.004)
        self.assertLess(low.scenarios[1].additional_ticket_demand, high.scenarios[1].additional_ticket_demand)

    def test_overlap_inventory_and_impact_forecast_consistency(self):
        self.assertLess(self.impact("Doja Cat", overlap_strength=1.0).scenarios[1].additional_ticket_demand,
                        self.impact("Doja Cat", overlap_strength=0.0).scenarios[1].additional_ticket_demand)
        result = self.impact("Doja Cat")
        for case in result.scenarios:
            self.assertLessEqual(case.total_tickets_sold, result.maximum_inventory + 1e-6)
        self.assertEqual([case.name for case in sorted(result.scenarios, key=lambda c: c.additional_tickets_sold)],
                         ["conservative", "expected", "optimistic"])
        lineup = [IDS["Lineup Rapper"], IDS["Travis Scott"]]
        forecast = self.service.compare(ForecastRequest(market=MARKET, settings=ForecastSettings(samples=0), lineups=[
            {"name": "A", "artist_ids": lineup}, {"name": "B", "artist_ids": [*lineup, IDS["Doja Cat"]]}]))
        delta = forecast.scenarios[1].base.future_demand - forecast.scenarios[0].base.future_demand
        self.assertAlmostEqual(result.scenarios[1].additional_ticket_demand, delta, delta=0.1)
        reach = next(item for item in forecast.local_reach if item.artist_id == IDS["Doja Cat"])
        self.assertEqual(reach.reach_strength, self.reach("Doja Cat").reach_strength)

    def test_city_uses_a_compatible_snapshot_and_never_promotes_covered_country_total(self):
        act = profile("Local Hero", ["rap"], [
            ("w", evidence("platform_listeners", 180_468, WORLD, "consistent")),
            ("city", evidence("city_listener_reach", 38_729, "streaming_listeners:RO:Bucharest", "consistent")),
            ("covered", evidence("covered_city_listener_reach", 148_468, "streaming_listeners:RO", "consistent")),
        ])
        newer = evidence("platform_listeners", 192_000, WORLD, "provider_reported")
        newer.timestamp = datetime(2026, 12, 4, tzinfo=UTC)
        act.metrics["newer"] = newer
        reach = artist_reach(act, MARKET, ForecastSettings(), {})
        self.assertIsNone(reach.estimated_local_listeners)
        self.assertEqual((reach.audience_basis, reach.modeled_market_audience), ("city_proxy", 38_729))
        act.metrics["city"].provider_measurement.check = "conflict"
        reach = artist_reach(act, MARKET, ForecastSettings(), {})
        self.assertEqual((reach.audience_basis, reach.modeled_market_audience), ("world_share_scenario", 480))

    def test_share_needs_matching_source_platform_and_measurement_date(self):
        observed_on = date(2026, 12, 1)
        world = evidence("platform_listeners", 200_000, WORLD)
        world.observed_on = observed_on
        share = evidence("geographic_audience_share", 12.5, "streaming_listeners:RO")
        share.unit, share.observed_on = "percent", observed_on
        act = profile("Local Hero", ["rap"], [("w", world), ("s", share)])
        geo = distributions(act, "geographic_audience_share", MARKET.forecast_date)
        reach = artist_reach(act, MARKET, ForecastSettings(), geo)
        self.assertEqual((reach.audience_basis, reach.estimated_local_listeners), ("matched_share", 25_000))
        share.observed_on = date(2026, 12, 2)
        geo = distributions(act, "geographic_audience_share", MARKET.forecast_date)
        self.assertIsNone(artist_reach(act, MARKET, ForecastSettings(), geo).estimated_local_listeners)

    def test_age_evidence_redistributes_segment_interest_without_creating_reach(self):
        from backend.services.ticket_forecast import DemandModel

        act = self.research.profiles[IDS["Local Hero"]].model_copy(deep=True)
        age = evidence("age_demographic_share", 100, "streaming_listeners:RO:18-24")
        age.unit = "percent"
        age.evidence_excerpt = "100% of local listeners are 18-24"
        request = ForecastRequest(market=MARKET, settings=ForecastSettings(samples=0), lineups=[
            {"name": "A", "artist_ids": []}, {"name": "B", "artist_ids": [act.id]},
        ])
        baseline = DemandModel(request, [act], [], 0, 70_000)
        act.metrics["age"] = age
        segmented = DemandModel(request, [act], [], 0, 70_000)
        propensity = segmented.artist_interest[:, 0] / segmented.audience.preferences[:, 0]
        self.assertAlmostEqual(segmented.audience.population @ propensity, 160_000, places=4)
        self.assertNotEqual(list(segmented.artist_interest[:, 0]), list(baseline.artist_interest[:, 0]))

    def test_inconsistent_national_subset_and_undated_web_figures_are_excluded(self):
        act = profile("Local Hero", ["rap"], [
            ("w", evidence("platform_listeners", 100_000, WORLD, "provider_reported")),
            ("local", evidence("local_listener_reach", 150_000, "streaming_listeners:RO", "consistent")),
        ])
        reach = artist_reach(act, MARKET, ForecastSettings(), {})
        self.assertEqual((reach.estimated_local_listeners, reach.audience_basis), (None, "prior"))
        self.assertEqual(act.metrics["local"].value, 150_000)
        act.metrics["local"].validation_status = "cited_quote"
        act.metrics["local"].value = 50_000
        reach = artist_reach(act, MARKET, ForecastSettings(), {})
        self.assertEqual(reach.audience_basis, "world_share_scenario")
        self.assertIsNone(reach.estimated_local_listeners)
