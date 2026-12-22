from pathlib import Path

from fastapi.testclient import TestClient
import pytest

import app
from engine import notes_window
from engine.meeting_notes import Notes
from test_meeting_notes import notes, start, finish


def create(notes):
    meeting = start(notes)
    finish(notes, meeting)
    return meeting


def test_future_only_then_move_preserves_history(notes, tmp_path):
    old = create(notes)
    first = Path(old.document_path)
    other = tmp_path / "Team #2"
    other.mkdir()
    notes.protocols.change(other, False)
    recent = create(notes)
    assert Path(recent.document_path).parent == other
    assert list(other.iterdir()) == [Path(recent.document_path)]
    assert Path(recent.saved_path).parent == notes.state_folder
    restored = Notes(notes.folder)
    assert restored.protocols.current == other
    assert Path(restored.reviews[old.id].document_path) == first
    assert Path(restored.reviews[recent.id].document_path).parent == other
    assert first.is_file()
    assert not restored.reviews[recent.id].store_error
    untracked = notes.folder / "other.md"
    untracked.write_text("not tracked")
    target = tmp_path / "final"
    target.mkdir()
    # Do not limit a move to the open history list.
    restored.reviews.clear()
    entries, kept = restored.protocols.change(target, True)
    assert len(entries) == 2 and not kept
    assert not first.exists() and not Path(recent.document_path).exists()
    assert untracked.read_text() == "not tracked"
    assert len(list(target.iterdir())) == 2
    assert all(f.suffix == ".md" for f in target.iterdir())
    again = Notes(notes.folder)
    assert len(again.reviews) == 2
    for item in again.reviews.values():
        assert Path(item.document_path).parent == target and not item.store_error
    again.delete_local(old.id)
    assert len(list(target.iterdir())) == 1
    assert not first.exists()


def test_folder_picker_only_changes_draft_until_confirmed(notes, tmp_path, monkeypatch):
    item = create(notes)
    before = Path(item.document_path)
    target = tmp_path / "New"
    target.mkdir()
    state = app.AppState()
    state.notes_window, state.notes_visible = object(), True
    monkeypatch.setattr(app, "STATE", state)
    selections = iter([None, str(target), str(target), str(target)])
    monkeypatch.setattr(notes_window, "choose_folder", lambda *args: next(selections))
    client = TestClient(app.api)
    pick, apply = "/api/notes/choose-folder", "/api/notes/protocol-folder"
    update = {"path": str(target), "move": True}
    assert client.post(apply, json=update).status_code == 422
    assert client.post(pick, json={"key": "other"}).status_code == 422
    assert client.post(pick, json={"key": "AUDIO_DIR"}).json()["path"] is None
    for key in ["TRANSCRIPT_DIR", "AUDIO_DIR", "PROTOCOL_DIR"]:
        assert client.post(pick, json={"key": key}).json()["path"] == str(target)
    assert before.exists() and notes.protocols.current == notes.folder
    state.active = True
    assert client.post(apply, json=update).status_code == 409
    state.active = False
    assert client.post(apply, json=update).json()["moved"] == 1
    assert client.post(apply, json=update).status_code == 422
    assert Path(item.document_path).is_file() and not before.exists()
    assert client.get("/api/notes").json()["storagePath"] == str(target)
    assert notes.rename(item.id, {"title": "New", "expectedTitle": item.title})["saved"]
    assert Path(item.document_path).parent == target
    assert not before.exists()


@pytest.mark.parametrize("problem", ["collision", "edited", "missing", "commit", "private"])
def test_failed_migration_keeps_originals(notes, tmp_path, monkeypatch, problem):
    first, second = create(notes), create(notes)
    a, b = Path(first.document_path), Path(second.document_path)
    target = tmp_path / "Team"
    target.mkdir()
    if problem == "collision":
        (target / b.name).write_text("mine")
    if problem == "edited":
        b.write_text("my edits")
    if problem == "missing":
        b.unlink()
    if problem == "commit":
        def fail(*args):
            raise OSError("disk full")
        monkeypatch.setattr(notes.protocols, "commit", fail)
    if problem == "private":
        target = notes.state_folder
    with pytest.raises((ValueError, OSError)):
        notes.protocols.change(target, True)
    assert a.is_file() and not (target / a.name).exists()
    assert notes.protocols.current == notes.folder
    if problem == "collision":
        assert (target / b.name).read_text() == "mine" and b.is_file()
    elif problem == "edited":
        assert b.read_text() == "my edits"
    else:
        assert not (target / b.name).exists()


def test_modified_file_preserved_if_original_cannot_be_removed(notes, tmp_path, monkeypatch):
    meeting = create(notes)
    source = Path(meeting.document_path)
    target = tmp_path / "Team"
    target.mkdir()
    unlink = Path.unlink
    def locked(path, *args, **kwargs):
        if path == source:
            raise OSError("locked")
        return unlink(path, *args, **kwargs)
    monkeypatch.setattr(Path, "unlink", locked)
    _, kept = notes.protocols.change(target, True)
    assert kept == 1 and source.read_bytes() == (target / source.name).read_bytes()
    assert Path(Notes(notes.folder).reviews[meeting.id].document_path).parent == target
