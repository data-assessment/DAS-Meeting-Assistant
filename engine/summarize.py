import json
"""Summarize a meeting transcript with a deployed Azure OpenAI chat model.

Reuses the same resource/key as transcription (config.AOAI_*). Optional step,
gated by config.SUMMARIZE. The transcript comes from speech-to-text and may
contain recognition errors, so the prompt tells the model to interpret sensibly
and not invent content.
"""
from dataclasses import dataclass

import config
from engine.stt_context import summary_background

try:
    from openai import AzureOpenAI
    _IMPORT_ERROR = None
except Exception as exc:  # pragma: no cover
    AzureOpenAI = None
    _IMPORT_ERROR = exc


_SYSTEM_PROMPT = """\
Du bist ein Assistent, der Meeting-Protokolle aus automatisch erstellten \
Transkripten verfasst. Das Transkript stammt aus einer Spracherkennung und kann \
Fehler enthalten (falsch erkannte Wörter, Eigennamen, Satzgrenzen). Interpretiere \
den Inhalt sinnvoll, rate aber nichts dazu und erfinde keine Fakten. Wenn etwas \
unklar oder zu kurz für eine Aussage ist, schreibe das ehrlich.

Sprecher sind ggf. als "Speaker A/B/…" markiert. Ordne Aussagen und Aufgaben den \
genannten Teilnehmern nur dann namentlich zu, wenn es aus dem Kontext eindeutig ist.
{speaker_caveat}
Antworte ausschließlich auf {language} und gib reines Markdown mit genau diesen \
Abschnitten (als ###-Überschriften) in dieser Reihenfolge aus:

### Zusammenfassung
2–4 Sätze, worum es im Meeting ging und das wichtigste Ergebnis.

### Wichtigste Punkte
- Stichpunkte mit den zentralen Aussagen/Erkenntnissen.

### Entscheidungen
- Getroffene Entscheidungen. Falls keine erkennbar: "Keine erkennbar."

### To-dos
- [ ] Aufgabe — Verantwortlich: <Name oder "offen"> — Frist: <Datum oder "—">
Falls keine erkennbar: "Keine erkennbar."

### Offene Punkte / Follow-ups
- Ungeklärte Fragen, Themen für ein Folgetreffen. Falls keine: "Keine erkennbar."

Halte dich kurz und konkret. Keine Einleitung, kein Nachwort — nur die Abschnitte.\
"""

# Inserted only for multi-chunk transcripts, where diarization ran per ~10-min
# part and speaker labels are NOT consistent across parts.
_LOCAL_LABEL_CAVEAT = (
    "\nWICHTIG: Das Transkript ist in Abschnitte unterteilt (Zeilen \"--- part N ---\"). "
    "Die Sprecher-Labels gelten nur INNERHALB eines Abschnitts und sind über Abschnitte "
    "hinweg nicht konsistent: derselbe Buchstabe kann in verschiedenen Abschnitten eine "
    "andere Person sein, und dieselbe Person kann unter verschiedenen Labels auftauchen. "
    "Fasse Sprecher daher nicht allein anhand des Labels über Abschnittsgrenzen hinweg "
    "zusammen.\n"
)


@dataclass
class SummaryResult:
    text: str = ""
    error: str | None = None


def _enabled() -> tuple[bool, str | None]:
    if not config.SUMMARIZE:
        return False, "summary disabled (SUMMARIZE=false)"
    return _chat_available()


def _chat_available() -> tuple[bool, str | None]:
    if _IMPORT_ERROR is not None:
        return False, f"openai SDK unavailable: {_IMPORT_ERROR}"
    from engine.ai_auth import available
    return available()


def _chat(messages: list[dict]) -> tuple[str, str | None]:
    """Run a chat completion, failing over to the second resource on error."""
    last = None
    for i, p in enumerate(config.chat_providers()):
        try:
            from engine.ai_auth import openai_auth_kwargs
            client = AzureOpenAI(azure_endpoint=p["endpoint"],
                                 api_version=p["api_version"],
                                 **openai_auth_kwargs(p))
            resp = client.chat.completions.create(model=p["deployment"], messages=messages)
            usage = getattr(resp, "usage", None)
            try:
                from engine import usage as usage_meter
                usage_meter.record(
                    "chat",
                    p["deployment"],
                    input_tokens=getattr(usage, "prompt_tokens", 0),
                    output_tokens=getattr(usage, "completion_tokens", 0),
                    total_tokens=getattr(usage, "total_tokens", 0),
                    request_id=getattr(resp, "_request_id", ""),
                )
            except Exception as exc:
                print("usage metering failed:", exc)
            return (resp.choices[0].message.content or "").strip(), None
        except Exception as exc:
            last = exc
            more = " — trying fallback" if i + 1 < len(config.chat_providers()) else ""
            print(f"chat failed on {p['deployment']}@{p['endpoint']}: {exc}{more}")
    return "", f"chat failed (all providers): {last}"


