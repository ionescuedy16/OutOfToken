"""Bounded live check of the research workflow (Soundcharts + archive + OpenAI web search).

Uses the backend environment exactly as the app does. The OpenAI usage ledger is
the persistent one in CROWDOS_RESEARCH_DB (default data/research.sqlite3), so the
application budget protects repeated runs. --budget lowers the budget for this
run only. Never prints API keys.

    $env:OPENAI_API_KEY = '<key>'                      # backend terminal only
    .\\.venv\\Scripts\\python.exe scripts/openai_research_check.py --budget 1 `
        --artist sc:11e81bcd-6ed9-eb76-9c69-a0369fe50396 --artist RAVA --artist Oscar --artist INNA --artist "Travis Scott"

Names that match several artists print the candidates and are skipped. Re-run
with the exact ID (sc:<uuid> or mb:<uuid>) or a Spotify URL (--spotify).
"""

import argparse
import os
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--artist", action="append", default=[], help="Name, sc:<uuid> or mb:<uuid>")
    parser.add_argument("--spotify", action="append", default=[], help="Spotify artist URL")
    parser.add_argument("--country", default="RO")
    parser.add_argument("--mode", default=None, choices=["quick", "ai", "hybrid", "local"])
    parser.add_argument("--budget", type=float, default=None, help="Lower the USD budget for this run")
    parser.add_argument("--max-artists", type=int, default=5)
    parser.add_argument("--refresh", action="store_true", help="Bypass the profile cache (OpenAI answers stay cached)")
    args = parser.parse_args()
    if args.budget is not None:
        os.environ["CROWDOS_OPENAI_BUDGET_USD"] = str(args.budget)

    from backend.models.forecast import FestivalMarket, ForecastSettings
    from backend.models.research import ResearchRequest
    from backend.services.artist_research import ROOT, IdentitySelectionRequired, build_artist_service
    from backend.services.forecast_evidence import artist_reach, distributions
    from backend.services.research_store import ResearchStore

    store = ResearchStore(ROOT / Path(os.getenv("CROWDOS_RESEARCH_DB", "data/research.sqlite3")))
    service = build_artist_service(store)
    print(f"OpenAI: {'configured · ' + service.openai.model if service.openai else 'NOT configured (set OPENAI_API_KEY)'}")
    print(f"Soundcharts: {'configured' if service.soundcharts else 'NOT configured'} · default mode {service.default_mode}")
    if service.openai:
        totals = service.openai.ledger.totals()
        print(f"Budget before run: ${totals['spent_usd']:.4f} of ${service.openai.ledger.budget_usd:.2f} "
              f"({totals['requests']} recorded requests, max {service.openai.ledger.max_requests})")
    targets = [("id" if item.startswith(("sc:", "mb:")) else "name", item) for item in args.artist]
    targets += [("spotify", item) for item in args.spotify]
    today = datetime.now(UTC).date()
    market = FestivalMarket(country=args.country, location="Bucharest", forecast_date=today,
                            starts_on=today + timedelta(days=200), ends_on=today + timedelta(days=202), population=1_800_000)
    for kind, value in targets[:args.max_artists]:
        print(f"\n=== {value} · {args.country} ===")
        request = ResearchRequest(country=args.country, mode=args.mode, **{
            "id": {"artist_id": value}, "name": {"name": value}, "spotify": {"spotify_url": value}}[kind])
        started = time.monotonic()
        try:
            result = service.research(request, refresh=args.refresh)
        except IdentitySelectionRequired as error:
            print("  identity: several candidates; re-run with one ID:")
            for candidate in error.candidates[:8]:
                print(f"    {candidate.id} · {candidate.name} · {candidate.country or '?'} · {candidate.disambiguation or ''}")
            continue
        except Exception as error:  # noqa: BLE001 - report and continue with the next artist
            print(f"  FAILED: {type(error).__name__}: {error}")
            continue
        report(result, market, ForecastSettings(), artist_reach, distributions, time.monotonic() - started)
    if service.openai:
        totals = service.openai.ledger.totals()
        print(f"\nBudget after run: ${totals['spent_usd']:.4f} of ${service.openai.ledger.budget_usd:.2f} "
              f"· {totals['requests']} requests · {totals['web_searches']} web searches")
    return 0


def report(result, market, settings, artist_reach, distributions, elapsed):
    profile = result.profile
    print(f"  identity: {profile.name} · {profile.id} · provider origin {profile.country or 'unavailable'} · "
          f"{result.identity.status if result.identity else 'n/a'}")
    for line in (result.identity.evidence if result.identity else [])[:5]:
        print(f"    evidence: {line}")
    print(f"  mode {result.mode} · cached {result.cached} · {elapsed:.1f}s")
    for item in result.providers:
        print(f"  provider {item.provider}: {item.status} · {item.detail}")
    available = [(key, item) for key, item in profile.metrics.items() if item.value is not None and hasattr(item, "metric")]
    for key, item in available:
        if key.startswith(("soundcharts_", "openai_", "web_")) and (
                key.startswith("openai_") or market.country in item.geographic_scope or "WORLD" in item.geographic_scope):
            print(f"  {key}: {item.metric} = {item.value:,.0f} {item.unit} · {item.geographic_scope} · {item.period} · "
                  f"{item.status.value} · {item.validation_status} · {item.source.url}")
            if key.startswith("openai_"):
                print(f"      quote: {item.evidence_excerpt[:200]}")
    archive = [item for item in profile.market.appearances if item.edition_year] if profile.market else []
    print(f"  historical festival records: {', '.join(f'{item.name} {item.edition_year}' for item in archive) or 'none linked'}")
    other = [item for item in profile.appearances if item.source.label and "AI-extracted" in item.source.label]
    for item in other[:6]:
        print(f"  cited appearance: {item.name} · {item.event_date or 'date unavailable'} · {item.country or 'country unavailable'} · {item.source.url}")
    missing = sorted({item.metric for item in profile.metrics.values() if item.value is None and hasattr(item, "metric")})
    print(f"  missing: {', '.join(missing)}")
    for warning in profile.data_quality_warnings:
        print(f"  WARNING {warning.code}: {warning.message[:220]}")
    for notice in result.notices:
        print(f"  notice: {notice}")
    if result.usage:
        usage = result.usage
        print(f"  usage: {usage.model} · {'reused stored answer' if usage.cached else f'{usage.web_searches} searches, {usage.input_tokens} in / {usage.output_tokens} out tokens'}"
              f" · est. ${usage.estimated_cost_usd:.4f}")
    reach = artist_reach(profile, market, settings, distributions(profile, "geographic_audience_share", market.forecast_date))
    print(f"  forecast: local listeners {reach.estimated_local_listeners} · {reach.source_status.value} · {reach.explanation}")
    if profile.market:
        relevance = profile.market.relevance
        print(f"  Romanian Market Relevance Score: {relevance.score} · completeness {relevance.completeness}")


if __name__ == "__main__":
    sys.exit(main())
