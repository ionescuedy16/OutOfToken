"""Artist intelligence: structure, validation, conflicts and downstream use (mocked, no network)."""
from datetime import UTC, date, datetime
from types import SimpleNamespace
from unittest import TestCase

from backend.models.contracts import ArtistIntelligence, ArtistProfile, DataSource, DataStatus, IntelligenceFact
from backend.models.forecast import ForecastSettings
from backend.services.artist_intelligence import build_intelligence, documented_number
from backend.services.forecast_evidence import artist_reach
from backend.services.simulation_service import default_plan, documented_durations
from backend.tests.test_adaptive_reach import MARKET, WORLD
from backend.tests.test_artist_impact import evidence

SRC = DataSource(platform="Example", url="https://example.org/a", label="OpenAI web search citation")


def fact(attribute, number, *, scope="WORLD", platform="YouTube", url="https://example.org/a", category="popularity"):
    return IntelligenceFact(category=category, attribute=attribute, value=str(number), number=number, unit="x",
                            scope=scope, platform=platform, source=DataSource(platform="web", url=url),
                            status=DataStatus.ESTIMATED, basis="documented", evidence="quote",
                            retrieved_at=datetime.now(UTC))


def artist(facts=(), similar=("Azteca", "Amuly")):
    profile = ArtistProfile(id="sc:11111111-0000-0000-0000-00000000000a", name="Test Artist", target_country="RO",
                            identifiers={"soundcharts": "11111111-0000-0000-0000-00000000000a", "spotify": "4q3ewBCX7sLwd24euuV69X"},
                            similar_artists=list(similar), profile_status=DataStatus.VERIFIED,
                            metrics={"w": evidence("platform_listeners", 10_000_000, WORLD, "provider_reported"),
                                     "x": evidence("platform_listeners", 999, WORLD, "conflict")},
                            intelligence=ArtistIntelligence(facts=list(facts)))
    build_intelligence(profile)
    return profile


class IntelligenceTests(TestCase):
    def test_structure_relationship_kinds_and_completeness(self):
        profile = artist()
        intel = profile.intelligence
        self.assertEqual(intel.completeness["identity"], "complete")
        listeners = [item for item in intel.facts if item.attribute == "monthly_listeners"]
        self.assertEqual([item.number for item in listeners], [10_000_000])  # Conflicting snapshot excluded.
        self.assertEqual({item.kind for item in intel.relationships}, {"provider_similarity"})
        self.assertTrue(all("not a measured audience overlap" in item.evidence for item in intel.relationships))
        self.assertEqual(intel.completeness["audience"], "unavailable")
        self.assertTrue(any("not how popular" in item for item in intel.limitations))

    def test_duplicates_consolidated_scopes_separate_and_conflicts_flagged(self):
        profile = artist([fact("youtube_subscribers", 1_000_000), fact("youtube_subscribers", 1_000_000),
                          fact("youtube_subscribers", 2_000_000, url="https://other.example/b"),
                          fact("youtube_subscribers", 50_000, scope="RO")])
        subs = [item for item in profile.intelligence.facts if item.attribute == "youtube_subscribers"]
        self.assertEqual(len(subs), 3)  # Exact duplicate consolidated.
        world = [item for item in subs if item.scope == "WORLD"]
        self.assertTrue(all(item.conflict for item in world))  # Kept and flagged, not overwritten.
        self.assertFalse(next(item for item in subs if item.scope == "RO").conflict)
        self.assertIsNone(documented_number(profile, "youtube_subscribers", low=1_500_000))
        # Rebuilding (every cached read) keeps cited facts and stays stable.
        before = profile.intelligence.model_dump()
        build_intelligence(profile)
        self.assertEqual(profile.intelligence.model_dump(), before)

    def test_downstream_scheduling_simulation_and_reach(self):
        documented = artist([fact("typical_set_minutes", 75, category="performance", platform=None)])
        bare = artist()
        service = SimpleNamespace(profile=lambda artist_id, country: documented if artist_id == documented.id else bare)
        durations = documented_durations(service, [documented.id, "sc:other"], "RO")
        self.assertEqual(durations, {documented.id: 75})
        plan = default_plan(SimpleNamespace(artist_ids=[documented.id, "sc:11111111-0000-0000-0000-00000000000b"]), 1, durations)
        self.assertEqual([item.duration_minutes for item in plan.performances], [75, 50])  # Others keep the generic default.
        growing = artist([fact("listener_growth_percent", 40, category="momentum", platform="Spotify")])
        flat = artist()
        settings = ForecastSettings(reach_model="legacy")
        grown, base = artist_reach(growing, MARKET, settings, {}), artist_reach(flat, MARKET, settings, {})
        self.assertGreater(grown.reach_strength, base.reach_strength)
        self.assertEqual({item.factor: item.contribution is not None for item in grown.adjustments}["momentum"], True)
        self.assertEqual(MARKET.forecast_date, date(2027, 1, 10))
        self.assertEqual(artist_reach(growing, MARKET, ForecastSettings(), {}).reach_strength,
                         artist_reach(flat, MARKET, ForecastSettings(), {}).reach_strength)
