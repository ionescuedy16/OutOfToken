import ipaddress
import re
import socket
from datetime import UTC, datetime
from hashlib import sha256
from urllib.parse import urlsplit, urlunsplit

import httpx
from pydantic import AwareDatetime, Field, HttpUrl

from backend.models.contracts import Contract
from backend.providers.http import ProviderError

BOT = "CROWDOS"
MAX_PAGES = 8


class SitePolicy(Contract):
    terms_url: HttpUrl
    license_url: HttpUrl
    reviewed_on: AwareDatetime
    allowed_path_prefixes: list[str] = Field(min_length=1)
    allow_ai: bool = False


class WebsitePage(Contract):
    url: str
    text: str
    retrieved_at: AwareDatetime
    digest: str


def public_address(hostname):
    try:
        records = socket.getaddrinfo(hostname, 443, type=socket.SOCK_STREAM)
    except OSError:
        raise ProviderError("Couldn't resolve a permitted host") from None
    addresses = {ipaddress.ip_address(record[4][0]) for record in records}
    if not addresses or any(
        not ip.is_global or ip.is_multicast or ip.is_reserved
        or isinstance(ip, ipaddress.IPv6Address) and (
            ip.ipv4_mapped is not None or ip.sixtofour is not None or ip.teredo is not None
            or ip in ipaddress.ip_network("64:ff9b::/96")
        )
        for ip in addresses
    ):
        raise ProviderError("Host has a non-public or unsupported address")
    return str(min(addresses, key=lambda ip: (ip.version, int(ip))))


def robots_policy(content, path):
    groups = []
    agents, rules, delays = [], [], []
    for line in content.splitlines():
        field, sep, value = line.partition("#")[0].partition(":")
        if not sep or not value.strip():
            continue
        field, value = field.strip().lower(), value.strip()
        if field == "user-agent":
            if rules or delays:
                groups.append((agents, rules, delays))
                agents, rules, delays = [], [], []
            agents.append(value.lower())
        elif agents and field in {"allow", "disallow"}:
            rules.append((field, value))
        elif agents and field == "crawl-delay":
            try:
                delay = float(value)
                if 0 <= delay:
                    delays.append(delay)
            except ValueError:
                continue
    groups.append((agents, rules, delays))
    relevant = [group for group in groups if BOT.lower() in group[0]]
    if not relevant:
        relevant = [group for group in groups if "*" in group[0]]
    matches = []
    for _, entries, _ in relevant:
        for field, raw in entries:
            if len(raw) > 1024:
                raise ProviderError("Robots rule exceeded supported length")
            pattern = re.sub(
                r"%([0-9a-fA-F]{2})",
                lambda match: chr(int(match[1], 16)) if chr(int(match[1], 16)) in
                "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~" else match[0],
                raw.removesuffix("$"),
            )
            # Glob segments can be matched linearly since each starts after the last.
            segments = pattern.split("*")
            if not path.startswith(segments[0]):
                continue
            end = len(segments[0])
            anchored = raw.endswith("$")
            if anchored and len(segments) > 1:
                if not path.endswith(segments[-1]):
                    continue
                limit = len(path) - len(segments[-1])
                inner = segments[1:-1]
            else:
                limit = len(path)
                inner = segments[1:]
                if anchored and end != limit:
                    continue
            if end > limit:
                continue
            for segment in inner:
                index = path.find(segment, end, limit)
                if index == -1:
                    break
                end = index + len(segment)
            else:
                matches.append((len(pattern.replace("*", "")), field == "allow"))
    delay = max((value for _, _, delays in relevant for value in delays), default=1.1)
    return max(matches, default=(0, True))[1], delay


class PublicWebsiteProvider:
    def __init__(self, http, store, policies):
        self.http = http
        self.store = store
        self.policies = policies

    def approved_url(self, url, *, for_ai=True):
        if len(url) > 1500 or any(ord(char) < 33 for char in url) or "\\" in url:
            raise ProviderError("Invalid source URL")
        try:
            target = urlsplit(url)
            host = target.hostname
            port = target.port
        except ValueError:
            raise ProviderError("Invalid source URL") from None
        if (
            target.scheme != "https" or not host or port not in {None, 443}
            or target.username is not None or target.password is not None
            or not re.fullmatch(r"[a-z0-9.-]+", host)
            or any(host == domain or host.endswith("." + domain)
                   for domain in ("spotify.com", "youtube.com", "youtu.be"))
        ):
            raise ProviderError("Source URL failed host validation")
        policy = self.policies.get(host)
        path = target.path or "/"
        if (
            not policy or for_ai and not policy.allow_ai
            or not path.isascii() or "//" in path or "%" in path
            or any(part in {".", ".."} for part in path.split("/"))
            or not any(prefix == "/" or path == prefix.rstrip("/") or path.startswith(prefix.rstrip("/") + "/")
                       for prefix in policy.allowed_path_prefixes if prefix.startswith("/"))
        ):
            raise ProviderError("Source has no matching terms and licensing approval")
        return urlunsplit(("https", host, path, "", ""))

    def download(self, source_url, budget, *, refresh=False):
        url = self.approved_url(source_url)
        target = urlsplit(url)
        hostname = target.hostname
        ip = public_address(hostname)
        robots_url = f"https://{hostname}/robots.txt"
        robots = self.store.get("robots", robots_url)
        if robots is None:
            content = self._fetch(
                robots_url, hostname, ip, budget, allow_missing=True,
                max_bytes=128_000, content_types={"text/plain"},
            )
            if content and content.lstrip().startswith(b"<"):
                raise ProviderError("Invalid robots.txt")
            robots = content.decode("utf-8-sig", errors="replace") if content else ""
            self.store.put("robots", robots_url, robots, ttl=3600)
        allowed, delay = robots_policy(robots, target.path)
        if not allowed or delay > 10:
            raise ProviderError("Robots rules exclude this URL or require a longer crawl delay")
        cached = None if refresh else self.store.get("page", url)
        if cached is not None:
            return WebsitePage.model_validate(cached)
        html = self._fetch(
            url, hostname, ip, budget, max_bytes=500_000, interval=max(delay, 1.1),
            content_types={"text/html", "application/xhtml+xml"},
        )
        text = self.extract_text(html)
        if not text:
            raise ProviderError("Approved page has no usable text")
        page = WebsitePage(
            url=url, text=text, retrieved_at=datetime.now(UTC),
            digest=sha256(text.casefold().encode()).hexdigest(),
        )
        self.store.put("page", url, page.model_dump(mode="json"), ttl=86_400)
        return page

    def _fetch(self, url, hostname, address, budget, **options):
        # Connect to the checked address, with TLS verification and SNI for the
        # original host. Never follow redirects or resolve the hostname again.
        pinned_url = str(httpx.URL(url).copy_with(host=address))
        return self.http.fetch(
            "GET", pinned_url, key=hostname, budget=budget, headers={"Host": hostname},
            extensions={"sni_hostname": hostname}, **options,
        )

    @staticmethod
    def extract_text(html):
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(html, "html.parser")
        for element in soup.select("script, style, form, iframe, nav, footer, noscript, template, [hidden], [aria-hidden=true]"):
            element.decompose()
        main = soup.find("main") or soup.find("article") or soup.body or soup
        return " ".join(main.get_text(" ", strip=True).split())[:20_000]
