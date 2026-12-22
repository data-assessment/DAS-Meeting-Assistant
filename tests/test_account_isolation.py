"""Accounts on a shared Windows profile see and keep only their own data."""
import json

import pytest

from engine import graph_auth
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
