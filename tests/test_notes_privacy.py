import asyncio
import json
import time
import threading
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace as NS

import pytest
from fastapi.testclient import TestClient
import app
from engine import notes_privacy, export_ledger, jira, notes_transform
from engine.notes_insights import segments
from test_meeting_notes import notes, start, finish


def allow(monkeypatch):
    monkeypatch.setattr(notes_privacy, 'policy', lambda: {'retentionAllowed': True, 'retentionDays': 7})


def test_policy_defaults_to_no_retention_and_ignores_user_environment(notes, monkeypatch):
    monkeypatch.setattr(app.config, '_DEPLOYMENT_PROFILE', NS(settings={}))
    monkeypatch.setenv('NOTES_RETENTION_ALLOWED', 'true')
    assert notes_privacy.policy()['retentionAllowed'] is False
    client = TestClient(app.api)
    assert client.post('/api/notes/insights/next', json={'retainTranscript': True}).status_code == 403
    notes.next_context.update(retainTranscript=True, retainEvidence=True)
    review = start(notes)
    finish(notes, review)
    assert segments(review) == []
    assert review.draft
    assert not review.meeting_context['retainTranscript']


def test_expiry_erases_optional_content_but_preserves_minutes_and_tasks(notes, monkeypatch):
    allow(monkeypatch)
    notes.next_context.update(retainTranscript=True, retainEvidence=True)
    review = start(notes)
    finish(notes, review)
    draft = review.draft.copy()
    assert segments(review)
    review.retention_deadline = time.time() - 1
    review.evidence = [{'quote': 'synthetic'}]
    notes.sweep()
    assert not segments(review) and not review.evidence
    assert review.draft == draft
    data = json.loads(open(review.saved_path, encoding='utf-8').read())
    assert data['retainedTranscript'] == [] and data['evidence'] == []
    assert not data['meetingContext']['retainTranscript']
    assert app._select_integration_record('transcript:' + review.id) is None


def test_disk_sweep_covers_unloaded_and_legacy_records(tmp_path, monkeypatch):
    allow(monkeypatch)
    for i, deadline in enumerate([0, time.time()-1, time.time()+3600]):
        path = tmp_path / 'old' / f'Meeting-Notizen-{i}.json'
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps({'meetingContext': {'retainTranscript': True},
            'retentionDeadline': deadline, 'retentionStartedAt':time.time(), 'retainedTranscript': [{'text': 'synthetic'}], 'summary': 'keep'}))
    assert notes_privacy.sweep_files(tmp_path)
    for i in range(3):
        value = json.loads((tmp_path / 'old' / f'Meeting-Notizen-{i}.json').read_text())
        assert bool(value['retainedTranscript']) == (i == 2)
        assert value['summary'] == 'keep'


def test_transform_result_cannot_return_after_deletion(notes, monkeypatch):
    allow(monkeypatch)
    notes.next_context.update(retainTranscript=True)
    review = start(notes)
    finish(notes, review)
    entered, release = threading.Event(), threading.Event()
    def chat(*args):
        entered.set()
        assert release.wait(10)
        return 'SYNTHETIC TRANSCRIPT COPY', None
    monkeypatch.setattr(notes_transform, 'chat', chat)
    client = TestClient(app.api)
    with ThreadPoolExecutor() as pool:
        future = pool.submit(client.post, f'/api/notes/insights/{review.id}/transform', json={'operation':'translate','language':'en'})
        try:
            assert entered.wait(10)
            assert client.post(f'/api/notes/insights/{review.id}/forget-transcript', json={}).json()['ok']
        finally:
            release.set()
        response = future.result(10)
    assert response.status_code == 409
    assert 'SYNTHETIC TRANSCRIPT COPY' not in response.text


@pytest.mark.parametrize('status,retryable', [(400,True),(401,True),(403,True),(422,True),(429,True),(408,False),(500,False)])
def test_real_jira_rejection_classification_controls_retry(tmp_path, monkeypatch, status, retryable):
    monkeypatch.setattr(export_ledger.paths, 'data_dir', lambda: tmp_path)
    monkeypatch.setattr(jira, '_ctx', lambda: ('https://synthetic.invalid', {}))
    calls=[]
    def post(*args, **kwargs):
        calls.append(1)
        return NS(status_code=status, text='synthetic rejection')
    monkeypatch.setattr(jira.requests, 'post', post)
    @export_ledger.once('jira')
    async def create(payload):
        result, error = jira.create_issue('TEST', 'Task', 'Synthetic', 'Synthetic')
        return {'ok':False, 'error':error}
    payload={'transcriptId':'synthetic'}
    asyncio.run(create(payload))
    second=asyncio.run(create(payload))
    assert len(calls) == (2 if retryable else 1)
    assert bool(second.get('uncertain')) != retryable


