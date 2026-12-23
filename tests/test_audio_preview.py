"""Synthetic devices only. Never open a Windows audio endpoint in this suite."""
import pytest

from engine.audio_preview import AudioPreview, select_devices
from engine.speech import capture

OPTIONS = {"mic": "", "loopback": "", "captureLoopback": "true"}
DEVICES = [{"name": "Mic", "isSystemDefault": True},
           {"name": "Playback", "isLoopbackDevice": True, "isSystemDefault": True}]


def test_preview_is_local_and_released(monkeypatch):
    opened = []

    class Meter:
        def __init__(self, selection, buffers, fail):
            assert buffers is None
            self.metrics = {key: {"dbfs": -20.87, "last_frame": capture.time.monotonic()} for key in selection}
        def open(self):
            opened.append(self)
        def start(self):
            pass
        def close(self):
            opened.remove(self)
        def healthy(self):
            return True

    monkeypatch.setattr(capture, "devices", lambda: DEVICES)
    monkeypatch.setattr(capture, "Capture", Meter)
    preview = AudioPreview()
    with pytest.raises(ValueError):
        preview.start("busy", OPTIONS, lambda: False)
    preview.start("first", OPTIONS, lambda: True)
    assert preview.levels("first") == {"mic": -20.9, "loopback": -20.9}
    preview.stop()
    assert not opened
    preview.start("second", dict(OPTIONS, captureLoopback="false"), lambda: True)
    preview.stop("first")
    assert preview.levels("second") == {"mic": -20.9}
    preview._expiry = 0
    preview._expire("second")
    assert not opened and preview.levels("second") is None


def test_preview_rejects_missing_or_ambiguous_devices():
    with pytest.raises(ValueError):
        select_devices(dict(OPTIONS, mic="unknown"), DEVICES)
    with pytest.raises(ValueError):
        select_devices(OPTIONS, DEVICES + DEVICES)
