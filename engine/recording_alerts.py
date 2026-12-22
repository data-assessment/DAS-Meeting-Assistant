"""Windows notifications for a running recording. They never contain meeting content."""
import time

import config
from engine.notes_i18n import t

LIMIT_WARNING_SECONDS = 5 * 60


class RecordingAlerts:
    """Report every problem once when it starts and once when it is over."""

    def __init__(self, notify):
        self.notify = notify
        self.reset()

    def reset(self):
        self.session = None
        self.told = set()
        self.quiet_since = None

    def _once(self, key, text):
        if key not in self.told:
            self.told.add(key)
            self.notify(t("tray.alerts.title"), text)

    def check(self, session, now=None):
        """Called every second with the running session, or None."""
        if session is None:
            return self.reset()
        now = time.monotonic() if now is None else now
        if session is not self.session:
            self.reset()
            self.session = session
        state = session.snapshot()
        if state.get("connection") == "reconnecting":
            self._once("connection", t("tray.alerts.connection"))
        elif "connection" in self.told:
            self.told.discard("connection")
            if not state.get("error"):
                self.notify(t("tray.alerts.title"), t("tray.alerts.connected"))
        capture = getattr(session, "capture", None)
        if capture is not None and getattr(capture, "capture", capture) is None and getattr(capture, "silent_since", None) \
                and now - capture.silent_since > 5:
            self._once("device", t("tray.alerts.device"))
        else:
            self.told.discard("device")
        self._check_quiet(state, now)
        remaining = getattr(session, "remaining_seconds", lambda: float("inf"))()
        if 0 < remaining <= LIMIT_WARNING_SECONDS:
            self._once("limit", t("tray.alerts.limit", minutes=max(1, round(remaining / 60))))

    def _check_quiet(self, state, now):
        """Ask, never stop: silence can also be a pause."""
        threshold = config.AUDIO_SILENCE_PROMPT_SECONDS
        levels = [m["dbfs"] for source, m in (state.get("metrics") or {}).items()
                  if source in ("mic", "loopback") and m.get("last_frame") is not None]
        if threshold <= 0 or not levels or max(levels) > config.AUDIO_ACTIVITY_DBFS:
            self.quiet_since = None
            self.told.discard("quiet")
            return
        if self.quiet_since is None:
            self.quiet_since = now
        if now - self.quiet_since >= threshold:
            self._once("quiet", t("tray.alerts.quiet", minutes=max(1, round(threshold / 60))))

    def ended(self, session):
        """The session stopped by itself; the user may still be talking."""
        if session.error or getattr(session, "limit_reached", False):
            self.notify(t("tray.alerts.title"), t("tray.alerts.ended"))