def clean_transcript(text: str, attendees: list[dict] | None = None) -> tuple[str, str | None]:
    """Clean a raw plain-text transcript: drop hallucinated gibberish and best-effort
    attribute lines to speakers from context. Returns (cleaned, error); on failure
    returns the original text so nothing is lost."""
    ok, why = _chat_available()
    if not ok:
        return text, why
    if not text or not text.strip():
        return text, None
    names = ", ".join(a.get("name", "") for a in attendees) if attendees else "unknown"
    instruction = (
        "You clean up a raw speech-to-text meeting transcript. Rules:\n"
        "- Keep the original language(s); do NOT translate.\n"
        "- For clearly garbled or hallucinated passages — e.g. words or "
        "characters from a script/language that don't fit nearby speech "
        "(random CJK, gibberish) — repair them only when the intended "
        "statement is clear from nearby context. If it is not clear, replace "
        "the passage with the placeholder <unintelligible>.\n"
        "- Prefix a line with an attendee's real NAME ONLY when you are "
        "genuinely sure who spoke (clear evidence: a self-introduction, "
        f"being addressed by name and replying, etc.). Known attendees: "
        f"{names}. Do NOT guess — when the speaker is uncertain, prefix the "
        "line with the neutral placeholder 'Speaker:' instead of a name. "
        "Always prefer 'Speaker:' over a name you're not confident about.\n"
        "- One utterance per line. Do not add, remove, summarize or invent "
        "content beyond confident garble repair and placeholder "
        "substitution.\n"
        "Output only the cleaned transcript."
    )
    out, err = transform(text, instruction)
    return (out, None) if (out and not err) else (text, err)


def transform(text: str, instruction: str) -> tuple[str, str | None]:
    """Run a one-shot chat transform (translate / correct) over text. Returns
    (result, error). Independent of SUMMARIZE — used by the popup buttons."""
    ok, why = _chat_available()
    if not ok:
        return "", why
    if not text or not text.strip():
        return "", "nothing to transform"
    return _chat([{"role": "system", "content": instruction},
                  {"role": "user", "content": text}])


def summarize(transcript_text: str, attendees: list[dict] | None = None,
              language: str | None = None, local_speaker_labels: bool = False) -> SummaryResult:
    """Summarize a transcript. Returns the markdown summary, or an error string.

    local_speaker_labels=True (multi-chunk transcripts) adds a caveat that speaker
    labels reset at each "--- part N ---" boundary and aren't consistent across them.
    """
    ok, why = _enabled()
    if not ok:
        return SummaryResult(error=why)
    if not transcript_text or not transcript_text.strip():
        return SummaryResult(error="no transcript to summarize")

    language = language or config.SUMMARY_LANGUAGE
    caveat = _LOCAL_LABEL_CAVEAT if local_speaker_labels else ""
    system = _SYSTEM_PROMPT.format(language=language, speaker_caveat=caveat)
    background = summary_background()  # appended after format(): braces in user text stay literal
    if background:
        system += "\n\n" + background
    names = ", ".join(a.get("name", "") for a in attendees) if attendees else "unbekannt"
    user = f"Teilnehmer: {names}\n\nTranskript:\n{transcript_text}"

    out, err = _chat([{"role": "system", "content": system},
                      {"role": "user", "content": user}])
    return SummaryResult(text=out, error=err)


@dataclass
class JiraTopicResult:
    topics: list[dict] | None = None
    error: str | None = None


@dataclass
class JiraDraftResult:
    tickets: list[dict] | None = None
    error: str | None = None


def _json_from_chat_output(out: str) -> tuple[dict | None, str | None]:
    raw = out.strip()
    if raw.startswith("```"):
        raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    try:
        data = json.loads(raw)
    except Exception as exc:
        return None, f"could not parse topic JSON: {exc}"
    if not isinstance(data, dict):
        return None, "topic JSON was not an object"
    return data, None


