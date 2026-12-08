"""Durable protection against duplicate external writes after retries or restarts."""
import functools
import hashlib
import json
import sqlite3
import time
import paths
import config


class RejectedExport(str):
    """The destination confirmed that no object was created."""


def once(service):
    def decorate(function):
        @functools.wraps(function)
        async def call(payload: dict):
            if not isinstance(payload, dict) or not payload.get("transcriptId"):
                return {"ok": False, "error": "Select the source meeting explicitly."}
            if len(json.dumps(payload)) > 200000:
                return {"ok": False, "error": "Export is too large."}
            destination = config.JIRA_SITE if service == "jira" else config.CRM_URL
            identity = hashlib.sha256(json.dumps([service, destination, payload], sort_keys=True).encode()).hexdigest()
            path = paths.data_dir() / "export-ledger.sqlite3"
            path.parent.mkdir(parents=True, exist_ok=True)
            with sqlite3.connect(path) as database:
                database.execute("CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, created REAL NOT NULL, result TEXT)")
                database.execute("BEGIN IMMEDIATE")
                previous = database.execute("SELECT result FROM operations WHERE id=?", (identity,)).fetchone()
                if previous:
                    return json.loads(previous[0]) if previous[0] else {"ok": False, "uncertain": True,
                        "error": "This export is pending or its outcome is uncertain. Check the destination before attempting another export."}
                database.execute("INSERT INTO operations VALUES (?, ?, NULL)", (identity, time.time()))
            try:
                result = await function(payload)
            except Exception:
                return {"ok": False, "uncertain": True, "error": "Export outcome is uncertain. Check the destination before trying again."}
            # A failed HTTP call may have created the object. Never automatically repeat it.
            if result.pop("notAttempted", False) or isinstance(result.get("error"), RejectedExport):
                with sqlite3.connect(path) as database:
                    database.execute("DELETE FROM operations WHERE id=?", (identity,))
            elif result.get("ok"):
                with sqlite3.connect(path) as database:
                    database.execute("UPDATE operations SET result=? WHERE id=?", (json.dumps(result), identity))
            return result
        return call
    return decorate
