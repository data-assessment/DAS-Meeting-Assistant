"""Web pages, other programs and other Windows users cannot use the local interface."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import app
from engine.local_access import LocalAccess

UI = SimpleNamespace(port=8765, access="synthetic-access-value")
HOST = "127.0.0.1:8765"
COOKIE = {"cookie": f"das-access-8765={UI.access}"}


@pytest.fixture
def http(monkeypatch):
    started = []

    async def begin(**kwargs):
        started.append(kwargs)
    monkeypatch.setattr(app, "STATE", app.AppState())
    monkeypatch.setattr(app, "_begin_meeting", begin)
    client = TestClient(LocalAccess(app.api, UI), base_url="http://" + HOST)
    client.started = started
    return client


@pytest.mark.parametrize("headers", [
    {}, {"cookie": "das-access-8765=wrong"}, {"cookie": f"das-access-8767={UI.access}"},
    COOKIE | {"host": "attacker.example"}, COOKIE | {"host": "attacker.example:8765"},
    COOKIE | {"host": "127.0.0.1:8767"}, COOKIE | {"origin": "https://attacker.example"},
    COOKIE | {"origin": "null"}, COOKIE | {"origin": "http://127.0.0.1:8767"},
    COOKIE | {"sec-fetch-site": "cross-site"}, COOKIE | {"sec-fetch-site": "same-site"},
])
def test_foreign_callers_reach_no_data_and_no_action(http, headers):
    for route in app.api.routes:
        path = getattr(route, "path", "")
        for method in getattr(route, "methods", None) or ():
            if path.startswith("/api/") and method in ("GET", "POST"):
                assert http.request(method, path, headers=headers).status_code == 403, path
    assert not http.started
    with pytest.raises(WebSocketDisconnect):
        with http.websocket_connect("/ws", headers={"host": HOST, **headers}):
            pass


def test_own_window_works(http):
    page = http.get("/?view=notes&access=" + UI.access)
    cookie = page.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=Strict" in cookie
    assert http.get("/api/notes").json()["health"] == "ok"
    http.post("/api/start", headers={"origin": "http://" + HOST, "sec-fetch-site": "same-origin"})
    assert http.started
    with http.websocket_connect("/ws", headers={"host": HOST, **COOKIE}) as socket:
        assert socket.receive_json()["type"] == "state"


def test_page_reveals_no_access_and_cannot_be_framed(http):
    page = http.get("/?access=guess")
    assert "set-cookie" not in page.headers and UI.access not in page.text + str(page.headers)
    assert page.headers["x-frame-options"] == "DENY"
    assert http.get("/openapi.json").status_code == 404
