import base64
import datetime

import pytest

from engine import crm


class Response:
    def __init__(self, status_code=200, payload=None, text="", headers=None):
        self.status_code = status_code
        self._payload = payload or {}
        self.text = text
        self.headers = headers or {}
        self.reason = ""

    def json(self):
        return self._payload


def _configure(monkeypatch):
    monkeypatch.setattr(crm.config, "CRM_ENABLED", True)
    monkeypatch.setattr(crm.config, "CRM_URL", "https://tenant.crm4.dynamics.com")
    monkeypatch.setattr(crm.config, "GRAPH_CLIENT_ID", "desktop-client")
    monkeypatch.setattr(crm, "get_token_for_scopes", lambda *args, **kwargs: "token")


def test_list_opportunities_uses_delegated_visibility_not_owner_filter(monkeypatch):
    _configure(monkeypatch)
    calls = []

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs))
        return Response(payload={"value": [{
            "opportunityid": "7c838f9c-77c2-4d28-8e97-33a06b4407b1",
            "name": "TÜV - CR Zeiterfassung v2",
            "modifiedon": "2026-08-03T14:16:00Z",
            "_ownerid_value@OData.Community.Display.V1.FormattedValue": "Bettina Meiss",
            "_customerid_value@OData.Community.Display.V1.FormattedValue": "TÜV Rheinland",
            "_parentcontactid_value": "5b7923bb-d11b-4156-afcc-6e7accc9b8c8",
            "_parentcontactid_value@OData.Community.Display.V1.FormattedValue": "Alexander Wilke",
        }]})

    monkeypatch.setattr(crm.requests, "request", request)
    result = crm.list_opportunities()

    assert result[0]["name"] == "TÜV - CR Zeiterfassung v2"
    assert result[0]["contactName"] == "Alexander Wilke"
    params = calls[0][2]["params"]
    assert params["$filter"] == "statecode eq 0"
    assert "ownerid" not in params["$filter"]
    assert "$top" not in params


@pytest.mark.parametrize(("loader", "entity_set", "id_field", "name_field"), [
    (crm.list_opportunities, "opportunities", "opportunityid", "name"),
    (crm.list_accounts, "accounts", "accountid", "name"),
    (crm.list_contacts, "contacts", "contactid", "fullname"),
])
def test_crm_target_lists_accumulate_all_dataverse_pages(
    monkeypatch, loader, entity_set, id_field, name_field,
):
    _configure(monkeypatch)
    calls = []
    continuation = (
        f"https://tenant.crm4.dynamics.com/api/data/v9.2/{entity_set}"
        "?$skiptoken=page-2"
    )

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs))
        if len(calls) == 1:
            return Response(payload={
                "value": [{id_field: "first-id", name_field: "First"}],
                "@odata.nextLink": continuation,
            })
        return Response(payload={
            "value": [{id_field: "second-id", name_field: "Second"}],
        })

    monkeypatch.setattr(crm.requests, "request", request)

    result = loader(interactive=False)

    assert [item["id"] for item in result] == ["first-id", "second-id"]
    assert "$top" not in calls[0][2]["params"]
    assert calls[1][1] == continuation
    assert calls[1][2]["params"] is None


def test_crm_paging_rejects_continuation_url_from_another_host(monkeypatch):
    _configure(monkeypatch)
    calls = []

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs))
        return Response(payload={
            "value": [{"accountid": "first-id", "name": "First"}],
            "@odata.nextLink": "https://attacker.example/accounts?$skiptoken=token",
        })

    monkeypatch.setattr(crm.requests, "request", request)

    with pytest.raises(RuntimeError, match="outside the configured environment"):
        crm.list_accounts(interactive=False)

    assert len(calls) == 1


def test_crm_paging_rejects_repeated_continuation_url(monkeypatch):
    _configure(monkeypatch)
    continuation = (
        "https://tenant.crm4.dynamics.com/api/data/v9.2/accounts"
        "?$skiptoken=repeated"
    )
    calls = []

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs))
        return Response(payload={
            "value": [{"accountid": f"account-{len(calls)}", "name": "Account"}],
            "@odata.nextLink": continuation,
        })

    monkeypatch.setattr(crm.requests, "request", request)

    with pytest.raises(RuntimeError, match="invalid or repeated continuation URL"):
        crm.list_accounts(interactive=False)

    assert len(calls) == 2


def test_check_access_uses_silent_whoami_request(monkeypatch):
    calls = []

    def request(method, path, **kwargs):
        calls.append((method, path, kwargs))
        return Response(payload={"UserId": "cadc572f-a779-f011-b4cb-7c1e52846642"})

    monkeypatch.setattr(crm, "_request", request)

    connected, reason = crm.check_access(interactive=False)

    assert connected is True
    assert reason is None
    assert calls == [("GET", "/WhoAmI", {"interactive": False})]


