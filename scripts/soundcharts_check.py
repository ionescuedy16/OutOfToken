"""Bounded live check of the Soundcharts integration for one artist.

Reads credentials from the process environment only (see .env.example) and
never prints them. Uses a temporary research database and stops after 20
external requests.

    .\\.venv\\Scripts\\python.exe scripts/soundcharts_check.py
    .\\.venv\\Scripts\\python.exe scripts/soundcharts_check.py --artist "Central Cee" --country RO
"""

import argparse
import re
import os
import sys
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.models.forecast import FestivalMarket, ForecastSettings  # noqa: E402
from backend.models.research import ResearchRequest  # noqa: E402
from backend.providers.artists import LocalDatasetProvider, ManualInputProvider, normalize  # noqa: E402
from backend.providers.http import ProviderError, ProviderHttp  # noqa: E402
from backend.services.artist_research import ROOT, ArtistResearchService, build_soundcharts  # noqa: E402
from backend.services.forecast_evidence import artist_reach, distributions  # noqa: E402
from backend.services.research_store import ResearchStore  # noqa: E402

MAX_REQUESTS = 20


class RecordingTransport(httpx.BaseTransport):
    """Logs method, host, path and status. Headers (credentials) are never recorded."""

    def __init__(self):
        self.inner = httpx.HTTPTransport()
        self.log = []
        self.attempts = 0

    def handle_request(self, request):
        if self.attempts >= MAX_REQUESTS:
            raise httpx.ConnectError("Verification request cap reached")
        self.attempts += 1
        response = self.inner.handle_request(request)
        self.log.append((request.method, request.url.host, request.url.path, response.status_code))
        return response

    def close(self):
        pass  # Each ProviderHttp call closes its client; keep the pool for the next one.


class StreamingCapture(ProviderHttp):
    def __init__(self, user_agent, transport, capture):
        super().__init__(user_agent, transport)
        self.capture = capture
        self.payloads = []

    def fetch(self, method, url, **kwargs):
        body = super().fetch(method, url, **kwargs)
        if self.capture and method == "GET" and "/streaming/spotify" in url and body is not None:
            self.payloads.append((url, body))
        return body


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--artist", default="Travis Scott")
    parser.add_argument("--country", default="RO")
    parser.add_argument("--pick", type=int, default=None, help="Candidate index when several share the name")
    parser.add_argument("--uuid", help="Exact Soundcharts UUID, skipping name search")
    parser.add_argument("--raw-streaming", action="store_true", help="Print successful streaming response bodies only")
    args = parser.parse_args()
    if args.uuid and not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", args.uuid):
        parser.error("--uuid must be a lowercase Soundcharts UUID")

    mode = ("access token" if os.getenv("SOUNDCHARTS_CLIENT_ID") and os.getenv("SOUNDCHARTS_CLIENT_SECRET")
            else "legacy x-app-id/x-api-key" if os.getenv("SOUNDCHARTS_APP_ID") and os.getenv("SOUNDCHARTS_API_KEY")
            else None)
    transport = RecordingTransport()
    http = StreamingCapture("CROWDOS/0.2 (Team OutOfToken; verification)", transport, args.raw_streaming)
    soundcharts = build_soundcharts(http)
    if soundcharts is None:
        print("FAIL: Soundcharts is not configured in this terminal.")
        print("      Set CROWDOS_SOUNDCHARTS_APPROVED=1 and SOUNDCHARTS_APP_ID + SOUNDCHARTS_API_KEY")
        print("      (or SOUNDCHARTS_CLIENT_ID + SOUNDCHARTS_CLIENT_SECRET) in the same terminal.")
        return 2
    print(f"Credentials: configured ({mode}); values not shown.")

    with TemporaryDirectory() as folder:
        store = ResearchStore(Path(folder) / "research.sqlite3")
        service = ArtistResearchService(
            store, None, LocalDatasetProvider(ROOT / "data" / "artist_demo.json"), ManualInputProvider(store),
            soundcharts=soundcharts,
        )
        status = run_profile(service, transport, args, f"sc:{args.uuid}") if args.uuid else run(service, transport, args)
        if args.raw_streaming:
            for path, body in http.payloads:
                print(f"\nStreaming payload for {path}\n{body.decode('utf-8', errors='replace')}")
        transport.inner.close()
        return status


