"""Atlassian OAuth 2.0 (3LO) for creating Jira / JSM tickets.

Mirrors engine/graph_auth (Microsoft): the popup's "Connect Jira" opens the browser to
Atlassian's consent page; Atlassian redirects to this app's local server at
config.JIRA_REDIRECT_URI (/jira/callback) with an authorization code; we exchange it for
access + refresh tokens, cached in the per-user data dir. Access tokens last ~1h; the
refresh token (needs the offline_access scope) renews them silently.

Prerequisites (developer.atlassian.com OAuth 2.0 3LO app):
  - the exact callback URL in config.JIRA_REDIRECT_URI,
  - all scopes in config.JIRA_SCOPES enabled,
  - the app *distributed* (Sharing on) so non-owner users can consent.

Everything here is best-effort and never raises into the caller's meeting flow: token
problems surface as connected() == False so the UI can prompt a (re)connect.
"""
import json
import hashlib
import threading
import time
import urllib.parse

import requests

import config
import paths

_AUTHORIZE = "https://auth.atlassian.com/authorize"
_TOKEN = "https://auth.atlassian.com/oauth/token"
_RESOURCES = "https://api.atlassian.com/oauth/token/accessible-resources"
_CACHE = paths.data_dir() / "jira_token.dpapi"
_LOCK = threading.RLock()
_TIMEOUT = 30
_CENTRAL_CACHE: dict = {}


def available() -> tuple[bool, str | None]:
    """Whether Jira is configured enough to attempt a connection."""
    if not config.JIRA_ENABLED:
        return False, "Jira is disabled (JIRA_ENABLED=false)"
    if config.JIRA_AUTH_MODE == "central":
        if not config.JIRA_BROKER_ENDPOINT:
            return False, "JIRA_BROKER_ENDPOINT not set"
        if not config.JIRA_BROKER_SCOPE or not config.AI_CLIENT_ID:
            return False, "Managed Microsoft sign-in is not configured"
        return True, None
    if config.JIRA_AUTH_MODE != "local":
        return False, f"unsupported JIRA_AUTH_MODE={config.JIRA_AUTH_MODE}"
    if not config.JIRA_CLIENT_ID or not config.JIRA_CLIENT_SECRET:
        return False, "JIRA_CLIENT_ID / JIRA_CLIENT_SECRET not set"
    return True, None


def _central_headers(interactive: bool = False) -> dict[str, str]:
    from engine.graph_auth import get_token_for_scopes
    token = get_token_for_scopes([config.JIRA_BROKER_SCOPE], interactive=interactive,
                                label="Jira connection", client_id=config.AI_CLIENT_ID,
                                tenant_id=config.AI_TENANT_ID)
    if not token:
        raise RuntimeError("Microsoft sign-in for the Jira broker is required")
    return {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }


def _central_request(method: str, path: str, interactive: bool = False, **kwargs) -> dict:
    endpoint = urllib.parse.urlsplit(config.JIRA_BROKER_ENDPOINT)
    if endpoint.scheme != "https" or endpoint.username or endpoint.password or endpoint.query or endpoint.fragment:
        raise RuntimeError("Jira broker requires an HTTPS endpoint without credentials or query")
    response = requests.request(
        method,
        f"{config.JIRA_BROKER_ENDPOINT}{path}",
        headers=_central_headers(interactive),
        timeout=_TIMEOUT,
        allow_redirects=False,
        **kwargs,
    )
    if response.status_code >= 300:
        try:
            detail = response.json().get("detail")
        except Exception:
            detail = response.text[:300]
        raise RuntimeError(detail or f"Jira broker HTTP {response.status_code}")
    return response.json()


def _central_access() -> dict:
    # Resolve against the currently signed-in account; never reuse another account's grant.
    value = _central_request("GET", "/jira/oauth/token")
    _CENTRAL_CACHE.clear()
    _CENTRAL_CACHE.update(value)
    return _CENTRAL_CACHE


def _load() -> dict:
    from engine.notes_credentials import crypt
    try:
        if _CACHE.stat().st_size > 100000:
            return {}
        data = json.loads(crypt(_CACHE.read_bytes(), "DAS-Jira/v1", decrypt=True))
        return data.get("tokens", {}) if data.get("binding") == _binding() else {}
    except FileNotFoundError:
        return {}
    except Exception:
        return {}


def _save(data: dict) -> None:
    from engine.notes_credentials import crypt
    encoded = crypt(json.dumps({"binding": _binding(), "tokens": data}).encode("utf-8"), "DAS-Jira/v1")
    _CACHE.parent.mkdir(parents=True, exist_ok=True)
    temp = _CACHE.with_suffix(".tmp")
    temp.write_bytes(encoded)
    temp.replace(_CACHE)


def _binding():
    return hashlib.sha256(json.dumps([config.JIRA_CLIENT_ID, config.JIRA_SITE,
                                     config.JIRA_AUTH_MODE, config.JIRA_BROKER_ENDPOINT, config.JIRA_BROKER_SCOPE]).encode()).hexdigest()