def test_check_access_surfaces_dataverse_access_error(monkeypatch):
    def request(*_args, **_kwargs):
        raise RuntimeError("CRM HTTP 403: user has no access")

    monkeypatch.setattr(crm, "_request", request)

    connected, reason = crm.check_access(interactive=True)

    assert connected is False
    assert reason == "CRM HTTP 403: user has no access"


def test_markdown_summary_becomes_bounded_plain_crm_description():
    markdown = """## Summary

**Customer** discussed [Project Alpha](https://example.test).

### Actions

- Send proposal
- Arrange follow-up
"""

    result = crm.phone_call_description(markdown, transcript_attached=True)

    assert "#" not in result
    assert "**" not in result
    assert "](https://" not in result
    assert "• Send proposal" in result
    assert result.endswith("Full transcript: see the CRM Notes tab.")
    assert len(result) <= 2000


def test_create_completed_phone_call_and_attach_transcript(monkeypatch, tmp_path):
    _configure(monkeypatch)
    activity_id = "05cdf9de-78e2-40d8-b9fb-d0d01b660bc8"
    user_id = "cadc572f-a779-f011-b4cb-7c1e52846642"
    contact_id = "5b7923bb-d11b-4156-afcc-6e7accc9b8c8"
    calls = []

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs.get("json")))
        if "/opportunities(" in url:
            return Response(payload={
                "name": "TÜV - CR Zeiterfassung v2",
                "_parentcontactid_value": contact_id,
            })
        if url.endswith("/WhoAmI"):
            return Response(payload={"UserId": user_id})
        if url.endswith("/phonecalls") and method == "POST":
            return Response(204, headers={
                "OData-EntityId": f"https://tenant.crm4.dynamics.com/api/data/v9.2/phonecalls({activity_id})"
            })
        return Response(204)

    monkeypatch.setattr(crm.requests, "request", request)
    transcript = tmp_path / "call.md"
    transcript.write_text("# Call\n\nFull transcript", encoding="utf-8")
    started = datetime.datetime(2026, 8, 4, 9, 0)
    ended = datetime.datetime(2026, 8, 4, 9, 42)

    result, error = crm.create_phone_call(
        "7c838f9c-77c2-4d28-8e97-33a06b4407b1",
        "Voice Transcriber: Customer call",
        "Summary",
        "outgoing",
        started,
        ended,
        str(transcript),
    )

    assert error is None
    assert result["id"] == activity_id
    create_payload = next(payload for method, url, payload in calls
                          if method == "POST" and url.endswith("/phonecalls"))
    assert create_payload["directioncode"] is True
    assert create_payload["actualdurationminutes"] == 42
    assert create_payload["description"] == "Summary"
    assert create_payload["regardingobjectid_opportunity_phonecall@odata.bind"].startswith("/opportunities(")
    assert create_payload["phonecall_activity_parties"] == [
        {
            "partyid_systemuser@odata.bind": f"/systemusers({user_id})",
            "participationtypemask": 1,
        },
        {
            "partyid_contact@odata.bind": f"/contacts({contact_id})",
            "participationtypemask": 2,
        },
    ]
    completion = next(payload for method, url, payload in calls
                      if method == "PATCH" and "/phonecalls(" in url)
    assert completion == {
        "statecode": 1,
        "statuscode": 2,
        "description": "Summary\n\nFull transcript: see the CRM Notes tab.",
    }
    annotation = next(payload for method, url, payload in calls
                      if method == "POST" and url.endswith("/annotations"))
    assert base64.b64decode(annotation["documentbody"]) == transcript.read_bytes()
    assert annotation["objectid_phonecall@odata.bind"] == f"/phonecalls({activity_id})"
    assert annotation["notetext"] == "Call\n\nFull transcript"


def test_transcript_note_always_has_readable_text_and_attachment(monkeypatch, tmp_path):
    _configure(monkeypatch)
    activity_id = "05cdf9de-78e2-40d8-b9fb-d0d01b660bc8"
    calls = []

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs.get("json")))
        if "/opportunities(" in url:
            return Response(payload={
                "name": "Opportunity",
                "_parentcontactid_value": "5b7923bb-d11b-4156-afcc-6e7accc9b8c8",
            })
        if url.endswith("/WhoAmI"):
            return Response(payload={"UserId": "cadc572f-a779-f011-b4cb-7c1e52846642"})
        if url.endswith("/phonecalls") and method == "POST":
            return Response(payload={"activityid": activity_id})
        return Response(204)

    monkeypatch.setattr(crm.requests, "request", request)
    transcript = tmp_path / "call.md"
    transcript.write_text("# Transcript\n\nSpoken content", encoding="utf-8")
    now = datetime.datetime(2026, 8, 4, 9, 0)

    result, error = crm.create_phone_call(
        "7c838f9c-77c2-4d28-8e97-33a06b4407b1",
        "Customer call",
        "Summary",
        "outgoing",
        now,
        now + datetime.timedelta(minutes=5),
        str(transcript),
    )

    assert error is None and result
    annotation = next(payload for method, url, payload in calls
                      if method == "POST" and url.endswith("/annotations"))
    assert annotation["notetext"] == "Transcript\n\nSpoken content"
    assert base64.b64decode(annotation["documentbody"]) == transcript.read_bytes()
    assert annotation["filename"] == "call.md"