def run(service, transport, args):
    print(f"\n[1] Search: {args.artist}")
    try:
        found = service.search(args.artist)
    except ProviderError as error:
        return report_failure(transport, f"search failed: {error}")
    for notice in found.notices:
        print(f"    notice: {notice}")
    live = [c for c in found.candidates if c.id.startswith("sc:")]
    for index, candidate in enumerate(live[:8]):
        print(f"    [{index}] {candidate.name} · {candidate.country or '?'} · {candidate.id}")
    if not live:
        return report_failure(transport, "no Soundcharts candidates returned")
    exact = [c for c in live if normalize(c.name) == normalize(args.artist)]
    if args.pick is not None:
        chosen = live[args.pick]
    elif exact:
        chosen = exact[0]
        if len(exact) > 1:
            print(f"    {len(exact)} candidates share this name; using [0]. Use --pick N to choose another.")
    else:
        chosen = live[0]
    print(f"    selected: {chosen.name} ({chosen.id})")
    return run_profile(service, transport, args, chosen.id)


def run_profile(service, transport, args, artist_id):
    before = len(transport.log)
    print(f"\n[2] Research for festival country {args.country}")
    request = ResearchRequest(artist_id=artist_id, country=args.country)
    try:
        first = service.research(request)
    except ProviderError as error:
        return report_failure(transport, f"research failed: {error}")
    used = len(transport.log) - before
    profile = first.profile
    print(f"    identity: {profile.name} · origin {profile.country or 'unavailable'} · status {profile.profile_status}")
    print(f"    genres: {', '.join(profile.genres) or 'unavailable'}")
    print(f"    subgenres: {', '.join(profile.subgenres) or 'unavailable'}")
    print(f"    similar artists: {', '.join(profile.similar_artists[:8]) or 'unavailable'}")
    available = [item for item in profile.metrics.values() if item.value is not None]
    missing = sorted({item.metric for item in profile.metrics.values() if item.value is None})
    print(f"    metrics with values: {len(available)}")
    focus = [item for item in available if item.geographic_scope in {
        "streaming_listeners:WORLD", f"streaming_listeners:{args.country}",
    }]
    for item in focus or available[:12]:
        value = f"{item.value:,.2f}" if item.unit == "percent" else f"{item.value:,.0f}"
        print(f"      - {item.metric} = {value} {item.unit} · {item.status} · {item.geographic_scope}")
        if item.provider_measurement:
            measure = item.provider_measurement
            print(f"        {measure.reported_at} · {item.period} · {measure.field} · {measure.check}")
    for warning in profile.data_quality_warnings:
        print(f"    DATA QUALITY {warning.code}: {warning.message}")
    print(f"    unavailable: {', '.join(missing) or 'none'}")
    for notice in first.notices:
        print(f"    notice: {notice}")
    print(f"    requests used by research: {used}")

    print("\n[3] Cache reuse")
    before = len(transport.log)
    second = service.research(request)
    print(f"    cached={second.cached}, new requests={len(transport.log) - before}")

    print("\n[4] Forecast compatibility")
    today = date.today()
    market = FestivalMarket(
        country=args.country, location="Verification market", forecast_date=today,
        starts_on=today + timedelta(days=120), ends_on=today + timedelta(days=122), population=1_000_000,
    )
    reach = artist_reach(profile, market, ForecastSettings(),
                         distributions(profile, "geographic_audience_share", market.forecast_date))
    print(f"    local listeners: {reach.estimated_local_listeners} · {reach.source_status}")
    print(f"    {reach.explanation}")

    print_log(transport)
    ok = bool(profile.genres or profile.similar_artists or available) and second.cached
    print("\nPASS: live Soundcharts identity and data retrieved." if ok
          else "\nPARTIAL: identity resolved, but no metrics or labels were returned for this plan.")
    return 0 if ok else 1


def report_failure(transport, message):
    print_log(transport)
    statuses = {status for *_, status in transport.log}
    if 401 in statuses:
        hint = "401: app ID or API key is wrong or inactive."
    elif 403 in statuses:
        hint = "403: credentials work but this plan lacks access to the endpoint."
    elif 429 in statuses:
        hint = "429: rate limit or quota reached. Check usage in the Soundcharts console."
    elif not transport.log:
        hint = "No request reached Soundcharts. Check the network connection."
    else:
        hint = "See the status codes above."
    print(f"\nFAIL: {message}\n      {hint}")
    return 1


def print_log(transport):
    print(f"\nExternal requests: {len(transport.log)} (cap {MAX_REQUESTS})")
    for method, host, path, status in transport.log:
        print(f"    {status} {method} {host}{path}")


if __name__ == "__main__":
    sys.exit(main())
