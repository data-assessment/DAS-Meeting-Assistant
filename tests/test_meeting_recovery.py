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


# Unavailable documents

def test_locked_document_does_not_hide_its_meeting(make):
    notes = make()
    review = finished(notes)
    path = Path(review.document_path)
    with locked(path):
        again = make()
        restored = again.reviews[review.id]
        assert not again.error and restored.public()["documentNotice"]
        assert restored.public()["draft"]["summary"] == "Synthetic summary"
        assert not edit(again, restored, "Edited while locked.")["storeError"]
        retry(again, restored)
        assert restored.document_error
    retry(again, restored)
    assert not restored.public()["documentNotice"] and Path(restored.document_path) == path
    assert "Edited while locked." in markdown(restored)
    assert [p.name for p in again.folder.glob("*.md")] == [path.name]


def test_changes_made_during_a_lock_are_kept(make):
    notes = make()
    review = finished(notes)
    path = Path(review.document_path)
    with locked(path):
        again = make()
        restored = again.reviews[review.id]
    path.write_text("my own version", encoding="utf-8")
    retry(again, restored)
    assert path.read_text(encoding="utf-8") == "my own version"
    assert Path(restored.document_path) != path and path.name in restored.public()["documentNotice"]


def test_disconnected_folder_returns_without_a_duplicate(make, tmp_path):
    notes = make()
    review = finished(notes)
    team, away = tmp_path / "Team", tmp_path / "Away"
    team.mkdir()
    notes.protocols.change(team, True)
    review = make().reviews[review.id]
    team.rename(away)
    again = make()
    restored = again.reviews[review.id]
    assert restored.document_error and restored.document_path == review.document_path
    edit(again, restored, "Edited offline.")
    with pytest.raises(OSError):
        again.delete_local(review.id)
    restored = (again := make()).reviews[review.id]
    away.rename(team)
    retry(again, restored)
    assert not restored.public()["documentNotice"] and "Edited offline." in markdown(restored)
    assert len(list(team.iterdir())) == 1 and not team.with_name("Away").exists()


@pytest.mark.parametrize("error", [PermissionError, OSError])
def test_unreadable_document_is_retried(make, monkeypatch, error):
    notes = make()
    review = finished(notes)
    with monkeypatch.context() as patch:
        patch.setattr(mn, "digest", lambda path: (_ for _ in ()).throw(error("unavailable")))
        again = make()
        restored = again.reviews[review.id]
        assert restored.document_error and not again.error
    retry(again, restored)
    assert not restored.document_error and len(list(again.folder.glob("*.md"))) == 1


def test_missing_document_is_written_again(make):
    notes = make()
    review = finished(notes)
    Path(review.document_path).unlink()
    restored = make().reviews[review.id]
    assert "Synthetic summary" in markdown(restored) and not restored.public()["documentNotice"]


# Damaged meetings

DAMAGE = [{"phase": []}, {"startedAt": None}, {"revision": "x"}, {"tasks": 5}, {"meetingId": None},
          {"documentNotice": {"a": 1}}, {"archivedDocuments": []}, {"onenote": {"taskSync": 1}}]


@pytest.mark.parametrize("limit", [4, 3, 2])
@pytest.mark.parametrize("damage", DAMAGE, ids=lambda d: json.dumps(d))
def test_one_damaged_meeting_never_affects_the_others(make, monkeypatch, damage, limit):
    """Three meetings, one of them damaged: below, at and above the history limit."""
    monkeypatch.setattr(mn, "HISTORY_LIMIT", limit)
    notes = make()
    first, second, broken = (finished(notes, title=str(n)) for n in range(3))
    path = change(broken, **damage)
    before = path.read_bytes()
    again = make()
    assert list(again.reviews) == [first.id, second.id]
    assert again.error and path.read_bytes() == before
    from integrity_support import client
    assert [r["id"] for r in client().get("/api/notes").json()["reviews"]] == [second.id, first.id]


@pytest.mark.parametrize("content", [b"", b"{", b"[]", b"null", b"\xff\xfe", b"[" * 100000, b'{"schemaVersion": []}',
                                     b" " * 200000],
                         ids=["empty", "cut", "list", "null", "encoding", "nested", "schema", "oversized"])
def test_unreadable_files_do_not_stop_the_start(make, monkeypatch, content):
    monkeypatch.setattr(mn, "HISTORY_LIMIT", 1)
    notes = make()
    good = finished(notes)
    monkeypatch.setattr(mn, "MAX_STATE_BYTES", 150000)
    for _ in range(3):
        (notes.state_folder / f"Meeting-Notizen-{uuid.uuid4()}.json").write_bytes(content)
    again = make()
    assert list(again.reviews) == [good.id] and again.error
    assert len(list(notes.state_folder.glob("Meeting-Notizen-*.json"))) == 4


def test_history_keeps_its_order_and_limit_over_restarts(make, monkeypatch):
    monkeypatch.setattr(mn, "HISTORY_LIMIT", 100)
    notes = make()
    ids = [finished(notes, title=str(n)).id for n in range(3)]
    source = json.loads(stored(notes, notes.reviews[ids[0]]))
    names = []
    for number in range(105):
        identity = str(uuid.uuid4())
        names.append(identity)
        path = notes.state_folder / f"Meeting-Notizen-{identity}.json"
        path.write_text(json.dumps(source | {"meetingId": identity, "hasDraft": False, "documentName": "",
                                             "title": f"Older {number}"}), encoding="utf-8")
        os.utime(path, (1000 + number, 1000 + number))
    for _ in range(2):
        assert list(make().reviews) == names[8:] + ids
    # Windows can give several files the same date; the order still never changes.
    for path in notes.state_folder.glob("Meeting-Notizen-*.json"):
        os.utime(path, (5000, 5000))
    order = list(make().reviews)
    assert len(order) == 100 and all(list(make().reviews) == order for _ in range(2))
