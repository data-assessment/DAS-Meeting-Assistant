"""Deployment-controlled retention of optional verbatim meeting content."""
import json
import time
import config


def policy():
    settings = config._DEPLOYMENT_PROFILE.settings
    return {"retentionAllowed": settings.get("NOTES_RETENTION_ALLOWED") == "true",
            "retentionDays": int(settings.get("NOTES_RETENTION_DAYS") or "7")}


def enforce(review):
    """Remove optional content on policy withdrawal or expiry, retaining minutes."""
    allowed = policy()["retentionAllowed"]
    expired = bool(review.retention_deadline and time.time() >= review.retention_deadline)
    if allowed and not expired:
        return False
    clear_evidence = expired or bool(review.ended) or review.discarded
    changed = bool(review.retained_transcript or (review.evidence and clear_evidence) or
                   review.meeting_context.get("retainTranscript") or review.meeting_context.get("retainEvidence"))
    review.meeting_context.update(retainTranscript=False, retainEvidence=False, includeTranscriptInOneNote=False)
    review.retained_transcript = []
    if clear_evidence:
        review.evidence = []
    if changed:
        review.privacy_epoch += 1
    return changed


def sweep_files(folder):
    """Also purge records outside the bounded in-memory history; no content logging."""
    success = True
    files = [*folder.rglob("Meeting-Notizen-*.json"), *folder.rglob("Meeting-Notizen-*.tmp")]
    for path in files:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            context = data.get("meetingContext", {})
            if not (context.get("retainTranscript") or context.get("retainEvidence") or data.get("retainedTranscript") or data.get("evidence")):
                continue
            deadline = data.get("retentionDeadline", 0)
            if policy()["retentionAllowed"] and isinstance(deadline, (float, int)) and 0 < time.time() < deadline:
                continue
            context.update(retainTranscript=False, retainEvidence=False, includeTranscriptInOneNote=False)
            data.update(meetingContext=context, retainedTranscript=[], evidence=[])
            temp = path.with_suffix(".privacy.tmp")
            temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            temp.replace(path)
        except (OSError, ValueError, TypeError, AttributeError):
            # Surface failure; never report successful removal while a copy remains.
            success = False
    return success
