"""Create a Jira ticket from a meeting summary, via the Jira issue REST API.

Uses the OAuth token from engine.jira_auth against api.atlassian.com/ex/jira/{cloudId}.
We create a normal Jira issue (POST /rest/api/3/issue) rather than a JSM portal request:
the issue API only requires summary/project/issuetype, so it avoids the portal's
per-request-type required fields, and the customer Organization is just a field.

Organizations still come from the JSM API (they're a service-desk concept). The org
field value is an array of integer org ids; description must be ADF.

All calls are best-effort with logging; failures return (None, note).
"""
import json
import time
import re
import urllib.parse

import requests

import config
from engine import jira_auth, mdfmt

_TIMEOUT = 30
# Atlassian drops the occasional connection (WinError 10054). A retry clears it
# — that is why hitting Refresh "fixed" it — so absorb it here instead of
# showing the user an error and asking them to try again themselves.
_RETRIES = 2
_RETRY_BACKOFF = 0.4


def _log(msg: str) -> None:
    print("[jira]", msg)


def available() -> tuple[bool, str | None]:
    ok, why = jira_auth.available()
    if not ok:
        return False, why
    if not jira_auth.connected():
        return False, "Jira not connected — Connect in Settings"
    return True, None


def _ctx() -> tuple[str | None, dict | None]:
    token, cid = jira_auth.access_context()
    if not token or not cid:
        return None, None
    return (f"https://api.atlassian.com/ex/jira/{urllib.parse.quote(str(cid), safe='')}",
            {"Authorization": f"Bearer {token}", "Accept": "application/json",
             "Content-Type": "application/json"})


class JiraUnavailable(Exception):
    """Jira could not be reached. Distinct from "Jira answered with nothing",
    so a dropped connection is never mistaken for an empty result and cached
    as one."""


def _get(path: str, params: dict | None = None):
    base, headers = _ctx()
    if not base:
        return None
    resp = None
    for attempt in range(_RETRIES + 1):
        try:
            resp = requests.get(
                base + path, headers=headers, params=params, timeout=_TIMEOUT, allow_redirects=False
            )
            break
        except Exception as exc:
            _log(f"GET {path} error (attempt {attempt + 1}): {exc}")
            if attempt == _RETRIES:
                raise JiraUnavailable(
                    f"Could not reach Jira: {exc}"
                ) from exc
            time.sleep(_RETRY_BACKOFF * (attempt + 1))
    if resp.status_code >= 300:
        _log(f"GET {path} -> {resp.status_code} {resp.text[:200]}")
        return None
    return resp.json()


def list_service_desks() -> list[dict]:
    """JSM service desks visible to the signed-in user."""
    data = _get("/rest/servicedeskapi/servicedesk", {"limit": 100})
    if not isinstance(data, dict):
        return []
    return [{"id": str(d.get("id")), "name": d.get("projectName", ""),
             "projectId": str(d.get("projectId")),
             "projectKey": d.get("projectKey", "")}
            for d in data.get("values", []) if d.get("projectKey")]


def _service_desk_id(project_key: str) -> str:
    for desk in list_service_desks():
        if desk.get("projectKey") == project_key:
            return desk.get("id") or ""
    return ""


def list_organizations(project_key: str = "") -> list[dict]:
    """Customer organizations for a JSM service desk/project."""
    desk_id = _service_desk_id(project_key) if project_key else ""
    if project_key and not desk_id:
        return []
    path = (f"/rest/servicedeskapi/servicedesk/{desk_id}/organization"
            if desk_id else "/rest/servicedeskapi/organization")
    data = _get(path, {"limit": 50})
    if not isinstance(data, dict):
        return []
    return [{"id": str(o.get("id")), "name": o.get("name", "")}
            for o in data.get("values", [])]


def list_projects() -> list[dict]:
    """Jira projects/spaces visible to the signed-in user."""
    data = _get("/rest/api/3/project/search", {"maxResults": 100})
    projects = data.get("values") if isinstance(data, dict) else None
    if projects is None:
        # The unpaginated endpoint answers with a bare list.
        fallback = _get("/rest/api/3/project")
        projects = fallback if isinstance(fallback, list) else []
    return [{"id": str(p.get("id")), "key": p.get("key", ""),
             "name": p.get("name", ""), "type": p.get("projectTypeKey", "")}
            for p in projects if p.get("key")]


def list_issue_types(project_key: str) -> list[dict]:
    """Non-subtask issue types available in the project (Service Request, Question, …)."""
    if not project_key:
        # An empty key would request /rest/api/3/project/, which is Jira's
        # "all projects" endpoint: it answers with a list, not one project.
        return []
    data = _get(f"/rest/api/3/project/{project_key}")
    if not isinstance(data, dict):
        return []
    return [{"id": str(t.get("id")), "name": t.get("name", "")}
            for t in data.get("issueTypes", []) if not t.get("subtask")]


def _web_url(key: str) -> str:
    site = (config.JIRA_SITE or "").removeprefix("https://").rstrip("/")
    if not re.fullmatch(r"[A-Za-z0-9-]+\.atlassian\.net", site):
        return ""
    return f"https://{site}/browse/{key}" if site and key else ""


def create_issue(project_key: str, issue_type: str, summary: str, description: str,
                 organization_id: str | None = None) -> tuple[dict | None, str | None]:
    """Create a Jira issue. The customer Organization is set as an array of integer ids
    (customfield from config.JIRA_ORG_FIELD). A rejected organization is reported;
    the reviewed payload is never silently changed. Returns ({key, url, orgSet}, None) or (None, note)."""
    base, headers = _ctx()
    if not base:
        return None, "Jira not connected"
    if not re.fullmatch(r"[A-Z][A-Z0-9_]{0,99}", str(project_key)) or not summary.strip() or len(summary) > 255:
        return None, "A project key and a title of at most 255 characters are required"

    fields = {"project": {"key": project_key}, "issuetype": {"name": issue_type},
              "summary": summary, "description": mdfmt.to_adf(description)}
    org_field = config.JIRA_ORG_FIELD
    if organization_id and org_field:
        try:
            fields[org_field] = [int(organization_id)]
        except (TypeError, ValueError):
            fields[org_field] = [organization_id]

    def _post(f: dict):
        return requests.post(base + "/rest/api/3/issue", headers=headers,
                             json={"fields": f}, timeout=_TIMEOUT, allow_redirects=False)

    try:
        resp = _post(fields)
    except Exception as exc:
        _log(f"create issue error: {exc}")
        return None, f"Jira create failed: {exc}"

    if resp.status_code >= 300:
        detail = resp.text[:600]
        _log(f"create issue -> {resp.status_code} {detail}")
        from engine.export_ledger import RejectedExport
        message = f"HTTP {resp.status_code}: {detail}"
        return None, RejectedExport(message) if resp.status_code in (400, 401, 403, 404, 422, 429) else message

    key = resp.json().get("key")
    _log(f"created {key}")
    return {"key": key, "url": _web_url(key), "orgSet": bool(organization_id and org_field)}, None
