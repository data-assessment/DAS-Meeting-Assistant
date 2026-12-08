"""Explicit text transformations using the configured Meeting Notes provider."""
import config
import httpx
from openai import OpenAI
from engine import notes_cloud
from engine.meeting_notes import direct_endpoint


def chat(options, messages):
    managed = config.AI_MODE in {"gateway", "entra"}
    try:
        client = notes_cloud.summary_client() if managed else OpenAI(
            base_url=direct_endpoint(options["endpoint"]) + "/openai/v1/",
            api_key=options["chatKey"], max_retries=0, timeout=180,
            http_client=httpx.Client(trust_env=False, follow_redirects=False))
        with client:
            result = client.chat.completions.create(
                model=notes_cloud.summary_model() if managed else options["model"],
                messages=messages, max_completion_tokens=12000, store=False)
        if not result.choices or result.choices[0].finish_reason != "stop":
            raise ValueError("Incomplete response")
        return result.choices[0].message.content or "", None
    except Exception:
        return "", "The model request failed. Check your Meeting Notes connection settings."
