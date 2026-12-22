"""Only our own windows may use the local interface.

Loopback is reachable by every program and Windows user on the PC, and by web pages
through the browser. Each run therefore uses a random access cookie, and requests
with a foreign Host or Origin are refused before any route sees them.
"""
import json
import secrets
from http.cookies import CookieError, SimpleCookie
from urllib.parse import parse_qs

from engine.notes_i18n import t

_SECURITY = [(b"x-frame-options", b"DENY"), (b"content-security-policy", b"frame-ancestors 'none'"),
             (b"referrer-policy", b"no-referrer"), (b"x-content-type-options", b"nosniff")]


class LocalAccess:
    def __init__(self, app, endpoint):
        self.app, self.endpoint = app, endpoint
        self.hosts = {f"{name}:{endpoint.port}" for name in ("127.0.0.1", "localhost", "[::1]")}
        self.origins = {"http://" + host for host in self.hosts}
        self.cookie = f"das-access-{endpoint.port}"

    def _matches(self, value):
        return bool(value) and secrets.compare_digest(value.encode(), self.endpoint.access.encode())

    def _allowed(self, scope, headers):
        path, method = scope["path"], scope.get("method", "GET")
        if headers.get("host", "").lower() not in self.hosts:
            return False
        origin = headers.get("origin")
        if (origin is not None and origin.lower() not in self.origins
                or headers.get("sec-fetch-site") in ("cross-site", "same-site")):
            return False
        if scope["type"] == "http" and not path.startswith("/api/"):
            return method in ("GET", "HEAD")  # Static program files contain no user data.
        try:
            cookie = SimpleCookie(headers.get("cookie", "")).get(self.cookie)
        except CookieError:
            return False
        return self._matches(cookie.value if cookie else "")

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        headers = {}
        for name, value in scope["headers"]:
            name = name.decode("latin-1").lower()
            # Two Host or Origin values are never sent by our windows.
            headers[name] = "" if name in headers and name in ("host", "origin") else value.decode("latin-1")
        if not self._allowed(scope, headers):
            return await self._refuse(scope, receive, send)
        extra = list(_SECURITY)
        if scope["type"] == "http" and scope["path"] == "/":
            given = parse_qs(scope.get("query_string", b"").decode("latin-1")).get("access", [""])[0]
            if self._matches(given):
                extra.append((b"set-cookie", f"{self.cookie}={given}; Path=/; HttpOnly; SameSite=Strict".encode()))

        async def protected(message):
            if message["type"] == "http.response.start":
                message = {**message, "headers": [*message.get("headers", []), *extra]}
            await send(message)
        await self.app(scope, receive, protected)

    async def _refuse(self, scope, receive, send):
        if scope["type"] == "websocket":
            await receive()
            return await send({"type": "websocket.close", "code": 1008})
        body = json.dumps({"ok": False, "error": t("api.errors.foreignOrigin")}).encode("utf-8")
        await send({"type": "http.response.start", "status": 403,
                    "headers": [(b"content-type", b"application/json"), (b"cache-control", b"no-store"), *_SECURITY]})
        await send({"type": "http.response.body", "body": body})
