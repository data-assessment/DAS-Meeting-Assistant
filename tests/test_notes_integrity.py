"""Edits survive locked, edited and half-written protocol files. Spoken words never reach the disk."""
import json
import os
from pathlib import Path

import pytest

from integrity_support import SECRET, edit, finished, make, markdown, stored  # noqa: F401


class Killed(BaseException):
    """The process ends here; no error handling of the app runs."""


def external_edit(review):
    path = Path(review.document_path)
    path.write_text(path.read_text(encoding="utf-8") + "\nmy own remark\n", encoding="utf-8")
    return path, path.read_bytes()


def test_external_edit_is_kept_and_app_continues_in_a_copy(make):
    notes = make()
    review = finished(notes)
    path, mine = external_edit(review)
    result = edit(notes, review, "Edited in the app.")
    assert not result["storeError"] and "Edited in the app." in stored(notes, review)
    assert path.read_bytes() == mine
    assert Path(review.document_path) != path and "Edited in the app." in markdown(review)
    assert path.name in review.public()["documentNotice"]
    second = Path(review.document_path)
    edit(notes, review, "Again.")
    assert Path(review.document_path) == second and len(list(notes.folder.glob("*.md"))) == 2
    restored = make().reviews[review.id]
    assert restored.draft["keyPoints"] == "Again." and path.read_bytes() == mine
    assert Path(restored.document_path) == second and path.name in restored.public()["documentNotice"]


@pytest.mark.parametrize("step", range(6))
def test_every_interruption_point_recovers(make, monkeypatch, step):
    """End the process at each disk operation of a save, restart and continue."""
    notes = make()
    review = finished(notes)
    before = review.draft["keyPoints"]
    calls = []

    def interrupt(function):
        def call(*args, **kwargs):
            calls.append(function)
            if len(calls) == step + 1:
                raise Killed
            return function(*args, **kwargs)
        return call
    with monkeypatch.context() as patch:
        patch.setattr(Path, "replace", interrupt(Path.replace))
        patch.setattr(os, "fsync", interrupt(os.fsync))
        try:
            edit(notes, review, "First edit.")
        except Killed:
            pass
    again = make()
    restored = again.reviews[review.id]
    assert restored.draft["keyPoints"] in (before, "First edit.")
    assert not restored.public()["documentNotice"]
    edit(again, restored, "Second edit.")
    assert "Second edit." in stored(again, restored) and "Second edit." in markdown(restored)
    assert len(list(again.folder.glob("*.md"))) == 1
    assert not list(again.folder.rglob("*.tmp"))


def test_spoken_words_are_never_written(make):
    notes = make()
    review = finished(notes)
    assert not review.source_text()
    edit(notes, review, "Edited.")
    for file in notes.folder.rglob("*"):
        assert not file.is_file() or SECRET.encode() not in file.read_bytes()


@pytest.mark.parametrize("version", [10, 11, 12, 21, None])
def test_meetings_of_other_versions_are_left_untouched(make, version):
    """Loading and saving them here would drop content this version does not know."""
    notes = make()
    review = finished(notes)
    path = Path(review.saved_path)
    data = json.loads(path.read_text(encoding="utf-8"))
    data.update(schemaVersion=version, additionalContent=SECRET)
    path.write_text(json.dumps(data), encoding="utf-8")
    before = {p: p.read_bytes() for p in notes.folder.rglob("*") if p.is_file()}
    again = make()
    again.load_history()
    again.sweep()
    assert again.reviews == {} and again.error
    assert {p: p.read_bytes() for p in notes.folder.rglob("*") if p.is_file()} == before


@pytest.mark.parametrize("version", [1, 9, 20])
def test_released_history_still_opens(make, version):
    notes = make()
    review = finished(notes)
    path = Path(review.saved_path)
    data = json.loads(path.read_text(encoding="utf-8"))
    data["documentHash"] = data.pop("documentPending")  # Earlier releases stored the current hash.
    for new in ("documentNotice", "account", "editedFields", "editedTaskIds", "keyPoints"):
        data.pop(new)
    path.write_text(json.dumps({**data, "schemaVersion": version}), encoding="utf-8")
    restored = make().reviews[review.id]
    assert restored.draft["summary"] == "Synthetic summary" and restored.draft["keyPoints"] == ""
    assert not restored.public()["documentNotice"]
