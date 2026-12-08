"""The CRM dialog must never be blocked by an interactive sign-in.

Loading the record lists used to pass interactive=True, so MSAL waited on a
browser flow the user might never see and the dialog sat on "Loading accessible
CRM records..." forever. The context endpoint now reports needsConnect instead.
"""

import datetime

from fastapi.testclient import TestClient

import app
from engine import crm


def _transcript(monkeypatch):
    started = datetime.datetime(2026, 8, 7, 9, 15)
    record = {
        "id": "t1",
        "title": "Kickoff",
        "path": "kickoff.md",
        "summary": "notes",
        "startedAt": started,
        "endedAt": started + datetime.timedelta(minutes=30),
    }
    monkeypatch.setattr(app, "_select_integration_record", lambda *_: record)
    monkeypatch.setattr(app, "_integration_text", lambda *_: ("Synthetic source", None))
    monkeypatch.setattr(app, "_list_transcripts", lambda *_a, **_k: [record])
    monkeypatch.setattr(app.config, "CRM_ENABLED", True, raising=False)
    monkeypatch.setattr(crm, "available", lambda: (True, None))


def test_unconnected_crm_asks_to_connect_instead_of_blocking(monkeypatch):
    _transcript(monkeypatch)
    calls = []

    def check_access(interactive=False):
        calls.append(interactive)
        return False, "CRM sign-in required"

    monkeypatch.setattr(crm, "check_access", check_access)

    def fail(*_a, **_k):
        raise AssertionError("must not list records before connecting")

    monkeypatch.setattr(crm, "list_opportunities", fail)
    monkeypatch.setattr(crm, "list_accounts", fail)
    monkeypatch.setattr(crm, "list_contacts", fail)

    body = TestClient(app.api).get("/api/crm/context").json()

    assert body["ok"] is False
    assert body["needsConnect"] is True
    # The access probe itself must stay non-interactive.
    assert calls == [False]


def test_connected_crm_lists_records_non_interactively(monkeypatch):
    _transcript(monkeypatch)
    monkeypatch.setattr(
        crm, "check_access", lambda interactive=False: (True, None)
    )
    seen = []

    def lister(name, rows):
        def _call(interactive=True):
            seen.append((name, interactive))
            return rows
        return _call

    monkeypatch.setattr(crm, "list_opportunities", lister("opportunity", [
        {"id": "o1", "name": "Deal"},
    ]))
    monkeypatch.setattr(crm, "list_accounts", lister("account", []))
    monkeypatch.setattr(crm, "list_contacts", lister("contact", []))

    body = TestClient(app.api).get("/api/crm/context").json()

    assert body["ok"] is True
    assert body["targets"]["opportunity"][0]["id"] == "o1"
    # Every list call must opt out of interactive auth.
    assert seen == [
        ("opportunity", False),
        ("account", False),
        ("contact", False),
    ]


def test_a_wedged_sign_in_check_reports_instead_of_hanging(monkeypatch):
    """The dialog must get an answer even if the remote call never returns."""
    _transcript(monkeypatch)
    monkeypatch.setattr(app, "_REMOTE_STEP_TIMEOUT", 0.2, raising=False)

    def never_returns(interactive=False):
        # Only needs to outlast the timeout; the abandoned thread still runs to
        # completion, so keep it short enough not to slow the suite down.
        import time as _time
        _time.sleep(1.5)
        raise AssertionError("should have been abandoned")

    monkeypatch.setattr(crm, "check_access", never_returns)

    body = TestClient(app.api).get("/api/crm/context").json()

    assert body["ok"] is False
    assert "did not respond" in body["error"]


def test_msal_network_calls_are_bounded():
    """MSAL's own session has no timeout unless one is passed in."""
    from engine import graph_auth

    assert 0 < graph_auth._HTTP_TIMEOUT <= 60


def test_interactive_sign_in_is_bounded():
    """An abandoned browser flow must fail, not wedge the caller forever."""
    from engine import graph_auth

    assert 0 < graph_auth._INTERACTIVE_TIMEOUT <= 600
