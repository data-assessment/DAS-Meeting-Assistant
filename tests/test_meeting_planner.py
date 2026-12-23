import asyncio
import datetime as dt
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import app
from engine import attendance, graph_auth, meeting_notes
from engine.notes_planner import NEXT_ID
from test_meeting_notes import notes, start, FakeSession, DEVICES


@pytest.fixture
def client(notes, tmp_path, monkeypatch):
    monkeypatch.setattr(app, "STATE", app.AppState())
    monkeypatch.setattr(graph_auth, "_CACHE_PATH", str(tmp_path / "token_cache.bin"))
    monkeypatch.setattr(graph_auth, "get_token_for_scopes", lambda *a, **k: "synthetic")
    monkeypatch.setattr(attendance, "list_calendar_candidates", fake_calendar)
    return TestClient(app.api)


def fake_calendar(headers, begin, end, **kwargs):
    assert not kwargs["diagnostics"] and not kwargs["online_only"]
    assert end - begin == dt.timedelta(days=30)
    def event(days):
        at = begin.replace(microsecond=0) + dt.timedelta(days=days)
        return SimpleNamespace(ical_uid="same-series", start=at.isoformat(),
                               end=(at + dt.timedelta(hours=1)).isoformat(), subject="Sync",
                               invitees=[{"name": "Private example"}], organizer="Host", response="accepted")
    return [event(4), event(0), event(2), event(40), event(-3)]


base = "/api/notes/plans/"


def add(client):
    result = client.get(base + "calendar").json()
    assert len(result["events"]) == 3 and "people" not in result["events"][0]
    ids = [row["id"] for row in result["events"][:2]]
    assert ids[0] != ids[1]
    assert client.post(base + "add", json={"session": result["session"], "ids": ids}).json()["ok"]
    return ids


def update(client, key, *, agenda=""):
    revision = client.get(base + key).json()["revision"]
    return client.post(base + key + "/save", json={"revision": revision, "preparation": {"agenda": agenda}})


def test_plans_survive_restart_independently_and_apply_only_on_selection(client, notes, tmp_path):
    a, b = add(client)
    assert update(client, a, agenda="First").json()["ok"]
    assert update(client, b, agenda="Second").json()["ok"]
    assert update(client, "next", agenda="Walk-in").json()["ok"]
    data = client.get("/api/notes").json()["plans"]
    assert len(data) == 3 and "agenda" not in str(data) and "Private example" not in str(data)
    # Only the selected detail contains invitation data, never the history or picker.
    selected = client.get(base + a).json()["event"]
    assert [person["name"] for person in selected["people"]] == ["Private example"]
    assert "response" not in selected
    other = meeting_notes.Notes(tmp_path / "other")
    assert set(other.planner.load().items) == {a, b, NEXT_ID}
    result = notes.start("No calendar", "2026-09-10T10:00:00", DEVICES, FakeSession,
                         plan=notes.planner.items[b])
    assert result.calendar_selected == b and result.meeting_context["agenda"] == "Second"
    notes.current = None
    # The other recording did not use it up, and it will not be applied unasked.
    assert notes.planner.next.passed and notes.planner.needs_choice()
    walk_in = notes.start("Call", "2026-09-10T12:00:00", DEVICES, FakeSession, plan=notes.planner.next)
    assert walk_in.meeting_context["agenda"] == "Walk-in" and not walk_in.title_manual
    notes.current = None
    assert list(notes.planner.items) == [a]
    assert list(meeting_notes.Notes(tmp_path / "again").planner.load().items) == [a]
    result = notes.start("A", "2026-09-11T10:00:00", DEVICES, FakeSession, plan=notes.planner.items[a])
    assert not notes.planner.items


