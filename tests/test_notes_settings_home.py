import pytest
from test_meeting_notes import notes, start
from test_audio_device_recovery import Machine, HEADSET_MIC, LAPTOP_MIC, names
from engine.speech.mixed import MixedCapture
from engine.speech.core import AudioBuffer
import time


def test_playback_capture_is_opt_out_and_microphone_only_is_explicit(notes):
    assert notes.options["captureLoopback"] == "true"
    notes.configure({"enabled": True, "captureLoopback": "false"})
    review = start(notes)
    assert set(review.session.selection) == {"mic"}
    assert not review.meeting_context["retainTranscript"]


@pytest.mark.parametrize("value", [True, False, "yes", "", "0"])
def test_playback_option_rejects_ambiguous_values(notes, value):
    with pytest.raises(ValueError):
        notes.configure({"enabled": True, "captureLoopback": value})
    assert notes.options["captureLoopback"] == "true"


def test_microphone_only_recovery_never_adds_playback():
    machine, errors = Machine(), []
    mixed = MixedCapture({"mic": HEADSET_MIC}, AudioBuffer(1 << 20), errors.append,
                         capture_factory=machine.factory, device_list=lambda:machine.devices,
                         present_names=machine.names)
    try:
        mixed.open()
        mixed.capture.start()
        machine.unplug()
        mixed._supervise_once(time.monotonic())
        assert names(mixed.capture) == {"mic": LAPTOP_MIC["name"]}
        assert not errors
    finally:
        mixed.close()
