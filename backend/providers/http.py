import threading
import time
from collections import defaultdict
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime

import httpx


class ProviderError(Exception):
    pass


class RequestBudget:
    def __init__(self, limit: int):
        self.remaining = limit

    def consume(self):
        if self.remaining <= 0:
            raise ProviderError("Request budget exhausted")
        self.remaining -= 1


class ProviderHttp:
    def __init__(self, user_agent: str, transport=None):
        self.user_agent = user_agent
        self.transport = transport
        self.locks = defaultdict(threading.Lock)
        self.next_request = {}
        self.cooldowns = {}

    def pace(self, key: str, interval: float):
        """Wait for this key's next request slot. Raise while the key is in cooldown."""
        with self.locks[key]:
            now = time.monotonic()
            if self.cooldowns.get(key, 0) > now:
                raise ProviderError("Provider is in cooldown")
            time.sleep(max(0, self.next_request.get(key, 0) - now))
            self.next_request[key] = time.monotonic() + interval

    def fetch(
        self, method: str, url: str, *, key: str, interval=1.1, attempts=3,
        budget=None, max_bytes=1_000_000, allow_missing=False, timeout=8.0,
        params=None, headers=None, extensions=None, json=None, data=None, content_types=None,
    ):
        for attempt in range(attempts):
            if budget:
                budget.consume()
            self.pace(key, interval)
            try:
                return self._request(
                    method, url, max_bytes, allow_missing, timeout, params,
                    headers, extensions, json, data, content_types,
                )
            except httpx.HTTPStatusError as error:
                if error.response.status_code not in {429, 500, 502, 503, 504}:
                    raise ProviderError("Provider rejected the request") from None
                retry_after = error.response.headers.get("Retry-After")
                if retry_after:
                    # Defer instead of retrying against an explicit server cooldown.
                    try:
                        delay = min(int(retry_after), 86400) if len(retry_after) <= 9 else (
                            parsedate_to_datetime(retry_after) - datetime.now(UTC)
                        ).total_seconds()
                    except (ValueError, TypeError, OverflowError):
                        delay = 60
                    delay = max(delay, interval)
                    if delay <= 5 and attempt + 1 < attempts:
                        # A short explicit wait (MusicBrainz sends 1 s when busy): honor it, then retry.
                        with self.locks[key]:
                            self.next_request[key] = time.monotonic() + delay
                        continue
                    with self.locks[key]:
                        self.cooldowns[key] = time.monotonic() + delay
                    raise ProviderError("Provider requested a cooldown") from None
            except httpx.RequestError:
                pass
            if attempt + 1 < attempts:
                time.sleep(0.35 * 2**attempt)
        raise ProviderError("Provider is temporarily unavailable")

    def _request(
        self, method, url, max_bytes, allow_missing, timeout, params,
        headers, extensions, json, data, content_types,
    ):
        with httpx.Client(
            timeout=timeout, trust_env=False, follow_redirects=False, transport=self.transport,
        ) as client:
            with client.stream(
                method, url, params=params, extensions=extensions, json=json, data=data,
                headers={"User-Agent": self.user_agent, "Accept-Encoding": "identity", **(headers or {})},
            ) as response:
                if allow_missing and response.status_code in {404, 410}:
                    return None
                response.raise_for_status()
                media_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
                if content_types and media_type not in content_types:
                    raise ProviderError("Unexpected response content type")
                if content_types and response.headers.get("Content-Encoding", "identity").lower() != "identity":
                    raise ProviderError("Compressed website responses are outside the extraction limits")
                body = bytearray()
                deadline = time.monotonic() + timeout
                for chunk in response.iter_bytes():
                    body.extend(chunk)
                    if len(body) > max_bytes or time.monotonic() > deadline:
                        raise ProviderError("Provider response exceeded limits")
                return bytes(body)

    def get_json(self, url, *, key, params):
        import json
        try:
            data = json.loads(self.fetch("GET", url, key=key, params=params))
            if not isinstance(data, dict):
                raise ValueError
            return data
        except ValueError:
            raise ProviderError("Provider returned invalid JSON") from None
