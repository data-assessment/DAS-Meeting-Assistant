"""A lost speech connection never ends a meeting, repeats words or writes audio to disk."""
import asyncio
import builtins
import threading
import time
from types import SimpleNamespace as NS

import numpy as np
import pytest

import app
import config
from engine import meeting_notes as mn
from engine.recording_alerts import RecordingAlerts
from engine.speech import session as speech
from engine.speech.core import OutageBuffer
from integrity_support import DEVICES, DRAFT, Session as Fake, make  # noqa: F401
from test_audio_device_recovery import Signal, speech_sdk, wait

RATE = 16000
SELECTION = {"loopback": {"defaultSampleRate": RATE, "maxInputChannels": 1}}


class Service:
    """A speech service that can go offline, reject sign-ins and show what it received."""

    def __init__(self):
        self.recognizers, self.online = [], True
        self.sdk = speech_sdk(self.recognizers)
        service = self
        base = self.sdk.transcription.ConversationTranscriber

        class Transcriber(base):
            def __init__(self, **kwargs):
                super().__init__(**kwargs)
                self.received = bytearray()
                read = self.stream.callback.read

                def record(target):
                    count = read(target)
                    self.received += bytes(target[:count])
                    return count
                self.stream.callback.read = record

        class Connected(Signal):
            def connect(self, handler):
                super().connect(handler)
                if service.online:
                    handler(NS())
        self.sdk.transcription.ConversationTranscriber = Transcriber
        self.sdk.Connection = NS(from_recognizer=lambda _: NS(connected=Connected()))

    def drop(self, code="ConnectionFailure"):
        self.recognizers[-1].canceled.emit(NS(cancellation_details=NS(
            reason="error", code=NS(name=code), error_details="DO-NOT-LOG")))


