from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import app
import config
from engine import settings_schema, notes_people
from test_meeting_notes import notes, start  # noqa: F401


@pytest.mark.parametrize('value', ['0', '240', 120, '240.0'])
def test_duration_stored_as_integer(value, tmp_path, monkeypatch):
    target = tmp_path / '.env'
    monkeypatch.setattr(settings_schema, '_ENV_PATH', target)
    settings_schema.write_env({'MAX_RECORDING_MINUTES': value})
    assert target.read_text().strip() == f'MAX_RECORDING_MINUTES={int(float(value))}'


@pytest.mark.parametrize('value', ['0.5', '-1', '', 'NaN', 'inf', True, None, '1e100'])
def test_invalid_duration_does_not_change_settings(value, tmp_path, monkeypatch):
    target = tmp_path / '.env'
    target.write_text('MAX_RECORDING_MINUTES=240\n')
    monkeypatch.setattr(settings_schema, '_ENV_PATH', target)
    with pytest.raises(ValueError):
        settings_schema.write_env({'MAX_RECORDING_MINUTES': value})
    assert target.read_text() == 'MAX_RECORDING_MINUTES=240\n'


def test_duration_form_omits_decimal_suffix(monkeypatch):
    monkeypatch.setattr(config, 'MAX_RECORDING_MINUTES', 240.0)
    assert settings_schema._current({'key':'MAX_RECORDING_MINUTES','type':'number'}) == '240'


def test_preparation_calendar_selection_is_explicit_and_consumed_once(notes, monkeypatch):
    candidate = {'id':'synthetic','title':'Synthetic appointment','start':'2026-12-09T10:00:00Z',
                 'end':'2026-12-09T11:00:00Z','people':[], 'organizer':'', 'response':''}
    monkeypatch.setattr(notes_people, 'resolve_people', lambda _: SimpleNamespace(access_needed=False, candidates=[candidate]))
    client=TestClient(app.api)
    assert client.get('/api/notes/preparation/calendar').json()['candidates'][0]['id'] == 'synthetic'
    assert notes.next_calendar is None and notes.current is None
    assert client.post('/api/notes/preparation/calendar',json={'id':'unknown'}).status_code == 409
    assert client.post('/api/notes/preparation/calendar',json={'id':'synthetic'}).json()['ok']
    assert client.post('/api/notes/preparation/calendar',json={'id':''}).json()['ok']
    assert notes.next_calendar is None
    assert client.post('/api/notes/preparation/calendar',json={'id':'synthetic'}).json()['ok']
    assert notes.current is None
    review=start(notes)
    assert review.calendar_selected == 'synthetic'
    assert review.title == 'Synthetic appointment'
    assert not review.meeting_context['retainTranscript']
    assert notes.next_calendar is None and notes.preparation_candidates == []


def test_preparation_calendar_access_failure_is_visible(notes, monkeypatch):
    monkeypatch.setattr(notes_people, 'resolve_people', lambda _: SimpleNamespace(access_needed=True, candidates=[]))
    result=TestClient(app.api).get('/api/notes/preparation/calendar').json()
    assert not result['ok'] and result['error']
    assert notes.next_calendar is None


def test_retry_does_not_expose_recordings_in_protocol_mode(notes, monkeypatch):
    monkeypatch.setattr(app, "_list_recordings", lambda: pytest.fail("enumerated local audio"))
    client = TestClient(app.api)
    assert client.get("/api/retry-transcription/recordings").json()["recordings"] == []
    result = client.post("/api/retry-transcription/start", json={"recordingId": "meeting.wav"})
    assert result.json()["ok"] is False
