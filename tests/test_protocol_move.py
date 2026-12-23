"""Meetings of earlier releases move into the current folder; nothing is lost, overwritten or hidden."""
import json
import os
from pathlib import Path

import pytest

import app
from engine import protocol_move
from engine.meeting_notes import KNOWN_SCHEMAS, Notes
from integrity_support import edit, finished, make  # noqa: F401

SCHEMAS = KNOWN_SCHEMAS


@pytest.fixture
def earlier(make):
    """Two saved meetings in the folder of an earlier release."""
    notes = make()
    reviews = [finished(notes, title=title) for title in ("First", "Second")]
    folder = notes.folder.parent / "Meeting-Notizen"
    notes.folder.rename(folder)
    return folder, reviews


def content(folder):
    return {path.relative_to(folder).as_posix(): path.read_bytes() for path in folder.rglob("*") if path.is_file()}


def open_notes(earlier, **options):
    return protocol_move.open_folder(earlier.parent, SCHEMAS, **options)


def check_usable(folder, reviews):
    notes = Notes(folder)
    assert set(notes.reviews) == {review.id for review in reviews} and not notes.error
    for review in reviews:
        restored = notes.reviews[review.id]
        assert Path(restored.document_path).parent == folder and not restored.public()["documentNotice"]
        edit(notes, restored, "Edited after the move.")
        assert "Edited after the move." in Path(restored.document_path).read_text(encoding="utf-8")
    assert len(list(folder.glob("*.md"))) == len(reviews)


def test_new_installation_uses_the_plain_name(tmp_path):
    assert protocol_move.open_folder(tmp_path, SCHEMAS) == tmp_path / "protocols"
    (tmp_path / "Meeting-Notizen" / ".app-state").mkdir(parents=True)
    assert protocol_move.open_folder(tmp_path, SCHEMAS) == tmp_path / "protocols"


def test_everything_moves_once_and_stays_usable(earlier):
    folder, reviews = earlier
    before = content(folder)
    target = open_notes(folder)
    assert target.name == "protocols" and content(target) == before and not folder.exists()
    assert open_notes(folder) == target
    check_usable(target, reviews)


def test_saved_locations_follow(earlier, tmp_path):
    folder, reviews = earlier
    elsewhere = tmp_path / "elsewhere"
    index = folder / ".app-state" / "protocol-folders.json"
    index.write_text(json.dumps({"current": str(folder), "locations": {
        reviews[0].id: str(folder), reviews[1].id: str(elsewhere)}}), encoding="utf-8")
    notes = Notes(open_notes(folder))
    assert notes.protocols.current == notes.folder
    assert notes.protocols.directory(reviews[0].id) == notes.folder
    assert notes.protocols.directory(reviews[1].id) == elsewhere


@pytest.mark.parametrize("done", range(1, 5))
def test_interrupted_merge_continues(earlier, monkeypatch, done):
    folder, reviews = earlier
    before = content(folder)
    (folder.parent / "protocols").mkdir()
    rename, calls = Path.rename, []

    def interrupted(source, target):
        calls.append(source)
        if len(calls) > done:
            raise PermissionError("in use")
        return rename(source, target)
    with monkeypatch.context() as patch:
        patch.setattr(Path, "rename", interrupted)
        open_notes(folder)
    target = open_notes(folder)
    assert content(target) == before and not folder.exists()
    check_usable(target, reviews)


def test_conflicts_are_never_overwritten(earlier):
    folder, reviews = earlier
    target = folder.parent / "protocols"
    target.mkdir()
    name = Path(reviews[0].document_path).name
    (target / name).write_text("another file", encoding="utf-8")
    original = (folder / name).read_bytes()
    assert open_notes(folder) == target
    assert (target / name).read_text(encoding="utf-8") == "another file" and (folder / name).read_bytes() == original
    assert set(Notes(target).reviews) == {review.id for review in reviews}


def test_folder_in_use_stays_and_moves_later(earlier, monkeypatch):
    folder, reviews = earlier
    before = content(folder)
    assert open_notes(folder, running=lambda: True) == folder
    with monkeypatch.context() as patch:
        patch.setattr(os, "rename", lambda *_: (_ for _ in ()).throw(PermissionError("open file")))
        assert open_notes(folder) == folder
    assert content(folder) == before and not (folder.parent / "protocols").exists()
    check_usable(open_notes(folder), reviews)


@pytest.mark.skipif(os.name != "nt", reason="Windows locks open files")
def test_open_protocol_blocks_the_move_without_damage(earlier):
    folder, reviews = earlier
    before = content(folder)
    with next(folder.glob("*.md")).open("rb"):
        assert open_notes(folder) == folder
    assert content(folder) == before
    assert open_notes(folder).name == "protocols"


def test_meetings_of_another_version_stay_in_place(earlier):
    folder, reviews = earlier
    path = folder / ".app-state" / f"Meeting-Notizen-{reviews[0].id}.json"
    path.write_text(json.dumps(json.loads(path.read_text(encoding="utf-8")) | {"schemaVersion": 99}), encoding="utf-8")
    before = content(folder)
    assert open_notes(folder) == folder and content(folder) == before


def test_running_app_is_recognized(monkeypatch):
    monkeypatch.setattr(app, "_SINGLE_INSTANCE_MUTEX", "Local\\DAS.Test." + str(os.getpid()))
    instance = app._SingleInstance()
    assert not app._another_instance()
    assert instance.acquire()
    try:
        assert app._another_instance()
    finally:
        instance.release()