def test_profile_validates_retention_limits():
    from deployment_profile import validate_profile, ProfileError
    for days in ['0','31','infinite','-1']:
        with pytest.raises(ProfileError):
            validate_profile({'schema_version':1,'mode':'community','settings':{'NOTES_RETENTION_DAYS':days}})
    assert validate_profile({'schema_version':1,'mode':'community','settings':{'NOTES_RETENTION_ALLOWED':'true','NOTES_RETENTION_DAYS':'7'}})


def test_full_transcript_onenote_requires_explicit_publish(notes, monkeypatch):
    allow(monkeypatch)
    notes.next_context.update(retainTranscript=True, includeTranscriptInOneNote=True)
    review=start(notes)
    finish(notes, review)
    review.onenote.update(mode='onenote', status='ready', finalized=True, autoSave=True)
    async def forbidden(*args):
        pytest.fail('must not auto-publish full transcript')
    monkeypatch.setattr(notes.onenote, 'publish', forbidden)
    asyncio.run(notes.onenote.process(review, [], None, False))
    assert review.onenote['awaitingReview']
    assert not review.onenote['autoSave']


def test_privacy_stop_preserves_minutes_but_never_finalizes_again(notes, monkeypatch):
    import copy
    from test_meeting_notes import DRAFT
    from engine import meeting_notes
    allow(monkeypatch)
    review = start(notes)
    review.draft = copy.deepcopy(DRAFT)
    review.meeting_context.update(retainTranscript=True, retainEvidence=True)
    monkeypatch.setattr(meeting_notes, 'generate_draft', lambda *args: pytest.fail('must not send another model request'))
    notes.stop_processing(review)
    asyncio.run(notes.finish(review))
    assert review.draft == DRAFT
    assert not segments(review) and not review.evidence and not review.raw_deadline
    assert review.processing_stopped and not review.onenote['autoSave']


def test_privacy_stop_discards_inflight_summary(notes, monkeypatch):
    import copy
    from test_meeting_notes import DRAFT
    from engine import meeting_notes
    review = start(notes)
    review.draft = copy.deepcopy(DRAFT)
    original = copy.deepcopy(DRAFT)
    entered, release = threading.Event(), threading.Event()
    def generate(*args):
        entered.set()
        assert release.wait(10)
        changed=copy.deepcopy(DRAFT)
        changed['summary']='LATE MODEL CONTENT'
        return changed
    monkeypatch.setattr(meeting_notes, 'generate_draft', generate)
    async def scenario():
        task=asyncio.create_task(notes.live_preview(review))
        try:
            assert await asyncio.to_thread(entered.wait, 10)
            notes.stop_processing(review)
        finally:
            release.set()
        await task
    asyncio.run(scenario())
    assert review.draft == original
    assert not review.evidence and not segments(review)


def test_expiry_also_sanitizes_interrupted_write_files(tmp_path, monkeypatch):
    allow(monkeypatch)
    path=tmp_path / 'Meeting-Notizen-synthetic.tmp'
    path.write_text(json.dumps({'meetingContext':{'retainTranscript':True}, 'retentionDeadline':1,
        'retainedTranscript':[{'text':'synthetic source'}], 'summary':'keep minutes'}))
    assert notes_privacy.sweep_files(tmp_path)
    data=json.loads(path.read_text())
    assert data['retainedTranscript'] == []
    assert data['summary'] == 'keep minutes'


def test_policy_disables_storage_not_live_source_review(notes, monkeypatch):
    monkeypatch.setattr(notes_privacy, 'policy', lambda: {'retentionAllowed':False,'retentionDays':7})
    review=start(notes)
    review.evidence=[{'quote':'synthetic live quotation'}]
    notes.persist(review)
    assert review.evidence
    assert json.loads(open(review.saved_path,encoding='utf-8').read())['evidence'] == []
    review.clear_raw()
    assert not review.evidence
