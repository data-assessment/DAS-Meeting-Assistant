"""Deployment-controlled retention and erasure of optional meeting content."""
import datetime as dt
import json
import math
import time
import uuid
import config

KINDS = {"transcript", "evidence"}


def policy():
    settings = config._DEPLOYMENT_PROFILE.settings
    return {"retentionAllowed": settings.get("NOTES_RETENTION_ALLOWED") == "true",
            "retentionDays": int(settings.get("NOTES_RETENTION_DAYS") or "7")}


def retention_start(value, legacy_started=""):
    if type(value) in (int, float) and math.isfinite(value) and value > 0:
        return float(value)
    # Older records lack an opt-in timestamp. Meeting start is an earlier,
    # conservative bound: never restart the clock at migration/reload time.
    try:
        stamp = dt.datetime.fromisoformat(legacy_started).timestamp()
        return stamp if 0 < stamp <= time.time() else 0
    except (ValueError, TypeError, OverflowError, OSError):
        return 0


def deadline(value, started):
    if type(value) not in (int, float) or not math.isfinite(value) or value <= 0 or not started:
        return 1  # Unknown age fails closed, without deleting minutes/tasks.
    return min(value, started + policy()["retentionDays"] * 86400)


def begin(review):
    if not review.retention_deadline and (review.meeting_context.get("retainTranscript") or review.meeting_context.get("retainEvidence")):
        review.retention_started = time.time()
        review.retention_deadline = review.retention_started + policy()["retentionDays"] * 86400


def enforce(review):
    """Apply current limits, saved erasure markers, and policy withdrawal."""
    old_deadline = review.retention_deadline
    if old_deadline:
        review.retention_started = retention_start(review.retention_started, review.started)
        review.retention_deadline = deadline(old_deadline, review.retention_started)
    expired = bool(review.retention_deadline and time.time() >= review.retention_deadline)
    retained = bool(review.retained_transcript or review.meeting_context.get("retainTranscript") or review.meeting_context.get("retainEvidence"))
    if (expired and (retained or review.evidence)) or (not policy()["retentionAllowed"] and retained):
        review.erased_content.update(KINDS)
    erase = set(review.erased_content)
    if not policy()["retentionAllowed"] or expired:
        erase |= KINDS
    changed = review.retention_deadline != old_deadline
    if "transcript" in erase:
        changed |= bool(review.retained_transcript or review.meeting_context.get("retainTranscript"))
        review.meeting_context.update(retainTranscript=False, includeTranscriptInOneNote=False)
        review.retained_transcript = []
    if "evidence" in erase:
        clear = expired or bool(review.ended) or review.discarded or "evidence" in review.erased_content
        changed |= bool(review.meeting_context.get("retainEvidence") or (review.evidence and clear))
        review.meeting_context["retainEvidence"] = False
        if clear:
            review.evidence = []
    if changed:
        review.privacy_epoch += 1
    return changed


def _identity(path, data):
    try:
        identity = str(uuid.UUID(data.get("meetingId", "")))
        return identity if path.name.startswith("Meeting-Notizen-" + identity + ".") else None
    except (ValueError, TypeError, AttributeError):
        return None


def _erased(data):
    value = data.get("erasedContent", [])
    return {v for v in value if isinstance(v, str) and v in KINDS} if isinstance(value, list) else set()


def sweep_files(folder, erase=None):
    """Sanitize archives/temporary files too; persisted markers survive failed cleanup."""
    success, records, markers, limits = True, [], {}, {}
    if erase:
        markers[erase[0]] = set(erase[1]) & KINDS
    for path in [*folder.rglob("Meeting-Notizen-*.json"), *folder.rglob("Meeting-Notizen-*.tmp")]:
        if erase and not path.name.startswith("Meeting-Notizen-" + erase[0] + "."):
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            identity = _identity(path, data)
            if identity:
                markers.setdefault(identity, set()).update(_erased(data))
            context = data.get("meetingContext", {})
            optional = context.get("retainTranscript") or context.get("retainEvidence") or data.get("retainedTranscript") or data.get("evidence")
            if identity and optional and not policy()["retentionAllowed"]:
                markers[identity].update(KINDS)
            if identity and (data.get("retentionDeadline") or optional):
                start = retention_start(data.get("retentionStartedAt"), data.get("startedAt", ""))
                cap = deadline(data.get("retentionDeadline"), start)
                limits[identity] = min(limits.get(identity, cap), cap)
            records.append((path, data, identity))
        except (OSError, ValueError, TypeError, AttributeError):
            success = False
    # A shorter saved deadline or an expiry in any managed copy governs every copy.
    for identity, cap in limits.items():
        if cap <= time.time():
            markers.setdefault(identity, set()).update(KINDS)
    for path, data, identity in records:
        try:
            original = json.dumps(data, sort_keys=True)
            erase_kinds = markers.get(identity, set())
            context = data.get("meetingContext", {})
            if erase_kinds:
                data["erasedContent"] = sorted(erase_kinds)
            optional = context.get("retainTranscript") or context.get("retainEvidence") or data.get("retainedTranscript") or data.get("evidence")
            if optional:
                started = retention_start(data.get("retentionStartedAt"), data.get("startedAt", ""))
                limit = min(deadline(data.get("retentionDeadline"), started), limits.get(identity, float("inf")))
                data.update(retentionStartedAt=started, retentionDeadline=limit)
                if not policy()["retentionAllowed"] or time.time() >= limit:
                    erase_kinds = erase_kinds | KINDS
            if "transcript" in erase_kinds:
                context.update(retainTranscript=False, includeTranscriptInOneNote=False)
                data["retainedTranscript"] = []
            if "evidence" in erase_kinds:
                context["retainEvidence"] = False
                data["evidence"] = []
            if erase_kinds:
                data["erasedContent"] = sorted(erase_kinds)
                data["meetingContext"] = context
            if json.dumps(data, sort_keys=True) != original:
                temp = path.with_suffix(".privacy.tmp")
                temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
                temp.replace(path)
        except (OSError, ValueError, TypeError, AttributeError):
            success = False
    return success
