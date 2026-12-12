"""Live end-to-end research check through the real HTTP API, then a forecast run.

Uses the backend environment exactly as the app does (Soundcharts, MusicBrainz,
DDGS, approved pages, LM Studio) with a temporary research database and
festival state. Prints what the frontend would show and what the forecast uses.

    .\\.venv\\Scripts\\python.exe scripts/research_e2e.py --artist "Subcarpați" --artist "Travis Scott"
    .\\.venv\\Scripts\\python.exe scripts/research_e2e.py --artist "Subcarpați" --source-url https://ro.wikipedia.org/wiki/Subcarpați_(formație)
"""

import argparse
from collections import Counter
import os
import sys
import time
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

RO_ARTISTS = ("Travis Scott", "Yeat", "Playboi Carti", "INNA", "Ian", "Oscar", "RAVA", "Subcarpați")

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--artist", action="append", help="Artist name, or a known sc:/mb: ID. Defaults to the eight RO artists.")
    parser.add_argument("--country", default="RO")
    parser.add_argument("--source-url", action="append", default=[], help="Organizer URL used for the first artist")
    parser.add_argument("--prefer", choices=["sc", "mb", "any"], default="any", help="Identity provider to select")
    args = parser.parse_args()

    with TemporaryDirectory() as folder:
        os.environ["CROWDOS_RESEARCH_DB"] = str(Path(folder) / "research.sqlite3")
        os.environ["CROWDOS_STATE_PATH"] = str(Path(folder) / "festival.json")
        from fastapi.testclient import TestClient
        from backend.main import create_app
        from backend.providers.http import ProviderHttp
        from backend.providers.local_model import LocalModelClient
        from unittest.mock import patch

        # Count real adapter calls without replacing their responses or printing credentials.
        activity = Counter()
        request = ProviderHttp._request
        post = LocalModelClient._post

        def track_http(self, method, url, *args, **kwargs):
            host = urlsplit(url).hostname
            try:
                body = request(self, method, url, *args, **kwargs)
            except Exception:
                activity[f"{host} failed"] += 1
                raise
            activity[f"{host} reached"] += 1
            return body

        def track_extraction(self, body):
            activity["model extraction calls"] += 1
            return post(self, body)

        print(describe_configuration())
        ids, failures = [], 0
        with patch.object(ProviderHttp, "_request", track_http), patch.object(LocalModelClient, "_post", track_extraction):
            client = TestClient(create_app())
            for index, name in enumerate(args.artist or RO_ARTISTS):
                activity.clear()
                started = time.monotonic()
                artist_id = research(client, name, args.country, args.source_url if index == 0 else [], args.prefer)
                print(f"  total research duration: {time.monotonic() - started:.2f}s")
                print(f"  model extraction calls: {activity.pop('model extraction calls', 0)}")
                print(f"  network activity: {dict(activity)}")
                if artist_id:
                    ids.append(artist_id)
                else:
                    failures += 1
        if ids:
            failures += not forecast(client, ids, args.country)
        return 1 if failures else 0


def describe_configuration():
    parts = [
        f"Soundcharts {'on' if os.getenv('CROWDOS_SOUNDCHARTS_APPROVED') == '1' else 'off'}",
        f"web research {'on' if os.getenv('CROWDOS_SITE_POLICIES') else 'off'}",
        f"search {os.getenv('CROWDOS_SEARCH_PROVIDER', 'ddgs')}:{os.getenv('CROWDOS_DDGS_BACKENDS', 'wikipedia')}",
        f"model {os.getenv('CROWDOS_LMSTUDIO_MODEL', 'qwen3.5-4b')}",
        f"contact {'set' if os.getenv('CROWDOS_RESEARCH_CONTACT') else 'MISSING'}",
    ]
    return "Configuration: " + " · ".join(parts)


def research(client, name, country, source_urls, prefer):
    print(f"\n=== {name} · festival country {country} ===")
    if name.startswith(("sc:", "mb:")):
        return run_profile(client, {"id": name}, country, source_urls)  # Known ID, no search.
    found = client.get("/api/artists/search", params={"name": name, "country": country})
    if found.status_code != 200:
        print(f"  search failed: HTTP {found.status_code}")
        return None
    body = found.json()
    for notice in body["notices"]:
        print(f"  search notice: {notice}")
    live = [c for c in body["candidates"] if c["status"] != "DEMO"]
    if prefer != "any":
        live = [c for c in live if c["id"].startswith(prefer + ":")] or live
    for candidate in live[:4]:
        print(f"  candidate: {candidate['name']} · {candidate.get('country') or '?'} · "
              f"{candidate.get('disambiguation') or ''} · {candidate['id']}")
    if not live:
        print("  FAIL: no live identity")
        return None
    return run_profile(client, live[0], country, source_urls)