class Capture:
    def __init__(self, selection, buffers, fail):
        self.buffers, self.metrics, self.offered = buffers, {}, 0

    def open(self): pass
    def start(self): pass
    def close(self): pass

    def play(self, seconds):
        """Offer a rising signal, so every sample identifies its position."""
        for _ in range(round(seconds * 10)):
            ramp = np.arange(self.offered, self.offered + RATE // 10, dtype="<f4") / 32767
            self.buffers["loopback"].offer((ramp % 1).astype("<f4").tobytes())
            self.offered += RATE // 10


class Single(speech.Session):
    input_sets = ({"loopback"},)


@pytest.fixture
def running(monkeypatch):
    monkeypatch.setattr(speech, "RECONNECT_DELAYS", (0.01,))
    service, sessions = Service(), []

    def start(**provider):
        session = Single("Test", service.sdk, Capture)
        sessions.append(session)
        session.TEST_SECONDS = 0
        if provider:
            session.start_managed("de-DE", SELECTION, provider["credentials"])
        else:
            session.start("westeurope", "synthetic", "de-DE", SELECTION)
        wait(lambda: session.phase == "Läuft")
        return service, session
    yield start
    for session in sessions:
        session.stop()
        assert session.finished.wait(5)


def heard(recognizer):
    return np.frombuffer(bytes(recognizer.received), dtype="<i2")


def test_connection_loss_continues_on_the_same_timeline_without_gap_or_repetition(running):
    service, session = running()
    session.capture.play(4)
    first = service.recognizers[0]
    wait(lambda: len(heard(first)) == 4 * RATE)
    first.transcribed.emit(NS(result=NS(reason="final", text="Before", language="", speaker_id="Guest-1",
                                        offset=10_000_000, duration=20_000_000)))
    service.online = False
    service.drop()
    wait(lambda: session.snapshot()["connection"] == "reconnecting")
    assert "verloren" in session.snapshot()["warning"] or "unterbrochen" in session.snapshot()["warning"]
    session.capture.play(5)
    assert not session.cancel.is_set() and session.error == ""
    first.transcribed.emit(NS(result=NS(reason="final", text="Late", language="", speaker_id="Guest-1", offset=0)))
    service.online = True
    service.drop()
    wait(lambda: session.snapshot()["connection"] == "ok")
    second = service.recognizers[-1]
    # Audio after the last recognized word (3 s) is sent again, followed by everything since.
    wait(lambda: len(heard(second)) == 6 * RATE)
    assert abs(int(heard(second)[100]) - (3 * RATE + 100) % 32767) <= 1
    second.say("After", 1)
    texts = [(s.text, s.audio_offset, s.speaker) for s in session.transcript.snapshot()[1]]
    assert texts == [("Before", 1.0, "Guest-1"), ("After", 4.0, "Guest-2")]
    session.stop()
    assert session.finished.wait(5) and session.error == "" and session.missing_seconds == 0
    assert "1×" in session.connection_note()


def test_long_outage_is_bounded_in_memory_and_reports_missing_speech(running, monkeypatch):
    monkeypatch.setattr(speech, "BRIDGE_SECONDS", 2)
    monkeypatch.setattr(speech, "REPLAY_SECONDS", 1)
    service, session = running()
    service.online = False
    service.drop()
    wait(lambda: session.outage_since)
    session.capture.play(10)
    assert session.buffers["loopback"].size <= 2 * RATE * 4
    service.online = True
    service.drop()
    wait(lambda: session.snapshot()["connection"] == "ok")
    service.recognizers[-1].say("After", 0.5)
    offset = session.transcript.snapshot()[1][-1].audio_offset
    session.stop()
    assert session.finished.wait(5)
    # The timeline stays correct, and exactly the skipped part is reported as missing.
    assert offset == pytest.approx(session.missing_seconds + 0.5, abs=0.01) and session.missing_seconds > 5
    assert f"{round(session.missing_seconds)} s" in session.connection_note()


def test_stop_during_an_outage_finishes_and_names_the_loss(running):
    service, session = running()
    service.online = False
    service.drop()
    wait(lambda: session.outage_since)
    session.capture.play(3)
    session.stop()
    assert session.finished.wait(5) and session.error == ""
    assert round(session.missing_seconds) == 3
    assert all(buffer.size == 0 and buffer.closed for buffer in session.buffers.values())


def test_gives_up_after_the_outage_limit(running, monkeypatch):
    monkeypatch.setattr(speech, "OUTAGE_LIMIT", 0.2)
    service, session = running()
    service.online = False
    service.drop()
    def keep_failing():
        while not session.finished.wait(0.02):
            if session.outage_since and service.recognizers[-1].canceled.handlers:
                service.drop()
    threading.Thread(target=keep_failing, daemon=True).start()
    assert session.finished.wait(5) and session.error and "DO-NOT-LOG" not in session.error


@pytest.mark.parametrize("recovers", [True, False])
def test_rejected_sign_in_is_retried_once_with_fresh_credentials(running, recovers):
    issued = []

    def credentials():
        issued.append(1)
        return NS(region="westeurope", token=f"token-{len(issued)}", expires=time.monotonic() + 600)
    service, session = running(credentials=credentials)
    service.online = recovers
    service.drop("AuthenticationFailure")
    if recovers:
        wait(lambda: session.snapshot()["connection"] == "ok" and session.outages == 1)
        assert len(issued) == 2 and session.error == ""
    else:
        wait(lambda: len(service.recognizers) == 2 and service.recognizers[1].canceled.handlers)
        service.drop("AuthenticationFailure")
        assert session.finished.wait(5) and session.error and len(issued) == 2


def test_revoked_access_is_final(running):
    from engine.notes_cloud import AccessDenied
    answers = [NS(region="westeurope", token="t", expires=time.monotonic() + 600)]

    def credentials():
        if not answers:
            raise AccessDenied("revoked")
        return answers.pop()
    service, session = running(credentials=credentials)
    service.drop()
    assert session.finished.wait(5) and "DAS" in session.error


def test_unreachable_service_at_the_start_fails_at_once():
    service = Service()
    service.online = False
    session = Single("Test", service.sdk, Capture)
    session.start("westeurope", "synthetic", "de-DE", SELECTION)
    wait(lambda: service.recognizers and service.recognizers[0].canceled.handlers and session.phase == "Läuft")
    service.drop()
    assert session.finished.wait(5) and session.error and session.outages == 0


def test_outage_never_writes_audio_to_disk(running, monkeypatch):
    opened, original = [], builtins.open

    def guard(file, mode="r", *args, **kwargs):
        if any(flag in str(mode) for flag in "wax+"):
            opened.append(str(file))
        return original(file, mode, *args, **kwargs)
    monkeypatch.setattr(builtins, "open", guard)
    service, session = running()
    service.online = False
    service.drop()
    wait(lambda: session.outage_since)
    session.capture.play(3)
    session.stop()
    assert session.finished.wait(5) and opened == []


def test_buffer_rewind_is_exact_and_bounded():
    buffer = OutageBuffer(100, 30)
    for value in range(5):
        buffer.offer(bytes([value]) * 10)
    assert [buffer.take()[0] for _ in range(5)] == [0, 1, 2, 3, 4]
    assert buffer.rewind(35) == 30 and buffer.take()[0] == 3 and buffer.take()[0] == 4
    assert buffer.rewind(0) == 30
    buffer.discard()
    assert buffer.size == 0 and buffer.rewind(0) == 30 and not buffer.take()


@pytest.mark.parametrize("minutes, seconds", [(240, 14400), (0, 0), (300, 18000)])
def test_recording_limit_follows_the_setting(make, monkeypatch, minutes, seconds):
    monkeypatch.setattr(config, "MAX_RECORDING_MINUTES", minutes)
    review = make().start("Long", "2026-09-10T10:00:00", DEVICES, Fake)
    assert review.session.TEST_SECONDS == seconds
    assert review.session.transcript.max_chars >= 300 * 1500


def test_reaching_the_limit_keeps_every_word_and_is_explained(running):
    service, session = running()
    session.capture.play(1)
    session.TEST_SECONDS = 0.01
    assert session.finished.wait(5)
    assert session.limit_reached and session.error == ""
    assert len(heard(service.recognizers[0])) == RATE
    assert session.remaining_seconds() < 1


def test_unlimited_recording_has_no_deadline(running):
    _, session = running()
    assert session.remaining_seconds() == float("inf")


def test_very_long_meeting_is_summarized_in_parts_and_erased(make, monkeypatch):
    monkeypatch.setattr(mn, "SUMMARY_CHARACTERS", 2000)
    notes = make()
    review = notes.start("Long", "2026-09-10T10:00:00", DEVICES, Fake)
    for number in range(6000):
        review.session.transcript.max_segments = mn.MAX_SEGMENTS
        review.session.transcript.add("mic", None, f"Sentence {number}", number, True)
    prompts = []
    monkeypatch.setattr(mn, "SUMMARY_CHARACTERS", 60000)
    monkeypatch.setattr(mn, "generate_draft", lambda text, provider, language: prompts.append(text) or
                        {**DRAFT, "summary": f"Part {len(prompts)}"})
    notes.current = None
    asyncio.run(notes.finish(review))
    assert len(prompts) > 2 and all(len(p) < 62000 for p in prompts)
    assert sum(p.count("Sentence ") for p in prompts) == 6000
    assert f'"summary": "Part {len(prompts) - 1}"' in prompts[-1]
    assert review.draft["summary"] == f"Part {len(prompts)}" and review.phase == "complete"
    assert not review.source_text()
    assert not any("Sentence " in p.read_text(encoding="utf-8") for p in notes.folder.rglob("*") if p.is_file())


def alert_session(**state):
    values = {"connection": "ok", "metrics": {}, "error": ""} | state
    return NS(state=values, snapshot=lambda: values, error="", limit_reached=False, capture=None,
              remaining_seconds=lambda: values.get("remaining", float("inf")))


def test_alerts_report_each_problem_once_and_contain_no_content(monkeypatch):
    monkeypatch.setattr(config, "AUDIO_SILENCE_PROMPT_SECONDS", 120)
    shown = []
    alerts = RecordingAlerts(lambda title, text: shown.append(text))
    session = alert_session(warning="PRIVATE", metrics={"mic": {"dbfs": -80, "last_frame": 1}})
    for now in range(100):
        alerts.check(session, now)
    assert shown == []
    session.state["connection"] = "reconnecting"
    alerts.check(session, 100)
    alerts.check(session, 101)
    session.state["connection"] = "ok"
    alerts.check(session, 102)
    assert len(shown) == 2
    alerts.check(session, 121)
    alerts.check(session, 200)
    assert len(shown) == 3 and "2 Min" in shown[2]
    session.state["metrics"]["mic"]["dbfs"] = -20
    alerts.check(session, 201)
    session.state["remaining"] = 290
    alerts.check(session, 202)
    alerts.check(session, 203)
    assert len(shown) == 4 and "5 Minuten" in shown[3]
    session.error = "stopped"
    alerts.ended(session)
    assert len(shown) == 5 and "PRIVATE" not in str(shown)


def test_watchdog_survives_an_error_and_ends_a_finished_meeting(make, monkeypatch):
    notes = make()
    review = notes.start("Call", "2026-09-10T10:00:00", DEVICES, Fake)
    monkeypatch.setattr(app, "STATE", app.AppState())
    app.STATE.active = True
    ended = []

    async def end(reason=""):
        ended.append(reason)
    monkeypatch.setattr(app, "_end_meeting", end)
    monkeypatch.setattr(app, "_tray_notify", lambda *a: ended.append("alert"))
    review.session.error = "lost"
    asyncio.run(app._watch_notes())
    assert ended[0] == "alert" and len(ended) == 2 and app.STATE.autostart_suppressed
