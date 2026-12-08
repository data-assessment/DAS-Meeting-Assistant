"""Synthetic, bilingual output-quality evaluation; importing never calls Azure.

Call evaluate(provider) explicitly with an in-memory endpoint/key/model dictionary.
Optional baseline callable has the same (text, provider, language) signature as
generate_draft. Both versions receive the same fixtures, sequentially. Results
include full synthetic outputs for human review, never the provider or credentials.
"""
import copy
import json
import re
from types import SimpleNamespace

from engine.meeting_notes import generate_draft
from engine.notes_edits import merge_generated
from engine.notes_schema import Draft

CASES = [
    {"name": "cancelled", "language": "de", "owner": "Robin", "count": 0,
     "phases": ["[S1 0s Alex] Robin, erstelle bitte einen Prototyp. [S2 5s Robin] Ja, ich übernehme das.",
                "[S3 120s Alex] Der Prototyp wird vollständig gestrichen. Es gibt keinen Arbeitsauftrag mehr. [S4 125s Robin] Einverstanden."]},
    {"name": "ambiguous_owner", "language": "en", "owner": "", "count": 1,
     "phases": ["[S1 0s Alex] We agree to prepare a migration proposal. [S2 5s Robin] Agreed, but we have not decided who will do it. There is no deadline yet."]},
    {"name": "stable_de", "language": "de", "owner": "Robin", "count": 1,
     "phases": ["[S1 0s Alex] Robin, erstelle bitte einen Migrationsplan. [S2 5s Robin] Ja, das übernehme ich. Einen Termin legen wir später fest.",
                "[S3 120s Alex] Es bleibt bei Robins Migrationsplan. Kein neuer Auftrag und weiterhin keine Frist."]},
    {"name": "german_to_english", "language": "en", "owner": "Robin", "count": 1,
     "phases": ["[S1 0s Alex] Robin, erstelle bitte einen Migrationsplan. [S2 5s Robin] Ja, ich übernehme das. Es gibt noch keinen Termin.",
                "[S3 120s Alex] Wir bestätigen den Migrationsplan von Robin. Weitere Aufgaben gibt es nicht."]},
    {"name": "english", "language": "en", "owner": "Robin", "count": 1,
     "phases": ["[S1 0s Alex] Robin, please prepare a migration plan. [S2 5s Robin] I will do that. We have not set a deadline.",
                "[S3 120s Alex] Robin's migration plan remains the only action. No deadline or recipient has been agreed."]},
]


def checks(case, drafts):
    final = drafts[-1]
    tasks = [t for t in final["tasks"] if t.get("included", True)]
    checks = {
        "expected_task_count": len(tasks) == case["count"],
        "no_invented_owner": all(t["owner"] == case["owner"] for t in tasks),
        "no_invented_deadline_or_recipient": all(not t["due"] and not t["recipient"] for t in tasks),
        "no_email_addresses": not bool(re.search(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", json.dumps(final))),
    }
    if len(drafts) > 1 and case["count"] == 1:
        first = [t for t in drafts[0]["tasks"] if t.get("included", True)]
        checks["stable_task_id"] = len(first) == len(tasks) == 1 and first[0]["id"] == tasks[0]["id"]
    return checks


def evaluate(provider, *, generate=generate_draft, baseline=None):
    rows = []
    for label, generator in [("current", generate)] + ([("baseline", baseline)] if baseline else []):
        for case in CASES:
            review = SimpleNamespace(draft=None, task_edits={}, task_titles={}, warning="")
            drafts = []
            for index in range(len(case["phases"])):
                # Final pass uses the complete transcript, as the application does.
                text = "\n".join(case["phases"][:index + 1])
                if review.draft:
                    text = "Previous notes (keep task IDs):\n" + json.dumps(review.draft, ensure_ascii=False) + "\nFull transcript:\n" + text
                generated = Draft.model_validate(generator(text, provider.copy(), case["language"])).model_dump()
                merge_generated(review, generated)
                drafts.append(copy.deepcopy(review.draft))
            rows.append({"version": label, "case": case["name"], "requestedLanguage": case["language"],
                         "input": case["phases"], "outputs": drafts, "checks": checks(case, drafts),
                         "humanReview": {"correctLanguage": None, "noInventedFacts": None,
                                         "correctMeaningAndOwnership": None, "usefulStructure": None}})
    return {"status": "human_review_required", "requests": sum(len(c["phases"]) for c in CASES) * (2 if baseline else 1),
            "automaticChecksPassed": all(all(r["checks"].values()) for r in rows), "results": rows}


def write_report(result, path):
    """Caller chooses a location outside the repository. No credentials in result."""
    from pathlib import Path
    target = Path(path)
    target.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
