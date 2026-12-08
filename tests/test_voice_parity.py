import asyncio
import copy
import json
from types import SimpleNamespace as NS

import pytest
from fastapi.testclient import TestClient
import app
from engine import export_ledger, jira_auth, meeting_notes as mn
from engine.notes_insights import segments
from engine.notes_corrections import validate_corrections
from engine.notes_onenote import page_html
from engine.speech.session import language_candidates
from test_meeting_notes import notes, start, finish, DRAFT


def test_optional_transcript_survives_reload_and_can_be_deleted(notes):
    notes.next_context.update(retainTranscript=True, outputLanguage="en")
    review = start(notes)
    assert review.language == "en"
    finish(notes, review)
    assert not review.session.transcript.characters
    assert segments(review)[0]["text"] == "VERTRAULICHES GESPRÄCH"
    reloaded = mn.Notes(notes.folder)
    try:
        assert segments(reloaded.reviews[review.id]) == segments(review)
    finally:
        reloaded.shutdown()
    client = TestClient(app.api)
    assert client.post(f"/api/notes/insights/{review.id}/forget-transcript", json={}).json()["ok"]
    assert segments(review) == []
    assert json.loads(open(review.saved_path, encoding="utf-8").read())["retainedTranscript"] == []


def test_raw_transcript_never_reaches_onenote_without_separate_choice(notes):
    notes.next_context["retainTranscript"] = True
    review = start(notes)
    finish(notes, review)
    assert "VERTRAULICHES" not in page_html(review, "Synthetic")
    review.meeting_context["includeTranscriptInOneNote"] = True
    assert "VERTRAULICHES" in page_html(review, "Synthetic")
    review.meeting_context["retainTranscript"] = False
    assert "VERTRAULICHES" not in page_html(review, "Synthetic")


def test_corrections_are_dictionary_anchored_and_leave_source_unchanged():
    source = [{"id": "S1", "text": "Discussed decideslo", "seconds": 1., "speaker": "Guest-1"}]
    before = copy.deepcopy(source)
    candidates = [{"segmentId": "S1", "from": "decideslo", "to": "decídalo"},
                  {"segmentId": "S1", "from": "Discussed", "to": "Invented"},
                  {"segmentId": "S2", "from": "decideslo", "to": "decídalo"}]
    assert validate_corrections(json.dumps({"corrections": candidates}), source, ["decídalo"]) == candidates[:1]
    from engine.notes_corrections import preview
    assert preview(source, candidates[:1]) == "[1.0s Guest-1] Discussed decídalo"
    assert source == before


@pytest.mark.parametrize("value", ["", "de-DE,de-AT", "de-DE,", "de-DE<script>", ",".join(["en-US"] * 11)])
def test_language_candidates_reject_invalid_or_duplicate_base_languages(value):
    with pytest.raises(ValueError):
        language_candidates(value)


def test_language_candidates():
    assert language_candidates("de-DE, en-US") == ["de-DE", "en-US"]


def test_jira_notes_drafting_uses_notes_provider(notes, monkeypatch):
    review = start(notes)
    finish(notes, review)
    from engine import notes_transform
    seen = []
    def chat(options, messages):
        seen.append((options, messages))
        return '{"topics":[{"title":"Synthetic task"}]}', None
    monkeypatch.setattr(notes_transform, "chat", chat)
    response = TestClient(app.api).post("/api/jira/topics", json={"transcriptId": "notes:" + review.id}).json()
    assert response["topics"] == [{"title": "Synthetic task"}]
    assert seen[0][0]["model"] == "test-model"
    assert "Budget vereinbart" in seen[0][1][1]["content"]


def test_missing_source_does_not_fall_back_to_another_meeting(notes):
    review = start(notes)
    finish(notes, review)
    assert app._select_integration_record("notes:missing") is None
    assert app._select_integration_record("notes:" + review.id)["sourceKind"] == "notes"


def test_exports_are_durable_and_concurrent_retries_do_not_repeat(monkeypatch, tmp_path):
    monkeypatch.setattr(export_ledger.paths, "data_dir", lambda: tmp_path)
    calls = []
    @export_ledger.once("jira")
    async def create(payload):
        calls.append(payload)
        await asyncio.sleep(.01)
        return {"ok": True, "key": "TEST-1"}
    payload = {"transcriptId": "notes:synthetic", "title": "Synthetic"}
    async def concurrent():
        return await asyncio.gather(create(payload), create(payload))
    responses = asyncio.run(concurrent())
    assert len(calls) == 1
    assert any(r.get("uncertain") for r in responses)
    assert asyncio.run(create(payload)) == {"ok": True, "key": "TEST-1"}
    assert len(calls) == 1


def test_known_preflight_failure_can_be_corrected_but_timeout_cannot_repeat(monkeypatch, tmp_path):
    monkeypatch.setattr(export_ledger.paths, "data_dir", lambda: tmp_path)
    calls = []
    @export_ledger.once("jira")
    async def create(payload):
        calls.append(payload)
        if len(calls) == 1:
            return {"ok": False, "notAttempted": True, "error": "Disabled"}
        raise TimeoutError()
    payload = {"transcriptId": "synthetic"}
    assert not asyncio.run(create(payload))["ok"]
    assert asyncio.run(create(payload))["uncertain"]
    assert asyncio.run(create(payload))["uncertain"]
    assert len(calls) == 2


def test_jira_cache_is_encrypted_and_bound_to_configuration(monkeypatch, tmp_path):
    monkeypatch.setattr(jira_auth, "_CACHE", tmp_path / "jira.dpapi")
    monkeypatch.setattr(app.config, "JIRA_SITE", "synthetic.atlassian.net")
    jira_auth._save({"access_token": "SYNTHETIC_SECRET"})
    assert b"SYNTHETIC_SECRET" not in jira_auth._CACHE.read_bytes()
    assert jira_auth._load()["access_token"] == "SYNTHETIC_SECRET"
    monkeypatch.setattr(app.config, "JIRA_SITE", "different.atlassian.net")
    assert jira_auth._load() == {}


