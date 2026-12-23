"""MSAL auth for Microsoft Graph, with on-disk token cache.

Two flows, selected by config.GRAPH_AUTH_MODE:

- "device_code" (default): the first call prints a device-login URL + code to
  the console.
- "interactive": the first call opens a real browser on this machine
  (auth-code + PKCE). This can satisfy a Conditional Access policy that blocks
  device-code flow. Requires an "http://localhost" redirect URI under the app
  registration's "Mobile and desktop applications" platform.

Subsequent calls use the cached/refreshed token in either mode.
"""
import datetime
import hashlib
import json
import os
import re
import shutil
import tempfile
import time
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

import msal

import config
import paths
from engine.auth_browser import callback_page

def _scopes(
    include_onenote: bool = False,
    include_sharepoint_sites: bool = False,
) -> list[str]:
    """Build the scope list from the current config and explicit caller needs.
    Presence is always needed; the rest are added only when configured or requested.
    All are user-consentable except OnlineMeetingTranscript.Read.All (admin consent)."""
    scopes = ["Presence.Read"]
    # Attendees + Teams transcripts resolve the meeting from the user's calendar.
    if config.FETCH_ATTENDEES or config.USE_TEAMS_TRANSCRIPT:
        scopes += ["Calendars.Read", "OnlineMeetings.Read"]
    if config.FETCH_ATTENDEES:
        scopes += ["OnlineMeetingArtifact.Read.All"]
    if config.USE_TEAMS_TRANSCRIPT:
        scopes += ["OnlineMeetingTranscript.Read.All"]
    # OneNote uses the same sign-in (a Graph workload), but only callers that
    # are opening or publishing OneNote pages request the page-write scope.
    if include_onenote and config.ONENOTE_ENABLED:
        scopes += ["Notes.ReadWrite"]
        if include_sharepoint_sites and config.ONENOTE_SITE_PATHS:
            scopes += ["Sites.Read.All"]
    return scopes


_CACHE_PATH = str(paths.data_dir() / "token_cache.bin")

# Upper bound on how long an interactive sign-in may block its caller. Generous
# enough for MFA, short enough that an abandoned browser flow fails with a
# message instead of wedging the dialog that is waiting on it.
_INTERACTIVE_TIMEOUT = 300

# MSAL builds its own requests session with no timeout at all, so a stalled
# connection to login.microsoftonline.com (metadata discovery or a silent
# token refresh) blocks the caller indefinitely. Every dialog that loads data
# sits behind one of these calls, so they must be bounded.
_HTTP_TIMEOUT = 30


@contextmanager
def _cache_write_lock(target: Path):
    """Serialize the final cache replacement across processes."""
    lock_path = target.with_name(f".{target.name}.lock")
    with open(lock_path, "a+b") as lock:
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            deadline = time.monotonic() + 10
            while True:
                try:
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError(
                            f"timed out locking Microsoft token cache {target.name}"
                        )
                    time.sleep(0.02)
            try:
                yield
            finally:
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        else:  # pragma: no cover - Windows is the packaged desktop target
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def _preserve_invalid_cache(cache_path: str, serialized: str, exc: Exception) -> None:
    source = Path(cache_path)
    stamp = datetime.datetime.now().strftime("%Y%m%dT%H%M%S%f")
    backup = source.with_name(
        f"{source.name}.corrupt-{stamp}-{os.getpid()}-{uuid.uuid4().hex[:8]}"
    )
    try:
        with _cache_write_lock(source):
            try:
                current = source.read_text(encoding="utf-8")
            except FileNotFoundError:
                detail = "; another process already removed it"
            else:
                if current != serialized:
                    detail = "; another process already replaced it"
                else:
                    os.replace(source, backup)
                    detail = f"; moved to {backup.name}"
    except OSError as move_exc:
        detail = f"; could not preserve it: {move_exc}"
    print(f"Microsoft token cache was invalid and will be rebuilt ({exc}){detail}")


