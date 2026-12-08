import json
import pytest
import time
import hashlib
from pathlib import Path
from types import SimpleNamespace as NS
from fastapi.testclient import TestClient
import app
from engine import notes_privacy, meeting_notes, crm, export_ledger
from engine.notes_insights import segments
from test_meeting_notes import notes, start, finish


def permit(monkeypatch, days=7):
    value={'retentionAllowed':True,'retentionDays':days}
    monkeypatch.setattr(notes_privacy, 'policy', lambda: value)
    return value


def test_review_delete_clears_application_archive(notes, monkeypatch):
    permit(monkeypatch)
    notes.next_context.update(retainTranscript=True)
    review=start(notes)
    finish(notes,review)
    saved=Path(review.saved_path)
    saved.replace(notes.folder / saved.name)
    reloaded=meeting_notes.Notes(notes.folder)
    try:
        monkeypatch.setattr(app,'NOTES',reloaded)
        archive=reloaded.state_folder / 'legacy' / saved.name
        assert json.loads(archive.read_text(encoding='utf-8'))['retainedTranscript']
        response=TestClient(app.api).post(f'/api/notes/insights/{review.id}/forget-transcript',json={})
        assert response.json()['ok']
        assert not segments(reloaded.reviews[review.id])
        assert json.loads(archive.read_text(encoding='utf-8'))['retainedTranscript'] == [], 'Successful deletion leaves the app-created archive intact'
    finally:
        reloaded.shutdown()


def test_review_shorter_policy_applies_to_existing_transcripts(notes,monkeypatch):
    policy=permit(monkeypatch,30)
    notes.next_context.update(retainTranscript=True)
    review=start(notes)
    finish(notes,review)
    now=time.time()
    policy['retentionDays']=1
    monkeypatch.setattr(notes_privacy.time,'time',lambda:now+2*86400)
    notes.sweep()
    assert segments(review) == [], 'Policy says 1 day but a 2-day-old transcript remains retained'


@pytest.mark.parametrize("invalidate", ["delete", "expire"])
def test_review_deleted_source_not_uploaded_as_later_crm_attachment(notes,monkeypatch,tmp_path,invalidate):
    permit(monkeypatch)
    monkeypatch.setattr(app.config,'CRM_ENABLED',True)
    monkeypatch.setattr(crm,'check_access',lambda *args:(True,None))
    monkeypatch.setattr(export_ledger.paths,'data_dir',lambda:tmp_path)
    monkeypatch.setattr(app,'_save_settings',lambda:None)
    notes.next_context.update(retainTranscript=True)
    review=start(notes)
    finish(notes,review)
    target='11111111-1111-4111-8111-111111111111'
    monkeypatch.setattr(crm,'_target',lambda *args:{'_target_id':target,'_target_type':'account','_target_name':'Synthetic'})
    monkeypatch.setattr(crm,'_who_am_i',lambda:target)
    calls=[]
    client=TestClient(app.api)
    def request(method,path,**kwargs):
        calls.append((method,path,kwargs.get('payload')))
        if path=='/phonecalls':
            # The phone-call request has no raw transcript; erase before the separate attachment POST.
            if invalidate == 'delete':
                assert client.post(f'/api/notes/insights/{review.id}/forget-transcript',json={}).json()['ok']
            else:
                review.retention_deadline=time.time()-1
                notes.sweep()
            assert not segments(review)
            return NS(json=lambda:{'activityid':target},headers={})
        return NS(json=lambda:{},headers={})
    monkeypatch.setattr(crm,'_request',request)
    record=app._select_integration_record('transcript:'+review.id)
    source=app._integration_text(record)[0]
    result=client.post('/api/crm/create',json={'transcriptId':record['id'],'targetType':'account','targetId':target,
        'subject':'Synthetic','description':'Reviewed summary','attachSource':True,'sourceHash':hashlib.sha256(source.encode()).hexdigest()})
    assert result.json()['ok'],result.text
    assert not [c for c in calls if c[1]=='/annotations']
    assert 'not sent' in result.json()['attachmentWarning']
    retry=client.post('/api/crm/create',json={'transcriptId':record['id'],'targetType':'account','targetId':target,
        'subject':'Synthetic','description':'Reviewed summary','attachSource':True,'sourceHash':hashlib.sha256(source.encode()).hexdigest()})
    assert retry.json()['id'] == result.json()['id']
    assert len([c for c in calls if c[1]=='/phonecalls']) == 1


import uuid
import datetime as dt