def test_duplicate_import_stale_save_session_and_remove(client, notes, monkeypatch, tmp_path):
    a, b = add(client)
    first = client.get(base + a).json()
    result = update(client, a, agenda="Keep me")
    payload = {"session": notes.planner.session, "ids": [a, b, b]}
    assert client.post(base + "add", json=payload).json()["ok"]
    assert client.get(base + a).json()["preparation"]["agenda"] == "Keep me"
    assert client.post(base + a + "/delete", json={"revision": first["revision"]}).status_code == 409
    assert client.post(base + a + "/delete", json={"revision": result.json()["revision"]}).json()["ok"]
    assert list(notes.planner.items) == [b]
    monkeypatch.setattr(graph_auth, "current_session_dir", lambda: tmp_path / "different")
    assert not client.get("/api/notes").json()["plans"]
    assert client.post(base + "add", json=payload).status_code == 409


def test_a_changed_plan_cannot_be_started(client, notes):
    a, b = add(client)
    previous = notes.planner.items[a]
    assert update(client, a).json()["ok"]
    with pytest.raises(ValueError):
        notes.start("stale", "2026-09-11T10:00:00", DEVICES, FakeSession, plan=previous)


def test_auto_start_waits_for_choice_and_failed_start_keeps_plan(client, notes, monkeypatch):
    from engine.speech import capture
    a, b = add(client)
    monkeypatch.setattr(app, "_show_notes_window", lambda **kwargs: None)
    monkeypatch.setattr(capture, "devices", lambda: [])
    asyncio.run(app._begin_meeting())
    assert app.STATE.choose_preparation and not app.STATE.active and notes.current is None
    assert not client.post(base + a + "/start", json={"revision": notes.planner.items[a].revision}).json()["ok"]
    assert set(notes.planner.items) == {a, b}
    assert not app.STATE.active


@pytest.mark.parametrize("choose_event", ["outlook", "local", "other"])
def test_overlap_explicit_start(client, notes, monkeypatch, choose_event):
    from engine.speech import capture
    from engine import notes_calls, notes_people

    a, b = add(client)
    assert update(client, a, agenda="First").json()["ok"]
    assert update(client, b, agenda="Second").json()["ok"]
    assert update(client, "next", agenda="Ad hoc").json()["ok"]
    when = notes.planner.items[a].event
    if choose_event == "local":
        result = client.post(base + "new/save", json={
            "revision": client.get(base + "new").json()["revision"],
            "meeting": {"title": "Local call", "start": when.start},
            "preparation": {"agenda": "Private call"}}).json()
        selected = result["id"]
    else:
        selected = a
        other = notes.planner.items[b].event
        other.start, other.end = when.start, when.end
    real_start = notes.start
    monkeypatch.setattr(notes, "start", lambda title, at, devices, **kw: real_start(title, at, devices, FakeSession, **kw))
    monkeypatch.setattr(app, "_show_notes_window", lambda **kwargs: None)
    monkeypatch.setattr(app, "_refresh_tray", lambda: None)
    monkeypatch.setattr(app, "_log_event", lambda *args, **kwargs: None)
    monkeypatch.setattr(capture, "devices", lambda: DEVICES)
    monkeypatch.setattr(notes_calls, "schedule_people", lambda *args: None)
    asyncio.run(app._begin_meeting())
    state = client.get("/api/notes").json()
    assert state["choosePreparation"] and sum(p["nearby"] for p in state["plans"]) == 2
    if choose_event != "other":
        result = client.post(base + selected + "/start", json={"revision": notes.planner.items[selected].revision})
    else:
        assert client.post("/api/start", json={}).json() == {"ok": True, "choose": True} and not app.STATE.active
        result = client.post("/api/start", json={"unscheduled": True})
    assert result.json()["ok"] and app.STATE.active and not app.STATE.choose_preparation
    review = notes.current
    assert review.meeting_context["agenda"] == {"outlook": "First", "local": "Private call", "other": ""}[choose_event]
    if choose_event == "outlook":
        assert review.calendar_selected == a and set(notes.planner.items) == {b, NEXT_ID}
    else:
        if choose_event == "local":
            assert review.title == "Local call" and review.title_manual
        assert notes.planner.next.preparation.agenda == "Ad hoc" and notes.planner.next.passed
        assert not review.calendar_selected and set(notes.planner.items) == {a, b, NEXT_ID}
        monkeypatch.setattr(notes_people, "load_people", lambda *args: pytest.fail("Must not re-link"))
        notes.closed = True
        asyncio.run(notes_calls.watch_people(notes, review))


