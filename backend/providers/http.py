import random
import threading
import time
from collections import defaultdict
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime

import httpx


class ProviderError(Exception):
    def __init__(
        self,
        message: str,
        *,
        category: str = "unavailable",
        provider: str | None = None,
        status_code: int | None = None,
        retryable: bool = False,
    ):
        super().__init__(message)
        self.category = category
        self.provider = provider
        self.status_code = status_code
        self.retryable = retryable


class RequestBudget:
    def __init__(self, limit: int):
        self.remaining = limit

    def consume(self):
        if self.remaining <= 0:
            raise ProviderError("Request budget exhausted", category="budget_exhausted")
        self.remaining -= 1


class CircuitBreaker:
    """Per-provider circuit breaker preventing cascading failures."""

    def __init__(self, failure_threshold: int = 4, reset_timeout: float = 45.0):
        self.failure_threshold = failure_threshold
        self.reset_timeout = reset_timeout
        self.failures = 0
        self.state = "closed"  # closed | open | half_open
        self.opened_at = 0.0
        self.last_error: str | None = None
        self.last_category: str | None = None
        self.total_requests = 0
        self.total_failures = 0

    def allow_request(self) -> bool:
        if self.state == "closed":
            return True
        if self.state == "open":
            if time.monotonic() - self.opened_at >= self.reset_timeout:
                self.state = "half_open"
                return True
            return False
        return True

    def record_success(self):
        self.total_requests += 1
        self.failures = 0
        self.state = "closed"
        self.last_error = None
        self.last_category = None

    def record_failure(self, error: str, category: str):
        self.total_requests += 1
        self.total_failures += 1
        self.last_error = error
        self.last_category = category
        # Permanent client/not-found errors shouldn't trip an outage breaker.
        if category in {"not_found", "subscription_restricted"}:
            return
        self.failures += 1
        if self.failures >= self.failure_threshold or self.state == "half_open":
            self.state = "open"
            self.opened_at = time.monotonic()

    def snapshot(self) -> dict:
        if self.state == "open" and time.monotonic() - self.opened_at >= self.reset_timeout:
            state = "half_open"
        else:
            state = self.state
        return {
            "state": state,
            "consecutive_failures": self.failures,
            "total_requests": self.total_requests,
            "total_failures": self.total_failures,
            "last_error": self.last_error,
            "last_category": self.last_category,
        }


