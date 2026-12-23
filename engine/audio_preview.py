"""Short local level checks. Audio samples never enter a recording or recognizer."""
import threading
import time

from engine.notes_i18n import t


def select_devices(options, devices, *, missing=None):
    """`missing` collects saved devices that are gone and replaced by the Windows default.

    Without it, as in the level test, a missing device is an error.
    """
    selected = {}
    for source in ("mic", "loopback"):
        if source == "loopback" and options.get("captureLoopback") == "false":
            continue
        matches = [d for d in devices if bool(d.get("isLoopbackDevice")) == (source == "loopback")
                   and (d["name"] == options[source] if options[source] else d.get("isSystemDefault"))]
        if not matches and options[source] and missing is not None:
            missing.append(options[source].removesuffix(" [Loopback]"))
            matches = [d for d in devices if bool(d.get("isLoopbackDevice")) == (source == "loopback") and d.get("isSystemDefault")]
        if len(matches) != 1:
            raise ValueError(t("settings.errors.reselectDevices"))
        selected[source] = matches[0]
    return selected


class AudioPreview:
    def __init__(self):
        self._lock = threading.RLock()
        self._capture = None
        self._token = None
        self._timer = None

    def start(self, token, options, allowed):
        from engine.speech.capture import Capture, devices
        with self._lock:
            if not allowed() or self._capture:
                raise ValueError(t("settings.errors.reselectDevices"))
            selected = select_devices(options, devices())
            # Capture computes RMS before the optional buffer write.
            capture = Capture(selected, None, lambda _: None)
            try:
                capture.open()
                if not allowed():
                    raise ValueError(t("settings.errors.reselectDevices"))
                capture.start()
            except Exception:
                capture.close()
                raise
            self._capture, self._token = capture, token
            self._limit = time.monotonic() + 60
            self._heartbeat()
            self._schedule()

    def _heartbeat(self):
        self._expiry = min(self._limit, time.monotonic() + 5)

    def _schedule(self):
        self._timer = threading.Timer(1, self._expire, (self._token,))
        self._timer.daemon = True
        self._timer.start()

    def _expire(self, token):
        with self._lock:
            if token != self._token:
                return
            if time.monotonic() >= self._expiry:
                self.stop(token)
            else:
                self._schedule()

    def levels(self, token):
        with self._lock:
            if token != self._token or not self._capture:
                return None
            if time.monotonic() >= self._expiry:
                self.stop(token)
                return None
            if not self._capture.healthy():
                self.stop(token)
                raise ValueError(t("settings.errors.reselectDevices"))
            self._heartbeat()
            return {k: round(v["dbfs"], 1) if v["last_frame"] and time.monotonic() - v["last_frame"] < 2 else -100
                    for k, v in self._capture.metrics.items()}

    def stop(self, token=None):
        with self._lock:
            if self._capture and (token is None or token == self._token):
                self._timer.cancel()
                capture, self._capture, self._token = self._capture, None, None
                capture.close()