def test_jira_callback_rejects_bad_state_and_escapes_errors(monkeypatch):
    monkeypatch.setattr(app.config, "JIRA_AUTH_MODE", "local")
    monkeypatch.setattr(jira_auth, "exchange_code", lambda *_: pytest.fail("must not exchange"))
    client = TestClient(app.api)
    assert "Invalid or expired" in client.get("/jira/callback", params={"state": "wrong", "code": "test"}).text
    assert "<script>" not in client.get("/jira/callback", params={"error": "<script>alert(1)</script>"}).text


def test_managed_jira_broker_does_not_depend_on_ai_gateway(monkeypatch):
    from engine import graph_auth
    from deployment_profile import validate_profile
    from test_deployment_profile import direct
    scope = "api://12345678-1234-1234-1234-123456789abc/access"
    profile = validate_profile(direct(JIRA_AUTH_MODE="central", JIRA_BROKER_ENDPOINT="https://broker.example", JIRA_BROKER_SCOPE=scope))
    assert profile.settings["JIRA_BROKER_SCOPE"] == scope
    monkeypatch.setattr(app.config, "AI_MODE", "entra")
    monkeypatch.setattr(app.config, "JIRA_BROKER_SCOPE", scope)
    seen = []
    monkeypatch.setattr(graph_auth, "get_token_for_scopes", lambda scopes, **kwargs: seen.append(scopes) or "synthetic-token")
    assert jira_auth._central_headers()["Authorization"] == "Bearer synthetic-token"
    assert seen == [[scope]]


def test_crm_rejects_changed_source_before_any_write(notes, monkeypatch, tmp_path):
    from engine import crm
    monkeypatch.setattr(export_ledger.paths, "data_dir", lambda: tmp_path)
    monkeypatch.setattr(app.config, "CRM_ENABLED", True)
    monkeypatch.setattr(crm, "create_phone_call", lambda *_: pytest.fail("must not create"))
    review = start(notes)
    finish(notes, review)
    response = TestClient(app.api).post("/api/crm/create", json={"transcriptId": "notes:" + review.id,
        "targetId": "synthetic", "targetType": "account", "subject": "Synthetic", "sourceHash": "stale"}).json()
    assert not response["ok"] and "Source changed" in response["error"]


def test_jira_drafts_cannot_add_unconfirmed_tickets():
    from engine.summarize import jira_ticket_drafts
    result = jira_ticket_drafts("Synthetic transcript", ["Confirmed"], chat=lambda *_: (
        json.dumps({"tickets": [{"title": "Confirmed", "description": "One"}, {"title": "Extra", "description": "Two"}]}), None))
    assert result.error and not result.tickets


def test_jira_submission_only_creates_once(notes, monkeypatch, tmp_path):
    from engine import jira
    monkeypatch.setattr(jira, "available", lambda: (True, None))
    monkeypatch.setattr(export_ledger.paths, "data_dir", lambda: tmp_path)
    monkeypatch.setattr(app.config, "JIRA_ENABLED", True)
    monkeypatch.setattr(app, "_save_settings", lambda: None)
    monkeypatch.setattr(app.STATE, "jira_choices", {})
    review = start(notes)
    finish(notes, review)
    created = []
    def create(*args):
        created.append(args)
        return {"key": "TEST-1", "url": "https://synthetic.atlassian.net/browse/TEST-1", "orgSet": True}, None
    monkeypatch.setattr(jira, "create_issue", create)
    payload = {"transcriptId": "notes:" + review.id, "projectKey": "TEST", "title": "Reviewed", "description": "Reviewed details"}
    client = TestClient(app.api)
    assert client.post("/api/jira/create", json=payload).json()["ok"]
    assert client.post("/api/jira/create", json=payload).json()["key"] == "TEST-1"
    assert len(created) == 1


def test_speech_reconnect_preserves_text_with_new_speaker_identity(notes, monkeypatch):
    from test_audio_device_recovery import Machine, speech_sdk, wait, HEADSET_MIC, HEADSET_OUT, LAPTOP_MIC, LAPTOP_OUT
    from engine.speech.mixed import MixedSession
    machine, recognizers = Machine(), []
    factory = lambda name: MixedSession(name, speech_sdk(recognizers), machine.factory, lambda: list(machine.devices), machine.names)
    review = notes.start("Synthetic", "2026-12-08T10:00:00", [HEADSET_MIC, HEADSET_OUT, LAPTOP_MIC, LAPTOP_OUT], factory)
    try:
        wait(lambda: review.session.phase == "Läuft")
        recognizers[0].say("Before disconnection", 0)
        recognizers[0].canceled.emit(NS(cancellation_details=NS(reason="error", error_code="ConnectionFailure")))
        wait(lambda: len(recognizers) == 2 and review.session.phase == "Läuft", seconds=10)
        recognizers[1].say("After reconnection", 0)
        values = segments(review)
        assert [s["text"] for s in values] == ["Before disconnection", "After reconnection"]
        assert values[0]["speaker"] != values[1]["speaker"]
        assert values[1]["seconds"] > values[0]["seconds"]
        assert review.session.notice
    finally:
        review.session.stop()
        assert review.session.finished.wait(10)


@pytest.fixture(autouse=True)
def permitted_retention(monkeypatch):
    from engine import notes_privacy
    monkeypatch.setattr(notes_privacy, "policy", lambda: {"retentionAllowed": True, "retentionDays": 7})
