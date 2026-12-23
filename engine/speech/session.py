"""Two independent Azure Speech sessions; raw results remain in RAM."""
import re
import threading
import time
import uuid
from .core import Feed, OutageBuffer, PcmReader, Transcript
from engine.notes_i18n import t
from engine.stt_context import dictionary_terms


# Audio kept in RAM while the speech service is unreachable, and audio that can be sent again.
# The second value covers everything a connection attempt may take before it fails.
BRIDGE_SECONDS, REPLAY_SECONDS = 60, 90
RECONNECT_DELAYS = (0.5, 1, 2, 5, 10, 20, 30)
OUTAGE_LIMIT = 10 * 60
AUTO_LANGUAGES = ("de-DE", "en-US", "fr-FR")


def valid_recognition_language(language):
    return language == "auto" or bool(re.fullmatch(r"[a-z]{2,3}-[A-Za-z]{2,4}", language))


def apply_phrase_list(sdk, recognizer, terms=None):
    """Bias recognition towards the business dictionary (exact names, products, jargon).
    Best effort: an unsupported phrase list must never keep a meeting from being captured.
    Returns False when the dictionary could not be applied, so the caller can tell the user."""
    terms = dictionary_terms() if terms is None else terms
    if not terms:
        return True
    try:
        grammar = sdk.PhraseListGrammar.from_recognizer(recognizer)
        for term in terms:
            grammar.addPhrase(term)
        return True
    except Exception as exc:
        print("[speech] business dictionary not applied:", type(exc).__name__)
        return False

def validate(region, key, language, local_name):
    if not re.fullmatch(r"[a-z][a-z0-9]{1,39}", region):
        raise ValueError(t("speech.errors.region"))
    if not key.strip() or any(ord(c) < 32 for c in key):
        raise ValueError(t("speech.errors.key"))
    validate_input(language, local_name)

def validate_input(language, local_name):
    if not valid_recognition_language(language):
        raise ValueError(t("speech.errors.language"))
    if not local_name.strip() or len(local_name) > 80 or any(ord(c) < 32 for c in local_name):
        raise ValueError(t("speech.errors.localName"))

def wait_future(future, timeout, cancel=None):
    done = threading.Event()
    result = []
    def wait():
        try:
            future.get()
            result.append(True)
        except Exception:
            result.append(False)
        finally:
            done.set()
    threading.Thread(target=wait, daemon=True).start()
    deadline = time.monotonic() + timeout
    while not done.wait(0.1):
        if time.monotonic() >= deadline or (cancel and cancel.is_set()):
            raise TimeoutError("Azure operation did not complete")
    if not result[0]:
        raise RuntimeError("Azure operation failed")

class Link:
    """One connection to the speech service; a meeting can need several."""
    def __init__(self, number, bases):
        self.number, self.bases = number, bases
        self.readers, self.recognizers, self.ended, self.signals, self.keep = [], [], [], [], []
        self.recognized = {}
        self.established, self.lost = threading.Event(), threading.Event()
        self.closed = False
        self.code, self.source = "", "loopback"

    def handled(self):
        """How far each source was turned into text. Later audio can be sent again."""
        return {source: max(base, self.recognized.get(source, 0)) for source, base in self.bases.items()}


