"""User-delegated Dynamics 365 / Dataverse transcript export.

The desktop app acquires a Dataverse token for the same signed-in Microsoft
account it already uses for Graph. No CRM credential or application secret is
stored locally. All queries and writes therefore use the CRM permissions of the
current user.
"""
from __future__ import annotations

import base64
import datetime
import html
import os
import re
import uuid
from urllib.parse import urlsplit

import requests

import config
from engine.graph_auth import get_token_for_scopes

_TIMEOUT = 30
_API_VERSION = "v9.2"
_FORMATTED = "@OData.Community.Display.V1.FormattedValue"
_LOOKUP_TYPE = "@Microsoft.Dynamics.CRM.lookuplogicalname"
_DESCRIPTION_LIMIT = 2000
_NOTE_TEXT_LIMIT = 100_000
_TRANSCRIPT_NOTE_REFERENCE = "Full transcript: see the CRM Notes tab."


def _log(message: str) -> None:
    print("[crm]", message)


def markdown_to_plain_text(value: str) -> str:
    """Turn the generated Markdown summary into readable CRM plain text."""
    text = html.unescape(str(value or "")).replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"```[^\n]*\n?", "", text)
    text = re.sub(r"!\[([^]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)

    lines = []
    for raw_line in text.splitlines():
        line = re.sub(r"^\s{0,3}#{1,6}\s+", "", raw_line)
        line = re.sub(r"^\s*>\s?", "", line)
        line = re.sub(r"^\s*[-*+]\s+", "• ", line)
        if re.fullmatch(r"\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*", line):
            continue
        if "|" in line:
            cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
            line = " · ".join(cell for cell in cells if cell)
        line = re.sub(r"(`{1,2}|\*\*|__|~~)", "", line)
        line = re.sub(r"(?<!\w)[*_]([^\n*_]+)[*_](?!\w)", r"\1", line)
        lines.append(line.rstrip())
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def phone_call_description(value: str, transcript_attached: bool = False) -> str:
    """Create the bounded plain-text phone-call description."""
    description = markdown_to_plain_text(value)
    if not transcript_attached:
        return description[:_DESCRIPTION_LIMIT].rstrip()
    separator = "\n\n" if description else ""
    available = _DESCRIPTION_LIMIT - len(separator) - len(_TRANSCRIPT_NOTE_REFERENCE)
    description = description[:available].rstrip()
    return f"{description}{separator}{_TRANSCRIPT_NOTE_REFERENCE}"


def available() -> tuple[bool, str | None]:
    if not config.CRM_ENABLED:
        return False, "CRM disabled (CRM_ENABLED=false)"
    if not config.CRM_URL:
        return False, "CRM_URL not set"
    if not config.GRAPH_CLIENT_ID:
        return False, "GRAPH_CLIENT_ID not set"
    return True, None


def check_access(interactive: bool = False) -> tuple[bool, str | None]:
    """Acquire the Dataverse token and verify access to the configured environment."""
    try:
        _request("GET", "/WhoAmI", interactive=interactive)
        return True, None
    except Exception as exc:
        return False, str(exc)


def _guid(value: str, label: str) -> str:
    try:
        return str(uuid.UUID(str(value or "").strip().strip("{}")))
    except (ValueError, AttributeError) as exc:
        raise ValueError(f"invalid {label}") from exc


def _context(interactive: bool = True) -> tuple[str, dict]:
    ok, why = available()
    if not ok:
        raise RuntimeError(why)
    endpoint = urlsplit(config.CRM_URL)
    if (endpoint.scheme != "https" or endpoint.username or endpoint.password or endpoint.port
            or endpoint.path not in ("", "/") or endpoint.query or endpoint.fragment
            or not re.fullmatch(r"[a-zA-Z0-9-]+\.crm[0-9]*\.dynamics\.com", endpoint.hostname or "")):
        raise RuntimeError("Use the HTTPS Dataverse environment origin, without a path.")
    scope = f"{config.CRM_URL}/user_impersonation"
    token = get_token_for_scopes(
        [scope],
        interactive=interactive,
        label="Dynamics 365 CRM",
    )
    if not token:
        raise RuntimeError("CRM sign-in required")
    return (
        f"{config.CRM_URL}/api/data/{_API_VERSION}",
        {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "Content-Type": "application/json",
            "OData-MaxVersion": "4.0",
            "OData-Version": "4.0",
            "Prefer": (
                'odata.include-annotations="OData.Community.Display.V1.FormattedValue,'
                'Microsoft.Dynamics.CRM.lookuplogicalname"'
            ),
        },
    )


def _error(response: requests.Response) -> str:
    try:
        data = response.json()
        detail = ((data.get("error") or {}).get("message") or "").strip()
    except Exception:
        detail = ""
    return detail or response.text[:600] or getattr(response, "reason", "")


class RejectedRequest(RuntimeError):
    pass


def _request(method: str, path: str, *, params=None, payload=None, interactive=True, before_send=None):
    base, headers = _context(interactive)
    if before_send is not None:
        before_send()
    try:
        response = requests.request(
            method,
            base + path,
            headers=headers,
            params=params,
            json=payload,
            timeout=_TIMEOUT,
            allow_redirects=False,
        )
    except requests.RequestException as exc:
        raise RuntimeError(f"CRM request failed: {exc}") from exc
    if response.status_code >= 300:
        error_type = RejectedRequest if response.status_code in (400, 401, 403, 404, 422, 429) else RuntimeError
        raise error_type(f"CRM HTTP {response.status_code}: {_error(response)}")
    return response


def _continuation_path(next_link: str) -> str:
    """Turn a same-environment Dataverse continuation URL into an API path.

    Continuation links come from Dynamics, but validating their origin before the
    next authenticated request ensures a delegated token can never be forwarded
    to another host.
    """
    api_base = f"{config.CRM_URL.rstrip('/')}/api/data/{_API_VERSION}"
    expected = urlsplit(api_base)
    continuation = urlsplit(str(next_link or ""))
    api_path = expected.path.rstrip("/")
    if (
        continuation.scheme.casefold() != expected.scheme.casefold()
        or continuation.netloc.casefold() != expected.netloc.casefold()
        or not continuation.path.startswith(f"{api_path}/")
        or continuation.fragment
    ):
        raise RuntimeError("CRM returned a continuation URL outside the configured environment")
    path = continuation.path[len(api_path):]
    return f"{path}?{continuation.query}" if continuation.query else path


def _collection_values(
    path: str, *, params: dict[str, str], interactive: bool,
) -> list[dict]:
    """Read every page of a Dataverse collection in server-provided order."""
    values: list[dict] = []
    next_path = path
    next_params: dict[str, str] | None = params
    seen_links: set[str] = set()
    while next_path:
        data = _request(
            "GET", next_path, params=next_params, interactive=interactive,
        ).json()
        page = data.get("value", [])
        if not isinstance(page, list):
            raise RuntimeError("CRM returned an invalid collection response")
        values.extend(page)

        next_link = data.get("@odata.nextLink")
        if not next_link:
            break
        if not isinstance(next_link, str) or next_link in seen_links:
            raise RuntimeError("CRM returned an invalid or repeated continuation URL")
        seen_links.add(next_link)
        next_path = _continuation_path(next_link)
        # The continuation URL already contains the original query plus its
        # paging cookie; repeating params would corrupt the next request.
        next_params = None
    return values


def list_opportunities(interactive: bool = True) -> list[dict]:
    """Return open opportunities visible to the delegated CRM user.

    This intentionally does not filter on owner: the DAS tenant's ``My Open
    Opportunities`` view can be empty while shared opportunities remain writable.
    """
    records = _collection_values(
        "/opportunities",
        params={
            "$select": (
                "opportunityid,name,modifiedon,_ownerid_value,_customerid_value,"
                "_parentcontactid_value"
            ),
            "$filter": "statecode eq 0",
            "$orderby": "modifiedon desc",
        },
        interactive=interactive,
    )
    opportunities = []
    for item in records:
        opportunity_id = item.get("opportunityid")
        if not opportunity_id:
            continue
        opportunities.append({
            "id": opportunity_id,
            "name": item.get("name") or "(untitled opportunity)",
            "ownerName": item.get(f"_ownerid_value{_FORMATTED}") or "",
            "customerName": item.get(f"_customerid_value{_FORMATTED}") or "",
            # Raw lookup id, so a contact matched by email can be followed to
            # the opportunities that belong to its customer.
            "customerId": item.get("_customerid_value") or "",
            "contactId": item.get("_parentcontactid_value") or "",
            "contactName": item.get(f"_parentcontactid_value{_FORMATTED}") or "",
            "modifiedOn": item.get("modifiedon"),
        })
    return opportunities


def list_accounts(interactive: bool = True) -> list[dict]:
    """Return active accounts visible to the delegated CRM user."""
    records = _collection_values(
        "/accounts",
        params={
            "$select": "accountid,name,modifiedon,_ownerid_value",
            "$filter": "statecode eq 0",
            "$orderby": "modifiedon desc",
        },
        interactive=interactive,
    )
    return [{
        "id": item["accountid"],
        "name": item.get("name") or "(untitled account)",
        "ownerName": item.get(f"_ownerid_value{_FORMATTED}") or "",
        "modifiedOn": item.get("modifiedon"),
    } for item in records if item.get("accountid")]


def list_contacts(interactive: bool = True) -> list[dict]:
    """Return active contacts visible to the delegated CRM user."""
    records = _collection_values(
        "/contacts",
        params={
            "$select": (
                "contactid,fullname,modifiedon,_ownerid_value,"
                "_parentcustomerid_value,emailaddress1"
            ),
            "$filter": "statecode eq 0",
            "$orderby": "modifiedon desc",
        },
        interactive=interactive,
    )
    return [{
        "id": item["contactid"],
        "name": item.get("fullname") or "(unnamed contact)",
        "ownerName": item.get(f"_ownerid_value{_FORMATTED}") or "",
        "customerName": item.get(f"_parentcustomerid_value{_FORMATTED}") or "",
        # Raw lookup id, so an email match here can be followed to the parent
        # account and that account's opportunities.
        "customerId": item.get("_parentcustomerid_value") or "",
        "email": item.get("emailaddress1") or "",
        "modifiedOn": item.get("modifiedon"),
    } for item in records if item.get("contactid")]


def _target(target_type: str, target_id: str) -> dict:
    target_type = str(target_type or "").lower()
    definitions = {
        "opportunity": (
            "opportunities",
            "opportunityid,name,_customerid_value,_parentcontactid_value",
        ),
        "account": ("accounts", "accountid,name"),
        "contact": ("contacts", "contactid,fullname"),
    }
    if target_type not in definitions:
        raise ValueError("invalid CRM target type")
    entity_set, select = definitions[target_type]
    target_id = _guid(target_id, f"{target_type} id")
    response = _request(
        "GET",
        f"/{entity_set}({target_id})",
        params={"$select": select},
    )
    target = response.json()
    target["_target_id"] = target_id
    target["_target_type"] = target_type
    target["_target_name"] = (
        target.get("fullname") if target_type == "contact" else target.get("name")
    ) or f"(unnamed {target_type})"
    return target


def _who_am_i() -> str:
    response = _request("GET", "/WhoAmI")
    return _guid(response.json().get("UserId", ""), "CRM user id")


def _external_party(target: dict, participation_type: int) -> dict:
    target_type = target["_target_type"]
    target_id = target["_target_id"]
    if target_type in ("account", "contact"):
        entity_set = "accounts" if target_type == "account" else "contacts"
        return {
            f"partyid_{target_type}@odata.bind": f"/{entity_set}({target_id})",
            "participationtypemask": participation_type,
        }
    contact_id = target.get("_parentcontactid_value")
    if contact_id:
        return {
            "partyid_contact@odata.bind": f"/contacts({_guid(contact_id, 'contact id')})",
            "participationtypemask": participation_type,
        }
    customer_id = target.get("_customerid_value")
    customer_type = target.get(f"_customerid_value{_LOOKUP_TYPE}")
    if customer_id and customer_type in ("account", "contact"):
        entity_set = "accounts" if customer_type == "account" else "contacts"
        return {
            f"partyid_{customer_type}@odata.bind": (
                f"/{entity_set}({_guid(customer_id, 'customer id')})"
            ),
            "participationtypemask": participation_type,
        }
    raise RuntimeError("The opportunity has no primary contact or customer for Call To")


def _iso_utc(value: datetime.datetime) -> str:
    if value.tzinfo is None:
        value = value.astimezone()
    return value.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def _activity_id(response: requests.Response) -> str:
    try:
        activity_id = response.json().get("activityid")
    except Exception:
        activity_id = None
    if activity_id:
        return _guid(activity_id, "phone call id")
    entity_id = response.headers.get("OData-EntityId", "")
    if "(" in entity_id and entity_id.endswith(")"):
        return _guid(entity_id.rsplit("(", 1)[-1][:-1], "phone call id")
    raise RuntimeError("CRM created the phone call but returned no activity id")


def _create_transcript_note(
    activity_id: str,
    transcript_path: str,
    subject: str,
    source_text: str | None = None,
    source_label: str = "Transcript",
    source_validator=None,
) -> str | None:
    try:
        def validate_source():
            if source_validator is not None and not source_validator():
                raise ValueError("Source deleted, expired or changed. The attachment was not sent.")
        validate_source()
        if source_text is not None:
            document = source_text.encode("utf-8")
        else:
            with open(transcript_path, "rb") as stream:
                document = stream.read()
        note_text = markdown_to_plain_text(document.decode("utf-8", errors="replace"))
        if len(note_text) > _NOTE_TEXT_LIMIT:
            marker = (
                "\n\n[Transcript shortened to the Dataverse note limit."
                " Download the attached file for the complete transcript.]"
            )
            note_text = note_text[:_NOTE_TEXT_LIMIT - len(marker)].rstrip() + marker
        payload = {
            "subject": f"{subject} — {source_label}"[:500],
            "notetext": note_text,
            "objectid_phonecall@odata.bind": f"/phonecalls({activity_id})",
            "filename": (
                os.path.basename(transcript_path)
                if transcript_path.lower().endswith(".md")
                else f"{os.path.splitext(os.path.basename(transcript_path))[0]}.md"
            ),
            "mimetype": "text/markdown",
            "documentbody": base64.b64encode(document).decode("ascii"),
        }
        _request(
            "POST",
            "/annotations",
            payload=payload,
            **({"before_send": validate_source} if source_validator is not None else {}),
        )
        return None
    except Exception as exc:
        _log(f"phone call created, transcript note failed: {exc}")
        return str(exc)


def create_phone_call(
    target_id: str,
    subject: str,
    description: str,
    direction: str,
    started_at: datetime.datetime,
    ended_at: datetime.datetime,
    transcript_path: str | None = None,
    target_type: str = "opportunity",
    source_text: str | None = None,
    source_label: str = "Transcript",
    source_validator=None,
) -> tuple[dict | None, str | None]:
    """Create and complete a phone-call activity regarding a CRM record."""
    subject = (subject or "").strip()
    if not subject:
        return None, "Subject is required"
    attempted = False
    outgoing = direction != "incoming"
    duration = max(1, round((ended_at - started_at).total_seconds() / 60))
    try:
        target_type = str(target_type or "opportunity").lower()
        target = _target(target_type, target_id)
        user_id = _who_am_i()
        user_party = {
            "partyid_systemuser@odata.bind": f"/systemusers({user_id})",
            "participationtypemask": 1 if outgoing else 2,
        }
        external_party = _external_party(target, 2 if outgoing else 1)
        entity_sets = {
            "opportunity": "opportunities",
            "account": "accounts",
            "contact": "contacts",
        }
        regarding_property = f"regardingobjectid_{target_type}_phonecall@odata.bind"
        attempted = True
        create_response = _request(
            "POST",
            "/phonecalls",
            payload={
                "subject": subject[:200],
                "description": phone_call_description(description),
                "directioncode": outgoing,
                "scheduledstart": _iso_utc(started_at),
                "scheduledend": _iso_utc(ended_at),
                "actualstart": _iso_utc(started_at),
                "actualend": _iso_utc(ended_at),
                "actualdurationminutes": duration,
                regarding_property: f"/{entity_sets[target_type]}({target['_target_id']})",
                "phonecall_activity_parties": [user_party, external_party],
            },
        )
        activity_id = _activity_id(create_response)
        attachment_warning = (
            _create_transcript_note(activity_id, transcript_path or source_label + ".md", subject, source_text, source_label, source_validator)
            if transcript_path or source_text is not None else None
        )
        completion_payload = {
            "statecode": 1,
            "statuscode": 2 if outgoing else 4,
        }
        if transcript_path and not attachment_warning:
            completion_payload["description"] = phone_call_description(
                description,
                transcript_attached=True,
            )
        completion_warning = None
        try:
            _request("PATCH", f"/phonecalls({activity_id})", payload=completion_payload)
        except Exception:
            completion_warning = "Created, but marking the call complete failed. Check Dynamics before retrying."
        return {
            "id": activity_id,
            "url": (
                f"{config.CRM_URL}/main.aspx?pagetype=entityrecord&etn=phonecall"
                f"&id={activity_id}"
            ),
            "opportunityName": (
                target["_target_name"] if target_type == "opportunity" else ""
            ),
            "targetName": target["_target_name"],
            "targetType": target_type,
            "attachmentWarning": attachment_warning,
            "completionWarning": completion_warning,
        }, None
    except Exception as exc:
        _log(f"create phone call failed: {exc}")
        from engine.export_ledger import RejectedExport
        return None, RejectedExport(str(exc)) if not attempted or isinstance(exc, RejectedRequest) else str(exc)
