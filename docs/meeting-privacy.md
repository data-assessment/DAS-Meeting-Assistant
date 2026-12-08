# Privacy and retention for Meeting Notes

The default retained output is minutes, decisions and tasks for user review. New installations
start capture manually. An existing user's saved automatic-start preference is preserved;
review that preference before deployment. Every meeting starts with transcript and
quotation retention off. Live transcription still sends audio to the configured Speech
service and text to the configured summarization service, even without saved audio.

## Deployment policy

An administrator can permit optional verbatim content in `deployment-profile.json`:

```json
{
  "NOTES_RETENTION_ALLOWED": "true",
  "NOTES_RETENTION_DAYS": "7"
}
```

Add these fields to the profile's existing `settings` object; preserve its other fields.
Without explicit permission, retaining transcripts or quotations is disabled, including
through the API. User Settings, process environment and the per-user `.env` cannot
relax this policy. Protect the installed profile using the organization's deployment
permissions. This is not a security boundary against a local administrator modifying
application files.

The retention period is 1–30 days (7 if omitted), starting with the first opt-in save.
The first opt-in time is saved. Shorter deployment limits apply to existing records,
including archives and records outside the visible history. Effective expiry is the
earlier of the saved deadline and first opt-in plus the current limit. Later saves,
reloads or policy increases cannot extend a deadline that has already been shortened.
For older records without an opt-in time, meeting start is used as a conservative
bound; if no trustworthy age is available, optional content is removed. Minutes and
tasks remain. Permission does not enable retention
for any meeting automatically. The participant-notice text is a reminder, not evidence
of participant consent or a legal basis.

## Erasure and exports

- Successful final summarization or retry expiry clears transient source content.
  Translations and corrected previews follow the source lifecycle and are cleared when
  the source expires, is deleted, or its view is hidden. Late transformation responses
  are discarded.
- Optional saved transcripts and quotations expire while the app runs, or on its next
  start. Records outside the visible history and legacy JSON copies are included.
  There is no background deletion service while the app is closed.
- Existing retained content without an expiry is removed on upgrade/startup. Revoking
  retention permission also removes optional retained content. Minutes and tasks remain.
- Explicit deletion covers application-managed migration archives and interrupted
  writes for the same meeting. A content-free deletion marker survives restart and
  prevents those copies from restoring erased content. If cleanup is blocked, the
  app reports failure and retries; it does not report successful deletion. An erased
  content category cannot be re-enabled for that same meeting. Other meetings and
  their minutes/tasks are preserved.
- **Stop and erase transcript** stops capture, erases local source text and quotations,
  suppresses final summarization and discards pending model results. Existing minutes
  remain available for review. Already submitted provider requests cannot be recalled.
- OneNote publication containing a full transcript waits for explicit publication after
  the meeting. Review the transcript in Context, diagnostics and sources first.
- Jira ticket creation and Dynamics exports remain separate explicit actions after
  draft review. Dynamics attachments are opt-in and have an exact preview; expired
  sources cannot be exported from a stale dialog. The source is revalidated again
  immediately before the Dynamics attachment request, after authentication. If it
  changed, expired or was deleted, the attachment is skipped with a warning. A
  phone call already created remains recorded, and retry does not duplicate it.
  An attachment request already sent to the service cannot be recalled.
- Local deletion cannot remove clipboard copies, provider-side records, exports, backups
  or shared OneNote/Jira/Dynamics content. Handle those copies under their respective
  retention and deletion processes. Optional local content is plaintext; use appropriate
  Windows account access controls, disk encryption and backup policy.

## Organizational assessment before use

Determine the purpose, necessity and legal basis; inform participants before starting;
provide a practical objection process; assess sensitive conversations and employee
rights. Check provider contracts, data locations, access controls and international
transfers. Prefer manual minutes where they meet the purpose. These application controls
do not certify GDPR compliance or establish permission to capture a meeting.

## Verification

`tests/test_notes_privacy.py` covers policy enforcement, expiry, old/unloaded files,
late model responses, stopping processing, explicit OneNote publication and confirmed
versus uncertain Jira failures. `frontend/tests/notes-privacy.cjs` uses synthetic data
to check translation/correction cleanup, late replies and the privacy-stop control.
No test records a meeting or writes to Azure, Jira or Dynamics.

`tests/test_notes_privacy_regressions.py` covers archive erasure and restart after
write failures, retroactive policy shortening and migration, and Dynamics attachment
checks after deletion, expiry and authentication, including duplicate-free retries.
