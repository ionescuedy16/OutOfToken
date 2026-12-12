"""Application-level OpenAI budget: pricing, reservations and persistent usage.

CROWDOS enforces its own spending and request limits instead of relying only on
provider billing alerts. Before a request it reserves the worst-case cost
(every permitted web search, the input estimate and all output tokens). It
refuses the request when spent + reserved + worst case exceeds the budget. After
the response it records the actual usage reported by the API.

Prices are configurable because they change. Defaults match the published
gpt-6.1-terra Standard rates checked on 2026-12-12: $1.00 per 1M input tokens,
$0.05 per 1M cached input, $5.00 per 1M output, plus $10.00 per 1,000 web search
calls. Search content tokens are billed as input at the model rate.
"""

import os
import threading
import time
from datetime import UTC, datetime
from uuid import uuid4

from backend.providers.http import ProviderError


class BudgetExceeded(ProviderError):
    pass


def env_float(name, default):
    try:
        return float(os.getenv(name, "").strip() or default)
    except ValueError:
        return float(default)


class UsageLedger:
    namespace = "openai_usage"

    def __init__(self, store, *, budget_usd=5.0, max_requests=60, input_per_m=1.0, cached_per_m=0.05,
                 output_per_m=5.0, per_search=0.01, input_estimate=40_000):
        self.store = store
        self.budget_usd = budget_usd
        self.max_requests = max_requests
        self.input_per_m = input_per_m
        self.cached_per_m = cached_per_m
        self.output_per_m = output_per_m
        self.per_search = per_search
        self.input_estimate = input_estimate
        self.lock = threading.Lock()
        self.reserved = {}

    @classmethod
    def from_env(cls, store):
        return cls(
            store,
            budget_usd=env_float("CROWDOS_OPENAI_BUDGET_USD", 5.0),
            max_requests=int(env_float("CROWDOS_OPENAI_MAX_REQUESTS", 60)),
            input_per_m=env_float("CROWDOS_OPENAI_PRICE_INPUT_PER_M", 1.0),
            cached_per_m=env_float("CROWDOS_OPENAI_PRICE_CACHED_INPUT_PER_M", 0.05),
            output_per_m=env_float("CROWDOS_OPENAI_PRICE_OUTPUT_PER_M", 5.0),
            per_search=env_float("CROWDOS_OPENAI_PRICE_PER_WEB_SEARCH", 0.01),
            input_estimate=int(env_float("CROWDOS_OPENAI_INPUT_TOKEN_ESTIMATE", 40_000)),
        )

    def cost(self, *, input_tokens=0, cached_input_tokens=0, output_tokens=0, web_searches=0):
        uncached = max(0, input_tokens - cached_input_tokens)
        return round(
            uncached * self.input_per_m / 1e6 + cached_input_tokens * self.cached_per_m / 1e6
            + output_tokens * self.output_per_m / 1e6 + web_searches * self.per_search, 6,
        )

    def worst_case(self, max_searches, max_output_tokens):
        return self.cost(input_tokens=self.input_estimate, output_tokens=max_output_tokens, web_searches=max_searches)

    def totals(self):
        records = self.store.list(self.namespace, limit=100_000)
        return {
            "requests": len(records),
            "spent_usd": round(sum(item.get("cost_usd", 0) for item in records), 6),
            "web_searches": sum(item.get("web_searches", 0) for item in records),
        }

    def reserve(self, max_searches, max_output_tokens):
        """Return a reservation token, or raise BudgetExceeded before any API request is sent."""
        worst = self.worst_case(max_searches, max_output_tokens)
        with self.lock:
            totals = self.totals()
            pending = sum(self.reserved.values())
            if totals["requests"] + len(self.reserved) >= self.max_requests:
                raise BudgetExceeded(f"OpenAI request limit reached ({self.max_requests} requests)")
            if totals["spent_usd"] + pending + worst > self.budget_usd:
                raise BudgetExceeded(
                    f"OpenAI budget protection: ${totals['spent_usd']:.2f} spent of ${self.budget_usd:.2f}; "
                    f"a request may cost up to ${worst:.2f}",
                )
            token = uuid4().hex
            self.reserved[token] = worst
            return token

    def record(self, token, *, model, artist_id, input_tokens, cached_input_tokens, output_tokens, web_searches, status):
        cost = self.cost(input_tokens=input_tokens, cached_input_tokens=cached_input_tokens,
                         output_tokens=output_tokens, web_searches=web_searches)
        entry = {
            "at": datetime.now(UTC).isoformat(), "model": model, "artist_id": artist_id, "status": status,
            "input_tokens": input_tokens, "cached_input_tokens": cached_input_tokens,
            "output_tokens": output_tokens, "web_searches": web_searches, "cost_usd": cost,
        }
        with self.lock:
            self.reserved.pop(token, None)
            self.store.put(self.namespace, f"{time.time():.6f}-{token[:8]}", entry)
        return entry

    def release(self, token):
        with self.lock:
            self.reserved.pop(token, None)