@pytest.mark.parametrize('kind', ['transcript', 'evidence', 'both'])
def test_erasure_markers_survive_archive_write_failure(notes, monkeypatch, kind):
    permit(monkeypatch)
    notes.next_context.update(retainTranscript=True, retainEvidence=True)
    review=start(notes)
    finish(notes,review)
    review.evidence=[{'target':'decisions','segmentId':'S1','quote':'SYNTHETIC','seconds':0.0,'source':'mixed','taskId':''}]
    notes.persist(review)
    canonical=Path(review.saved_path)
    archive=notes.state_folder/'legacy'/canonical.name
    archive.parent.mkdir(exist_ok=True)
    archive.write_bytes(canonical.read_bytes())
    before=json.loads(canonical.read_text(encoding='utf-8'))
    other_id=str(uuid.uuid4())
    other=archive.with_name('Meeting-Notizen-'+other_id+'.json')
    other.write_text(json.dumps(before | {'meetingId':other_id}),encoding='utf-8')
    original_replace=Path.replace
    def locked(path,target):
        if Path(target)==archive:
            raise PermissionError('synthetic locked archive')
        return original_replace(path,target)
    with monkeypatch.context() as patch:
        patch.setattr(Path,'replace',locked)
        endpoint={'transcript':'forget-transcript','evidence':'forget-evidence','both':'stop-processing'}[kind]
        response=TestClient(app.api).post(f'/api/notes/insights/{review.id}/{endpoint}',json={})
        assert not response.json()['ok']
        marker=json.loads(canonical.read_text(encoding='utf-8'))['erasedContent']
        assert set(marker)==({'transcript','evidence'} if kind=='both' else {kind})
    # Simulate restart, rather than relying solely on the in-memory retry flag.
    reloaded=meeting_notes.Notes(notes.folder)
    try:
        for path in (canonical,archive):
            value=json.loads(path.read_text(encoding='utf-8'))
            if kind in ('transcript','both'): assert value['retainedTranscript']==[]
            if kind in ('evidence','both'): assert value['evidence']==[]
            assert value['summary']==before['summary']
            assert value['tasks']==before['tasks']
        assert json.loads(other.read_text(encoding='utf-8'))['retainedTranscript']
    finally:
        reloaded.shutdown()


def test_shortened_limit_survives_reload_and_later_policy_increase(notes,monkeypatch):
    policy=permit(monkeypatch,30)
    notes.next_context.update(retainTranscript=True)
    review=start(notes)
    finish(notes,review)
    original_start=review.retention_started
    policy['retentionDays']=7
    notes.sweep()
    cap=original_start+7*86400
    assert review.retention_deadline==cap
    policy['retentionDays']=30
    reloaded=meeting_notes.Notes(notes.folder)
    try:
        restored=reloaded.reviews[review.id]
        assert restored.retention_started==original_start
        assert restored.retention_deadline==cap
        assert segments(restored)
    finally:
        reloaded.shutdown()


@pytest.mark.parametrize('valid_start', [True,False])
def test_older_records_do_not_restart_retention_clock(tmp_path,monkeypatch,valid_start):
    permit(monkeypatch,1)
    now=time.time()
    started=dt.datetime.fromtimestamp(now-2*86400).isoformat() if valid_start else 'unknown'
    value={'startedAt':started,'retentionDeadline':now+28*86400,'meetingContext':{'retainTranscript':True},
           'retainedTranscript':[{'text':'synthetic old text'}],'summary':'keep minutes'}
    path=tmp_path/'Meeting-Notizen-legacy.json'
    path.write_text(json.dumps(value),encoding='utf-8')
    assert notes_privacy.sweep_files(tmp_path)
    result=json.loads(path.read_text(encoding='utf-8'))
    assert result['retainedTranscript']==[]
    assert result['summary']=='keep minutes'


def test_attachment_revalidates_after_auth_before_http_send(monkeypatch):
    authorized=[True]
    def context(interactive):
        authorized[0]=False  # expiry/deletion while acquiring the token
        return 'https://synthetic.invalid',{}
    monkeypatch.setattr(crm,'_context',context)
    monkeypatch.setattr(crm.requests,'request',lambda *args,**kwargs:pytest.fail('must not send an attachment'))
    warning=crm._create_transcript_note('synthetic','Synthetic.md','Synthetic', 'PRIVATE SYNTHETIC TEXT',
        source_validator=lambda:authorized[0])
    assert 'not sent' in warning


def test_shortened_deadline_propagates_to_stale_archive_after_policy_increase(notes,monkeypatch):
    policy=permit(monkeypatch,30)
    notes.next_context.update(retainTranscript=True)
    review=start(notes)
    finish(notes,review)
    canonical=Path(review.saved_path)
    archive=notes.state_folder/'legacy'/canonical.name
    archive.parent.mkdir(exist_ok=True)
    archive.write_bytes(canonical.read_bytes())
    policy['retentionDays']=1
    # Persist the new deadline, while an older archive still has its 30-day deadline.
    notes.persist(review)
    cap=review.retention_deadline
    policy['retentionDays']=30
    monkeypatch.setattr(notes_privacy.time,'time',lambda:cap+1)
    assert notes_privacy.sweep_files(notes.folder)
    for path in (canonical,archive):
        assert json.loads(path.read_text(encoding='utf-8'))['retainedTranscript']==[]
