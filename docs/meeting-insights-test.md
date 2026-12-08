# Meeting insights validation

Run the isolated Python suite and frontend build as in `meeting-notes-test.md`.
`frontend/tests/notes-insights.cjs` runs against its own static server with synthetic
API responses and headless Edge. It checks transcript opt-in, context saving, failed
save recovery, templates and deletion of retained quotations. No recording or Azure
call is needed. The Python tests additionally check input limits, same-origin/JSON
protection, persistence opt-in, reload, erasure and rejection of invented quotations.

## Human acceptance

1. On the idle screen, open Prepare the next meeting. Enter synthetic project context,
   an agenda and vocabulary, select Project status and save. Start an authorized test
   meeting. Confirm the context transferred; the next meeting should start blank.
2. Open diagnostics. Both physical devices should display names, levels and recent
   frame activity. Silence can still have frames. Disconnect a device and check the
   recovery warning and updated device name. The language is configured, not detected.
3. Opt into the live transcript. Confirm timestamps and mixed-audio labels. Hide it;
   the UI should clear the text. Stop and wait for successful summarization; the raw
   transcript must become unavailable. Retry expiry also removes it.
4. Inspect supporting quotations for tasks and decisions. Compare their meaning with
   the conversation: exact text matching alone does not establish semantic support.
   Edit a task; the quotation label still describes the generated version.
   Use Sources on a task to filter quotations by its reconciled task ID; Show all
   sources restores the complete list. Ambiguous task-title matches are not linked.
5. With quotation retention off, restart and verify that no excerpts remain. Repeat
   with retention enabled before stopping: excerpts should survive restart locally
   but never appear in OneNote. Delete retained quotations in the sources panel and
   restart again; they should be gone. Saved context remains with the meeting.

New meeting state uses schema version 11. Existing versions 1–10 remain readable;
older application builds reject version 11 rather than silently dropping consent
and quotation metadata. Keep the newer application when reviewing these meetings.

## Synthetic model quality evaluation (explicit opt-in)

`tests/manual/notes_regression_eval.py` exports `evaluate(provider)` and
`write_report(result, path)`. Importing it makes no network requests. Supply an
in-memory dictionary with `endpoint`, `key`, and `model` only when authorized to
call that Azure deployment. Do not copy credentials into this repository.

The evaluator makes nine sequential requests using fabricated German and English
conversations, including German speech with English notes, cancellation, unclear
ownership, and interim/final task identity. An optional `baseline` callable with the
same signature doubles the requests, using identical fixtures and provider settings.
The JSON report includes both versions' complete synthetic inputs and outputs, named
automatic checks and blank human-review fields. Save it outside the repository.

Automatic checks catch unexpected task counts, guessed owner/deadline/recipient
fields, email addresses and changing task IDs. A person must still assess language,
facts, semantic ownership and usefulness. `automaticChecksPassed` is not a quality
approval; the report always says `human_review_required`. This evaluator targets
Meeting Notes; it does not certify the separate legacy Markdown summarizer or prove
that Azure Speech applies phrase bias. No live-model result is claimed by offline tests.

## Privacy policy and expiry acceptance

See [meeting-privacy.md](meeting-privacy.md) before enabling retention. Optional
retention tests require a deployment profile permitting retention. Also run
`frontend/tests/notes-privacy.cjs` after the frontend build. Check the disabled-policy
state, expiry across restart, expiry of old records outside the visible history,
translations/corrections disappearing, and Stop and erase transcript during an
outstanding synthetic model request. Full-transcript OneNote sharing must wait for
explicit publication after review. Local deletion must never claim to delete exports.