def _load_cache(cache_path: str = _CACHE_PATH) -> msal.SerializableTokenCache:
    cache = msal.SerializableTokenCache()
    if os.path.exists(cache_path):
        with open(cache_path, "r", encoding="utf-8") as stream:
            serialized = stream.read()
        try:
            cache.deserialize(serialized)
        except Exception as exc:
            # A killed or duplicated older app process could leave two partial JSON
            # writes in this file. Preserve it for diagnosis, but do not make a bad
            # cache prevent the user from signing in again.
            _preserve_invalid_cache(cache_path, serialized, exc)
    return cache


def _save_cache(cache: msal.SerializableTokenCache,
                cache_path: str = _CACHE_PATH) -> None:
    if cache.has_state_changed:
        target = Path(cache_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary = tempfile.mkstemp(
            prefix=f".{target.name}.", suffix=".tmp", dir=target.parent
        )
        stream = None
        try:
            stream = os.fdopen(descriptor, "w", encoding="utf-8")
            descriptor = -1
            with stream:
                stream.write(cache.serialize())
                stream.flush()
                os.fsync(stream.fileno())
            stream = None
            # Same-directory replacement is atomic: readers see either the complete
            # old cache or the complete new cache, never interleaved JSON.
            with _cache_write_lock(target):
                os.replace(temporary, target)
        finally:
            if stream is not None:
                stream.close()
            if descriptor >= 0:
                os.close(descriptor)
            try:
                os.unlink(temporary)
            except FileNotFoundError:
                pass


# One pointer selects the Graph and Azure caches together. Existing installations
# continue using their original files until an explicit account change.
_candidate = ContextVar("microsoft_candidate", default=None)


def _pointer():
    return Path(_CACHE_PATH).with_name("microsoft-session")


def _generation():
    try:
        value = _pointer().read_text(encoding="ascii")
    except FileNotFoundError:
        return None
    if not re.fullmatch(r"[a-f0-9]{32}", value):
        raise RuntimeError("Invalid Microsoft session")
    return value


def _session_dir(generation):
    base = _pointer().parent
    return base / ("microsoft-" + generation) if generation else base


# User data that belongs to an account rather than to one sign-in.
_ACCOUNT_FILES = ("prepared-meetings*.json",)
_account_seen = (None, "")


def current_account():
    """A stable, non-readable identifier of the selected account; empty when signed out."""
    global _account_seen
    path = _session_dir(_generation()) / "token_cache.bin"
    try:
        stat = path.stat()
        stamp = (str(path), stat.st_mtime_ns, stat.st_size)
    except OSError:
        return ""
    if _account_seen[0] != stamp:
        identity = next((row.get("home_account_id") for row in _account_rows(path) if row.get("home_account_id")), "")
        _account_seen = (stamp, hashlib.sha256(identity.encode("utf-8")).hexdigest()[:32] if identity else "")
    return _account_seen[1]


def current_session_dir():
    """Preparations of the selected account.

    They outlive sign-out and switching: signing in again must not lose a
    preparation. Files saved before a sign-in move to the first account that signs in.
    """
    session, account = _session_dir(_generation()), current_account()
    if not account:
        return session
    folder = _pointer().parent / "accounts" / account
    if not folder.is_dir():
        _adopt(session, folder)
    return folder


def _adopt(session, folder):
    """Move preparations and defaults saved while signed out. The account's own data wins."""
    folder.mkdir(parents=True, exist_ok=True)
    for pattern in _ACCOUNT_FILES:
        for file in session.glob(pattern):
            target = folder / file.name
            if not target.exists():
                os.replace(file, target)
            elif file.name == "prepared-meetings.json":
                own, added = (json.loads(p.read_text(encoding="utf-8")) for p in (target, file))
                known = {row["event"]["id"] for row in own}
                merged = file.with_suffix(".tmp")
                merged.write_text(json.dumps(own + [row for row in added if row["event"]["id"] not in known],
                                             ensure_ascii=False), encoding="utf-8")
                os.replace(merged, target)
                file.unlink()


def _account_rows(path):
    return list(_load_cache(str(path)).search(msal.TokenCache.CredentialType.ACCOUNT))


def _discard_generation(generation):
    folder = _session_dir(generation)
    if generation:
        shutil.rmtree(folder, ignore_errors=True)
    else:
        for name in ("token_cache.bin", "ai_token_cache.bin"):
            (folder / name).unlink(missing_ok=True)


def needs_account_selection():
    generation = _generation()
    return bool(generation and not _account_rows(_session_dir(generation) / "token_cache.bin"))


def change_account(switch, managed):
    """Prepare credentials in isolation; commit only after the selected account works."""
    from engine import ai_auth, notes_cloud

    pointer = _pointer()
    pointer.parent.mkdir(parents=True, exist_ok=True)
    previous = _generation()
    generation = uuid.uuid4().hex
    directory = _session_dir(generation)
    directory.mkdir()
    context = _candidate.set(generation)
    committed = False
    try:
        if switch:
            if not get_token(interactive=True):
                raise RuntimeError("Microsoft sign-in did not complete")
            primary = _account_rows(directory / "token_cache.bin")
            if len(primary) != 1 or not primary[0].get("home_account_id"):
                raise RuntimeError("Microsoft account could not be identified")
            if managed:
                ai_auth.cloud_token(interactive=True)
                cloud_path = "ai_token_cache.bin" if config.AI_CLIENT_ID and config.AI_CLIENT_ID != config.GRAPH_CLIENT_ID else "token_cache.bin"
                cloud_accounts = _account_rows(directory / cloud_path)
                if {row.get("home_account_id") for row in cloud_accounts} != {primary[0]["home_account_id"]}:
                    raise RuntimeError("Microsoft accounts do not match")
                notes_cloud.check_access()
        # The temp file lives on the same volume as the pointer. Switching Graph
        # and Azure access (including sign-out) is a single atomic replacement.
        temporary = directory / "activate"
        temporary.write_text(generation, encoding="ascii")
        with _cache_write_lock(pointer):
            if previous != _generation():
                raise RuntimeError("Microsoft account changed during sign-in")
            os.replace(temporary, pointer)
            committed = True
            try:
                if current_account():
                    _adopt(_session_dir(previous), current_session_dir())
            except (OSError, ValueError, KeyError, TypeError):
                pass  # Signing in must work; unreadable files stay in the previous session.
            else:
                _discard_generation(previous)
    finally:
        _candidate.reset(context)
        if not committed:
            _discard_generation(generation)


def _acquire_token(
    scopes: list[str],
    interactive: bool,
    label: str,
    client_id: str,
    tenant_id: str,
    cache_path: str | None = None,
    *, full_result: bool = False,
) -> str | dict | None:
    if not client_id:
        raise RuntimeError(f"Client ID is not set (required for {label}).")

    path = Path(cache_path or _CACHE_PATH)
    scoped = path.parent == _pointer().parent and path.name in ("token_cache.bin", "ai_token_cache.bin")
    candidate = _candidate.get()
    generation = candidate or (_generation() if scoped else None)
    if scoped:
        path = _session_dir(generation) / path.name
    cache = _load_cache(str(path))
    app = msal.PublicClientApplication(
        client_id,
        authority=f"https://login.microsoftonline.com/{tenant_id}",
        token_cache=cache,
        timeout=_HTTP_TIMEOUT,
    )

    result = None
    accounts = app.get_accounts()
    if accounts:
        result = app.acquire_token_silent(scopes, account=accounts[0])

    if not result:
        if not interactive:
            return None
        if config.GRAPH_AUTH_MODE == "interactive":
            print(f"\n=== {label} login ===")
            print("Opening a browser to sign in…")
            # Without a timeout MSAL waits forever for a redirect that never
            # arrives when the user closes or never notices the browser, and
            # the caller (a dialog waiting on this request) hangs with it.
            result = app.acquire_token_interactive(
                scopes, timeout=_INTERACTIVE_TIMEOUT,
                **({"prompt": "select_account"} if not accounts and path.name == "token_cache.bin" else {}),
                success_template=callback_page(True), error_template=callback_page(False),
            )
        else:
            flow = app.initiate_device_flow(scopes=scopes)
            if "user_code" not in flow:
                raise RuntimeError(f"Failed to start device flow: {flow}")
            print(f"\n=== {label} login ===")
            print(flow["message"])
            result = app.acquire_token_by_device_flow(flow)

    if scoped and not candidate:
        _pointer().parent.mkdir(parents=True, exist_ok=True)
        with _cache_write_lock(_pointer()):
            if _generation() != generation:
                raise RuntimeError("Microsoft account changed during authentication")
            _save_cache(cache, str(path))
    else:
        _save_cache(cache, str(path))
    if "access_token" not in result:
        raise RuntimeError(f"Auth failed: {result.get('error_description', result)}")
    return result if full_result else result["access_token"]


def signed_in_username() -> str:
    """The signed-in account's address, read from the local token cache.

    Offline and side-effect free: used to tell our own people from the
    customer's when guessing an export target.
    """
    try:
        for account in _account_rows(_session_dir(_generation()) / "token_cache.bin"):
            username = str(account.get("username") or "").strip()
            if "@" in username:
                return username
    except Exception as exc:
        print("could not read the signed-in account:", exc)
    return ""


def get_token(
    interactive: bool = True,
    include_onenote: bool = False,
    include_sharepoint_sites: bool = False,
) -> str | None:
    """Return an access token. With interactive=False, only the silent path is
    tried (cached/refreshed) and None is returned if a user sign-in is needed —
    so presence polling never silently pops a browser. The explicit "Sign in"
    action calls this with interactive=True."""
    if not config.GRAPH_CLIENT_ID:
        raise RuntimeError("GRAPH_CLIENT_ID is not set (required for Graph presence).")

    return _acquire_token(
        _scopes(include_onenote, include_sharepoint_sites),
        interactive,
        "Microsoft Graph",
        config.GRAPH_CLIENT_ID,
        config.GRAPH_TENANT_ID,
    )


def get_token_for_scopes(
    scopes: list[str],
    interactive: bool = True,
    label: str = "Microsoft",
    client_id: str | None = None,
    tenant_id: str | None = None,
) -> str | None:
    """Acquire a delegated token for a non-Graph API with the same user flow."""
    selected_client = client_id or config.GRAPH_CLIENT_ID
    selected_tenant = tenant_id or config.GRAPH_TENANT_ID
    cache_path = _CACHE_PATH
    if selected_client != config.GRAPH_CLIENT_ID:
        cache_path = str(paths.data_dir() / "ai_token_cache.bin")
    return _acquire_token(
        scopes, interactive, label, selected_client, selected_tenant, cache_path
    )


def get_access_token_for_scopes(scopes, interactive=False):
    """Azure SDK token including its real remaining lifetime, using our user cache."""
    import time
    from azure.core.credentials import AccessToken

    client = config.AI_CLIENT_ID or config.GRAPH_CLIENT_ID
    tenant = config.AI_TENANT_ID or config.GRAPH_TENANT_ID
    cache_path = (_CACHE_PATH if client == config.GRAPH_CLIENT_ID
                  else str(paths.data_dir() / "ai_token_cache.bin"))
    # Measuring from before acquisition underestimates rather than extends expiry.
    started = int(time.time())
    result = _acquire_token(scopes, interactive, "DAS Azure", client, tenant,
                            cache_path, full_result=True)
    if not result:
        raise RuntimeError("Bitte in den Einstellungen mit Ihrem DAS-Firmenkonto anmelden.")
    expires = min(int(result.get("expires_on", started + int(result["expires_in"]))),
                  started + int(result["expires_in"]))
    if expires <= time.time() + 30:
        raise RuntimeError("DAS-Anmeldung abgelaufen. Bitte erneut anmelden.")
    return AccessToken(result["access_token"], expires)
