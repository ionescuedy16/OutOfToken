"""LM Studio client for local structured extraction.

LM Studio serves an OpenAI-compatible API on the loopback interface. CROWDOS
talks to it only on 127.0.0.1, localhost or ::1 so approved page text never
leaves the machine. Settings target small models such as Qwen3.5-4B: one
inference at a time, no reasoning pass, temperature 0, bounded output tokens
and a JSON schema that constrains generation.
"""

import ipaddress
import json
import os
import re
import threading
import time
from urllib.parse import urlsplit

from pydantic import ValidationError

from backend.providers.http import ProviderError

DEFAULT_BASE_URL = "http://127.0.0.1:1234/v1"
DEFAULT_MODEL = "qwen3.5-4b"


def _allow_private_hosts():
    """When set, accept private LAN hosts so the model can run on another PC on the same network."""
    return os.getenv("CROWDOS_LMSTUDIO_ALLOW_LAN", "0").strip() not in {"", "0", "false", "False"}


def loopback_url(url):
    parts = urlsplit(url)
    host = parts.hostname or ""
    allow_lan = _allow_private_hosts()
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    local = host == "localhost" or (ip is not None and ip.is_loopback)
    lan = ip is not None and ip.is_private and not ip.is_loopback
    allowed = local or (allow_lan and lan)
    if parts.scheme not in {"http", "https"} or not allowed or parts.username or parts.password:
        if lan and not allow_lan:
            raise ValueError(
                "The local model URL points at a LAN host. Set CROWDOS_LMSTUDIO_ALLOW_LAN=1 to allow it."
            )
        raise ValueError("The local model URL must use a loopback host such as 127.0.0.1")
    return url.rstrip("/")


class LocalModelClient:
    def __init__(
        self, http, *, base_url=DEFAULT_BASE_URL, model=DEFAULT_MODEL, api_key=None,
        timeout=180.0, max_tokens=900, reasoning_effort="none",
    ):
        self.http = http
        self.base_url = loopback_url(base_url)
        self.model = model
        self.api_key = api_key
        self.timeout = timeout
        self.max_tokens = max_tokens
        self.reasoning_effort = reasoning_effort
        # A 4B model on a laptop serves one request well; parallel calls only add memory pressure.
        self.inference = threading.Lock()
        self._ready_until = 0.0
        self.last_usage = None

    def _headers(self):
        return {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}

    def ensure_ready(self):
        """Fail fast, before any web request, when LM Studio or the model is absent."""
        if time.monotonic() < self._ready_until:
            return
        try:
            data = json.loads(self.http.fetch(
                "GET", f"{self.base_url}/models", key="lmstudio", interval=0, attempts=1,
                timeout=3, headers=self._headers(),
            ))
        except ProviderError:
            raise ProviderError("LM Studio is not reachable. Start its local server.") from None
        except ValueError:
            raise ProviderError("LM Studio returned an invalid model list") from None
        models = [item.get("id") for item in (data.get("data") or []) if isinstance(item, dict) and isinstance(item.get("id"), str) and item.get("id").strip()] \
            if isinstance(data, dict) else []
        if self.model not in models:
            short = self.model.rsplit("/", 1)[-1].lower()
            exact = [name for name in models if name.rsplit("/", 1)[-1].lower() == short]
            if len(exact) == 1:
                self.model = exact[0]
            else:
                qwen_or_gemma = [name for name in models if any(k in name.lower() for k in ("qwen", "gemma"))]
                if qwen_or_gemma:
                    self.model = qwen_or_gemma[0]
                elif models:
                    self.model = models[0]
                else:
                    raise ProviderError(f"LM Studio does not list any loaded models (expected {self.model})")
        self._ready_until = time.monotonic() + 30

    def _post(self, body):
        return self.http.fetch(
            "POST", f"{self.base_url}/chat/completions", key="lmstudio", interval=0,
            attempts=1, timeout=self.timeout, json=body, headers=self._headers(),
        )

    def complete_json(self, system, user, schema_model, *, name):
        body = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": 0,
            "max_tokens": self.max_tokens,
            "stream": False,
            "response_format": {"type": "json_schema", "json_schema": {
                "name": name, "strict": True, "schema": schema_model.model_json_schema(),
            }},
        }
        if self.reasoning_effort:
            body["reasoning_effort"] = self.reasoning_effort
        with self.inference:
            try:
                raw = self._post(body)
            except ProviderError as error:
                if "reasoning_effort" not in body or "rejected" not in str(error):
                    raise
                # Older LM Studio builds reject reasoning_effort. Retry once without it
                # and rely on the model's "Enable Thinking" setting instead.
                body.pop("reasoning_effort")
                raw = self._post(body)
                self.reasoning_effort = None
            try:
                data = json.loads(raw)
            except ValueError:
                raise ProviderError("LM Studio returned invalid JSON") from None
        # Kept for diagnostics: reasoning_tokens stays 0 when thinking is disabled.
        self.last_usage = data.get("usage") if isinstance(data, dict) else None
        try:
            message = data["choices"][0]["message"]
        except (KeyError, IndexError, TypeError):
            raise ProviderError("LM Studio returned no completion") from None
        # Some LM Studio builds route schema-constrained output from Qwen3.5 into
        # reasoning_content when thinking is on. Accept it only if it validates.
        for text in (message.get("content"), message.get("reasoning_content")):
            if isinstance(text, str) and text.strip():
                cleaned = re.sub(r"<think>[\s\S]*?</think>", "", text).strip()
                if cleaned.startswith("```"):
                    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned).strip()
                if not cleaned:
                    continue
                try:
                    return schema_model.model_validate_json(cleaned)
                except ValidationError:
                    continue
        raise ProviderError("Local model returned no valid structured result")


def build_local_model(http):
    if os.getenv("CROWDOS_LOCAL_MODEL", "1").strip() == "0":
        return None
    return LocalModelClient(
        http,
        base_url=os.getenv("CROWDOS_LMSTUDIO_URL", DEFAULT_BASE_URL).strip() or DEFAULT_BASE_URL,
        model=os.getenv("CROWDOS_LMSTUDIO_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL,
        api_key=os.getenv("CROWDOS_LMSTUDIO_API_KEY", "").strip() or None,
        timeout=float(os.getenv("CROWDOS_LMSTUDIO_TIMEOUT", "180")),
        max_tokens=int(os.getenv("CROWDOS_LMSTUDIO_MAX_TOKENS", "900")),
        reasoning_effort=os.getenv("CROWDOS_LMSTUDIO_REASONING_EFFORT", "none").strip() or None,
    )
