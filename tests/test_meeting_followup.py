import copy
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
import app
from tests.test_meeting_notes import DRAFT, notes, start


def test_followup_persists_without_audio_or_privacy_changes(notes):
    review = start(notes)
    notes.current = None
    review.ended = "2026-09-11T11:00:00"
    review.draft = copy.deepcopy(DRAFT)
    task = review.draft["tasks"][0]["id"]
    notes.persist(review)
    client = TestClient(app.api)
    base = f"/api/notes/{review.id}"
    prep = {"previous": {"project": ""}, "values": {"project": "Project Atlas"}}
    assert client.post(base + "/preparation", json=prep).json()["ok"]
    assert client.post(base + "/preparation", json={**prep, "values": {"project": "stale"}}).status_code == 409
    assert client.post(base + "/preparation", json={"previous": {"retainTranscript":False}, "values": {"retainTranscript":True}}).status_code == 422
    assert client.post(base + "/task-status", json={"id":task,"completed":True}).json()["ok"]
    assert task in review.public()["completedTaskIds"] and not review.meeting_context.get("retainTranscript")
    assert review.draft["tasks"][0]["included"]
    doc = Path(review.document_path)
    assert client.post(base + "/delete", json={"expectedTitle":"wrong","expectedRevision":review.revision}).status_code == 409
    notes.load_history()
    restored = notes.reviews[review.id]
    assert restored.completed_tasks == {task} and restored.meeting_context["project"] == "Project Atlas"
    assert client.post(base + "/delete", json={"expectedTitle":restored.title,"expectedRevision":restored.revision}).json()["ok"]
    notes.load_history()
    assert review.id not in notes.reviews and not doc.exists()


def test_delete_protects_active_meeting_and_externally_edited_protocol(notes):
    review = start(notes)
    with pytest.raises(ValueError):
        notes.delete_local(review.id)
    notes.current = None
    review.ended = "2026-09-11T11:00:00"
    review.draft = copy.deepcopy(DRAFT)
    notes.persist(review)
    file = Path(review.document_path)
    file.write_text("Edited independently", encoding="utf-8")
    with pytest.raises(ValueError):
        notes.delete_local(review.id)
    assert file.read_text(encoding="utf-8") == "Edited independently"
    assert Path(review.saved_path).exists()


def test_delete_removes_owned_superseded_document_after_restart(notes):
    review = start(notes)
    review.ended = "2026-09-11T11:00:00"
    notes.current = None
    review.draft = copy.deepcopy(DRAFT)
    notes.persist(review)
    first = Path(review.document_path)
    notes.set_meeting_title(review, "Synthetic planning session")
    archived = notes.state_folder / "superseded" / first.name
    assert archived.is_file()
    unrelated = archived.parent / "unrelated.md"
    unrelated.write_text("Another meeting", encoding="utf-8")
    notes.load_history()
    notes.delete_local(review.id)
    assert not archived.exists() and unrelated.is_file()
