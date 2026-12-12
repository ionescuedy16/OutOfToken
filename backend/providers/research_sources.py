from __future__ import annotations

import ipaddress
import json
import os
import re
import socket
import xml.etree.ElementTree as ET
from datetime import UTC, datetime
from html import unescape
from typing import Any
from urllib.parse import quote_plus, urlsplit

from backend.models.research_lab import LabProviderStatus, ResearchSource
from backend.providers.http import ProviderError, ProviderHttp


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _clean_text(text: str, limit: int = 900) -> str:
    cleaned = re.sub(r"<(script|style|noscript)[^>]*>.*?</\1>", " ", text, flags=re.I | re.S)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", unescape(cleaned)).strip()
    return cleaned[:limit]


def validate_public_url(url: str) -> str:
    parsed = urlsplit(url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Only public http:// and https:// URLs are permitted.")
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".local") or host.endswith(".internal"):
        raise ValueError("Private or loopback hosts are blocked by SSRF policy.")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise ValueError("Private IP ranges are blocked by SSRF policy.")
    except ValueError as err:
        if "blocked by SSRF" in str(err):
            raise
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
            for _, _, _, _, sockaddr in infos:
                resolved = ipaddress.ip_address(sockaddr[0])
                if (
                    resolved.is_private
                    or resolved.is_loopback
                    or resolved.is_link_local
                    or resolved.is_reserved
                    or resolved.is_multicast
                ):
                    raise ValueError("Resolved host points to a private IP address.")
        except socket.gaierror:
            pass
    return url.strip()


class BaseResearchProvider:
    id: str = "base"
    name: str = "Base"
    kind: str = "web"

    def __init__(self, http: ProviderHttp):
        self.http = http

    def search(self, query: str, project_id: str, limit: int = 3) -> list[ResearchSource]:
        raise NotImplementedError


class ArxivProvider(BaseResearchProvider):
    id = "arxiv"
    name = "arXiv"
    kind = "academic"

    def search(self, query: str, project_id: str, limit: int = 3) -> list[ResearchSource]:
        url = (
            f"https://export.arxiv.org/api/query?search_query=all:{quote_plus(query)}"
            f"&start=0&max_results={limit}&sortBy=relevance&sortOrder=descending"
        )
        raw = self.http.fetch("GET", url, key="arxiv", interval=0.5, attempts=2, timeout=12.0, max_bytes=400_000)
        root = ET.fromstring(raw)
        ns = {"a": "http://www.w3.org/2005/Atom"}
        results: list[ResearchSource] = []
        for idx, entry in enumerate(root.findall("a:entry", ns)):
            title = _clean_text(entry.findtext("a:title", default="", namespaces=ns), 240)
            link = (entry.findtext("a:id", default="", namespaces=ns) or "").strip()
            summary = _clean_text(entry.findtext("a:summary", default="", namespaces=ns), 900)
            published = (entry.findtext("a:published", default="", namespaces=ns) or "")[:10] or None
            authors = [
                (a.findtext("a:name", default="", namespaces=ns) or "").strip()
                for a in entry.findall("a:author", ns)
                if a.findtext("a:name", default="", namespaces=ns)
            ]
            if not title or not link:
                continue
            results.append(
                ResearchSource(
                    id="",
                    project_id=project_id,
                    title=title,
                    url=link,
                    provider=self.name,
                    source_type="primary",
                    authors=authors[:8],
                    published_at=published,
                    venue="arXiv preprint",
                    excerpt=summary,
                    relevance_score=round(max(0.5, 0.95 - idx * 0.08), 2),
                    reliability_score=0.82,
                    collected_at=_now(),
                )
            )
        return results


