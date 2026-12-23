"""Synthetic meetings for storage and start-up tests. No devices or services."""
import copy
import datetime as dt
import threading
import uuid
from pathlib import Path

import pytest

import app
from engine import graph_auth, meeting_notes as mn
from engine.speech.core import Transcript

SECRET = "SYNTHETIC-SPOKEN-TEXT"
DRAFT = {"keyPoints": "One. Two.", "summary": "Synthetic summary", "decisions": "",
         "openQuestions": "", "tasks": [], "people": []}
DEVICES = [{"name": "mic", "isLoopbackDevice": False, "isSystemDefault": True},
           {"name": "speaker", "isLoopbackDevice": True, "isSystemDefault": True}]


class Session:
    def __init__(self, *_):
        self.id = str(uuid.uuid4())
        self.transcript = Transcript(self.id, "local")
        self.finished = threading.Event()
        self.finished.set()
        self.error = ""

    def start(self, *_):
        pass

    def stop(self):
        pass

    def snapshot(self):
        return {}


@pytest.fixture
def make(tmp_path, monkeypatch):
    """Open the same storage again to simulate a restart."""
    monkeypatch.setattr(graph_auth, "current_session_dir", lambda: tmp_path / "session")

    def create():
        notes = mn.Notes(tmp_path / "notes")
        notes.options.update(region="westeurope", speechKey="k", chatKey="k", model="m", language="de-DE",
                             endpoint="https://synthetic.openai.azure.com")
        notes.enabled = True
        monkeypatch.setattr(app, "NOTES", notes)
        return notes
    return create


def finished(notes, title="Synthetic", **kwargs):
    review = notes.start(title, dt.datetime.now().isoformat(), DEVICES, Session, **kwargs)
    review.session.transcript.add("mic", None, SECRET, 1.0, True)
    review.draft = copy.deepcopy(DRAFT)
    review.ended, review.phase = dt.datetime.now().isoformat(), "complete"
    review.clear_raw()
    notes.current = None
    assert notes.persist(review) and not review.document_error
    return review


def edit(notes, review, text):
    return notes.patch(review.id, {"operationId": str(uuid.uuid4()), "text": {
        "keyPoints": text, "summary": "x", "decisions": "", "openQuestions": ""}})


def stored(notes, review):
    return (notes.state_folder / f"Meeting-Notizen-{review.id}.json").read_text(encoding="utf-8")


def markdown(review):
    return Path(review.document_path).read_text(encoding="utf-8")


def client():
    from fastapi.testclient import TestClient
    return TestClient(app.api)
