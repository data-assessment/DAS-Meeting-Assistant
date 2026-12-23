"""Read one selected Outlook occurrence and suggest editable fields on this device."""
import re
from html.parser import HTMLParser
from urllib.parse import quote

import requests

from engine import attendance, graph_auth
from engine.notes_people import SCOPES, calendar_key
from engine.notes_planner import Event, instant, occurrence_key


def suggestions(event: Event, *, recorded=False) -> dict[str, str]:
    if event.local:
        raise ValueError
    token = graph_auth.get_token_for_scopes(SCOPES, interactive=False)
    if not token:
        raise PermissionError
    headers = {"Authorization": "Bearer " + token}
    # Saved preparations use local keys. Resolve those (including older ones)
    # without storing a Graph identifier or loading other invitation bodies.
    when = instant(event.start)
    candidates = attendance.list_calendar_candidates(headers, when, when, diagnostics=False, online_only=False)
    # Recordings can also have been linked directly through the calendar picker.
    matches = [c for c in candidates if c.start and c.end and
               (occurrence_key(c) == event.id or (recorded and calendar_key(c) == event.id))]
    if (len(matches) != 1 or not matches[0].graph_id or instant(matches[0].start) != when
            or instant(matches[0].end) != instant(event.end)
            or (recorded and (matches[0].organizer or "") != event.organizer)):
        raise ValueError
    event_id = matches[0].graph_id
    url = attendance.GRAPH + "/me/events/" + quote(event_id, safe="")
    response = requests.get(url, headers={**headers, "Prefer": 'outlook.timezone="UTC", outlook.body-content-type="text"'},
                            params={"$select": "id,subject,body,start,end,isCancelled,responseStatus,isAllDay"},
                            allow_redirects=False, timeout=15)
    if response.status_code in (401, 403):
        raise PermissionError
    if response.status_code != 200:
        raise ValueError
    data = response.json()
    if (data.get("id") != event_id or data.get("isCancelled") or data.get("isAllDay") or
            (data.get("responseStatus") or {}).get("response") == "declined" or
            attendance._parse_graph_utc(data["start"]["dateTime"]) != when or
            attendance._parse_graph_utc(data["end"]["dateTime"]) != instant(event.end)):
        raise ValueError
    body = data.get("body") or {}
    text = (body.get("content") or "")[:60000]
    if str(body.get("contentType")).lower() == "html":
        parser = _Text()
        parser.feed(text)
        parser.close()
        text = "".join(parser.parts)
    return extract(data.get("subject") or "", text)


class _Text(HTMLParser):
    """Keep list items and paragraph breaks. Never render HTML or follow links."""
    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"head", "style", "script", "blockquote"}:
            self.hidden += 1
        elif not self.hidden and tag in {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4"}:
            self.parts.append("\n- " if tag == "li" else "\n")

    def handle_endtag(self, tag):
        if tag in {"head", "style", "script", "blockquote"}:
            self.hidden = max(0, self.hidden - 1)
        elif not self.hidden and tag in {"p", "div", "li", "td", "tr", "h1", "h2", "h3", "h4"}:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


_LABELS = {
    "project": r"customer(?: or project)?|client|project|kunde(?: oder projekt)?|projekt|kunde\s*/\s*projekt|customer\s*/\s*project",
    "agenda": r"agenda|topics?|discussion points|tagesordnung|themen|besprechungspunkte|ablauf",
    "background": r"background|context|purpose|goals?|objectives?|hintergrund|kontext|ziele?|anlass",
    "vocabulary": r"(?:key |important )?terms|keywords|glossary|acronyms|(?:wichtige )?begriffe|fachbegriffe|stichworte|schlüsselwörter|abkürzungen",
}
_HEADING = re.compile("^(?:" + "|".join(f"(?P<{k}>{v})" for k, v in _LABELS.items()) +
                      r")(?:\s*[:：]\s*|\s+[-–—]\s+|$)", re.I)
_FOOTER = re.compile(
    r"^(?:_{5,}|-{5,}|--$|(?:microsoft )?teams(?: meeting|-besprechung)?$|microsoft teams\s*(?:need help|besprechung)|"
    r"join (?:the |this )?(?:meeting|call)|jetzt (?:an der |der )?besprechung|an (?:der |dieser )?teams-besprechung teilnehmen|"
    r"besprechungs-id|meeting id|meeting-id|passcode|kenncode|dial in|einwählen|need help\?|"
    r"best regards|kind regards|regards[,!]|thanks[,!]|mit freundlichen grüßen|viele grüße|beste grüße|"
    r"sent from my|gesendet von|von:|from:|confidentiality notice)", re.I)
_BULLET = re.compile(r"^(?:[-*•▪·–]|\d{1,2}[.)])\s+")
_CONTACT = re.compile(r"(?:https?://|www\.|mailto:|tel:)\S+|(?<!\S)\S+@\S+", re.I)


def extract(subject: str, text: str) -> dict[str, str]:
    """Conservative English/German hints. Never infer a customer from attendees."""
    fields = {key: [] for key in _LABELS}
    mode = None
    for raw in text.splitlines()[:600]:
        line = " ".join(raw.split())
        if not line:
            continue
        if _FOOTER.match(line):
            break
        if line.startswith(">") or re.match(r"^(hi|hello|dear|hallo|liebe|guten tag)\b.{0,50}[,!]?$", line, re.I):
            continue
        line = _CONTACT.sub("", line).strip(" <>")
        bullet = _BULLET.match(line)
        line = _BULLET.sub("", line).strip()
        heading = _HEADING.match(line)
        if heading:
            mode = heading.lastgroup
            line = line[heading.end():].strip()
        elif re.fullmatch(r".{1,48}:", line):
            mode = None
            continue
        if not line:
            continue
        field = mode or ("agenda" if bullet else "background")
        fields[field].append(line)
        if field == "project":
            mode = None

    title = _CONTACT.sub("", subject).strip()
    if not fields["project"]:
        match = re.match(r"^(?:project|projekt|customer|kunde|client)(?:\s*[:\-]\s*|\s+)(.+)", title, re.I)
        if match:
            name = re.split(r"\s+[-–—|]\s+|:", match[1])[0].strip()
            if name.casefold() not in {"meeting", "review", "status", "update", "sync", "besprechung"}:
                fields["project"].append(name)
    terms = [v.strip() for line in fields["vocabulary"] for v in re.split(r"[,;|]", line)]
    if not terms:
        # Keep distinctive acronyms and product names exactly as written.
        terms = re.findall(r"\b(?:[A-ZÄÖÜ]{2,10}\d*|[A-Z][a-z]+[A-Z]\w+)\b",
                           "\n".join([title, *fields["agenda"], *fields["background"]]))
        terms = [v for v in terms if v not in {"RE", "AW", "FW", "FWD", "WG", "EXTERNAL", "TEAMS", "UTC", "CET", "CEST"}]
    fields["vocabulary"] = [s for s in terms if 1 < len(s) <= 80][:25]
    limits = {"project": 200, "agenda": 2000, "background": 4000, "vocabulary": 2000}
    result = {}
    for key, items in fields.items():
        value = (", " if key == "vocabulary" else "\n").join(dict.fromkeys(items))
        if (value and len(value.encode("utf-16-le")) // 2 <= limits[key]
                and (key != "project" or len(set(items)) == 1)):
            result[key] = value
    return result