class OpenAlexProvider(BaseResearchProvider):
    id = "openalex"
    name = "OpenAlex"
    kind = "academic"

    def search(self, query: str, project_id: str, limit: int = 3) -> list[ResearchSource]:
        url = f"https://api.openalex.org/works?search={quote_plus(query)}&per-page={limit}"
        raw = self.http.fetch("GET", url, key="openalex", interval=0.3, attempts=2, timeout=12.0, max_bytes=400_000)
        data = json.loads(raw)
        results: list[ResearchSource] = []
        for idx, item in enumerate(data.get("results", [])[:limit]):
            title = (item.get("display_name") or "").strip()
            doi = item.get("doi")
            primary_loc = item.get("primary_location") or {}
            source_obj = primary_loc.get("source") or {}
            link = primary_loc.get("landing_page_url") or doi or item.get("id") or ""
            authors = [
                (a.get("author") or {}).get("display_name", "")
                for a in (item.get("authorships") or [])[:8]
                if (a.get("author") or {}).get("display_name")
            ]
            inv = item.get("abstract_inverted_index") or {}
            excerpt = ""
            if isinstance(inv, dict) and inv:
                positions: list[tuple[int, str]] = []
                for word, idxs in inv.items():
                    for pos in idxs:
                        positions.append((pos, word))
                positions.sort()
                excerpt = " ".join(w for _, w in positions)[:900]
            if not title or not link:
                continue
            results.append(
                ResearchSource(
                    id="",
                    project_id=project_id,
                    title=title,
                    url=link,
                    provider=self.name,
                    source_type="primary",
                    authors=authors,
                    published_at=item.get("publication_date") or (str(item.get("publication_year")) if item.get("publication_year") else None),
                    venue=source_obj.get("display_name"),
                    doi=doi,
                    excerpt=excerpt or f"Cited by {item.get('cited_by_count', 0)} works.",
                    relevance_score=round(max(0.5, 0.92 - idx * 0.08), 2),
                    reliability_score=0.88,
                    collected_at=_now(),
                )
            )
        return results


class CrossrefProvider(BaseResearchProvider):
    id = "crossref"
    name = "Crossref"
    kind = "academic"

    def search(self, query: str, project_id: str, limit: int = 3) -> list[ResearchSource]:
        url = f"https://api.crossref.org/works?query={quote_plus(query)}&rows={limit}"
        raw = self.http.fetch("GET", url, key="crossref", interval=0.3, attempts=2, timeout=12.0, max_bytes=400_000)
        items = (json.loads(raw).get("message") or {}).get("items") or []
        results: list[ResearchSource] = []
        for idx, item in enumerate(items[:limit]):
            titles = item.get("title") or []
            title = _clean_text(titles[0], 240) if titles else ""
            doi = item.get("DOI")
            link = item.get("URL") or (f"https://doi.org/{doi}" if doi else "")
            authors = [
                " ".join(p for p in [a.get("given"), a.get("family")] if p).strip()
                for a in (item.get("author") or [])[:8]
            ]
            issued = ((item.get("issued") or {}).get("date-parts") or [[]])[0]
            pub = "-".join(str(x).zfill(2) for x in issued[:3]) if issued else None
            venue = (item.get("container-title") or [None])[0]
            abstract = _clean_text(item.get("abstract") or "", 900)
            if not title or not link:
                continue
            results.append(
                ResearchSource(
                    id="",
                    project_id=project_id,
                    title=title,
                    url=link,
                    provider=self.name,
                    source_type="primary",
                    authors=[a for a in authors if a],
                    published_at=pub,
                    venue=venue,
                    doi=doi,
                    excerpt=abstract or f"Published in {venue or 'peer-reviewed venue'}.",
                    relevance_score=round(max(0.45, 0.88 - idx * 0.08), 2),
                    reliability_score=0.9,
                    collected_at=_now(),
                )
            )
        return results


