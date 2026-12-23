"""Changing the Microsoft account keeps every meeting and preparation of this PC available."""
import json

import pytest

from engine import graph_auth, notes_planner
from engine.notes_planner import NEXT_ID, LocalMeeting, Plan, Planner, Preparation, next_plan
from integrity_support import client, finished, make  # noqa: F401


@pytest.fixture
def sign_in(tmp_path, monkeypatch):
    """The real account change with a synthetic sign-in."""
    monkeypatch.setattr(graph_auth, "_CACHE_PATH", str(tmp_path / "token_cache.bin"))

    def select(name):
        def token(**_):
            (graph_auth._session_dir(graph_auth._candidate.get()) / "token_cache.bin").write_text(json.dumps(
                {"Account": {"example": {"home_account_id": name, "username": name + "@example.org"}}}), encoding="utf-8")
            return "synthetic"
        monkeypatch.setattr(graph_auth, "get_token", token)
        graph_auth.change_account(bool(name), False)
    return select


def plan(title, identity="00000000-0000-0000-0000-000000000001"):
    return Plan(event=LocalMeeting(title=title).event(identity), preparation=Preparation(agenda=title))


def test_meetings_and_preparations_stay_after_every_account_change(make, sign_in, monkeypatch, tmp_path):
    monkeypatch.setattr(notes_planner, "storage", lambda: tmp_path)
    notes = make()
    review = finished(notes)
    notes.planner.load().commit({NEXT_ID: next_plan(Preparation(project="Prepared"))})
    for name in ("ada", "bob", None):
        sign_in(name)
        for current in (notes, make()):
            state = client().get("/api/notes").json()
            assert [r["id"] for r in state["reviews"]] == [review.id]
            assert [p["project"] for p in state["plans"]] == ["Prepared"]


def test_meetings_saved_with_an_account_are_shown_to_everyone(make):
    notes = make()
    review = finished(notes)
    path = notes.state_folder / f"Meeting-Notizen-{review.id}.json"
    for account in ("a" * 32, "", None, ["damaged"]):
        path.write_text(json.dumps(json.loads(path.read_text(encoding="utf-8")) | {"account": account}), encoding="utf-8")
        assert list(make().reviews) == [review.id]


def store(folder, *plans):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "prepared-meetings.json").write_text(json.dumps([p.model_dump() for p in plans]), encoding="utf-8")


def test_preparations_of_0_41_0_are_brought_together_once(tmp_path, sign_in):
    other = "00000000-0000-0000-0000-000000000002"
    store(tmp_path, plan("Own"), next_plan(Preparation(project="Next one")))
    store(tmp_path / "accounts" / ("a" * 32), plan("Older copy"), next_plan(Preparation(project="Next two")))
    store(tmp_path / ("microsoft-" + "b" * 32), plan("Signed out", other))
    damaged = tmp_path / "accounts" / ("c" * 32)
    damaged.mkdir()
    (damaged / "prepared-meetings.json").write_bytes(b"{")
    planner = Planner().load()
    titles = sorted(p.event.title for p in planner.items.values())
    assert titles == ["Next one", "Next two", "Own", "Signed out"] and planner.next.event.title == "Next one"
    assert planner.damaged and not planner.error
    assert not list(tmp_path.glob("*/**/prepared-meetings*.json"))
    assert Planner().load().items == planner.items


def test_a_locked_preparation_survives_signing_out(tmp_path, sign_in, monkeypatch):
    sign_in("ada")
    folder = graph_auth._session_dir(graph_auth._generation())
    store(folder, plan("Locked"))
    sign_in(None)
    assert [p.event.title for p in Planner().load().items.values()] == ["Locked"]
