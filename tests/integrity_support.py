"""Synthetic meetings for storage and start-up tests. No devices or services."""
import threading
import uuid

import pytest

import app
from engine import meeting_notes as mn
from engine.speech.core import Transcript

DRAFT = {"summary": "Synthetic summary", "decisions": "",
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
    def create():
        notes = mn.Notes(tmp_path / "notes")
        notes.options.update(region="westeurope", speechKey="k", chatKey="k", model="m", language="de-DE",
                             endpoint="https://synthetic.openai.azure.com")
        notes.enabled = True
        monkeypatch.setattr(app, "NOTES", notes)
        return notes
    return create