def authorize_url(state: str) -> str:
    """The Atlassian consent URL to open in the browser."""
    if config.JIRA_AUTH_MODE == "central":
        result = _central_request(
            "POST",
            "/jira/oauth/start",
            interactive=True,
            json={"preferredSite": config.JIRA_SITE},
        )
        url = str(result["authorizeUrl"])
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != "https" or parsed.netloc != "auth.atlassian.com" or parsed.path != "/authorize":
            raise RuntimeError("Unexpected Jira authorization URL")
        return url
    redirect = urllib.parse.urlsplit(config.JIRA_REDIRECT_URI)
    if redirect.scheme != "http" or redirect.hostname not in {"localhost", "127.0.0.1"} or redirect.path != "/jira/callback" or redirect.username or redirect.password or redirect.query or redirect.fragment:
        raise ValueError("Jira callback must use this app's local HTTP /jira/callback address")
    params = {
        "audience": "api.atlassian.com",
        "client_id": config.JIRA_CLIENT_ID,
        "scope": config.JIRA_SCOPES,
        "redirect_uri": config.JIRA_REDIRECT_URI,
        "state": state,
        "response_type": "code",
        "prompt": "consent",
    }
    return _AUTHORIZE + "?" + urllib.parse.urlencode(params)


def _store_token(tok: dict) -> None:
    data = _load()
    data["access_token"] = tok.get("access_token")
    data["expires_at"] = time.time() + int(tok.get("expires_in", 3600)) - 60  # 1-min safety
    if tok.get("refresh_token"):
        data["refresh_token"] = tok["refresh_token"]
    _save(data)


def exchange_code(code: str) -> None:
    """Exchange the authorization code for tokens (called from the /jira/callback route)."""
    if config.JIRA_AUTH_MODE == "central":
        raise RuntimeError("Central Jira OAuth callbacks are handled by the cloud broker")
    resp = requests.post(_TOKEN, json={
        "grant_type": "authorization_code",
        "client_id": config.JIRA_CLIENT_ID,
        "client_secret": config.JIRA_CLIENT_SECRET,
        "code": code,
        "redirect_uri": config.JIRA_REDIRECT_URI,
    }, timeout=_TIMEOUT, allow_redirects=False)
    resp.raise_for_status()
    _store_token(resp.json())


def get_access_token() -> str | None:
    """Valid access token: cached if fresh, else refreshed. None if a (re)connect is
    needed (no/expired refresh token)."""
    if config.JIRA_AUTH_MODE == "central":
        try:
            return str(_central_access()["accessToken"])
        except Exception as exc:
            print("central jira token failed:", exc)
            return None
    data = _load()
    if data.get("access_token") and time.time() < data.get("expires_at", 0):
        return data["access_token"]
    refresh = data.get("refresh_token")
    if not refresh:
        return None
    try:
        resp = requests.post(_TOKEN, json={
            "grant_type": "refresh_token",
            "client_id": config.JIRA_CLIENT_ID,
            "client_secret": config.JIRA_CLIENT_SECRET,
            "refresh_token": refresh,
        }, timeout=_TIMEOUT, allow_redirects=False)
        resp.raise_for_status()
    except Exception as exc:
        print("jira token refresh failed:", exc)
        return None
    _store_token(resp.json())
    return _load().get("access_token")


def cloud_id() -> str | None:
    """Resolve (and cache) the cloud id for JIRA_SITE from the granted token."""
    if config.JIRA_AUTH_MODE == "central":
        try:
            return str(_central_access()["cloudId"])
        except Exception as exc:
            print("central jira cloud id failed:", exc)
            return None
    data = _load()
    if data.get("cloud_id"):
        return data["cloud_id"]
    token = get_access_token()
    if not token:
        return None
    try:
        resp = requests.get(_RESOURCES, headers={
            "Authorization": f"Bearer {token}", "Accept": "application/json",
        }, timeout=_TIMEOUT, allow_redirects=False)
        resp.raise_for_status()
        resources = resp.json()
    except Exception as exc:
        print("jira accessible-resources failed:", exc)
        return None
    chosen = None
    for site in resources:
        if config.JIRA_SITE and urllib.parse.urlsplit(site.get("url", "")).hostname == config.JIRA_SITE.removeprefix("https://").rstrip("/"):
            chosen = site
            break
    if not config.JIRA_SITE and len(resources) == 1:
        chosen = resources[0]
    if not chosen:
        return None
    data = _load()
    data["cloud_id"] = chosen["id"]
    data["site_url"] = chosen.get("url", "")
    _save(data)
    return chosen["id"]


def connected() -> bool:
    """True when we hold a usable token (may trigger a silent refresh)."""
    if config.JIRA_AUTH_MODE == "central":
        try:
            # Holding a live access token *is* being connected, and that token
            # is cached until it expires. Asking the broker for
            # /jira/oauth/status instead cost a round trip on every dialog
            # open, which is what kept Jira slow even once its data was cached.
            return bool(_central_access().get("accessToken"))
        except Exception as exc:
            print("central jira status failed:", exc)
            return False
    return bool(get_access_token())


def disconnect() -> None:
    """Forget the tokens (used by a 'Disconnect' action)."""
    if config.JIRA_AUTH_MODE == "central":
        _central_request("DELETE", "/jira/oauth/grant")
        _CENTRAL_CACHE.clear()
        return
    _save({})


# OAuth refresh tokens rotate; serialize calls to avoid racing refresh and disconnect.
def _serialized(function):
    from functools import wraps
    @wraps(function)
    def call(*args, **kwargs):
        with _LOCK:
            return function(*args, **kwargs)
    return call

exchange_code = _serialized(exchange_code)
get_access_token = _serialized(get_access_token)
cloud_id = _serialized(cloud_id)
disconnect = _serialized(disconnect)


def access_context():
    """Obtain a matching token/site pair, including during account changes."""
    with _LOCK:
        if config.JIRA_AUTH_MODE == "central":
            try:
                data = _central_access()
                return data.get("accessToken"), data.get("cloudId")
            except Exception:
                return None, None
        return get_access_token(), cloud_id()