def test_incoming_call_uses_received_completion_status(monkeypatch):
    _configure(monkeypatch)
    calls = []

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs.get("json")))
        if "/opportunities(" in url:
            return Response(payload={
                "name": "Opportunity",
                "_customerid_value": "f539329d-071c-4a10-904f-d2fe6f619855",
                "_customerid_value@Microsoft.Dynamics.CRM.lookuplogicalname": "account",
            })
        if url.endswith("/WhoAmI"):
            return Response(payload={"UserId": "cadc572f-a779-f011-b4cb-7c1e52846642"})
        if url.endswith("/phonecalls"):
            return Response(payload={"activityid": "05cdf9de-78e2-40d8-b9fb-d0d01b660bc8"})
        return Response(204)

    monkeypatch.setattr(crm.requests, "request", request)
    now = datetime.datetime(2026, 8, 4, 9, 0)
    result, error = crm.create_phone_call(
        "7c838f9c-77c2-4d28-8e97-33a06b4407b1",
        "Incoming call",
        "",
        "incoming",
        now,
        now + datetime.timedelta(minutes=10),
    )

    assert error is None and result
    create_payload = next(payload for method, url, payload in calls
                          if method == "POST" and url.endswith("/phonecalls"))
    assert create_payload["directioncode"] is False
    assert create_payload["phonecall_activity_parties"][1] == {
        "partyid_account@odata.bind": "/accounts(f539329d-071c-4a10-904f-d2fe6f619855)",
        "participationtypemask": 1,
    }
    assert create_payload["phonecall_activity_parties"][0]["participationtypemask"] == 2
    completion = next(payload for method, url, payload in calls
                      if method == "PATCH")
    assert completion["statuscode"] == 4


@pytest.mark.parametrize((
    "target_type", "target_id", "entity_set", "name_field", "target_name",
    "regarding_property", "party_property",
), [
    (
        "account", "f539329d-071c-4a10-904f-d2fe6f619855", "accounts", "name",
        "Data Assessment Solutions", "regardingobjectid_account_phonecall@odata.bind",
        "partyid_account@odata.bind",
    ),
    (
        "contact", "5b7923bb-d11b-4156-afcc-6e7accc9b8c8", "contacts", "fullname",
        "Alexander Wilke", "regardingobjectid_contact_phonecall@odata.bind",
        "partyid_contact@odata.bind",
    ),
])
def test_create_phone_call_for_account_or_contact(
    monkeypatch,
    target_type,
    target_id,
    entity_set,
    name_field,
    target_name,
    regarding_property,
    party_property,
):
    _configure(monkeypatch)
    activity_id = "05cdf9de-78e2-40d8-b9fb-d0d01b660bc8"
    user_id = "cadc572f-a779-f011-b4cb-7c1e52846642"
    calls = []

    def request(method, url, **kwargs):
        calls.append((method, url, kwargs.get("json")))
        if f"/{entity_set}(" in url:
            return Response(payload={
                f"{target_type}id": target_id,
                name_field: target_name,
            })
        if url.endswith("/WhoAmI"):
            return Response(payload={"UserId": user_id})
        if url.endswith("/phonecalls") and method == "POST":
            return Response(payload={"activityid": activity_id})
        return Response(204)

    monkeypatch.setattr(crm.requests, "request", request)
    now = datetime.datetime(2026, 8, 4, 9, 0)
    result, error = crm.create_phone_call(
        target_id,
        "Customer call",
        "Summary",
        "outgoing",
        now,
        now + datetime.timedelta(minutes=5),
        target_type=target_type,
    )

    assert error is None and result
    assert result["targetName"] == target_name
    assert result["targetType"] == target_type
    create_payload = next(payload for method, url, payload in calls
                          if method == "POST" and url.endswith("/phonecalls"))
    expected_bind = f"/{entity_set}({target_id})"
    assert create_payload[regarding_property] == expected_bind
    assert create_payload["phonecall_activity_parties"][1] == {
        party_property: expected_bind,
        "participationtypemask": 2,
    }
