"""/api/jira/context must resolve a real project key.

With JIRA_SERVICE_DESK_KEY unset and nothing remembered, it used to fall through
to an empty key, which crashed list_issue_types and surfaced in the dialog as
"Failed to load Jira context".
"""

import datetime

from fastapi.testclient import TestClient

import app
from engine import jira, jira_auth

PROJECTS = [
    {"id": "10", "key": "DAS", "name": "Support", "type": "service_desk"},
    {"id": "11", "key": "IT", "name": "Internal", "type": "software"},
]


def _wire(monkeypatch, **overrides):
    started = datetime.datetime(2026, 8, 7, 12, 0)
    record = {
        "id": "t1",
        "title": "Kickoff",
        "path": "kickoff.md",
        "summary": "notes",
        "emails": [],
        "startedAt": started,
        "endedAt": started + datetime.timedelta(minutes=30),
    }
    monkeypatch.setattr(app, "_select_integration_record", lambda *_: record)
    monkeypatch.setattr(app, "_integration_text", lambda *_: ("Synthetic source", None))
    monkeypatch.setattr(app, "_list_transcripts", lambda *_a, **_k: [record])
    monkeypatch.setattr(app, "_jira_title_for_transcript", lambda *_: "Kickoff")
    monkeypatch.setattr(jira, "available", lambda: (True, None))
    monkeypatch.setattr(jira_auth, "available", lambda: (True, None))
    monkeypatch.setattr(jira, "list_projects", lambda: list(PROJECTS))
    monkeypatch.setattr(jira, "list_organizations", lambda *_a: [])
    monkeypatch.setattr(
        app.config, "JIRA_SERVICE_DESK_KEY",
        overrides.get("configured", ""), raising=False,
    )
    monkeypatch.setattr(
        app.STATE, "jira_choices",
        {"projectKey": overrides.get("saved", "")}, raising=False,
    )

    seen = []

    def list_issue_types(project_key):
        seen.append(project_key)
        return [{"id": "1", "name": "Task"}]

    monkeypatch.setattr(jira, "list_issue_types", list_issue_types)
    return seen


def test_unconfigured_project_falls_back_to_first_visible(monkeypatch):
    seen = _wire(monkeypatch)

    body = TestClient(app.api).get("/api/jira/context").json()

    assert body["ok"] is True
    assert body["projectKey"] == "DAS"
    # The empty key must never reach Jira.
    assert seen == ["DAS"]


def test_configured_project_wins_over_the_fallback(monkeypatch):
    seen = _wire(monkeypatch, configured="IT")

    body = TestClient(app.api).get("/api/jira/context").json()

    assert body["projectKey"] == "IT"
    assert seen == ["IT"]


def test_remembered_project_wins_over_the_fallback(monkeypatch):
    seen = _wire(monkeypatch, saved="IT")

    body = TestClient(app.api).get("/api/jira/context").json()

    assert body["projectKey"] == "IT"
    assert seen == ["IT"]


def test_requested_project_wins(monkeypatch):
    seen = _wire(monkeypatch, configured="DAS")

    body = TestClient(app.api).get(
        "/api/jira/context", params={"project": "IT"}
    ).json()

    assert body["projectKey"] == "IT"
    assert seen == ["IT"]


def test_no_visible_projects_stays_empty_without_crashing(monkeypatch):
    seen = _wire(monkeypatch)
    monkeypatch.setattr(jira, "list_projects", lambda: [])

    body = TestClient(app.api).get("/api/jira/context").json()

    assert body["ok"] is True
    assert body["projectKey"] == ""
    assert seen == [""]
