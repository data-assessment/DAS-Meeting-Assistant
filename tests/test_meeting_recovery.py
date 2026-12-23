"""Meetings stay available when documents, neighbours or folders cause trouble."""
import contextlib
import ctypes
import json
import os
import uuid
from ctypes import wintypes
from pathlib import Path

import pytest

from engine import meeting_notes as mn
from integrity_support import edit, finished, make, markdown, stored  # noqa: F401


@contextlib.contextmanager
def locked(path):
    """Hold a file the way another Windows program does: nobody else may open it."""
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateFileW.restype = wintypes.HANDLE
    kernel32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID,
                                     wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel32.CreateFileW(str(path), 0x80000000, 0, None, 3, 0, None)
    assert handle not in (None, wintypes.HANDLE(-1).value)
    try:
        yield
    finally:
        kernel32.CloseHandle(handle)


def change(review, **values):
    """Rewrite the saved meeting as an interruption or damage would leave it."""
    path = Path(review.saved_path)
    stamp = path.stat()
    path.write_text(json.dumps(json.loads(path.read_text(encoding="utf-8")) | values), encoding="utf-8")
    os.utime(path, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
    return path


def retry(notes, review):
    review.document_retry = 0
    notes.sweep()


# Temporary files

def test_startup_keeps_temporary_files_of_other_programs(make, tmp_path):
    notes = make()
    review = finished(notes)
    shared = tmp_path / "Team"
    shared.mkdir()
    notes.protocols.change(shared, True)
    stem = Path(review.document_path).stem
    others = [folder / name for folder in (notes.folder, shared)
              for name in (f"report.{uuid.uuid4().hex}.tmp", f"{stem}.{uuid.uuid4().hex}.tmp", "plain.tmp")]
    for path in others:
        path.write_text("someone else's", encoding="utf-8")
    again = make()
    edit(again, again.reviews[review.id], "Edited.")
    make()
    assert all(path.read_text(encoding="utf-8") == "someone else's" for path in others)


def test_an_interrupted_document_write_is_cleaned_up_once(make):
    notes = make()
    review = finished(notes)
    leftover = notes.folder / f"half.{uuid.uuid4().hex}.tmp"
    leftover.write_text("half", encoding="utf-8")
    change(review, documentTemps=[leftover.name])
    with locked(leftover):
        restored = make().reviews[review.id]
        assert restored.document_temps == [leftover.name]
    assert "Synthetic summary" in markdown(make().reviews[review.id])
    assert not leftover.exists()


@pytest.mark.parametrize("name", ["report.docx", "../outside.%s.tmp", "sub/x.%s.tmp", 7, None, "x.tmp"])
def test_recorded_names_never_reach_other_files(make, name):
    notes = make()
    review = finished(notes)
    name = name % uuid.uuid4().hex if isinstance(name, str) and "%s" in name else name
    if isinstance(name, str):
        path = notes.folder / name
        path.parent.mkdir(exist_ok=True)
        path.write_text("mine", encoding="utf-8")
    change(review, documentTemps=[name])
    assert review.id in make().reviews
    assert not isinstance(name, str) or path.read_text(encoding="utf-8") == "mine"


def test_links_are_not_followed_during_cleanup(make, tmp_path):
    notes = make()
    review = finished(notes)
    other = tmp_path / "Other"
    other.mkdir()
    name = f"half.{uuid.uuid4().hex}.tmp"
    (other / name).write_text("mine", encoding="utf-8")
    team = tmp_path / "Team"
    team.mkdir()
    notes.protocols.change(team, True)
    for item in team.iterdir():
        item.unlink()
    team.rmdir()
    import _winapi
    _winapi.CreateJunction(str(other), str(team))
    change(review, documentTemps=[name])
    assert review.id in make().reviews
    assert (other / name).read_text(encoding="utf-8") == "mine"