def jira_topics(transcript_text: str, summary: str = "", chat=None) -> JiraTopicResult:
    """Find independent Jira-worthy issues in a transcript."""
    ok, why = (True, None) if chat else _chat_available()
    if not ok:
        return JiraTopicResult(error=why)
    if not transcript_text or not transcript_text.strip():
        return JiraTopicResult(error="no transcript to analyze")
    system = (
        "You identify independent Jira-worthy customer issues in a meeting "
        "transcript. Detect ALL genuinely independent, actionable support "
        "threads at once. Each topic becomes exactly one editable Jira ticket "
        "title line. Split different defects, questions, blockers, feature "
        "requests, and follow-up work into separate topics even if discussed "
        "in the same "
        "call. Merge only duplicate mentions of the same underlying issue. "
        "Ignore small talk and generic status updates. Return JSON only with "
        "this shape: "
        "{\"topics\":[{\"title\":\"short Jira summary\"}]}. If there is "
        "only one "
        "actionable issue, return "
        "one topic. If there are no actionable issues, return an empty list."
    )
    user = (
        f"Summary:\n{summary or '(none)'}\n\n"
        f"Transcript:\n{transcript_text}\n\n"
        "Return every independent Jira ticket topic you can identify."
    )
    out, err = (chat or _chat)([{"role": "system", "content": system},
                      {"role": "user", "content": user}])
    if err:
        return JiraTopicResult(error=err)
    data, parse_error = _json_from_chat_output(out)
    if parse_error:
        return JiraTopicResult(error=parse_error)
    topics = []
    values = data.get("topics")
    if not isinstance(values, list) or len(values) > 100:
        return JiraTopicResult(error="Invalid topic list")
    for item in values:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        if title:
            topics.append({"title": title})
    return JiraTopicResult(topics=topics)


def jira_ticket_drafts(
    transcript_text: str,
    topic_titles: list[str],
    summary: str = "",
    chat=None,
) -> JiraDraftResult:
    """Create Jira ticket drafts from confirmed topic titles and transcript."""
    ok, why = (True, None) if chat else _chat_available()
    if not ok:
        return JiraDraftResult(error=why)
    titles = [
        str(title).strip() for title in topic_titles if str(title).strip()
    ]
    if not transcript_text or not transcript_text.strip():
        return JiraDraftResult(error="no transcript to analyze")
    if not titles:
        return JiraDraftResult(error="no Jira topics supplied")
    system = (
        "You create Jira ticket drafts from a meeting transcript and a user-"
        "confirmed list of independent topic titles. Create exactly one "
        "ticket draft per supplied topic, in the same order. Keep each ticket "
        "title exactly equal to the supplied topic title. Use only facts "
        "present in "
        "the transcript. Return JSON only with this shape: {\"tickets\":[{"
        "\"title\":\"ticket title\",\"description\":\"Markdown issue "
        "description with context, customer impact, requested/expected "
        "behavior, "
        "known details, and open questions\",\"evidence\":\"short transcript "
        "clue\"}]}"
    )
    user = (
        f"Summary:\n{summary or '(none)'}\n\n"
        "Confirmed topics:\n"
        + "\n".join(f"- {title}" for title in titles)
        + f"\n\nTranscript:\n{transcript_text}"
    )
    out, err = (chat or _chat)([{"role": "system", "content": system},
                      {"role": "user", "content": user}])
    if err:
        return JiraDraftResult(error=err)
    data, parse_error = _json_from_chat_output(out)
    if parse_error:
        return JiraDraftResult(error=parse_error)
    tickets = []
    values = data.get("tickets")
    if not isinstance(values, list) or len(values) != len(titles):
        return JiraDraftResult(error="Drafts must match the confirmed topics. Please try again.")
    for index, item in enumerate(values):
        if not isinstance(item, dict) or not isinstance(item.get("description"), str) or not item["description"].strip():
            return JiraDraftResult(error="Incomplete ticket draft")
        fallback_title = titles[index] if index < len(titles) else ""
        title = fallback_title or str(item.get("title") or "").strip()
        description = str(item.get("description") or "").strip()
        evidence = str(item.get("evidence") or "").strip()
        if title and description:
            tickets.append({"title": title, "description": description,
                            "evidence": evidence})
    return JiraDraftResult(tickets=tickets)