def run_profile(client, chosen, country, source_urls):
    started = time.monotonic()
    response = client.post("/api/artists/research", json={
        "artist_id": chosen["id"], "country": country, "source_urls": source_urls,
    })
    elapsed = time.monotonic() - started
    if response.status_code != 200:
        print(f"  FAIL: research HTTP {response.status_code}: {response.text[:200]}")
        return None
    result = response.json()
    profile = result["profile"]
    market = profile.get("market") or {}
    print(f"  selected {profile['name']} ({profile['id']}) in {elapsed:.0f}s · identifiers {profile['identifiers']}")
    print(f"  genres: {', '.join(profile['genres']) or 'unavailable'}")
    print(f"  similar: {', '.join(profile['similar_artists'][:6]) or 'unavailable'}")
    for item in profile["metrics"].values():
        if item["value"] is not None:
            print(f"  metric {item['metric']} = {item['value']:,} {item['unit']} · {item['status']} · "
                  f"scope {item['geographic_scope']} · period {item['period']} · {item['source']['platform']}")
            if item["status"] == "ESTIMATED":
                print(f"      excerpt: {item['evidence_excerpt'][:160]}")
                print(f"      source: {item['source']['url']} · {item['source']['label']}")
    for event in profile["appearances"][:6]:
        print(f"  appearance {event['name']} · {event['event_date'] or 'date unavailable'} · "
              f"{event['venue'] or 'venue unavailable'} · {event['country'] or 'country unavailable'} · {event['status']}")
    for event in market.get("appearances", []):
        print(f"  local listing: {event['name']} {event['event_date'] or event['edition_year'] or ''} "
              f"({event['performance_status'] or event['status']}) · {event['source']['url']}")
    for field in ("monthly_listeners", "audience_share", "cities", "charts", "trends", "demographics", "concert_metrics"):
        if not market.get(field):
            print(f"  market unavailable: {field}")
    if not any(item["value"] is not None and item.get("geographic_scope", "").endswith(":WORLD")
               for item in profile["metrics"].values()):
        print("  worldwide metrics: unavailable")
    relevance = market.get("relevance", {})
    print(f"  relevance: {relevance.get('score')} · completeness {relevance.get('completeness')} "
          f"· confidence {relevance.get('confidence')}")
    for source in profile["sources"]:
        print(f"  source: {source['platform']} · {source['url']}")
    missing = sorted({item["metric"] for item in profile["metrics"].values() if item["value"] is None})
    print(f"  unavailable: {', '.join(missing)}")
    for notice in result["notices"]:
        print(f"  notice: {notice}")
    web_sources = [s for s in profile["sources"] if "AI-extracted" in (s.get("label") or "")]
    print(f"  web evidence sources: {len(web_sources)}")
    for source in web_sources:
        print(f"    {source['url']} · {source['label']}")
    return profile["id"]


def forecast(client, ids, country):
    today = date.today()
    request = {
        "market": {"country": country, "location": "Bucharest", "forecast_date": today.isoformat(),
                   "starts_on": (today + timedelta(days=200)).isoformat(),
                   "ends_on": (today + timedelta(days=202)).isoformat(), "population": 1_800_000},
        "lineups": [{"name": "With researched artists", "artist_ids": ids},
                    {"name": "First artist only", "artist_ids": ids[:1]}],
        "settings": {"samples": 0},
    }
    response = client.post("/api/forecast/compare", json=request)
    print(f"\n=== Forecast with {', '.join(ids)} ===")
    if response.status_code != 200:
        print(f"  FAIL: forecast HTTP {response.status_code}: {response.text[:300]}")
        return False
    data = response.json()
    for reach in data["local_reach"]:
        print(f"  reach {reach['artist_id']}: local listeners {reach['estimated_local_listeners']} · "
              f"{reach['source_status']} · {reach['explanation']}")
    for scenario in data["scenarios"]:
        base = scenario["base"]
        # Ticket sales and attendance are separate outputs of the forecast model.
        print(f"  {scenario['name']}: unconstrained demand {base['total_ticket_demand']:,.0f} · "
              f"total ticket sales {base['estimated_total_ticket_sales']:,.0f} · "
              f"estimated attendees {base['estimated_attendees']:,.0f}")
    return True


if __name__ == "__main__":
    sys.exit(main())