class SemanticScholarProvider(BaseResearchProvider):
    id = "semantic_scholar"
    name = "Semantic Scholar"
    kind = "academic"

    def search(self, query: str, project_id: str, limit: int = 3) -> list[ResearchSource]:
        url = (
            f"https://api.semanticscholar.org/graph/v1/paper/search?query={quote_plus(query)}"
            f"&limit={limit}&fields=title,url,year,authors,venue,abstract,externalIds,citationCount"
        )
        headers: dict[str, str] = {}
        api_key = os.getenv("SEMANTIC_SCHOLAR_API_KEY", "").strip()
        if api_key:
            headers["x-api-key"] = api_key
        raw = self.http.fetch(
            "GET", url, key="semantic_scholar", interval=1.0, attempts=1, timeout=10.0, max_bytes=300_000, headers=headers
        )
        data = json.loads(raw).get("data") or []
        results: list[ResearchSource] = []
        for idx, item in enumerate(data[:limit]):
            title = (item.get("title") or "").strip()
            link = item.get("url") or ""
            if not title or not link:
                continue
            doi = (item.get("externalIds") or {}).get("DOI")
            authors = [a.get("name", "") for a in (item.get("authors") or [])[:8] if a.get("name")]
            results.append(
                ResearchSource(
                    id="",
                    project_id=project_id,
                    title=title,
                    url=link,
                    provider=self.name,
                    source_type="primary",
                    authors=authors,
                    published_at=str(item["year"]) if item.get("year") else None,
                    venue=item.get("venue") or None,
                    doi=doi,
                    excerpt=_clean_text(item.get("abstract") or "", 900),
                    relevance_score=round(max(0.5, 0.9 - idx * 0.08), 2),
                    reliability_score=0.86,
                    collected_at=_now(),
                )
            )
        return results


class GitHubRepoProvider(BaseResearchProvider):
    id = "github"
    name = "GitHub"
    kind = "code"

    def search(self, query: str, project_id: str, limit: int = 3) -> list[ResearchSource]:
        url = f"https://api.github.com/search/repositories?q={quote_plus(query)}&sort=stars&order=desc&per_page={limit}"
        headers = {"Accept": "application/vnd.github+json"}
        token = os.getenv("GITHUB_TOKEN", "").strip()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        raw = self.http.fetch(
            "GET", url, key="github", interval=0.5, attempts=2, timeout=10.0, max_bytes=300_000, headers=headers
        )
        items = json.loads(raw).get("items") or []
        results: list[ResearchSource] = []
        for idx, repo in enumerate(items[:limit]):
            title = repo.get("full_name") or repo.get("name") or ""
            link = repo.get("html_url") or ""
            if not title or not link:
                continue
            desc = repo.get("description") or ""
            stars = repo.get("stargazers_count", 0)
            lang = repo.get("language") or "unknown"
            results.append(
                ResearchSource(
                    id="",
                    project_id=project_id,
                    title=f"{title} (GitHub Repository)",
                    url=link,
                    provider=self.name,
                    source_type="primary",
                    authors=[(repo.get("owner") or {}).get("login", "")] if repo.get("owner") else [],
                    published_at=(repo.get("pushed_at") or "")[:10] or None,
                    venue=f"GitHub · {lang} · {stars} stars",
                    excerpt=_clean_text(f"{desc} | Language: {lang}, Stars: {stars}", 900),
                    relevance_score=round(max(0.45, 0.85 - idx * 0.08), 2),
                    reliability_score=0.78,
                    collected_at=_now(),
                )
            )
        return results


