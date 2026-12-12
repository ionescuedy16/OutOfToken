"""Web search providers for public-source discovery.

DDGS (the Python metasearch library) is the default provider. It runs in
process on Windows with no server, container or API key. Only backends that the
operator lists in CROWDOS_DDGS_BACKENDS are queried, one backend per call, so
DDGS never falls back to its "auto" engine mix. SearXNG is an optional adapter
for a self-hosted instance and is never required.

Search results only locate candidate pages. A result snippet is never used as
evidence; facts come from approved pages that are downloaded and checked.
"""

import os
import threading
import time
from datetime import UTC, datetime
from hashlib import sha256
from urllib.parse import urlsplit, urlunsplit

from pydantic import AwareDatetime

from backend.models.contracts import Contract
from backend.providers.http import ProviderError

LANGUAGE_REGIONS = {"ro": "ro-ro", "en": "us-en"}
# Wikipedia uses the official MediaWiki API. Scraping backends such as DuckDuckGo
# show CAPTCHAs to automated clients on many networks, so they are opt-in.
DEFAULT_DDGS_BACKENDS = ("wikipedia",)
CHALLENGE_COOLDOWN = 21_600
COUNTRY_NAMES = {
    "RO": {"en": "Romania", "ro": "România"},
    "MD": {"en": "Moldova", "ro": "Republica Moldova"},
}
# Encyclopedia backends answer short entity lookups. An empty answer is normal for
# them, while for scraping backends an empty page often means a bot challenge.
EMPTY_IS_NORMAL = frozenset({"wikipedia", "grokipedia"})
QUERY_TEMPLATES = (
    ("audience", "ro", '"{name}" {country} ascultători Spotify popularitate'),
    ("events", "en", '"{name}" {country} festival concert attendance'),
    ("events", "ro", '"{name}" {country} festival concert participanți bilete vândute'),
    ("charts", "en", '"{name}" {country} Spotify YouTube charts'),
    ("cities", "ro", '"{name}" {country} Spotify ascultători București Cluj Constanța Iași Timișoara'),
    ("trends", "en", '"{name}" {country} audience demographics search interest similar artists'),
    ("charts", "ro", '"{name}" {country} top muzical YouTube Spotify'),
    ("identity", "en", "{name} musician"),
    ("identity", "ro", "{name} formație"),
    ("identity", "en", "{name} band"),
    ("identity", "ro", "{name} cântăreț"),
    ("events", "ro", '"{name}" festival {country} concert'),
    ("events", "en", '"{name}" festival lineup {country}'),
    ("tickets", "ro", '"{name}" concert bilete vândute public'),
    ("tickets", "en", '"{name}" concert tickets sold attendance'),
    ("audience", "en", '"{name}" monthly listeners audience'),
    ("audience", "ro", '"{name}" ascultători lunari'),
)


class SearchHit(Contract):
    url: str
    title: str
    snippet: str
    provider: str
    backend: str
    query: str
    language: str
    rank: int
    retrieved_at: AwareDatetime


def clean_url(url):
    """Return an absolute http(s) URL without its fragment, or None."""
    if not isinstance(url, str) or len(url) > 1500:
        return None
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return None
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        return None
    return urlunsplit((parts.scheme, parts.netloc, parts.path, parts.query, ""))


def research_queries(artist, languages, approved_hosts=(), limit=6, *, entity_only=False, editions=()):
    """Plan bilingual queries without a model call, to keep local inference for extraction.

    With only encyclopedia backends, plan short entity lookups; long or site-scoped
    queries return nothing there and would only add requests.
    """
    name = " ".join(artist.name.replace('"', " ").split())
    code = artist.target_country or "RO"
    country = COUNTRY_NAMES.get(code, {})
    queries, identity = [], []
    for topic, language, template in QUERY_TEMPLATES:
        if language in languages and (topic == "identity" or not entity_only):
            if topic == "cities" and code != "RO":
                continue
            text = template.format(name=name, country=country.get(language, code))
            (identity if topic == "identity" else queries).append((" ".join(text.split()), language))
    if not entity_only:
        index = 2 if len(languages) > 1 else 1
        leads = [(f'"{name}" "{edition.name}" {edition.edition_year} {country.get(languages[0], code)}',
                  languages[0]) for edition in editions[:1]]
        queries[index:index] = leads
        scoped = [(f'"{name}" {country.get(languages[0], code)} site:{host}', languages[0])
                  for host in approved_hosts if not host.endswith(".wikipedia.org")]
        queries[index + len(leads):index + len(leads)] = scoped[:1]
    return list(dict.fromkeys(queries + identity))[:limit]


