# Voice Transcriber features in DAS Meeting Assistant

This change includes meeting diagnostics, source-backed review and per-meeting
context alongside the optional desktop integrations from DAS
Voice Transcriber (`dataassessment/das-solutions/teams-transcriber`), while keeping
Meeting Notes' explicit review and optional transcript retention.

## Feature map

| Voice Transcriber capability | Meeting Assistant implementation |
|---|---|
| Teams detection, manual recording, silence prompt | Existing workflows preserved |
| Batch transcription, model fallback and retry of saved audio | Existing legacy recording mode, selectable by disabling Meeting Notes in Community settings; uses its own model settings |
| Transcript search/copy/translation | Existing legacy tools plus search, copy and explicit German/English translation in Meeting Notes sources |
| OneNote notes and transcript export | Derived notes by default; optional retained transcript inclusion selected in meeting context |
| Jira OAuth, projects, organizations, issue types | Settings connection and export dialog available from finished notes and legacy recordings |
| Jira topic detection and multiple tickets | Editable topic list, then editable full drafts, then a separate create action |
| Dynamics accounts, contacts, opportunities and phone calls | Searchable target selection, direction, reviewed description, optional exact source attachment |
| Remembered export destinations | OneNote preserved; Jira choices per project and CRM customer suggestions |
| Speech service reconnect | Up to five retries for transient connection/service failures, visible gap warning, independent speaker labels after reconnect |
| Multilingual recognition | Deutsch + English in language selector; Community custom field accepts up to ten comma-separated distinct language candidates |
| Separate output language | Per-meeting German/English notes language, independent of recognition and app language |
| Business vocabulary correction | Explicit dictionary-anchored correction suggestions beside the unchanged original; model suggestions never overwrite evidence |
| Full transcript history | Optional local retention, disabled by default; separate deletion |
| Company context, source quotations, diagnostics | Included in this change |

Private backend deployments and organization configuration are not desktop features
and are not copied into this repository. No production service access is required
for the synthetic test suite.

## Jira setup and use

Open **Jira / Dynamics 365 / Advanced settings**, enable Jira and save. Use your
Atlassian Cloud hostname (for example `example.atlassian.net`). Choose the project,
issue type and optional site-specific Organizations field. Nothing is created by
opening the dialog or generating drafts. Review descriptions as well as titles,
then choose **Create reviewed tickets**. AI-generated evidence also needs review.

Community uses an administrator-configured Atlassian OAuth 2.0 (3LO) application:
client ID, client secret, registered localhost callback and approved scopes. These
credentials are configured locally, never bundled in the public repository. The
callback must match the desktop server port. Refresh/access tokens are encrypted
with Windows current-user DPAPI and bound to the profile/configuration.

Managed uses an existing organization-operated OAuth broker. The public deployment
profile can supply `JIRA_AUTH_MODE=central`, `JIRA_BROKER_ENDPOINT` and
`JIRA_BROKER_SCOPE` (`api://<application-id>/<scope>`). The broker uses delegated
Microsoft sign-in and must implement the Voice Transcriber client contract:
`POST /jira/oauth/start`, `GET /jira/oauth/token`, `DELETE /jira/oauth/grant`.
The start response supplies an Atlassian authorization URL; the token response
supplies the matching `accessToken` and `cloudId`. No broker is deployed by this PR.
This works independently of whether AI uses direct Entra access or a gateway.

A durable local export ledger prevents repeating an identical successful or
uncertain write after a retry/restart. If the outcome is uncertain, check Jira
before taking further action. Editing a payload creates a different export; the
ledger does not identify semantically equivalent tickets or deduplicate across PCs.
An Organizations-field error is shown; the client does not silently drop it.

## Dynamics setup and use

Enable CRM and enter the HTTPS Dataverse origin, for example
`https://example.crm4.dynamics.com`. The configured Microsoft public client must
have delegated Dynamics access and the user must have the appropriate record and
activity privileges. **Connect CRM** requests sign-in explicitly.

From finished notes choose **Dynamics 365**, review the selected account/contact/
opportunity, subject, direction and description. Source attachment is off by
default. Enable it and inspect its preview before creating the phone call.
Retained transcripts appear as a distinct source; Meeting Notes are labeled as
notes. A source change after preview requires refreshing before export. Partial
completion/attachment failures report the created record rather than hiding it
and inviting a duplicate. Identical retries use the same local export ledger.

## Transcript and language behavior

Before or during capture, open **Context, diagnostics and sources**. Choose the
notes language and optionally retain the full transcript. Retention uses the local
meeting-state file and is not encryption. OneNote transcript sharing has a separate
checkbox; the notebook's readers will be able to read it. Local deletion does not
remove copies already shared to OneNote, Jira, Dynamics or the clipboard.

Recognition restarts can lose speech during a connection gap. A warning remains
visible. Speaker IDs after a restart belong to a new group and do not establish
that a speaker is the same person. Business-term correction suggestions accept
only exact source substrings and exact configured dictionary targets, but still
need human review for meaning. Translation/correction are explicit model calls.

## Validation and release checks

Automated tests use synthetic transcripts, simulated cloud responses and isolated
local state. `tests/test_voice_parity.py` covers retention/reload/deletion, OneNote
consent, encrypted Jira cache, callback validation, exact source selection,
provider routing, duplicate export protection and reconnect speaker separation.
`frontend/tests/notes-integrations.cjs` verifies that generating Jira drafts sends
no tickets and that Dynamics attachments remain opt-in with a preview.

Before release, an authorized user still needs to verify real Jira grants and
issue fields, Dynamics privileges and phone-call completion, and Azure Speech
multilingual/reconnect/phrase-list behavior in Community and Managed modes. Real
model output quality also needs review. This work does not start recordings,
create cloud resources, grant tenant consent or write real tickets/CRM records.