def test_calendar_permission_only_interactive_on_explicit_request(client, monkeypatch):
    requested = []

    def authorize(scopes, interactive):
        requested.append((scopes, interactive))
        return "sample" if interactive else None

    monkeypatch.setattr(graph_auth, "get_token_for_scopes", authorize)
    assert client.get(base + "calendar").json()["accessNeeded"]
    assert client.post(base + "calendar", json={}).json()["events"]
    assert requested == [(["Calendars.Read"], False), (["Calendars.Read"], True)]


def test_damaged_preparations_are_set_aside_and_planning_continues(client, notes, tmp_path):
    a, b = add(client)
    path = tmp_path / "prepared-meetings.json"
    records = json.loads(path.read_text(encoding="utf-8"))
    records[1]["event"]["start"] = "not a date"
    original = json.dumps(records)
    path.write_text(original, encoding="utf-8")
    notes.planner.path = None
    state = client.get("/api/notes").json()
    assert not state["plannerError"] and state["plannerDamaged"] and [p["id"] for p in state["plans"]] == [a]
    copy = next(tmp_path.glob("prepared-meetings.damaged-*.json"))
    assert copy.read_text(encoding="utf-8") == original
    assert notes.planner.needs_choice()
    assert client.post("/api/notes/planner/acknowledge", json={}).json()["ok"]
    assert not client.get("/api/notes").json()["plannerDamaged"]
    assert next(tmp_path.glob("prepared-meetings.set-aside-*.json")).read_text(encoding="utf-8") == original
    path.write_text("invalid", encoding="utf-8")
    notes.planner.path = None
    data = client.get(base + "calendar").json()
    assert client.post(base + "add", json={"session": data["session"], "ids": [data["events"][0]["id"]]}).json()["ok"]


def test_local_meeting_without_outlook_is_independent(client, notes, tmp_path, monkeypatch):
    def no_calendar(*a, **k):
        pytest.fail("A local preparation must not fetch Outlook")
    monkeypatch.setattr(graph_auth, "get_token_for_scopes", no_calendar)
    assert update(client, "next", agenda="Other call").json()["ok"]
    draft = client.get(base + "new").json()
    payload = {"revision": draft["revision"], "meeting": {"title": " Walkthrough "},
               "preparation": {"project": "Example"}}
    result = client.post(base + "new/save", json=payload).json()
    assert result["ok"]
    item = next(p for p in client.get("/api/notes").json()["plans"] if not p["next"])
    assert item["local"] and not item["nearby"] and not item["start"] and item["title"] == "Walkthrough"
    assert item["id"] == result["id"]
    key = item["id"]
    assert notes.planner.next.preparation.agenda == "Other call"
    assert meeting_notes.Notes(tmp_path / "restart").planner.load().items[key].event.title == "Walkthrough"
    payload.update(revision=result["revision"], meeting={"title":"New name", "start":"2027-01-03T11:00:00+01:00"})
    assert client.post(base + key + "/save", json=payload).json()["ok"]
    assert client.post(base + key + "/save", json=payload).status_code == 409
    local = notes.planner.items[key]
    assert local.event.start == "2027-01-03T10:00:00+00:00"
    result = notes.start("Recording", "2027-01-03T10:00:00", DEVICES, FakeSession, plan=local)
    assert result.title == "New name" and result.title_manual
    assert result.skip_calendar_match and not result.calendar_selected and not result.calendar_candidates
    assert result.meeting_context["project"] == "Example" and notes.planner.next.preparation.agenda == "Other call"
    assert set(notes.planner.items) == {NEXT_ID}


