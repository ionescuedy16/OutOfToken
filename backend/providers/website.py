import ipaddress
import re
import socket
from datetime import UTC, datetime
from hashlib import sha256
from urllib.parse import quote, unquote, urlsplit, urlunsplit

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
    # Permit a headless browser for pages whose text only appears after JavaScript runs.
    render_js: bool = False


class WebsitePage(Contract):
    url: str
    text: str
    retrieved_at: AwareDatetime
    digest: str
    method: str = "httpx"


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


def canonical_path(path):
    """Percent-encode non-ASCII path text (Romanian diacritics) and reject encoded ASCII.

    Escapes may only encode UTF-8 bytes of non-ASCII characters. Encoded slashes,
    dots or other ASCII stay forbidden, so traversal and prefix checks see the real path.
    """
    path = quote(path, safe="/%:@!$&'()*+,;=-._~")
    path = re.sub(r"%[0-9a-fA-F]{2}", lambda match: match[0].upper(), path)
    if not re.fullmatch(r"(?:[^%]|%[0-9A-F]{2})*", path):
        return None
    if any(int(code, 16) < 0x80 for code in re.findall(r"%([0-9A-F]{2})", path)):
        return None
    try:
        unquote(path, errors="strict")
    except UnicodeDecodeError:
        return None
    return path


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
            if not raw.isascii():
                # Compare UTF-8 rules in the same percent-encoded form as approved paths.
                raw = re.sub(r"%[0-9a-fA-F]{2}", lambda match: match[0].upper(),
                             quote(raw, safe="/%:@!$&'()*+,;=-._~"))
            pattern = re.sub(
                r"%([0-9a-fA-F]{2})",
                lambda match: chr(int(match[1], 16)) if chr(int(match[1], 16)) in
                "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~" else match[0].upper(),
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


class PlaywrightRenderer:
    """Render one approved page in headless Chromium, pinned to the checked address.

    Chromium resolves only the approved hostname, to the address CROWDOS already
    validated, and every other name fails. Requests leave only for HTTPS on the same
    host and paths that robots.txt allows. Images, media, fonts and stylesheets are
    skipped. A redirect discards the page. The browser starts per page and closes
    right after, so it holds no memory next to the local model.
    """

    BLOCKED = {"image", "media", "font", "stylesheet", "websocket", "eventsource", "manifest", "other"}

    def __init__(self, http, *, timeout=15.0, max_requests=60, max_chars=2_000_000):
        self.http = http
        self.timeout = timeout
        self.max_requests = max_requests
        self.max_chars = max_chars

    def render(self, url, hostname, address, budget, *, robots="", interval=1.1):
        budget.consume()
        self.http.pace(hostname, interval)
        try:
            from playwright.sync_api import Error as PlaywrightError, TimeoutError as PlaywrightTimeout, sync_playwright
        except ImportError:
            raise ProviderError("Playwright is not installed") from None
        mapped = f"[{address}]" if ":" in address else address
        args = [f"--host-resolver-rules=MAP {hostname} {mapped}, MAP * ~NOTFOUND", "--no-proxy-server"]
        sent = []

        def route(request_route):
            request = request_route.request
            target = urlsplit(request.url)
            if (
                len(sent) >= self.max_requests or target.scheme != "https" or target.hostname != hostname
                or target.port not in {None, 443} or request.resource_type in self.BLOCKED
                or not robots_policy(robots, target.path or "/")[0]
            ):
                return request_route.abort()
            sent.append(request.url)
            return request_route.continue_()

        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(headless=True, args=args)
                try:
                    context = browser.new_context(
                        user_agent=self.http.user_agent, service_workers="block", accept_downloads=False,
                    )
                    page = context.new_page()
                    page.route("**/*", route)
                    response = page.goto(url, wait_until="domcontentloaded", timeout=self.timeout * 1000)
                    media_type = (response.headers.get("content-type", "") if response else "").split(";")[0].strip().lower()
                    if (
                        response is None or response.status != 200 or response.request.redirected_from is not None
                        or response.url.split("#")[0] != url or media_type not in {"text/html", "application/xhtml+xml"}
                    ):
                        raise ProviderError("Rendered page was redirected, rejected or not HTML")
                    try:
                        page.wait_for_load_state("networkidle", timeout=min(self.timeout, 5) * 1000)
                    except PlaywrightTimeout:
                        pass  # Use whatever rendered within the deadline.
                    html = page.content()
                finally:
                    browser.close()
        except PlaywrightTimeout:
            raise ProviderError("Rendering the approved page timed out") from None
        except PlaywrightError as error:
            if "Executable doesn't exist" in str(error):
                raise ProviderError("Chromium is missing. Run: python -m playwright install chromium") from None
            raise ProviderError("Browser rendering failed or the connection was refused") from None
        if len(html) > self.max_chars:
            raise ProviderError("Rendered page exceeded size limits")
        return html


class PublicWebsiteProvider:
    def __init__(self, http, store, policies, renderer=None):
        self.http = http
        self.store = store
        self.policies = policies
        self.renderer = renderer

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
            or any(label.startswith("spotify") for label in host.split("."))
        ):
            raise ProviderError("Source URL failed host validation")
        policy = self.policies.get(host)
        path = canonical_path(target.path or "/")
        if (
            not policy or for_ai and not policy.allow_ai
            or path is None or "//" in path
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
            # Long Wikipedia articles exceed 1 MB of HTML; text is still capped after extraction.
            url, hostname, ip, budget, max_bytes=3_000_000, interval=max(delay, 1.1),
            content_types={"text/html", "application/xhtml+xml"},
        )
        text, method = self.extract_text(html, url), "httpx"
        policy = self.policies[hostname]
        if len(text or "") < 200 and policy.render_js and self.renderer is not None:
            # Static HTML had little text, and the operator allowed rendering for this host.
            rendered = self.renderer.render(url, hostname, ip, budget, robots=robots, interval=max(delay, 1.1))
            rendered_text = self.extract_text(rendered, url)
            if len(rendered_text or "") > len(text or ""):
                text, method = rendered_text, "playwright"
        if not text:
            raise ProviderError("Approved page has no usable text")
        page = WebsitePage(
            url=url, text=text, retrieved_at=datetime.now(UTC),
            digest=sha256(text.casefold().encode()).hexdigest(), method=method,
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
    def extract_text(html, url=None):
        """Main text via Trafilatura, with a BeautifulSoup fallback for short or failed extractions."""
        primary = ""
        try:
            import trafilatura
            primary = trafilatura.extract(
                html, url=url, fast=True, favor_precision=True, include_comments=False,
                include_tables=True, include_links=False, include_images=False,
            ) or ""
        except Exception:  # noqa: BLE001 - malformed markup must not break research
            primary = ""
        primary = " ".join(primary.split())
        if len(primary) >= 200:
            return primary[:20_000]
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(html, "html.parser")
        for element in soup.select("script, style, form, iframe, nav, footer, noscript, template, [hidden], [aria-hidden=true]"):
            element.decompose()
        main = soup.find("main") or soup.find("article") or soup.body or soup
        fallback = " ".join(main.get_text(" ", strip=True).split())
        return max(primary, fallback, key=len)[:20_000]
