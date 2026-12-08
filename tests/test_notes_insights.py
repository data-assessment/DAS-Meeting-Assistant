import asyncio
import copy
import json
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
import app
from engine import meeting_notes as mn
from engine.notes_insights import MeetingContext, diagnostics, segments, verify_evidence
from engine.notes_insights import bind_evidence
from test_meeting_notes import notes, start, finish, DRAFT


def test_context_bounds_and_strict_consent():
    for value in ({"retainEvidence": "true"}, {"background": "x" * 4001}, {"template": "execute"}, {"unknown": 1}):
        with pytest.raises(ValueError):
            MeetingContext.model_validate(value)


def test_transcript_is_opt_in_and_discarded_after_finish(notes):
    review = start(notes)
    client = TestClient(app.api)
    url = f"/api/notes/insights/{review.id}"
    assert client.get(url).json()["segments"] == []
    result = client.get(url + "?transcript=true")
    assert result.headers["cache-control"] == "no-store"
    assert result.json()["segments"][0]["source"] == "mixed"
    assert "VERTRAULICHES" in result.json()["segments"][0]["text"]
    finish(notes, review)
    assert client.get(url + "?transcript=true").json()["segments"] == []
    assert client.get(url).json()["diagnostics"]["segmentCount"] == 1
    assert "VERTRAULICHES" not in open(review.saved_path, encoding="utf-8").read()


def test_only_verbatim_bounded_quotes_for_real_targets(notes):
    review = start(notes)
    good = {"target": DRAFT["tasks"][0]["title"], "segmentId": "S1", "quote": "VERTRAULICHES"}
    candidates = [good, good, good | {"segmentId": "S2"}, good | {"quote": "invented"},
                  good | {"target": "made up task"}, {"target": []}, "bad"]
    assert len(verify_evidence(candidates, segments(review), DRAFT)) == 1


@pytest.mark.parametrize("retain", [False, True])
def test_evidence_retention_is_explicit_and_survives_reload_only_when_enabled(notes, monkeypatch, retain):
    review = start(notes)
    review.meeting_context["retainEvidence"] = retain
    def generate(text, provider, language):
        provider["_evidence_sink"].append({"target": "decisions", "segmentId": "S1", "quote": "VERTRAULICHES"})
        return copy.deepcopy(DRAFT)
    monkeypatch.setattr(mn, "generate_draft", generate)
    finish(notes, review)
    payload = json.loads(open(review.saved_path, encoding="utf-8").read())
    assert bool(payload["evidence"]) == retain
    assert bool(review.evidence) == retain
    reloaded = mn.Notes(notes.folder)
    try:
        assert bool(reloaded.reviews[review.id].evidence) == retain
        assert diagnostics(reloaded.reviews[review.id])["segmentCount"] == 1
    finally:
        reloaded.shutdown()
    if retain:
        client = TestClient(app.api)
        assert client.post(f"/api/notes/insights/{review.id}/forget-evidence", json={}).json()["ok"]
        assert review.evidence == []
        assert json.loads(open(review.saved_path, encoding="utf-8").read())["evidence"] == []


def test_context_is_consumed_once_and_routes_enforce_boundary(notes):
    client = TestClient(app.api)
    context = MeetingContext(project="Synthetic pilot", template="project").model_dump()
    url = "/api/notes/insights/next"
    assert client.post(url, json=context, headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.post(url, content=json.dumps(context), headers={"Content-Type": "text/plain"}).status_code == 415
    assert client.post(url, json=context).json()["ok"]
    review = start(notes)
    assert review.meeting_context == context
    assert notes.next_context == MeetingContext().model_dump()
    review.busy = True
    assert client.post(f"/api/notes/insights/{review.id}", json=context).status_code == 409


def test_diagnostics_distinguish_silence_from_missing_frames(notes):
    review = start(notes)
    review.session.capture = SimpleNamespace(current={"mic": {"name": "Synthetic mic"}}, metrics={
        "mic": {"dbfs": -100., "last_frame": time.monotonic()},
        "loopback": {"dbfs": -10., "last_frame": time.monotonic() - 10}})
    value = diagnostics(review)
    assert value["devices"][0]["receiving"] is True
    assert value["devices"][0]["dbfs"] == -100
    assert value["devices"][1]["receiving"] is False
    assert value["recognitionLanguage"] == "de-DE"


def test_context_and_segment_ids_reach_generation_without_becoming_evidence(notes, monkeypatch):
    review = start(notes)
    review.meeting_context["background"] = "CONTEXT-ONLY"
    def generate(text, provider, language):
        assert "[S1 " in text and "CONTEXT-ONLY" in text
        provider["_evidence_sink"].append({"target": "decisions", "segmentId": "S1", "quote": "CONTEXT-ONLY"})
        return copy.deepcopy(DRAFT)
    monkeypatch.setattr(mn, "generate_draft", generate)
    asyncio.run(notes.live_preview(review))
    assert review.evidence == []


def test_failed_context_save_restores_previous_consent(notes, monkeypatch):
    review = start(notes)
    old = review.meeting_context.copy()
    monkeypatch.setattr(notes, "persist", lambda review: None)
    client = TestClient(app.api)
    assert client.post(f"/api/notes/insights/{review.id}", json=old | {"retainEvidence": True}).status_code == 500
    assert review.meeting_context == old


def test_evidence_links_to_reconciled_task_id_but_never_an_ambiguous_title(notes):
    review = start(notes)
    review.draft = copy.deepcopy(DRAFT)
    identity = review.draft["tasks"][0]["id"]
    review.task_titles[identity] = ["Original", "Renamed"]
    review.evidence = [{"target": "Renamed"}, {"target": "decisions"}]
    bind_evidence(review)
    assert review.evidence[0]["taskId"] == identity
    assert review.evidence[1]["taskId"] == ""
    review.draft["tasks"].append(review.draft["tasks"][0] | {"id": "another"})
    review.task_titles["another"] = ["Renamed"]
    bind_evidence(review)
    assert review.evidence[0]["taskId"] == ""


@pytest.fixture(autouse=True)
def permitted_retention(monkeypatch):
    from engine import notes_privacy
    monkeypatch.setattr(notes_privacy, "policy", lambda: {"retentionAllowed": True, "retentionDays": 7})