def test_local_plan_requires_valid_title_time_and_session(client, notes, tmp_path, monkeypatch):
    revision = client.get(base+"new").json()["revision"]
    request = {"revision": revision, "preparation": {}}
    for meeting in ({"title":"  "}, {"title":"x"*501}, {"title":"Demo","id":"fake"},
                    {"title":"Demo","start":"invalid"}, {"title":"Demo","start":"2027-01-03T10:00"}):
        assert client.post(base+"new/save", json={**request, "meeting":meeting}).status_code == 422
    request.update(meeting={"title":"Demo"}, preparation={"unknown":"value"})
    assert client.post(base+"new/save", json=request).status_code == 422
    request.update(preparation={})
    monkeypatch.setattr(graph_auth, "current_session_dir", lambda: tmp_path / "other-account")
    assert client.post(base+"new/save", json=request).status_code == 409
    assert not notes.planner.items


def test_outlook_preview_requires_opt_in_and_only_reads_matching_occurrence(client, notes, monkeypatch):
    a, b = add(client)
    assert update(client, a, agenda="Keep this").json()["ok"]
    target = notes.planner.items[a]
    seen = []
    def candidates(headers, begin, end, **kwargs):
        assert begin == end and not kwargs["diagnostics"] and not kwargs["online_only"]
        return [SimpleNamespace(ical_uid="same-series", start=p.event.start, end=p.event.end, graph_id=p.event.id + "/=?")
                for p in (notes.planner.items[b], target)]
    def read(url, **kwargs):
        assert url.endswith("/me/events/" + a + "%2F%3D%3F")
        assert not kwargs["allow_redirects"] and "body" in kwargs["params"]["$select"]
        seen.append(a)
        return SimpleNamespace(status_code=200, json=lambda: {
            "id": a + "/=?", "subject": "Project Atlas – Weekly call",
            "start": {"dateTime": target.event.start}, "end": {"dateTime": target.event.end},
            "body": {"contentType": "html", "content": (
                "<style>secret</style><p>Background: First review</p><p>Agenda</p><ul>"
                "<li>Release plan</li><li>API changes</li></ul><p>Key terms: Atlas, API</p>"
                "<p>Join the meeting now</p><p>Meeting ID: secret</p>")}})
    monkeypatch.setattr(attendance, "list_calendar_candidates", candidates)
    monkeypatch.setattr(attendance.requests, "get", read)
    payload = {"revision": target.revision}
    assert client.get(base + a).json()["ok"] and not seen
    assert client.post(base + a + "/suggest", json={"revision": "old"}).status_code == 409
    assert client.post(base + a + "/suggest", json={**payload, "url": "invalid"}).status_code == 409
    assert not seen
    original = notes.planner.path.read_bytes()
    result = client.post(base + a + "/suggest", json=payload).json()
    assert result == {"ok": True, "fields": {"agenda": "Release plan\nAPI changes", "project": "Atlas",
                                              "background": "First review", "vocabulary": "Atlas, API"}}
    assert seen == [a] and notes.planner.path.read_bytes() == original
    assert target.preparation.agenda == "Keep this"
    monkeypatch.setattr(attendance, "list_calendar_candidates", lambda *a, **k: [])
    assert client.post(base + a + "/suggest", json=payload).status_code == 502
    assert seen == [a]


