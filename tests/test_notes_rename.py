import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
import app
from engine.meeting_notes import Notes
from engine.notes_people import meeting_title
from test_meeting_notes import notes, start, finish


def test_rename_survives_restart_without_changing_identity_or_retention(notes):
    review = start(notes)
    finish(notes, review)
    original_path, original_id = review.document_path, review.id
    result = notes.rename(review.id, {"title": "  Project Atlas  ", "expectedTitle": review.title})
    assert result["saved"] and result["title"] == "Project Atlas"
    notes.set_meeting_title(review, "Late calendar title")
    assert meeting_title(review) == "Project Atlas"
    assert review.document_path == original_path and review.id == original_id
    assert "Project Atlas" in Path(original_path).read_text(encoding="utf-8")
    stored = json.loads(Path(review.saved_path).read_text(encoding="utf-8"))
    assert "retainedTranscript" not in stored and "evidence" not in stored
    restored = Notes(notes.folder)
    restored.load_history()
    try:
        assert restored.reviews[original_id].title_manual
        assert meeting_title(restored.reviews[original_id]) == "Project Atlas"
    finally:
        restored.shutdown()


@pytest.mark.parametrize("title", ["", "  ", "a\nb", "x" * 201, None, 42])
def test_rejects_invalid_titles(notes, title):
    review = start(notes)
    with pytest.raises(ValueError):
        notes.rename(review.id, {"title": title, "expectedTitle": review.title})
    assert review.title == "Test-Meeting"


def test_stale_title_cannot_overwrite_and_failed_save_is_visible(notes, monkeypatch):
    review = start(notes)
    with pytest.raises(ValueError):
        notes.rename(review.id, {"title": "New", "expectedTitle": "Old"})
    monkeypatch.setattr(notes, "persist", lambda r: None)
    assert notes.rename(review.id, {"title": "New", "expectedTitle": review.title})["saved"] is False


def test_rename_api_rejects_foreign_origin_and_malformed_payload(notes):
    review = start(notes)
    with TestClient(app.api) as client:
        url = f"/api/notes/{review.id}/rename"
        assert client.post(url, json={}, headers={"Origin": "https://evil.example"}).status_code == 403
        assert client.post(url, content='{}', headers={"Content-Type": "text/plain"}).status_code == 415
        assert client.post(url, json=[]).json()["ok"] is False
        assert client.post(url, json={"title": "Renamed", "expectedTitle": review.title}).json()["saved"]
