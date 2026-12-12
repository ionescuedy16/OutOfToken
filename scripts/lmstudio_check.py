"""Check LM Studio and the configured local model with one grounded extraction. No web access.

Start LM Studio's local server first (Developer tab > Start Server, or `lms server start`).

    .\\.venv\\Scripts\\python.exe scripts/lmstudio_check.py
"""

import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.providers.artists import LocalDatasetProvider  # noqa: E402
from backend.providers.http import ProviderError, ProviderHttp  # noqa: E402
from backend.services.artist_research import ROOT  # noqa: E402
from backend.providers.local_model import build_local_model  # noqa: E402
from backend.providers.web_research import WebResearchProvider  # noqa: E402
from backend.providers.website import WebsitePage  # noqa: E402

URL = "https://example.org/artists/subcarpati"
TEXT = (
    "Subcarpați este o formație românească de hip-hop și muzică folk, înființată în 2010 la București. "
    "Pe 3 august 2024, Subcarpați a cântat la festivalul Untold din Cluj-Napoca. "
    "Concertul de la Arenele Romane a avut 4.500 de spectatori. "
    "Pagina nu precizează numărul de ascultători lunari."
)


class NoStore:
    def get(self, *_):
        return None

    def put(self, *_args, **_kwargs):
        pass


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    model = build_local_model(ProviderHttp("CROWDOS-lmstudio-check"))
    if model is None:
        print("FAIL: CROWDOS_LOCAL_MODEL=0 disables the local model.")
        return 2
    print(f"Server: {model.base_url} · model: {model.model} · reasoning_effort: {model.reasoning_effort}")
    try:
        model.ensure_ready()
    except ProviderError as error:
        print(f"FAIL: {error}")
        return 1
    page = WebsitePage(url=URL, text=TEXT, retrieved_at=datetime.now(UTC), digest="check")
    artist = SimpleNamespace(id="manual:check", name="Subcarpați", country="RO", target_country="RO", disambiguation=None)
    provider = WebResearchProvider(None, SimpleNamespace(store=NoStore()), model)
    started = time.monotonic()
    try:
        result = provider.extract_page(artist, page)
    except ProviderError as error:
        print(f"FAIL after {time.monotonic() - started:.1f}s: {error}")
        print("Hint: turn off 'Enable Thinking' for the model in LM Studio, or raise CROWDOS_LMSTUDIO_MAX_TOKENS.")
        return 1
    usage = model.last_usage or {}
    reasoning = (usage.get("completion_tokens_details") or {}).get("reasoning_tokens", 0)
    print(f"Tokens: prompt {usage.get('prompt_tokens')} · completion {usage.get('completion_tokens')} · "
          f"reasoning {reasoning} ({'thinking disabled' if not reasoning else 'THINKING IS ON'})")
    print(f"Model output in {time.monotonic() - started:.1f}s:")
    print(result.model_dump_json(indent=2))

    # Run the same validation research uses: verbatim excerpts, literal numbers, supported periods.
    profile = LocalDatasetProvider(ROOT / "data" / "artist_demo.json").profile("demo:neon-tide", "RO")
    profile.name, profile.metrics, profile.genres, profile.appearances, profile.sources = "Subcarpați", {}, [], [], []
    WebResearchProvider.apply(profile, WebResearchProvider.page_extraction(page, result), {URL: page})
    print("\nStored after CROWDOS validation:")
    for item in profile.metrics.values():
        print(f"    {item.metric} = {item.value:,.0f} {item.unit} · {item.status} · period: {item.period}"
              f" · scope: {item.geographic_scope}")
    print(f"    genres: {', '.join(profile.genres) or 'none'}")
    for appearance in profile.appearances:
        print(f"    appearance: {appearance.name} · {appearance.event_date} · {appearance.country}")
    if reasoning:
        print("FAIL: the model is still thinking. Turn off 'Enable Thinking' for qwen3.5-4b in LM Studio.")
        return 1
    if any(item.metric == "platform_listeners" for item in profile.metrics.values()):
        print("FAIL: a listener count the page does not state was stored.")
        return 1
    print("\nPASS: LM Studio returned schema-valid output; no listener count was invented.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
