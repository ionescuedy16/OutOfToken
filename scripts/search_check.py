"""Live check of keyless web search and approved-page extraction. LM Studio is not needed.

Runs the planned Romanian and English queries through the configured search
provider (DDGS by default), reports which results fall on approved hosts, and
optionally downloads approved pages with HTTPX and Trafilatura (and Playwright
for hosts with render_js). Uses a temporary research database. Never calls the
local model.

    .\\.venv\\Scripts\\python.exe scripts/search_check.py
    .\\.venv\\Scripts\\python.exe scripts/search_check.py --artist "Subcarpați" --country RO
    .\\.venv\\Scripts\\python.exe scripts/search_check.py --policies data/site_policies.example.json --fetch
    .\\.venv\\Scripts\\python.exe scripts/search_check.py --render-url https://ro.wikipedia.org/wiki/Subcarpați_(formație)
"""

import argparse
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.providers.http import ProviderError, ProviderHttp, RequestBudget  # noqa: E402
from backend.providers.search import build_search_provider, research_queries  # noqa: E402
from backend.providers.website import PlaywrightRenderer, PublicWebsiteProvider, SitePolicy  # noqa: E402
from backend.services.artist_research import load_site_policies, research_user_agent  # noqa: E402
from backend.services.research_store import ResearchStore  # noqa: E402


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--artist", default="Subcarpați")
    parser.add_argument("--country", default="RO")
    parser.add_argument("--languages", default=os.getenv("CROWDOS_SEARCH_LANGUAGES", "ro,en"))
    parser.add_argument("--queries", type=int, default=4)
    parser.add_argument("--policies", default=os.getenv("CROWDOS_SITE_POLICIES", ""))
    parser.add_argument("--fetch", action="store_true", help="Download approved result pages (no model call)")
    parser.add_argument("--render-url", help="Render one URL with Playwright under a temporary render_js policy")
    args = parser.parse_args()

    http = ProviderHttp(research_user_agent())
    if not os.getenv("CROWDOS_RESEARCH_CONTACT", "").strip():
        print("Note: CROWDOS_RESEARCH_CONTACT is empty. Some publishers (Wikimedia) reject bots without contact details.")
    with TemporaryDirectory() as folder:
        store = ResearchStore(Path(folder) / "research.sqlite3")
        if args.render_url:
            return render_check(http, store, args.render_url)
        return search_check(http, store, args)


def search_check(http, store, args):
    try:
        search = build_search_provider(http, store)
    except (ValueError, ImportError) as error:
        print(f"FAIL: search configuration: {error}")
        return 2
    if search is None:
        print("FAIL: CROWDOS_SEARCH_PROVIDER=none disables search.")
        return 2
    policies = load_site_policies(args.policies) if args.policies else {}
    website = PublicWebsiteProvider(http, store, policies, PlaywrightRenderer(http))
    backends = getattr(search, "backends", None) or getattr(search, "engines", ())
    print(f"Provider: {search.name} · permitted backends: {', '.join(backends)}")
    print(f"Approved AI hosts: {', '.join(h for h, p in policies.items() if p.allow_ai) or 'none (results are listed only)'}")

    artist = SimpleNamespace(name=args.artist, target_country=args.country.upper())
    languages = tuple(part.strip() for part in args.languages.split(",") if part.strip())
    hosts = [host for host, policy in policies.items() if policy.allow_ai]
    total, approved = 0, []
    for query, language in research_queries(artist, languages, hosts, args.queries):
        started = time.monotonic()
        try:
            hits = search.search(query, language=language)
        except ProviderError as error:
            print(f"\n[{language}] {query}\n    unavailable: {error}")
            continue
        print(f"\n[{language}] {query}  ({len(hits)} results, {time.monotonic() - started:.1f}s)")
        total += len(hits)
        for hit in hits[:6]:
            try:
                url = website.approved_url(hit.url)
                approved.append((url, hit))
                mark = "APPROVED"
            except ProviderError:
                mark = "listed  "
            print(f"    {mark} #{hit.rank} {hit.backend:<10} {hit.url[:110]}")

    if args.fetch:
        print("\nApproved page downloads (HTTPX + Trafilatura):")
        budget = RequestBudget(12)
        for url, hit in list(dict(approved).items())[:3]:
            try:
                page = website.download(url, budget)
                print(f"    OK {page.method} {len(page.text)} chars · {url}")
                print(f"       {page.text[:160]}")
            except ProviderError as error:
                print(f"    SKIPPED {url}: {error}")
        if not approved:
            print("    none: no result was on an approved host")
    print(f"\n{'PASS' if total else 'FAIL'}: {total} live search results across {len(languages)} language(s).")
    return 0 if total else 1


def render_check(http, store, url):
    host = urlsplit(url).hostname or ""
    path = urlsplit(url).path or "/"
    prefix = "/" + path.strip("/").split("/")[0] if path.strip("/") else "/"
    policy = SitePolicy(
        terms_url=f"https://{host}/", license_url=f"https://{host}/", reviewed_on=datetime.now(UTC),
        allowed_path_prefixes=[prefix], allow_ai=False, render_js=True,
    )
    website = PublicWebsiteProvider(http, store, {host: policy}, PlaywrightRenderer(http))
    try:
        approved = website.approved_url(url, for_ai=False)
        from backend.providers.website import public_address, robots_policy
        address = public_address(host)
        robots = (http.fetch("GET", f"https://{host}/robots.txt", key=host, allow_missing=True,
                             max_bytes=128_000) or b"").decode("utf-8", errors="replace")
        if not robots_policy(robots, urlsplit(approved).path)[0]:
            print("FAIL: robots.txt disallows this path")
            return 1
        started = time.monotonic()
        html = website.renderer.render(approved, host, address, RequestBudget(2), robots=robots)
        text = website.extract_text(html, approved)
    except ProviderError as error:
        print(f"FAIL: {error}")
        return 1
    print(f"Rendered {approved} via pinned address {address} in {time.monotonic() - started:.1f}s")
    print(f"Extracted {len(text)} chars: {text[:200]}")
    return 0 if text else 1


if __name__ == "__main__":
    sys.exit(main())
