from fastapi.testclient import TestClient
import pytest

import app
from engine import notes_window


def test_expand_restores_compact_width_and_does_not_reopen_hidden_window(monkeypatch):
    state = app.AppState()
    state.notes_window = object()
    state.notes_width = 720
    calls = []
    monkeypatch.setattr(app, 'STATE', state)
    monkeypatch.setattr(notes_window, 'resize', lambda window, *size: calls.append(size))

    app._fit_notes_window(960, expanded=True)
    assert state.notes_expanded and state.notes_compact_width == 720
    assert calls == []
    state.notes_visible = True
    app._fit_notes_window(state.notes_content_height)
    app._fit_notes_window(960, expanded=True)
    assert calls == [(980, 1000)]
    # A user's manual resize in the expanded view must not replace compact width.
    state.notes_width = 1100
    app._fit_notes_window(700, expanded=False)
    assert calls[-1] == (720, 750)
    assert not state.notes_expanded


def test_size_api_accepts_explicit_mode_and_legacy_height(monkeypatch):
    calls = []
    monkeypatch.setattr(app, '_fit_notes_window', lambda *a, **kw: calls.append((a, kw)))
    client = TestClient(app.api)
    assert client.post('/api/notes/fit', json={'height': 960, 'expanded': True}).json()['ok']
    assert client.post('/api/notes/fit', json={'height': 700, 'expanded': False}).json()['ok']
    assert client.post('/api/notes/fit', json={'height': 440}).json()['ok']
    assert calls == [((960,), {'expanded': True}), ((700,), {'expanded': False}), ((440,), {})]


@pytest.mark.parametrize('expanded', ['true', 1, 0, None, [], {}])
def test_size_api_rejects_invalid_mode_without_changing_window(monkeypatch, expanded):
    monkeypatch.setattr(app, '_fit_notes_window', lambda *a, **kw: pytest.fail('invalid resize'))
    assert not TestClient(app.api).post('/api/notes/fit', json={'height': 700, 'expanded': expanded}).json()['ok']


def test_present_preserves_user_window_size(monkeypatch):
    state = app.AppState()
    state.notes_window = object()
    state.notes_visible = True
    monkeypatch.setattr(app, 'STATE', state)
    calls = []
    monkeypatch.setattr(notes_window, 'present', lambda window, activate: calls.append(activate))
    monkeypatch.setattr(app, '_fit_notes_window', lambda *args: pytest.fail('Showing a window must not resize it'))
    app._present_notes_window(True)
    assert calls == [True]


@pytest.mark.parametrize("pinned", [True, False])
def test_new_window_starts_compact_and_navigation_preserves_size(monkeypatch, pinned):
    from types import SimpleNamespace
    class Event:
        def __iadd__(self, handler):
            self.handler = handler
            return self
    window = SimpleNamespace(events=SimpleNamespace(**{name: Event() for name in ('loaded', 'closing', 'closed', 'resized')}))
    created = []
    def create(*args, **kwargs):
        created.append(kwargs)
        return window
    monkeypatch.setattr(app, 'STATE', app.AppState())
    monkeypatch.setattr(app, 'NOTES', SimpleNamespace(managed=False))
    app.STATE.notes_on_top = pinned
    monkeypatch.setattr(app, '_hide_window', lambda: None)
    monkeypatch.setattr(app, '_ui_url', lambda path: path)
    monkeypatch.setattr(app.webview, 'create_window', create)
    monkeypatch.setattr(notes_window, 'present', lambda *args: None)
    sizes = []
    monkeypatch.setattr(notes_window, 'resize', lambda window, w, h, **kw: sizes.append((w, h, kw)))
    app._show_notes_window()
    assert (created[0]['width'], created[0]['height']) == (380, 576)
    assert created[0]['on_top'] is pinned
    window.events.loaded.handler()
    assert sizes == [(368, 576, {"visible_frame": True})]
    assert created[0]['min_size'] == (380, 300)
    assert created[0]['resizable']
    app._show_notes_window('settings')
    app._show_notes_window('history')
    assert len(created) == 1
    assert sizes == [(368, 576, {"visible_frame": True})]