class Session:
    # Longest recording in seconds; 0 means no limit. The meeting sets the user's choice.
    TEST_SECONDS = 20 * 60
    input_sets = ({"mic", "loopback"},)

    def transcript_source(self, source):
        return source

    def __init__(self, local_name, sdk_module=None, capture_factory=None):
        self._sdk = sdk_module
        self._capture_factory = capture_factory
        self.id = str(uuid.uuid4())
        self.transcript = Transcript(self.id, local_name)
        self.cancel = threading.Event()
        self.finished = threading.Event()
        self.phase = "Bereit"
        self.recognition_language = ""
        self.detected_language = ""
        self.error = ""
        # Shown, not fatal: the meeting is captured, only without the business dictionary.
        self.dictionary_warning = ""
        self.buffers = {}
        self.capture = None
        self.connection_notice = ""
        self.outages = 0
        self.outage_since = None
        self.outage_seconds = self.missing_seconds = 0.0
        self.running_since = None
        self.limit_reached = False
        self._bytes_per_second = {}
        self._speakers = {}
        self._handled = None
        self._dropped = 0
        self._lock = threading.Lock()
        self._credential_provider = None
        self._credential = None
        self._refresh_at = 0
        self._token_credential = None
        self._endpoint = ""

    def start_entra(self, endpoint, language, selection, credential):
        if not re.fullmatch(r"https://[A-Za-z0-9-]+\.cognitiveservices\.azure\.com/?", endpoint):
            raise ValueError(t("speech.errors.dasNotConfigured"))
        validate_input(language, self.transcript.local_name)
        from engine.ai_auth import AZURE_SCOPE
        credential.get_token(AZURE_SCOPE)  # Fail before opening capture if sign-in is missing.
        self._token_credential, self._endpoint = credential, endpoint
        try:
            self._start(None, None, language, selection)
        except Exception:
            self._token_credential = None
            raise

    def _speech_config(self, sdk, region, key, *, automatic=False):
        if self._token_credential:
            return sdk.SpeechConfig(token_credential=self._token_credential, endpoint=self._endpoint)
        if automatic:
            # Continuous identification requires the universal v2 endpoint.
            endpoint = f"wss://{region}.stt.speech.microsoft.com/speech/universal/v2"
            if self._credential:
                config = sdk.SpeechConfig(endpoint=endpoint)
                config.authorization_token = key
                return config
            return sdk.SpeechConfig(subscription=key, endpoint=endpoint)
        return (sdk.SpeechConfig(auth_token=key, region=region) if self._credential
                else sdk.SpeechConfig(subscription=key, region=region))

    def _create_recognizer(self, sdk, source, stream, region, key, language):
        automatic = language == "auto"
        config = self._speech_config(sdk, region, key, automatic=automatic)
        options = {}
        if automatic:
            config.set_property(sdk.PropertyId.SpeechServiceConnection_LanguageIdMode, "Continuous")
            options["auto_detect_source_language_config"] = sdk.languageconfig.AutoDetectSourceLanguageConfig(
                languages=list(AUTO_LANGUAGES))
        else:
            config.speech_recognition_language = language
        config.set_property(sdk.PropertyId.SpeechServiceResponse_DiarizeIntermediateResults, "true")
        config.set_property(sdk.PropertyId.SpeechServiceConnection_EnableAudioLogging, "false")
        config.set_property(sdk.PropertyId.Speech_LogFilename, "")
        factory = sdk.transcription.ConversationTranscriber if source == "loopback" else sdk.SpeechRecognizer
        return factory(speech_config=config, audio_config=sdk.audio.AudioConfig(stream=stream), **options)

    def start_managed(self, language, selection, credential_provider):
        credential = credential_provider()
        self._credential_provider = credential_provider
        self._credential = credential
        self._refresh_at = credential.expires - 120
        try:
            self.start(credential.region, credential.token, language, selection)
        except Exception:
            self._credential = self._credential_provider = None
            raise

    def _refresh_credentials(self, recognizers):
        if not self._credential or time.monotonic() < self._refresh_at:
            return
        from engine.notes_cloud import AccessDenied
        try:
            fresh = self._credential_provider()
            if self.cancel.is_set():
                return
            if fresh.region != self._credential.region:
                raise AccessDenied(t("speech.errors.dasRegionChanged"))
            for _, recognizer in recognizers:
                try:
                    recognizer.authorization_token = fresh.token
                except AttributeError:
                    # Speech SDK 1.51.2 ConversationTranscriber assigns through
                    # super().authorization_token, which raises in Python. Use
                    # the public property collection, exactly as Recognizer's
                    # base setter does; changing SpeechConfig would not update
                    # the already running recognizer.
                    from azure.cognitiveservices.speech import PropertyId
                    recognizer.properties.set_property(
                        PropertyId.SpeechServiceAuthorization_Token, fresh.token)
            self._credential = fresh
            self._refresh_at = fresh.expires - 120
        except AccessDenied:
            self.fail(t("speech.errors.dasAccessExpired"))
        except Exception:
            if time.monotonic() >= self._credential.expires - 30:
                self.fail(t("speech.errors.dasRenewFailed"))
            else:
                self._refresh_at = time.monotonic() + 10

    def fail(self, message):
        with self._lock:
            if not self.error:
                self.error = message
        self.cancel.set()

    def start(self, region, key, language, selection):
        validate(region, key, language, self.transcript.local_name)
        self._start(region, key, language, selection)

    def _start(self, region, key, language, selection):
        if set(selection) not in self.input_sets:
            raise ValueError(t("speech.errors.selectDevices"))
        with self._lock:
            if self.phase != "Bereit":
                raise ValueError(t("speech.errors.alreadyStarted"))
            self.phase = "Verbindung wird aufgebaut"
            self.recognition_language = language
        threading.Thread(target=self._run, args=(region, key, language, selection), daemon=True).start()

    def stop(self):
        self.cancel.set()

    def _connect(self, sdk, number, sources, region, key, language, bases):
        """Build recognizers for one connection. Audio stays in the shared buffers."""
        link = Link(number, bases)
        try:
            for source, (rate, channels) in sources.items():
                reader = PcmReader(Feed(self.buffers[source]), rate, channels)
                link.readers.append(reader)
                class Pull(sdk.audio.PullAudioInputStreamCallback):
                    def __init__(self, reader):
                        super().__init__()
                        self.reader = reader
                    def read(self, target):
                        try:
                            return self.reader.read(target)
                        except Exception:
                            self.reader.buffer.on_error(t("speech.errors.audioProcessingFailed"))
                            self.reader.close()
                            return 0
                    def close(self):
                        self.reader.close()
                callback = Pull(reader)
                stream = sdk.audio.PullAudioInputStream(callback,
                    sdk.audio.AudioStreamFormat(samples_per_second=16000, bits_per_sample=16, channels=1))
                link.keep.extend((callback, stream))
                current = self._credential.token if self._credential else key
                recognizer = self._create_recognizer(sdk, source, stream, region, current, language)
                link.recognizers.append((source, recognizer))
                if not apply_phrase_list(sdk, recognizer):
                    self.dictionary_warning = t("speech.notices.dictionaryNotApplied")
                self._listen(sdk, link, source, recognizer, language)
        except Exception:
            self._disconnect(link, stop=False)
            raise
        return link

    def _listen(self, sdk, link, source, recognizer, language):
        if source == "loopback":
            final_signal, partial_signal = recognizer.transcribed, recognizer.transcribing
        else:
            final_signal, partial_signal = recognizer.recognized, recognizer.recognizing

        def receive(event, final=True):
            if link.closed or event.result.reason not in (sdk.ResultReason.RecognizedSpeech, sdk.ResultReason.RecognizingSpeech):
                return
            link.established.set()
            offset = link.bases[source] + event.result.offset / 10_000_000
            try:
                self.transcript.add(self.transcript_source(source), self._speaker(link, getattr(event.result, "speaker_id", None)),
                                    event.result.text, offset, final)
            except Exception:
                self.fail(t("speech.errors.transcriptLimitOrProcessing"))
                return
            if final:
                link.recognized[source] = offset + getattr(event.result, "duration", 0) / 10_000_000
            if final and language == "auto":
                # Diagnostics are optional even when the SDK omits result metadata.
                try:
                    detected = sdk.AutoDetectSourceLanguageResult(event.result).language
                except (AttributeError, RuntimeError, ValueError):
                    return
                if detected in AUTO_LANGUAGES:
                    self.detected_language = detected

        completed = threading.Event()
        link.ended.append(completed)

        def stopped(event):
            completed.set()
            if not self.cancel.is_set():
                link.lost.set()

        def canceled(event):
            details = getattr(event, "cancellation_details", None) or event
            # EndOfStream during our normal stop is expected, not an error.
            if link.closed or (self.cancel.is_set() and details.reason != sdk.CancellationReason.Error):
                return
            # Never log raw event/error_details: they can contain service/request data.
            link.code = getattr(getattr(details, "code", None), "name", "")
            link.source = source
            if self.cancel.is_set():
                self.fail(self._service_error(source))
            else:
                link.lost.set()

        signals = [final_signal, partial_signal, recognizer.session_stopped, recognizer.canceled]
        final_signal.connect(receive)
        partial_signal.connect(lambda event: receive(event, final=False))
        recognizer.session_stopped.connect(stopped)
        recognizer.canceled.connect(canceled)
        connection_type = getattr(sdk, "Connection", None)
        if connection_type is not None:
            connection = connection_type.from_recognizer(recognizer)
            connection.connected.connect(lambda _event: link.established.set())
            link.keep.append(connection)
            signals.append(connection.connected)
        link.signals.extend(signals)

    def _service_error(self, source):
        device = t("speech.sources.microphone") if source == "mic" else t("speech.sources.playback")
        return (t("speech.errors.azureSourceManaged", source=device) if self._token_credential
                else t("speech.errors.azureSourceKey", source=device))

    def _speaker(self, link, speaker):
        """Azure numbers guests per connection. Never merge two people under one label."""
        match = re.fullmatch(r"Guest-(\d+)", speaker or "")
        if not match:
            return speaker
        with self._lock:
            known = self._speakers.setdefault((link.number, speaker), 0)
            if not known:
                known = int(match[1]) if link.number == 0 else max(self._speakers.values()) + 1
                self._speakers[link.number, speaker] = known
        return f"Guest-{known}"

    @staticmethod
    def _begin(link):
        return [(r.start_transcribing_async() if source == "loopback" else r.start_continuous_recognition_async())
                for source, r in link.recognizers]

    def _disconnect(self, link, *, stop=True):
        link.closed = True
        for reader in link.readers:
            reader.close()
        for source, recognizer in link.recognizers if stop else ():
            try:
                wait_future(recognizer.stop_transcribing_async() if source == "loopback"
                            else recognizer.stop_continuous_recognition_async(), 3)
            except Exception:
                pass  # The connection is already gone.
        for signal in link.signals:
            try:
                signal.disconnect_all()
            except Exception:
                pass
        for item in (link.recognizers, link.keep, link.signals):
            item.clear()

    def _reconnect(self, link, connect):
        """Keep recording while the speech service is unreachable, then continue from the last result."""
        from engine.notes_cloud import AccessDenied
        if link.number == 0 and not link.established.is_set():
            self.fail(self._service_error(link.source))
            return link
        self.outages += 1
        self.connection_notice = t("speech.notices.reconnecting")
        self.outage_since = time.monotonic()
        print("[speech] connection lost; reconnecting")
        self._handled = link.handled()
        number, attempt, denied = link.number, 0, 0
        while not self.cancel.is_set():
            denied += link.code in ("AuthenticationFailure", "Forbidden", "BadRequest")
            link.code = ""
            self._disconnect(link)
            if denied > 1:  # A second refusal with fresh credentials will not change.
                self.fail(self._service_error(link.source))
                break
            if time.monotonic() - self.outage_since > OUTAGE_LIMIT:
                self.fail(t("speech.errors.reconnectExhausted"))
                break
            if self.cancel.wait(RECONNECT_DELAYS[min(attempt, len(RECONNECT_DELAYS) - 1)]):
                break
            attempt += 1
            number += 1
            try:
                if self._credential_provider:
                    fresh = self._credential_provider()
                    if fresh.region != self._credential.region:
                        raise AccessDenied(t("speech.errors.dasRegionChanged"))
                    self._credential, self._refresh_at = fresh, fresh.expires - 120
                bases = {}
                for source, buffer in self.buffers.items():
                    per_second = self._bytes_per_second[source]
                    bases[source] = buffer.rewind(self._handled[source] * per_second) / per_second
                link = connect(number, bases)
                for future in self._begin(link):
                    wait_future(future, 15, self.cancel)
            except AccessDenied:
                self.fail(t("speech.errors.dasAccessExpired"))
                break
            except Exception:
                continue
            deadline = time.monotonic() + 15
            while not (link.established.wait(0.1) or link.lost.is_set() or self.cancel.is_set()):
                if time.monotonic() > deadline:
                    link.lost.set()
            if not link.established.is_set():
                continue
            self.missing_seconds += max(0, *(link.bases[s] - at for s, at in self._handled.items()))
            self._handled = link.handled()
            if not link.lost.is_set():
                self._handled = None
                self._dropped = sum(buffer.dropped for buffer in self.buffers.values())
                self.outage_seconds += time.monotonic() - self.outage_since
                self.outage_since = None
                self.connection_notice = t("speech.notices.reconnected")
                print(f"[speech] reconnected after {attempt} attempt(s)")
                break
        return link

    def connection_note(self):
        """What the finished protocol must say about lost speech; empty when nothing was lost."""
        if not self.outages:
            return ""
        return t("speech.summary.connection", times=self.outages, seconds=round(self.missing_seconds))

    def _run(self, region, key, language, selection):
        link = None
        self.phase = "Verbindung wird aufgebaut"
        try:
            if self._sdk is None:
                import azure.cognitiveservices.speech as sdk
            else:
                sdk = self._sdk
            if self._capture_factory is None:
                from .capture import Capture
            else:
                Capture = self._capture_factory
            sources = {}
            for source, device in selection.items():
                rate, channels = int(device["defaultSampleRate"]), int(device["maxInputChannels"])
                if not 8000 <= rate <= 192000 or not 1 <= channels <= 8:
                    raise ValueError("Unsupported capture format")
                sources[source] = rate, channels
                per_second = self._bytes_per_second[source] = rate * channels * 4
                self.buffers[source] = OutageBuffer(per_second * BRIDGE_SECONDS, per_second * REPLAY_SECONDS, self.fail)

            def connect(number, bases):
                return self._connect(sdk, number, sources, region, key, language, bases)
            link = connect(0, dict.fromkeys(sources, 0.0))
            self.capture = Capture(selection, self.buffers, self.fail)
            self.capture.open()
            starts = self._begin(link)
            self.capture.start()
            for future in starts:
                wait_future(future, 15, self.cancel)
            self.phase = "Läuft"
            self.running_since = time.monotonic()
            while not self.cancel.wait(0.2):
                if link.lost.is_set():
                    link = self._reconnect(link, connect)
                    continue
                if sum(buffer.dropped for buffer in self.buffers.values()) > self._dropped:
                    # The service stopped taking audio for a minute. Start over from the last result.
                    link.lost.set()
                    continue
                self._refresh_credentials(link.recognizers)
                if hasattr(self.capture, "healthy") and not self.capture.healthy():
                    self.fail(t("speech.errors.deviceInactive"))
                if self.remaining_seconds() <= 0:
                    # A chosen limit is a normal end: finish cleanly and keep every word.
                    self.limit_reached = True
                    self.cancel.set()
        except Exception:
            if not self.cancel.is_set():
                self.fail(t("speech.errors.startFailed"))
        finally:
            self.phase = "Wird beendet"
            self.cancel.set()
            if self.capture is not None:
                try:
                    self.capture.close()
                except Exception:
                    self.fail(t("speech.errors.devicesCloseFailed"))
            connected = (link is not None and not link.closed and not link.lost.is_set()
                         and (link.number == 0 or link.established.is_set()))
            waiting = max((b.size / self._bytes_per_second[s] for s, b in self.buffers.items()), default=0)
            if link is not None and not connected and self.running_since and (self.outages or link.established.is_set()):
                handled = self._handled or link.handled()
                self.outages = self.outages or 1
                self.missing_seconds += max((b.offered / self._bytes_per_second[s] - handled[s]
                                             for s, b in self.buffers.items()), default=0)
            for buffer in self.buffers.values():
                if self.error or not connected:
                    buffer.discard()
                else:
                    buffer.finish()
            if link is not None and not link.closed:
                # EOF first, then wait for final recognition events. No cancel-before-drain loss.
                deadline = time.monotonic() + (0 if self.error or not connected else 8 + min(waiting / 4, 15))
                for event in link.ended:
                    event.wait(max(0, deadline - time.monotonic()))
                if link.ended and connected and not self.error and not all(event.is_set() for event in link.ended):
                    self.fail(t("speech.errors.completionUnconfirmed"))
                for source, recognizer in link.recognizers:
                    try:
                        future = (recognizer.stop_transcribing_async() if source == "loopback"
                                  else recognizer.stop_continuous_recognition_async())
                        wait_future(future, 3)
                    except Exception:
                        if connected:
                            self.fail(t("speech.errors.sessionEndTimeout"))
                self._disconnect(link, stop=False)
            self.transcript.seal()
            self._credential = self._credential_provider = None
            self._token_credential = None
            self.outage_since = None
            self.phase = "Beendet" if not self.error else "Beendet mit Hinweis"
            self.finished.set()

    def remaining_seconds(self):
        if not self.running_since or not self.TEST_SECONDS:
            return float("inf")
        return self.TEST_SECONDS - (time.monotonic() - self.running_since)

    def snapshot(self):
        now = time.monotonic()
        capture = self.capture
        metrics = capture.metrics.copy() if capture else {}
        devices = getattr(capture, "current", getattr(capture, "selection", {}))
        count, last_speech = self.transcript.recognition_progress()
        return {"phase": self.phase, "error": self.error,
                "deviceNames": {source: device.get("name", "") for source, device in devices.items()
                                if source in ("mic", "loopback")},
                "recognitionLanguage": self.recognition_language, "detectedLanguage": self.detected_language,
                "segmentCount": count, "lastSpeechSeconds": last_speech,
                "connection": "reconnecting" if self.outage_since else "ok",
                "outageSeconds": round(now - self.outage_since) if self.outage_since else 0,
                "warning": (self.connection_notice if self.outage_since else "") or getattr(capture, "notice", "")
                           or self.connection_notice or self.dictionary_warning,
                "buffers": {k: (v.size, v.capacity) for k, v in self.buffers.copy().items()},
                "metrics": {source: {**values, "frameAge": now - values["last_frame"]
                                     if values.get("last_frame") is not None else None}
                            for source, values in metrics.items()}}