class WebDuckDuckGoProvider(BaseResearchProvider):
    id = "web"
    name = "Web Search (DDG)"
    kind = "web"

    def search(self, query: str, project_id: str, limit: int = 3) -> list[ResearchSource]:
        url = f"https://html.duckduckgo.com/html/?q={quote_plus(query)}"
        raw = self.http.fetch("GET", url, key="ddg_web", interval=0.8, attempts=2, timeout=12.0, max_bytes=350_000)
        links = re.findall(r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>', raw, flags=re.I | re.S)
        snippets = re.findall(r'class="result__snippet"[^>]*>(.*?)</(?:a|div)>', raw, flags=re.I | re.S)
        results: list[ResearchSource] = []
        for idx, (href, raw_title) in enumerate(links[:limit]):
            title = _clean_text(raw_title, 220)
            snippet = _clean_text(snippets[idx], 700) if idx < len(snippets) else ""
            if not title or not href.startswith("http"):
                continue
            results.append(
                ResearchSource(
                    id="",
                    project_id=project_id,
                    title=title,
                    url=href,
                    provider=self.name,
                    source_type="secondary",
                    excerpt=snippet,
                    relevance_score=round(max(0.4, 0.78 - idx * 0.08), 2),
                    reliability_score=0.62,
                    collected_at=_now(),
                )
            )
        return results


class ResearchDiscoveryRegistry:
    def __init__(self, http: ProviderHttp | None = None):
        self.http = http or ProviderHttp("ResearchLab/1.0")
        self.providers: dict[str, BaseResearchProvider] = {
            "arxiv": ArxivProvider(self.http),
            "openalex": OpenAlexProvider(self.http),
            "crossref": CrossrefProvider(self.http),
            "semantic_scholar": SemanticScholarProvider(self.http),
            "github": GitHubRepoProvider(self.http),
            "web": WebDuckDuckGoProvider(self.http),
        }

    def status_list(self, llm_configured: bool, llm_model: str) -> list[LabProviderStatus]:
        offline = os.getenv("CROWDOS_OFFLINE") == "1"
        items: list[LabProviderStatus] = [
            LabProviderStatus(
                id="llm",
                name=f"LLM Reasoning ({llm_model or 'Unconfigured'})",
                kind="llm",
                configured=llm_configured,
                status="offline" if offline else ("active" if llm_configured else "unconfigured"),
                note="Uses configured OpenAI-compatible endpoint (local Unsloth or cloud)" if llm_configured else "Set OPENAI_API_KEY and OPENAI_MODEL in .env",
            )
        ]
        for pid, provider in self.providers.items():
            items.append(
                LabProviderStatus(
                    id=pid,
                    name=provider.name,
                    kind=provider.kind,  # type: ignore[arg-type]
                    configured=not offline,
                    status="offline" if offline else "active",
                    note="Public API active" if not offline else "Disabled because CROWDOS_OFFLINE=1",
                )
            )
        return items

    def search(
        self, query: str, project_id: str, provider_ids: list[str], limit_per_provider: int = 3
    ) -> tuple[list[ResearchSource], list[dict[str, str]]]:
        if os.getenv("CROWDOS_OFFLINE") == "1":
            return [], [{"provider": "all", "error": "CROWDOS_OFFLINE=1 disables live external source discovery."}]
        collected: list[ResearchSource] = []
        errors: list[dict[str, str]] = []
        for pid in provider_ids:
            provider = self.providers.get(pid)
            if not provider:
                errors.append({"provider": pid, "error": f"Unknown provider '{pid}'"})
                continue
            try:
                collected.extend(provider.search(query, project_id, limit=limit_per_provider))
            except (ProviderError, ValueError, ET.ParseError, KeyError) as exc:
                errors.append({"provider": provider.name, "error": str(exc)})
        return collected, errors

    def ingest_url(self, project_id: str, url: str, title: str | None = None, source_type: str | None = None) -> ResearchSource:
        safe_url = validate_public_url(url)
        raw = self.http.fetch("GET", safe_url, key=urlsplit(safe_url).netloc, interval=0.5, attempts=2, timeout=12.0, max_bytes=350_000)
        title_match = re.search(r"<title[^>]*>(.*?)</title>", raw, flags=re.I | re.S)
        extracted_title = title or (_clean_text(title_match.group(1), 220) if title_match else safe_url)
        excerpt = _clean_text(raw, 900)
        host = urlsplit(safe_url).netloc.lower()
        inferred_type = source_type or (
            "primary" if any(d in host for d in ("arxiv.org", "doi.org", "github.com", "docs.", "ietf.org", "w3.org")) else "secondary"
        )
        return ResearchSource(
            id="",
            project_id=project_id,
            title=extracted_title,
            url=safe_url,
            provider="Direct URL Ingest",
            source_type=inferred_type,  # type: ignore[arg-type]
            excerpt=excerpt,
            relevance_score=0.85,
            reliability_score=0.8 if inferred_type == "primary" else 0.65,
            collected_at=_now(),
        )
