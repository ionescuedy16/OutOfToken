import json
import os
import re
from urllib.parse import urlsplit

from backend.providers.http import ProviderError, ProviderHttp

DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"


class CopilotResponses:
    def __init__(
        self,
        http,
        api_key,
        model,
        reasoning_model=None,
        base_url: str | None = None,
        use_chat_completions: bool = False,
    ):
        self.http = http
        self.api_key = api_key
        self.model = model
        self.reasoning_model = reasoning_model
        self.use_chat_completions = use_chat_completions
        root = (base_url or DEFAULT_OPENAI_BASE_URL).strip().rstrip("/")
        self.root = root
        self.endpoint = f"{root}/chat/completions" if use_chat_completions else f"{root}/responses"
        self.host_key = urlsplit(self.endpoint).netloc or "api.openai.com"
        self.is_openai_cloud = self.host_key == "api.openai.com"

    def _headers(self):
        return {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}

    def _resolve_local_model(self):
        try:
            raw = self.http.fetch(
                "GET",
                f"{self.root}/models",
                key=self.host_key,
                interval=0,
                attempts=1,
                timeout=3,
                headers=self._headers(),
            )
            data = json.loads(raw)
            models = [
                item.get("id")
                for item in (data.get("data") or [])
                if isinstance(item, dict) and isinstance(item.get("id"), str) and item.get("id").strip()
            ]
            if self.model in models or not models:
                return self.model
            qwen_or_gemma = [m for m in models if any(k in m.lower() for k in ("qwen", "gemma"))]
            return qwen_or_gemma[0] if qwen_or_gemma else models[0]
        except Exception:
            return self.model

    def respond(self, *, complex_task, timeout, **fields):
        if self.use_chat_completions:
            model = self._resolve_local_model()
            messages = []
            instructions = fields.get("instructions")
            if isinstance(instructions, str) and instructions.strip():
                messages.append({"role": "system", "content": instructions.strip()})
            inp = fields.get("input")
            if isinstance(inp, str):
                messages.append({"role": "user", "content": inp})
            elif isinstance(inp, list):
                for item in inp:
                    if isinstance(item, dict) and "role" in item and "content" in item:
                        messages.append({"role": str(item["role"]), "content": str(item["content"])})
            if not messages:
                messages.append({"role": "user", "content": json.dumps(fields, default=str)})
            payload = {
                "model": model,
                "messages": messages,
                "temperature": 0.2,
                "max_tokens": int(fields.get("max_output_tokens") or 650),
                "stream": False,
            }
            try:
                raw = self.http.fetch(
                    "POST",
                    self.endpoint,
                    key=self.host_key,
                    interval=0,
                    attempts=1,
                    max_bytes=250_000,
                    timeout=min(float(timeout or 45), 45.0),
                    headers=self._headers(),
                    json=payload,
                )
                data = json.loads(raw)
                text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
                cleaned = re.sub(r"<think>[\s\S]*?</think>", "", str(text)).strip()
                return {
                    "status": "completed",
                    "output_text": cleaned,
                    "output": [
                        {
                            "type": "message",
                            "content": [{"type": "output_text", "text": cleaned}],
                        }
                    ],
                }
            except (ValueError, TypeError, KeyError, IndexError):
                raise ProviderError("Invalid local Chat Completions payload") from None

        model = self.reasoning_model if complex_task and self.reasoning_model else self.model
        payload = {"model": model, "store": False, **fields}
        if self.is_openai_cloud:
            payload.setdefault("include", ["reasoning.encrypted_content"])
        try:
            response = json.loads(
                self.http.fetch(
                    "POST",
                    self.endpoint,
                    key=self.host_key,
                    interval=0.25,
                    attempts=1,
                    max_bytes=250_000,
                    timeout=timeout,
                    headers=self._headers(),
                    json=payload,
                )
            )
        except (ValueError, TypeError):
            raise ProviderError("Invalid Responses API payload") from None
        if not isinstance(response, dict) or response.get("status") != "completed":
            raise ProviderError("Responses API did not complete")
        return response


def build_copilot_model():
    if os.getenv("CROWDOS_OFFLINE") == "1":
        return None
    local_url = os.getenv("CROWDOS_LMSTUDIO_URL", "").strip()
    local_model = (os.getenv("CROWDOS_LMSTUDIO_MODEL") or os.getenv("CROWDOS_COPILOT_MODEL", "")).strip()
    if local_url and local_model:
        local_key = os.getenv("CROWDOS_LMSTUDIO_API_KEY", "").strip() or "local"
        return CopilotResponses(
            ProviderHttp("CROWDOS-Copilot/0.6"),
            local_key,
            local_model,
            base_url=local_url,
            use_chat_completions=True,
        )
    key = os.getenv("OPENAI_API_KEY", "").strip()
    model = (os.getenv("CROWDOS_COPILOT_MODEL") or os.getenv("OPENAI_MODEL", "")).strip()
    reasoning = (os.getenv("CROWDOS_COPILOT_REASONING_MODEL") or "").strip()
    base_url = os.getenv("OPENAI_BASE_URL", "").strip() or None
    return CopilotResponses(ProviderHttp("CROWDOS-Copilot/0.6"), key, model, reasoning, base_url=base_url) if key and model else None
