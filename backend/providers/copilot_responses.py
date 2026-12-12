import json
import os
from urllib.parse import urlsplit

from backend.providers.http import ProviderError, ProviderHttp

DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"


class CopilotResponses:
    def __init__(self, http, api_key, model, reasoning_model=None, base_url: str | None = None):
        self.http = http
        self.api_key = api_key
        self.model = model
        self.reasoning_model = reasoning_model
        root = (base_url or DEFAULT_OPENAI_BASE_URL).strip().rstrip("/")
        self.endpoint = f"{root}/responses"
        self.host_key = urlsplit(self.endpoint).netloc or "api.openai.com"
        self.is_openai_cloud = self.host_key == "api.openai.com"

    def respond(self, *, complex_task, timeout, **fields):
        model = self.reasoning_model if complex_task and self.reasoning_model else self.model
        payload = {"model": model, "store": False, **fields}
        if self.is_openai_cloud:
            payload.setdefault("include", ["reasoning.encrypted_content"])
        try:
            response = json.loads(self.http.fetch(
                "POST", self.endpoint, key=self.host_key,
                interval=0.25, attempts=1, max_bytes=250_000, timeout=timeout,
                headers={"Authorization": f"Bearer {self.api_key}"},
                json=payload,
            ))
        except (ValueError, TypeError):
            raise ProviderError("Invalid Responses API payload") from None
        if not isinstance(response, dict) or response.get("status") != "completed":
            raise ProviderError("Responses API did not complete")
        return response


def build_copilot_model():
    if os.getenv("CROWDOS_OFFLINE") == "1":
        return None
    key = os.getenv("OPENAI_API_KEY", "").strip()
    model = (os.getenv("CROWDOS_COPILOT_MODEL") or os.getenv("OPENAI_MODEL", "")).strip()
    reasoning = (os.getenv("CROWDOS_COPILOT_REASONING_MODEL") or "").strip()
    base_url = os.getenv("OPENAI_BASE_URL", "").strip() or None
    return CopilotResponses(ProviderHttp("CROWDOS-Copilot/0.6"), key, model, reasoning, base_url=base_url) if key and model else None
