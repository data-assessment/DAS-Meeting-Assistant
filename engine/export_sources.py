"""Explicit export sources: saved transcripts or derived Meeting Notes."""
import datetime as dt
from engine.notes_markdown import render


def records(app):
    app.NOTES.sweep()
    values = app._list_transcripts()
    for review in app.NOTES.reviews.values():
        if review.discarded or not review.ended or not review.draft or review.busy:
            continue
        values.append({"id": "notes:" + review.id, "notesId": review.id,
                       "path": "", "title": review.title, "summary": review.draft["summary"],
                       "startedAt": dt.datetime.fromisoformat(review.started),
                       "endedAt": dt.datetime.fromisoformat(review.ended),
                       "durationSeconds": max(0, (dt.datetime.fromisoformat(review.ended) - dt.datetime.fromisoformat(review.started)).total_seconds()),
                       "emails": [p["email"] for p in review.people if p.get("email")],
                       "attendees": review.people, "meta": {}, "sourceKind": "notes"})
        if review.meeting_context.get("retainTranscript") and review.retained_transcript:
            values.append(values[-1] | {"id": "transcript:" + review.id,
                                       "title": review.title + " (transcript)", "sourceKind": "transcript"})
    return sorted(values, key=lambda r: str(r.get("startedAt") or ""), reverse=True)


def select(app, identity):
    values = records(app)
    return next((r for r in values if r["id"] == identity), None) if identity else (values[0] if values else None)


def text(app, record):
    app.NOTES.sweep()
    if record.get("notesId"):
        review = app.NOTES.reviews.get(record["notesId"])
        if not review or review.discarded or not review.draft:
            return "", "Meeting notes are no longer available"
        if record.get("sourceKind") == "transcript":
            return "\n".join(f"[{s['seconds']:.1f}s {s['speaker']}] {s['text']}" for s in review.retained_transcript), None
        return render(review), None
    return app._read_transcript_text(record)
