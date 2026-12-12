import json
import os

from backend.providers.http import ProviderError, ProviderHttp


class CopilotResponses:
    def __init__(self, http, api_key, model, reasoning_model=None):
        self.http = http
        self.api_key = api_key
        self.model = model
        self.reasoning_model = reasoning_model

    def respond(self, *, complex_task, timeout, **fields):
        model = self.reasoning_model if complex_task and self.reasoning_model else self.model
        try:
            response = json.loads(self.http.fetch(
                "POST", "https://api.openai.com/v1/responses", key="api.openai.com",
                interval=0.25, attempts=1, max_bytes=150_000, timeout=timeout,
                headers={"Authorization": f"Bearer {self.api_key}"},
                json={"model": model, "store": False, "include": ["reasoning.encrypted_content"], **fields},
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
    return CopilotResponses(ProviderHttp("CROWDOS-Copilot/0.6"), key, model, reasoning) if key and model else None
