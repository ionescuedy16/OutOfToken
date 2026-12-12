from datetime import date, timedelta

from backend.models.contracts import HistoricalEvent
from backend.models.forecast import FestivalMarket, ForecastDefaults, ForecastSettings, LineupInput
from backend.models.research import ResearchResult
from backend.services.affinity import summarize
from backend.services.ticket_forecast import compare_lineups


class UnknownForecastArtists(Exception):
    def __init__(self, ids):
        self.ids = ids


class ForecastService:
    def __init__(self, festival_store, research):
        self.festival_store = festival_store
        self.research = research

    def defaults(self):
        today = date.today()
        festival = self.festival_store.read()
        inventory = int(festival.ticket_inventory.value or 0)
        # Scale default regional market catchment realistically with festival inventory
        # (e.g., 4M catchment for a 100k-ticket festival; 2.5M floor for unconfigured workspaces).
        default_population = max(2_500_000, min(20_000_000, inventory * 40)) if inventory > 0 else 2_500_000
        market = FestivalMarket(
            country="RO",
            location="Unconfigured venue",
            forecast_date=today,
            starts_on=today + timedelta(days=90),
            ends_on=today + timedelta(days=92),
            population=default_population,
        )
        seen = set()
        artists = []
        for _, data in self.research.store.items("artist_profile", limit=200):
            try:
                profile = ResearchResult.model_validate(data).profile
            except Exception:
                continue
            if profile.id in seen or profile.id.startswith("demo:"):
                continue
            seen.add(profile.id)
            artists.append(summarize(profile))
        for artist_id, data in self.research.store.items("manual_artist", limit=200):
            if artist_id in seen:
                continue
            try:
                profile = self.research.manual.profile(artist_id, market.country)
            except KeyError:
                continue
            seen.add(artist_id)
            artists.append(summarize(profile))
        return ForecastDefaults(
            market=market,
            settings=ForecastSettings(),
            artists=artists,
            lineups=[
                LineupInput(name="Lineup A", artist_ids=[]),
                LineupInput(name="Lineup B", artist_ids=[]),
            ],
        )

    def compare(self, request, *, festival=None):
        ids = set(request.candidate_artist_ids) | set(request.committed_artist_ids)
        ids.update(artist_id for lineup in request.lineups for artist_id in lineup.artist_ids)
        profiles, unavailable = [], []
        for artist_id in sorted(ids):
            try:
                profile = self.profile(artist_id, request.market.country)
            except KeyError:
                unavailable.append(artist_id)
            else:
                profiles.append(profile)
        if unavailable:
            raise UnknownForecastArtists(unavailable)
        events = [
            HistoricalEvent.model_validate(item) for item in self.research.store.list("historical_event", limit=1000)
        ]
        return compare_lineups(festival if festival is not None else self.festival_store.read(), request, profiles, events)

    def profile(self, artist_id, country):
        if artist_id.startswith("demo:") and self.research.demo is not None:
            return self.research.demo.profile(artist_id, country)
        cached = self.research.cached(artist_id, country)
        if cached is not None:
            return cached.profile
        if artist_id.startswith("manual:"):
            return self.research.manual.profile(artist_id, country)
        raise KeyError(artist_id)
