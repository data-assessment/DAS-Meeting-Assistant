"""Accounts on a shared Windows profile see and keep only their own data."""
import json

import pytest

from engine import graph_auth
from engine.notes_planner import Preparation, next_plan
from integrity_support import client, finished, make, stored  # noqa: F401


@pytest.fixture
def account(make, monkeypatch):
    """Select the signed-in account by name; None is signed out."""
    def select(name):
        monkeypatch.setattr(graph_auth, "current_account", lambda: name or "")
    select("a" * 32)
    return select


def routes(review):
    base = f"/api/notes/{review.id}"
    return [("get", f"/api/notes/preparation/{review.id}", None),
            ("post", base + "/rename", {"title": "Mine now", "expectedTitle": review.title}),
            ("post", base + "/edit", {"operationId": "x", "text": {"summary": "x", "decisions": "", "openQuestions": ""}}),
            ("post", base + "/copy", {}), ("post", base + "/summarize", {}),
            ("post", base + "/delete", {"expectedRevision": review.revision, "expectedTitle": review.title}),
            ("post", base + "/discard", {}),
            ("post", base + "/onenote/publish", {"revision": review.revision}),
            ("post", base + "/preparation", {"values": {"agenda": "x"}, "previous": {"agenda": ""}})]


def test_other_account_cannot_reach_a_meeting_by_any_route(make, account):
    notes = make()
    review = finished(notes)
    before = stored(notes, review)
    http = client()
    assert len(http.get("/api/notes").json()["reviews"]) == 1
    for other in ("b" * 32, None):
        account(other)
        assert http.get("/api/notes").json()["reviews"] == []
        for method, url, body in routes(review):
            response = http.get(url) if method == "get" else http.post(url, json=body)
            assert response.status_code >= 400 or response.json()["ok"] is False, url
            assert "Synthetic summary" not in response.text
    account("a" * 32)
    assert stored(notes, review) == before and not review.discarded


@pytest.mark.parametrize("owner", [None, ""])
def test_meetings_without_an_owner_stay_visible(make, account, owner):
    notes = make()
    review = finished(notes)
    review.account = owner
    assert notes.persist(review)
    assert [r["id"] for r in client().get("/api/notes").json()["reviews"]] == [review.id]


def test_history_limit_is_per_account(make, account, monkeypatch):
    from engine import meeting_notes
    monkeypatch.setattr(meeting_notes, "HISTORY_LIMIT", 2)
    notes = make()
    mine = finished(notes, title="Mine")
    account("b" * 32)
    for number in range(3):
        finished(notes, title=f"Other {number}")
    account("a" * 32)
    assert list(make().visible) == [mine.id]


def cache(folder, name):
    """A synthetic token cache with an account record and no token."""
    (folder / "token_cache.bin").write_text(json.dumps(
        {"Account": {"example": {"home_account_id": name, "username": name + "@example.org"}}}), encoding="utf-8")


def test_preparations_survive_sign_out_and_belong_to_one_account(tmp_path, monkeypatch):
    from engine.notes_planner import Planner
    monkeypatch.setattr(graph_auth, "_CACHE_PATH", str(tmp_path / "token_cache.bin"))
    planner = Planner()

    def sign_in(name):
        def token(**_):
            cache(graph_auth._session_dir(graph_auth._candidate.get()), name)
            return "synthetic"
        monkeypatch.setattr(graph_auth, "get_token", token)
        graph_auth.change_account(True, False)

    # Prepared before the first sign-in.
    planner.load().commit({p.event.id: p for p in [next_plan(Preparation(project="Before"))]})
    sign_in("ada")
    ada = graph_auth.current_account()
    assert ada and "ada" not in str(graph_auth.current_session_dir())
    assert planner.load().next.preparation.project == "Before"
    planner.commit({p.event.id: p for p in [next_plan(Preparation(project="Ada"))]})
    sign_in("bob")
    assert graph_auth.current_account() != ada
    assert planner.load().items == {}
    graph_auth.change_account(False, False)
    assert graph_auth.current_account() == "" and planner.load().items == {}
    sign_in("ada")
    assert graph_auth.current_account() == ada
    assert planner.load().next.preparation.project == "Ada"


def test_signed_out_preparations_join_the_account_without_replacing_its_own(tmp_path):
    session, folder = tmp_path / "s", tmp_path / "a"
    session.mkdir()
    folder.mkdir()
    for place, ids in ((session, ["1", "2"]), (folder, ["1"])):
        (place / "prepared-meetings.json").write_text(json.dumps(
            [{"event": {"id": i}, "from": place.name} for i in ids]), encoding="utf-8")
    graph_auth._adopt(session, folder)
    rows = json.loads((folder / "prepared-meetings.json").read_text(encoding="utf-8"))
    assert [(r["event"]["id"], r["from"]) for r in rows] == [("1", "a"), ("2", "s")]
