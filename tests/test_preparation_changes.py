"""Moved, renamed and cancelled Outlook meetings keep their preparation."""
import asyncio
import datetime as dt
from types import SimpleNamespace

import pytest

import app
from engine import attendance, graph_auth
from engine.notes_planner import Planner
from integrity_support import client, make  # noqa: F401

NOW = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


def event(uid, hours, title="Review"):
    at = NOW + dt.timedelta(hours=hours)
    return SimpleNamespace(ical_uid=uid, start=at.isoformat(), end=(at + dt.timedelta(hours=1)).isoformat(),
                           subject=title, invitees=[], organizer="Host", response="accepted")


@pytest.fixture
def outlook(make, monkeypatch):
    notes = make()
    monkeypatch.setattr(app, "STATE", app.AppState())
    calendar = []
    monkeypatch.setattr(graph_auth, "get_token_for_scopes", lambda *a, **k: "synthetic")
    monkeypatch.setattr(attendance, "list_calendar_candidates", lambda *a, **k: list(calendar))
    http = client()

    def prepare(*events):
        calendar[:] = events
        data = http.get("/api/notes/plans/calendar").json()
        assert http.post("/api/notes/plans/add", json={"session": data["session"], "ids": [e["id"] for e in data["events"]]}).json()["ok"]
        for plan in notes.planner.items.values():
            plan.preparation.agenda = "Mine"
        notes.planner.commit(dict(notes.planner.items))
    return notes, http, calendar, prepare


def refresh(http):
    result = http.post("/api/notes/plans/refresh", json={}).json()
    assert result["ok"]
    return http.get("/api/notes").json()["plans"], result["changed"]


def test_moved_meeting_is_followed_once_and_keeps_choices(outlook, tmp_path):
    notes, http, calendar, prepare = outlook
    prepare(event("a", 48))
    old = http.get("/api/notes").json()["plans"][0]
    calendar[:] = [event("a", 72, "Review, new title")]
    plans, changed = refresh(http)
    assert changed and len(plans) == 1
    plan = plans[0]
    assert plan["change"] == "moved" and plan["previousStart"] == old["start"] and plan["title"] == "Review, new title"
    saved = notes.planner.items[plan["id"]]
    assert saved.preparation.agenda == "Mine"
    offered = http.get("/api/notes/plans/calendar").json()["events"]
    assert [e["prepared"] for e in offered] == [True]  # No duplicate is offered.
    assert "source" not in str(plan) and "source" not in str(offered)
    assert not refresh(http)[1]
    assert Planner().load().items[plan["id"]].change == "moved"
    assert http.post(f"/api/notes/plans/{plan['id']}/seen", json={"revision": plan["revision"]}).json()["ok"]
    assert refresh(http)[0][0]["change"] == ""


def test_cancelled_meeting_is_marked_and_returns_if_restored(outlook):
    notes, http, calendar, prepare = outlook
    prepare(event("a", 48))
    calendar.clear()
    plans, changed = refresh(http)
    assert changed and plans[0]["change"] == "missing"
    assert notes.planner.items[plans[0]["id"]].preparation.agenda == "Mine"
    calendar[:] = [event("a", 48)]
    assert refresh(http)[0][0]["change"] == ""


def test_series_is_never_matched_to_a_guess(outlook):
    notes, http, calendar, prepare = outlook
    prepare(event("series", 48), event("series", 72))
    calendar[:] = [event("series", 72), event("series", 96), event("series", 120)]
    plans, _ = refresh(http)
    assert sorted(p["change"] for p in plans) == ["", "missing"]


def test_two_prepared_occurrences_never_collapse(outlook):
    notes, http, calendar, prepare = outlook
    prepare(event("series", 48), event("series", 72))
    calendar[:] = [event("series", 72)]
    plans, _ = refresh(http)
    assert len(plans) == 2 and sorted(p["change"] for p in plans) == ["", "missing"]


def test_calendar_problems_change_nothing(outlook, monkeypatch):
    notes, http, calendar, prepare = outlook
    prepare(event("a", 48))
    before = http.get("/api/notes").json()["plans"]
    monkeypatch.setattr(graph_auth, "get_token_for_scopes", lambda *a, **k: None)
    assert http.post("/api/notes/plans/refresh", json={}).json()["accessNeeded"]
    monkeypatch.setattr(graph_auth, "get_token_for_scopes", lambda *a, **k: "synthetic")

    def fail(*a, **k):
        raise RuntimeError("PRIVATE")
    monkeypatch.setattr(attendance, "list_calendar_candidates", fail)
    response = http.post("/api/notes/plans/refresh", json={})
    assert not response.json()["ok"] and "PRIVATE" not in response.text
    assert http.get("/api/notes").json()["plans"] == before


def test_account_change_during_the_lookup_discards_the_result(outlook, monkeypatch, tmp_path):
    notes, http, calendar, prepare = outlook
    prepare(event("a", 48))

    def switch(*a, **k):
        monkeypatch.setattr(graph_auth, "current_session_dir", lambda: tmp_path / "other")
        return []
    monkeypatch.setattr(attendance, "list_calendar_candidates", switch)
    assert asyncio.run(app._refresh_preparations()) is False
    monkeypatch.setattr(graph_auth, "current_session_dir", lambda: tmp_path / "session")
    assert [p.change for p in notes.planner.load().items.values()] == [""]


def test_past_meetings_are_marked_last_and_not_checked(outlook):
    notes, http, calendar, prepare = outlook
    prepare(event("a", 48), event("b", 24))
    first = next(iter(notes.planner.items.values()))
    first.event.start, first.event.end = ((NOW - dt.timedelta(days=d)).isoformat() for d in (3, 2))
    notes.planner.commit(dict(notes.planner.items))
    calendar.clear()
    plans, _ = refresh(http)
    assert [(p["past"], p["change"]) for p in plans] == [(False, "missing"), (True, "")]
