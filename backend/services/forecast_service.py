import json

from backend.models.contracts import HistoricalEvent
from backend.models.forecast import FestivalMarket, ForecastDefaults, ForecastSettings, LineupInput
from backend.services.affinity import summarize
from backend.services.festival_state import ROOT
from backend.services.ticket_forecast import compare_lineups


class UnknownForecastArtists(Exception):
    def __init__(self, ids):
        self.ids = ids


class ForecastService:
    def __init__(self, festival_store, research):
        self.festival_store = festival_store
        self.research = research

    def defaults(self):
        fixture = json.loads((ROOT / "data" / "forecast_demo.json").read_text(encoding="utf-8"))
        market = FestivalMarket.model_validate(fixture["market"])
        artists = [self.research.demo.profile(record["candidate"]["id"], market.country)
                   for record in self.research.demo.records]
        return ForecastDefaults(
            market=market, settings=ForecastSettings(), artists=[summarize(artist) for artist in artists],
            lineups=[LineupInput.model_validate(lineup) for lineup in fixture["lineups"]],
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
        if artist_id.startswith("demo:"):
            return self.research.demo.profile(artist_id, country)
        cached = self.research.cached(artist_id, country)
        if cached is not None:
            return cached.profile
        if artist_id.startswith("manual:"):
            return self.research.manual.profile(artist_id, country)
        raise KeyError(artist_id)
