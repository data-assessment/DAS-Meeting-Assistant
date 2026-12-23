"""A recording never starts with a guessed, lost or foreign preparation."""
import asyncio
import datetime as dt
import uuid

import pytest

import app
from engine import notes_calls
from engine.notes_planner import NEXT_ID, Event, LocalMeeting, Plan, Preparation, next_plan
from engine.speech import capture
from integrity_support import DEVICES, Session, client, finished, make  # noqa: F401


@pytest.fixture
def recorder(make, monkeypatch):
    notes = make()
    monkeypatch.setattr(app, "STATE", app.AppState())
    monkeypatch.setattr(capture, "devices", lambda: DEVICES)
    monkeypatch.setattr(notes_calls, "schedule_people", lambda *_: None)
    for name in ("_show_notes_window", "_refresh_tray", "_tray_notify"):
        monkeypatch.setattr(app, name, lambda *a, **k: None)
    real = notes.start
    monkeypatch.setattr(notes, "start", lambda title, at, devices, **k: real(title, at, devices, Session, **k))
    return notes


def outlook(minutes=0, title="Confidential review"):
    at = dt.datetime.now(dt.timezone.utc).replace(microsecond=0) + dt.timedelta(minutes=minutes)
    event = Event(id=str(uuid.uuid4()), title=title, start=at.isoformat(), organizer="Host", people=[],
                  end=(at + dt.timedelta(hours=1)).isoformat())
    return Plan(event=event)


def save(notes, *plans):
    notes.planner.load().commit({p.event.id: p for p in plans})


@pytest.mark.parametrize("detected", [False, True])
@pytest.mark.parametrize("trigger", ["button", "automatic"])
def test_due_preparation_always_requires_an_answer(recorder, detected, trigger):
    plan = outlook()
    save(recorder, plan)
    app.STATE.meeting_detected = detected
    http = client()
    if trigger == "button":
        assert http.post("/api/start").json() == {"ok": True, "choose": True}
        assert http.post("/api/start").json()["choose"]  # A second click is not an answer.
        assert http.get("/api/notes").json()["choiceCanCancel"]
    else:
        asyncio.run(app._begin_meeting())
    assert app.STATE.choose_preparation and not app.STATE.active and recorder.current is None
    assert http.post(f"/api/notes/plans/{plan.event.id}/start", json={"revision": plan.revision}).json()["ok"]
    review = recorder.current
    assert review.title == "Confidential review" and review.calendar_selected == plan.event.id
    assert not recorder.planner.items


def test_manual_choice_stays_open_without_teams_and_can_be_cancelled(recorder):
    save(recorder, outlook())
    http = client()
    http.post("/api/start")
    asyncio.run(app._set_meeting_detected(False))
    assert app.STATE.choose_preparation
    assert http.post("/api/notes/cancel-start", json={}).json()["ok"]
    assert not app.STATE.choose_preparation and not app.STATE.active and recorder.planner.items


def test_explicit_other_meeting_keeps_preparations(recorder):
    due = outlook()
    save(recorder, due, next_plan(Preparation(project="Customer A")))
    assert client().post("/api/start", json={"unscheduled": True}).json()["ok"]
    review = recorder.current
    assert review.meeting_context["project"] == ""
    assert review.skip_calendar_match
    assert set(recorder.planner.items) == {due.event.id, NEXT_ID}


def test_next_meeting_survives_restart_and_never_moves_to_another_meeting(recorder, make):
    http = client()
    revision = http.get("/api/notes/plans/next").json()["revision"]
    assert http.post("/api/notes/plans/next/save", json={"revision": revision, "preparation": {
        "project": "Customer A"}}).json()["ok"]
    again = make()
    assert again.planner.load().next.preparation.project == "Customer A"
    other = Plan(event=LocalMeeting(title="Prepared B").event(str(uuid.uuid4())))
    again.planner.commit({**again.planner.items, other.event.id: other})
    finished(again, plan=other)
    # The next recording may be a different call: ask instead of applying customer A's agenda.
    assert again.planner.needs_choice() and again.planner.next.preparation.project == "Customer A"
    third = finished(again)
    assert third.meeting_context["project"] == "" and again.planner.next


def test_next_meeting_is_applied_once_when_nothing_else_is_possible(recorder):
    save(recorder, next_plan(Preparation(project="Customer A")))
    http = client()
    assert http.post("/api/start").json()["ok"] and app.STATE.active
    assert recorder.current.meeting_context["project"] == "Customer A"
    assert not recorder.current.title_manual
    assert not recorder.planner.items


def test_failed_start_keeps_the_choice(recorder, monkeypatch):
    save(recorder, next_plan(Preparation(agenda="Budget")))
    monkeypatch.setattr(capture, "devices", lambda: [])
    assert not client().post("/api/start").json()["ok"]
    assert recorder.planner.next and not recorder.planner.next.passed


def candidate(plan):
    return {"id": "calendar", "title": plan.event.title, "start": plan.event.start, "end": plan.event.end,
            "organizer": plan.event.organizer, "people": []}


def test_late_calendar_match_offers_the_preparation(recorder):
    plan = outlook(minutes=30)
    plan.preparation.agenda = "Prepared agenda"
    save(recorder, plan)
    http = client()
    assert http.post("/api/start").json()["ok"]
    review = recorder.current
    review.calendar_candidates = [candidate(plan)]
    assert http.post(f"/api/notes/{review.id}/calendar-select", json={"id": "calendar"}).json()["ok"]
    assert review.public()["preparationMatch"] == plan.event.id
    assert http.post(f"/api/notes/{review.id}/use-preparation", json={}).json()["ok"]
    assert review.meeting_context["agenda"] == "Prepared agenda" and not recorder.planner.items


@pytest.mark.parametrize("attempts, saved", [(2, True), (99, False)])
def test_briefly_locked_preparation_file_is_saved_or_kept(recorder, monkeypatch, attempts, saved):
    """Virus scanners hold new files for a moment; a lasting lock must keep the old content."""
    from pathlib import Path
    first, second = outlook(title="First"), outlook(title="Second")
    save(recorder, first)
    replace, calls = Path.replace, []

    def locked(source, target):
        calls.append(target)
        if len(calls) <= attempts:
            raise PermissionError("in use")
        return replace(source, target)
    monkeypatch.setattr(Path, "replace", locked)
    if saved:
        save(recorder, first, second)
    else:
        with pytest.raises(OSError):
            save(recorder, first, second)
    monkeypatch.undo()
    assert recorder.planner._read(recorder.planner.path.read_bytes())[1]
    assert len(recorder.planner.items) == (2 if saved else 1)
    assert not list(recorder.planner.path.parent.glob("*.tmp"))
