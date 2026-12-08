"""With no JIRA_SERVICE_DESK_KEY and no remembered choice, the project key was
empty. list_issue_types then requested /rest/api/3/project/ -- Jira's "all
projects" endpoint -- which answers with a list, so .get("issueTypes") raised
AttributeError and the dialog showed "Failed to load Jira context".
"""

import pytest

from engine import jira


def test_empty_project_key_never_calls_the_all_projects_endpoint(monkeypatch):
    calls = []

    def _get(path, params=None):
        calls.append(path)
        raise AssertionError(f"must not request {path}")

    monkeypatch.setattr(jira, "_get", _get)

    assert jira.list_issue_types("") == []
    assert calls == []


def test_list_response_does_not_crash_issue_types(monkeypatch):
    """Defence in depth: a list where a project object was expected."""
    monkeypatch.setattr(
        jira, "_get", lambda *_a, **_k: [{"key": "DAS"}, {"key": "IT"}]
    )

    assert jira.list_issue_types("DAS") == []


def test_issue_types_skip_subtasks(monkeypatch):
    monkeypatch.setattr(jira, "_get", lambda *_a, **_k: {
        "issueTypes": [
            {"id": 1, "name": "Task"},
            {"id": 2, "name": "Sub-task", "subtask": True},
            {"id": 3, "name": "Service Request"},
        ],
    })

    assert jira.list_issue_types("DAS") == [
        {"id": "1", "name": "Task"},
        {"id": "3", "name": "Service Request"},
    ]


def test_unreachable_jira_yields_no_issue_types(monkeypatch):
    """_get returns None on transport errors and non-2xx responses."""
    monkeypatch.setattr(jira, "_get", lambda *_a, **_k: None)

    assert jira.list_issue_types("DAS") == []


@pytest.mark.parametrize("payload", [None, [], {"nope": 1}])
def test_organizations_tolerate_unexpected_shapes(monkeypatch, payload):
    monkeypatch.setattr(jira, "_get", lambda *_a, **_k: payload)

    assert jira.list_organizations() == []


def test_projects_fall_back_to_the_unpaginated_list(monkeypatch):
    responses = {
        "/rest/api/3/project/search": {"no_values_key": True},
        "/rest/api/3/project": [{"id": 10, "key": "DAS", "name": "Support"}],
    }
    monkeypatch.setattr(jira, "_get", lambda path, params=None: responses[path])

    assert jira.list_projects() == [
        {"id": "10", "key": "DAS", "name": "Support", "type": ""},
    ]