class DDGSSearchProvider:
    name = "ddgs"

    def __init__(
        self, store, backends=DEFAULT_DDGS_BACKENDS, *, timeout=10, interval=2.0,
        max_results=8, cache_ttl=21_600, client=None,
    ):
        self.backends = self.permitted_backends(backends)
        self.store = store
        self.timeout = timeout
        self.interval = interval
        self.max_results = max_results
        self.cache_ttl = cache_ttl
        self._client = client
        self.lock = threading.Lock()
        self.next_request = {}
        self.cooldowns = {}
        self.failures = {}
        self.empty_runs = {}

    @staticmethod
    def permitted_backends(backends):
        """Validate the operator allowlist against the installed DDGS text engines."""
        from ddgs.engines import ENGINES
        names = [name.strip().lower() for name in backends if name.strip()]
        invalid = [name for name in names if name in {"auto", "all"} or name not in ENGINES["text"]]
        if invalid or not names:
            raise ValueError(
                f"Unsupported DDGS backends: {', '.join(invalid) or 'none configured'}. "
                f"Choose explicitly from: {', '.join(sorted(ENGINES['text']))}",
            )
        return tuple(dict.fromkeys(names))

    @property
    def client(self):
        if self._client is None:
            from ddgs import DDGS
            self._client = DDGS(timeout=self.timeout)
        return self._client

    def search(self, query, *, language="en", max_results=None):
        region = LANGUAGE_REGIONS.get(language)
        if region is None:
            raise ProviderError(f"Unsupported search language: {language}")
        limit = min(max_results or self.max_results, 20)
        hits, errors = [], 0
        for backend in self.backends:
            try:
                hits += self._backend_search(backend, query, language, region, limit)
            except ProviderError:
                errors += 1
            if len({hit.url for hit in hits}) >= limit:
                break
        if errors == len(self.backends):
            raise ProviderError("All permitted search backends are unavailable or cooling down")
        unique = {}
        for hit in hits:
            unique.setdefault(hit.url, hit)
        return list(unique.values())[:limit]

    def _backend_search(self, backend, query, language, region, limit):
        key = sha256(f"{backend}|{region}|{limit}|{query}".encode()).hexdigest()
        cached = self.store.get("web_search", key)
        if cached is not None:
            return [SearchHit.model_validate(item) for item in cached]
        from ddgs.exceptions import DDGSException, RatelimitException, TimeoutException
        with self.lock:
            now = time.monotonic()
            if self.cooldowns.get(backend, 0) > now or self.store.get("search_cooldown", backend) is not None:
                raise ProviderError(f"Search backend {backend} is cooling down")
            time.sleep(max(0, self.next_request.get(backend, 0) - now))
            try:
                raw = self.client.text(
                    query, region=region, safesearch="moderate", max_results=limit, backend=backend,
                )
            except RatelimitException:
                self._fail(backend, minimum=300)
                raise ProviderError(f"Search backend {backend} rate-limited the request") from None
            except TimeoutException:
                self._fail(backend)
                raise ProviderError(f"Search backend {backend} timed out") from None
            except DDGSException as error:
                # DDGS reports both empty pages and HTTP challenges (for example a 202
                # anomaly page) as "No results". Back off after repeated empties.
                message = str(error).lower()
                if "no results" not in message:
                    self._fail(backend, minimum=CHALLENGE_COOLDOWN if any(
                        term in message for term in ("captcha", "challenge", "forbidden", "403", "blocked")
                    ) else 60)
                    raise ProviderError(f"Search backend {backend} failed") from None
                raw = []
                if backend not in EMPTY_IS_NORMAL:
                    self.empty_runs[backend] = self.empty_runs.get(backend, 0) + 1
                    if self.empty_runs[backend] >= 2:
                        self.empty_runs[backend] = 0
                        # Usually a CAPTCHA. Do not probe again for six hours, across restarts.
                        self._fail(backend, minimum=CHALLENGE_COOLDOWN)
                        raise ProviderError(
                            f"Search backend {backend} returned no results or a bot challenge; backing off",
                        ) from None
            except Exception:  # noqa: BLE001 - third-party engine parsing errors
                self._fail(backend)
                raise ProviderError(f"Search backend {backend} failed") from None
            else:
                if raw:
                    self.failures[backend] = self.empty_runs[backend] = 0
            finally:
                self.next_request[backend] = time.monotonic() + self.interval
        now = datetime.now(UTC)
        hits = []
        for item in raw or []:
            url = clean_url(item.get("href") if isinstance(item, dict) else None)
            if url is None:
                continue  # Relative or redirect-only links carry no usable provenance.
            hits.append(SearchHit(
                url=url, title=str(item.get("title") or "")[:300], snippet=str(item.get("body") or "")[:500],
                provider=self.name, backend=backend, query=query, language=language,
                rank=len(hits) + 1, retrieved_at=now,
            ))
        self.store.put(
            "web_search", key, [hit.model_dump(mode="json") for hit in hits],
            ttl=self.cache_ttl if hits else 1800,
        )
        return hits

    def _fail(self, backend, minimum=60):
        count = self.failures.get(backend, 0) + 1
        self.failures[backend] = count
        delay = max(minimum, min(60 * 2 ** (count - 1), 3600))
        self.cooldowns[backend] = time.monotonic() + delay
        # Persist so a backend restart does not immediately retry a blocked engine.
        self.store.put("search_cooldown", backend, {"seconds": delay}, ttl=int(delay))

    @property
    def entity_only(self):
        return all(backend in EMPTY_IS_NORMAL for backend in self.backends)


