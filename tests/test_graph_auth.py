import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from engine import graph_auth


class _ChangedCache:
    has_state_changed = True

    def __init__(self, serialized: str):
        self.serialized = serialized

    def serialize(self) -> str:
        return self.serialized


def test_invalid_cache_is_preserved_and_rebuilt(tmp_path):
    cache_path = tmp_path / "token_cache.bin"
    invalid = '{"first": true}\n{"second": true}'
    cache_path.write_text(invalid, encoding="utf-8")

    recovered = graph_auth._load_cache(str(cache_path))

    assert list(recovered.search("AccessToken")) == []
    assert not cache_path.exists()
    backups = list(tmp_path.glob("token_cache.bin.corrupt-*"))
    assert len(backups) == 1
    assert backups[0].read_text(encoding="utf-8") == invalid


def test_valid_cache_is_left_in_place(tmp_path):
    cache_path = tmp_path / "token_cache.bin"
    cache_path.write_text("{}", encoding="utf-8")

    graph_auth._load_cache(str(cache_path))

    assert cache_path.read_text(encoding="utf-8") == "{}"
    assert list(tmp_path.glob("token_cache.bin.corrupt-*")) == []


def test_recovery_does_not_quarantine_cache_replaced_by_another_process(tmp_path):
    cache_path = tmp_path / "token_cache.bin"
    cache_path.write_text("{}", encoding="utf-8")

    graph_auth._preserve_invalid_cache(
        str(cache_path), '{"old": "invalid"}', ValueError("bad JSON")
    )

    assert cache_path.read_text(encoding="utf-8") == "{}"
    assert list(tmp_path.glob("token_cache.bin.corrupt-*")) == []


def test_atomic_cache_writes_never_leave_interleaved_json(tmp_path):
    cache_path = tmp_path / "token_cache.bin"
    payloads = [json.dumps({"writer": index, "value": "x" * 100_000}) for index in range(12)]

    with ThreadPoolExecutor(max_workers=6) as executor:
        list(executor.map(
            lambda payload: graph_auth._save_cache(_ChangedCache(payload), str(cache_path)),
            payloads,
        ))

    final = cache_path.read_text(encoding="utf-8")
    assert final in payloads
    assert json.loads(final)["writer"] in range(12)
    assert list(tmp_path.glob(".token_cache.bin.*.tmp")) == []


def test_failed_atomic_replace_keeps_previous_cache(monkeypatch, tmp_path):
    cache_path = tmp_path / "token_cache.bin"
    cache_path.write_text('{"old": true}', encoding="utf-8")

    def fail_replace(source, target):
        raise PermissionError("replacement blocked")

    monkeypatch.setattr(graph_auth.os, "replace", fail_replace)

    with pytest.raises(PermissionError, match="replacement blocked"):
        graph_auth._save_cache(_ChangedCache('{"new": true}'), str(cache_path))

    assert cache_path.read_text(encoding="utf-8") == '{"old": true}'
    assert list(tmp_path.glob(".token_cache.bin.*.tmp")) == []


@pytest.mark.parametrize("language", ["en", "de"])
def test_interactive_browser_uses_localized_static_return_pages(monkeypatch, tmp_path, language):
    from unittest.mock import Mock
    from string import Template
    from engine import notes_i18n

    monkeypatch.setattr(notes_i18n, "_language", language)
    monkeypatch.setattr(graph_auth.config, "GRAPH_AUTH_MODE", "interactive")
    client = Mock()
    client.get_accounts.return_value = []
    client.acquire_token_interactive.return_value = {"access_token": "test-token"}
    monkeypatch.setattr(graph_auth.msal, "PublicClientApplication", Mock(return_value=client))

    result = graph_auth._acquire_token(["scope"], True, "Test", "client", "tenant", str(tmp_path / "cache"))
    assert result == "test-token"
    kwargs = client.acquire_token_interactive.call_args.kwargs
    for name in ("success_template", "error_template"):
        page = kwargs[name]
        assert page.startswith("<!doctype html>") and f'<html lang="{language}">' in page
        assert "<h1>" in page and "DAS Meeting Assistant" in page
        assert Template(page).safe_substitute(code="private", state="session", error="denied") == page
    assert kwargs["success_template"] != kwargs["error_template"]


def test_account_switch_is_atomic_and_signout_clears_both_caches(tmp_path, monkeypatch):
    legacy = tmp_path / "token_cache.bin"
    ai = tmp_path / "ai_token_cache.bin"
    monkeypatch.setattr(graph_auth, "_CACHE_PATH", str(legacy))
    monkeypatch.setattr(graph_auth.config, "GRAPH_CLIENT_ID", "graph")
    monkeypatch.setattr(graph_auth.config, "AI_CLIENT_ID", "azure")
    old = '{"Account": {}}'
    legacy.write_text(old)
    ai.write_text(old)
    monkeypatch.setattr(graph_auth, "get_token", lambda **_: False)
    with pytest.raises(RuntimeError):
        graph_auth.change_account(True, True)
    assert graph_auth._generation() is None
    assert legacy.read_text() == ai.read_text() == old

    from engine import ai_auth, notes_cloud
    def write_candidate(filename, account):
        target = graph_auth._session_dir(graph_auth._candidate.get()) / filename
        target.write_text(json.dumps({"Account": {"example": {"home_account_id": account, "username": "demo@example.org"}}}))
        return "synthetic"
    monkeypatch.setattr(graph_auth, "get_token", lambda **_: write_candidate(legacy.name, "new"))
    monkeypatch.setattr(ai_auth, "cloud_token", lambda **_: write_candidate(ai.name, "different"))
    with pytest.raises(RuntimeError, match="do not match"):
        graph_auth.change_account(True, True)
    assert legacy.read_text() == ai.read_text() == old
    monkeypatch.setattr(ai_auth, "cloud_token", lambda **_: write_candidate(ai.name, "new"))
    monkeypatch.setattr(notes_cloud, "check_access", lambda: None)
    graph_auth.change_account(True, True)
    active = graph_auth._session_dir(graph_auth._generation())
    assert (active / ai.name).is_file()
    assert graph_auth.signed_in_username() == "demo@example.org"
    assert not legacy.exists() and not ai.exists()
    graph_auth.change_account(False, True)
    assert not active.exists() and not graph_auth.signed_in_username()