@pytest.mark.parametrize("from_planner", [False, True])
def test_recorded_preview_uses_only_the_linked_invitation(client, notes, monkeypatch, from_planner):
    from engine.notes_people import calendar_key
    from engine.notes_planner import occurrence_key
    review = start(notes)
    review.ended = "2026-09-11T11:00:00"
    notes.current = None
    invite = SimpleNamespace(ical_uid="series", join_url="", start="2026-09-11T10:00:00",
                             end=review.ended, organizer="Host", subject="Review", graph_id="only-this")
    key = (occurrence_key if from_planner else calendar_key)(invite)
    review.calendar_selected = key
    review.calendar_candidates = [dict(id=key, start=invite.start, end=invite.end, title=invite.subject,
                                       organizer=invite.organizer, people=[])]
    review.meeting_context["background"] = "Keep this"
    endpoint = f"/api/notes/{review.id}/preparation"
    payload = {"calendarId": key}
    hits = []
    candidates = [invite]
    monkeypatch.setattr(attendance, "list_calendar_candidates", lambda *a, **k: candidates)

    def read(url, **kwargs):
        hits.append(url)
        assert url.endswith("/me/events/only-this")
        return SimpleNamespace(status_code=200, json=lambda: {
            "id": invite.graph_id, "subject": invite.subject, "start": {"dateTime": invite.start},
            "end": {"dateTime": invite.end}, "body": {"content": "Background: Updated"}})

    monkeypatch.setattr(attendance.requests, "get", read)
    preview = endpoint + "/suggest"
    assert client.post(preview, json={"calendarId": "other"}).status_code == 409
    assert client.post(preview, json={**payload, "url": "other"}).status_code == 409
    candidates.append(invite)
    assert client.post(preview, json=payload).status_code == 502
    candidates.pop()
    assert not hits
    result = client.post(preview, json=payload).json()
    assert result["fields"]["background"] == "Updated" and len(hits) == 1
    assert review.meeting_context["background"] == "Keep this"

    def relink(*args, **kwargs):
        review.calendar_selected = "different"
        return read(*args, **kwargs)

    monkeypatch.setattr(attendance.requests, "get", relink)
    stale = client.post(preview, json=payload)
    assert stale.status_code == 409 and "Updated" not in stale.text
    assert client.post(endpoint, json={**payload, "previous": {"background": "Keep this"},
                                        "values": {"background": "Updated"}}).status_code == 409
    assert review.meeting_context["background"] == "Keep this"


def test_preview_rejects_local_or_changed_plan(client, notes, monkeypatch):
    from engine import outlook_preparation
    a, _ = add(client)
    target = notes.planner.items[a]
    payload = {"revision": target.revision}
    draft = client.get(base + "new").json()
    created = client.post(base + "new/save", json={"revision": draft["revision"], "meeting": {"title": "Call"},
                                                   "preparation": {}}).json()
    assert client.post(base + created["id"] + "/suggest", json={"revision": created["revision"]}).status_code == 409
    monkeypatch.setattr(graph_auth, "get_token_for_scopes", lambda *a, **k: None)
    assert client.post(base + a + "/suggest", json=payload).status_code == 403
    def changed(event):
        notes.planner.remove(a)
        return {"background": "obsolete"}
    monkeypatch.setattr(outlook_preparation, "suggestions", changed)
    result = client.post(base + a + "/suggest", json=payload)
    assert result.status_code == 409 and "obsolete" not in result.text


def test_invitation_suggestions_german_and_sparse_text():
    from engine.outlook_preparation import extract
    assert extract("Abstimmung", "Kunde: Beispiel GmbH\nZiel: Testlauf planen\nTagesordnung:\n"
                    "1. Zeitplan\n2. Freigabe\nFachbegriffe: ERP; SAP\nViele Grüße\nBeispiel") == {
        "project": "Beispiel GmbH", "agenda": "Zeitplan\nFreigabe", "background": "Testlauf planen",
        "vocabulary": "ERP, SAP"}
    assert extract("Weekly sync", "Microsoft Teams Meeting\nJoin now\nMeeting ID: 123") == {}
    assert extract("Weekly review", "Review API usage\n- Budget\n- Rollout\nhttps://example.test\n"
                   "alex@example.test\nBest regards,\nExample") == {
        "background": "Review API usage", "agenda": "Budget\nRollout", "vocabulary": "API"}