class ProviderHttp:
    def __init__(self, user_agent: str, transport=None, *, breaker_threshold: int = 4, breaker_timeout: float = 45.0):
        self.user_agent = user_agent
        self.transport = transport
        self.locks = defaultdict(threading.Lock)
        self.next_request = {}
        self.cooldowns = {}
        self.breakers = defaultdict(lambda: CircuitBreaker(breaker_threshold, breaker_timeout))

    def health_snapshot(self) -> dict[str, dict]:
        return {key: breaker.snapshot() for key, breaker in self.breakers.items()}

    def fetch(
        self, method: str, url: str, *, key: str, interval=1.1, attempts=3,
        budget=None, max_bytes=1_000_000, allow_missing=False, timeout=10.0,
        params=None, headers=None, extensions=None, json=None, data=None, content_types=None,
    ):
        breaker = self.breakers[key]
        with self.locks[key]:
            if not breaker.allow_request():
                raise ProviderError(
                    f"Provider {key} circuit breaker is open due to repeated failures",
                    category="unavailable", provider=key, retryable=True,
                )

        last_error: ProviderError | None = None
        for attempt in range(attempts):
            if budget:
                budget.consume()
            with self.locks[key]:
                now = time.monotonic()
                if self.cooldowns.get(key, 0) > now:
                    raise ProviderError(
                        "Provider is in cooldown",
                        category="rate_limited", provider=key, status_code=429, retryable=True,
                    )
                time.sleep(max(0, self.next_request.get(key, 0) - now))
                self.next_request[key] = time.monotonic() + interval
            try:
                result = self._request(
                    method, url, max_bytes, allow_missing, timeout, params,
                    headers, extensions, json, data, content_types, key=key,
                )
                with self.locks[key]:
                    breaker.record_success()
                return result
            except ProviderError as err:
                with self.locks[key]:
                    breaker.record_failure(str(err), err.category)
                raise
            except httpx.HTTPStatusError as error:
                code = error.response.status_code
                if code == 401:
                    err = ProviderError(
                        f"Authentication failed for {key} (HTTP 401)",
                        category="auth_error", provider=key, status_code=401, retryable=False,
                    )
                    with self.locks[key]:
                        breaker.record_failure(str(err), err.category)
                    raise err from None
                if code == 403:
                    err = ProviderError(
                        f"Access forbidden or subscription restricted for {key} (HTTP 403)",
                        category="subscription_restricted", provider=key, status_code=403, retryable=False,
                    )
                    with self.locks[key]:
                        breaker.record_failure(str(err), err.category)
                    raise err from None
                if code == 404:
                    err = ProviderError(
                        f"Resource not found on {key} (HTTP 404)",
                        category="not_found", provider=key, status_code=404, retryable=False,
                    )
                    raise err from None
                if code not in {429, 500, 502, 503, 504}:
                    err = ProviderError(
                        f"Provider rejected the request (HTTP {code})",
                        category="invalid_response", provider=key, status_code=code, retryable=False,
                    )
                    with self.locks[key]:
                        breaker.record_failure(str(err), err.category)
                    raise err from None
                retry_after = error.response.headers.get("Retry-After")
                if retry_after:
                    try:
                        delay = min(int(retry_after), 86400) if len(retry_after) <= 9 else (
                            parsedate_to_datetime(retry_after) - datetime.now(UTC)
                        ).total_seconds()
                    except (ValueError, TypeError, OverflowError):
                        delay = 60
                    delay = max(delay, interval)
                    with self.locks[key]:
                        self.cooldowns[key] = time.monotonic() + delay
                        breaker.record_failure("Provider requested a cooldown", "rate_limited")
                    raise ProviderError(
                        "Provider requested a cooldown",
                        category="rate_limited", provider=key, status_code=code, retryable=True,
                    ) from None
                category = "rate_limited" if code == 429 else "unavailable"
                last_error = ProviderError(
                    f"Provider {key} returned HTTP {code}",
                    category=category, provider=key, status_code=code, retryable=True,
                )
            except httpx.TimeoutException:
                last_error = ProviderError(
                    f"Request to {key} timed out",
                    category="timeout", provider=key, retryable=True,
                )
            except httpx.RequestError:
                last_error = ProviderError(
                    f"Network error contacting {key}",
                    category="unavailable", provider=key, retryable=True,
                )
            if attempt + 1 < attempts:
                jitter = random.uniform(0.0, 0.25)
                time.sleep(0.35 * (2 ** attempt) + jitter)

        final_error = last_error or ProviderError(
            "Provider is temporarily unavailable", category="unavailable", provider=key, retryable=True
        )
        with self.locks[key]:
            breaker.record_failure(str(final_error), final_error.category)
        raise final_error

    def _request(
        self, method, url, max_bytes, allow_missing, timeout, params,
        headers, extensions, json, data, content_types, *, key: str = "",
    ):
        strict_identity = bool(content_types and "application/json" not in content_types)
        req_headers = {"User-Agent": self.user_agent, **(headers or {})}
        if strict_identity:
            req_headers.setdefault("Accept-Encoding", "identity")
        with httpx.Client(
            timeout=timeout, trust_env=False, follow_redirects=False, transport=self.transport,
        ) as client:
            with client.stream(
                method, url, params=params, extensions=extensions, json=json, data=data,
                headers=req_headers,
            ) as response:
                if allow_missing and response.status_code in {404, 410}:
                    return None
                response.raise_for_status()
                media_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
                if content_types and media_type not in content_types:
                    raise ProviderError(
                        "Unexpected response content type",
                        category="invalid_response", provider=key,
                    )
                if strict_identity and response.headers.get("Content-Encoding", "identity").lower() != "identity":
                    raise ProviderError(
                        "Compressed website responses are outside the extraction limits",
                        category="invalid_response", provider=key,
                    )
                body = bytearray()
                deadline = time.monotonic() + timeout
                for chunk in response.iter_bytes():
                    body.extend(chunk)
                    if len(body) > max_bytes or time.monotonic() > deadline:
                        raise ProviderError(
                            "Provider response exceeded limits",
                            category="invalid_response", provider=key,
                        )
                return bytes(body)

    def get_json(self, url, *, key, params=None, headers=None, timeout=10.0, max_bytes=2_000_000, interval=1.1, attempts=3, budget=None):
        import json
        try:
            raw = self.fetch(
                "GET", url, key=key, params=params, headers=headers,
                timeout=timeout, max_bytes=max_bytes, interval=interval, attempts=attempts, budget=budget,
            )
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise ValueError
            return data
        except ValueError:
            raise ProviderError("Provider returned invalid JSON", category="invalid_response", provider=key) from None