class SearxngSearchProvider:
    """Optional adapter for an operator-run SearXNG instance with the JSON format enabled."""

    name = "searxng"

    def __init__(self, http, store, base_url, engines, *, max_results=8, cache_ttl=21_600):
        if not engines:
            raise ValueError("Set CROWDOS_SEARXNG_ENGINES to the permitted SearXNG engines")
        self.http = http
        self.store = store
        self.base_url = base_url.rstrip("/")
        self.engines = tuple(engines)
        self.max_results = max_results
        self.cache_ttl = cache_ttl

    def search(self, query, *, language="en", max_results=None):
        if language not in LANGUAGE_REGIONS:
            raise ProviderError(f"Unsupported search language: {language}")
        limit = min(max_results or self.max_results, 20)
        key = sha256(f"{','.join(self.engines)}|{language}|{limit}|{query}".encode()).hexdigest()
        cached = self.store.get("web_search", key)
        if cached is not None:
            return [SearchHit.model_validate(item) for item in cached]
        data = self.http.get_json(f"{self.base_url}/search", key="searxng", params={
            "q": query, "format": "json", "language": language, "engines": ",".join(self.engines),
            "safesearch": 1,
        })
        now = datetime.now(UTC)
        hits = []
        for item in data.get("results") or []:
            url = clean_url(item.get("url") if isinstance(item, dict) else None)
            if url is None or item.get("engine") not in self.engines:
                continue
            hits.append(SearchHit(
                url=url, title=str(item.get("title") or "")[:300], snippet=str(item.get("content") or "")[:500],
                provider=self.name, backend=item["engine"], query=query, language=language,
                rank=len(hits) + 1, retrieved_at=now,
            ))
            if len(hits) >= limit:
                break
        self.store.put("web_search", key, [hit.model_dump(mode="json") for hit in hits], ttl=self.cache_ttl)
        return hits


def env_list(name, default=()):
    raw = os.getenv(name, "").strip()
    return tuple(part.strip() for part in raw.split(",") if part.strip()) if raw else tuple(default)


def build_search_provider(http, store):
    """Return the configured search provider, or None when search is disabled."""
    kind = os.getenv("CROWDOS_SEARCH_PROVIDER", "ddgs").strip().lower() or "ddgs"
    if kind == "none":
        return None
    if kind == "searxng":
        base = os.getenv("CROWDOS_SEARXNG_URL", "").strip()
        if not base:
            raise ValueError("CROWDOS_SEARCH_PROVIDER=searxng requires CROWDOS_SEARXNG_URL")
        return SearxngSearchProvider(http, store, base, env_list("CROWDOS_SEARXNG_ENGINES"))
    if kind != "ddgs":
        raise ValueError(f"Unknown CROWDOS_SEARCH_PROVIDER: {kind}")
    return DDGSSearchProvider(
        store, env_list("CROWDOS_DDGS_BACKENDS", DEFAULT_DDGS_BACKENDS),
        timeout=float(os.getenv("CROWDOS_SEARCH_TIMEOUT", "10")),
        interval=float(os.getenv("CROWDOS_SEARCH_INTERVAL", "2")),
    )
