"""Local and Outlook preparations of this Windows profile."""
import datetime as dt
import json
import uuid
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from engine import graph_auth
from engine.notes_i18n import t
from engine.notes_preparation import MeetingContext
from engine.notes_schema import Person
from engine.safe_files import replace_file

# "Prepare next meeting" is an ordinary saved item, so it survives restarts and stays visible.
NEXT_ID = str(uuid.uuid5(uuid.NAMESPACE_URL, "das-meeting-assistant:next-meeting"))


class Preparation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project: str = Field(default="", max_length=200)
    background: str = Field(default="", max_length=4000)
    agenda: str = Field(default="", max_length=2000)
    vocabulary: str = Field(default="", max_length=2000)

    def context(self):
        return MeetingContext(**self.model_dump()).model_dump()


class LocalMeeting(BaseModel):
    """No Outlook identifier, attendees or implied duration."""
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=500)
    start: str = ""

    def event(self, identity):
        start = ""
        if self.start:
            timestamp = dt.datetime.fromisoformat(self.start)
            if timestamp.tzinfo is None or timestamp.year < 1900 or timestamp.year > 9998:
                raise ValueError("Invalid start time")
            start = timestamp.astimezone(dt.timezone.utc).isoformat()
        return Event(id=identity, title=self.title, start=start, end="", organizer="", people=[], local=True)


class Event(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str
    start: str
    end: str
    title: str
    organizer: str
    people: list[Person]
    response: str = ""
    local: bool = False
    source: str = ""  # Hash of the Outlook identifier, to follow a moved occurrence.


class Plan(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    event: Event
    preparation: Preparation = Field(default_factory=Preparation)
    revision: str = Field(default_factory=lambda: uuid.uuid4().hex)
    # Another meeting was recorded since this "next meeting" was prepared: ask before using it.
    passed: bool = False
    # What Outlook changed since the user last looked: moved, missing or nothing.
    change: Literal["", "moved", "missing"] = ""
    previous_start: str = ""

    @property
    def next(self):
        return self.event.id == NEXT_ID

    def preview(self, now):
        nearby = past = False
        if self.event.start:
            start = instant(self.event.start)
            end = instant(self.event.end) if self.event.end else start + dt.timedelta(minutes=5)
            nearby = start - dt.timedelta(minutes=10) <= now < end + dt.timedelta(minutes=5)
            past = now >= end + dt.timedelta(minutes=5)
        return {**self.event.model_dump(exclude={"people", "response", "source"}),
                "past": past, "change": self.change, "previousStart": self.previous_start,
                "project": self.preparation.project, "revision": self.revision, "nearby": nearby,
                "next": self.next}


def next_plan(preparation):
    title = preparation.project.strip() or t("calendar.nextMeeting")
    return Plan(event=LocalMeeting(title=title).event(NEXT_ID), preparation=preparation)


def instant(value):
    stamp = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=dt.timezone.utc)


def occurrence_key(candidate):
    # A series identifier or a repeated Teams URL is not an occurrence.
    uid = candidate.ical_uid or (candidate.join_url, candidate.organizer, candidate.subject)
    return str(uuid.uuid5(uuid.NAMESPACE_URL, json.dumps([uid, candidate.start])))


def _source(candidate):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "outlook:" + candidate.ical_uid)) if candidate.ical_uid else ""


def _read(start, end, *, interactive=False):
    from engine.attendance import list_calendar_candidates
    from engine.notes_people import SCOPES, person

    token = graph_auth.get_token_for_scopes(SCOPES, interactive=interactive)
    if not token:
        raise PermissionError
    choices = list_calendar_candidates({"Authorization": "Bearer " + token}, start, end,
                                       diagnostics=False, online_only=False)
    events = {}
    for c in choices:
        if not c.start or not c.end or not start < instant(c.end) or instant(c.start) >= min(end, instant(c.end)):
            continue
        key = occurrence_key(c)
        people = [item for v in c.invitees if (item := person(v.get("name"), v.get("email"), "calendar"))]
        events[key] = Event(id=key, title=c.subject or t("calendar.fallbackTitle"), start=c.start, source=_source(c),
                            end=c.end, organizer=c.organizer or "", people=people[:500], response=c.response)
    return events


def current_events(plans):
    """The calendar around saved Outlook preparations. Cancelled and declined events are absent."""
    starts = [instant(p.event.start) for p in plans]
    return _read(min(starts) - dt.timedelta(days=14), max(starts) + dt.timedelta(days=45))


def upcoming(days=30, *, interactive=False):
    """Read calendar on demand. Only events explicitly chosen are saved."""
    start = dt.datetime.now(dt.timezone.utc)
    events = _read(start, start + dt.timedelta(days=days), interactive=interactive)
    return dict(sorted(events.items(), key=lambda pair: instant(pair[1].start)))


def storage():
    return Path(graph_auth._CACHE_PATH).parent


class Planner:
    def __init__(self):
        self.path = None
        self.items = {}
        self.candidates = {}
        self.error = False
        self.session = uuid.uuid4().hex

    def load(self):
        path = storage() / "prepared-meetings.json"
        if self.path == path:
            return self
        self.path = path
        self.session = uuid.uuid4().hex
        self.items, self.candidates = {}, {}
        self.error = False
        try:
            raw = path.read_bytes() if path.exists() else b"[]"
        except OSError:
            # Possibly locked or offline. Do not replace it; try again on the next request.
            self.path, self.error = None, True
            return self
        self.items, complete = self._read(raw)
        if not complete:
            try:
                copy = path.with_name(f"{path.stem}.damaged-{uuid.uuid4().hex}.json")
                copy.write_bytes(raw)
                self.commit(self.items)
            except OSError:
                self.error = True
        self._collect()
        return self

    def account_changed(self):
        """Calendar events offered to one account must not be added by the next."""
        self.session = uuid.uuid4().hex
        self.candidates = {}

    def _collect(self):
        """Version 0.41.0 kept one file per Microsoft account. Bring them together, once."""
        base = self.path.parent
        for path in [*base.glob("accounts/*/prepared-meetings*.json"), *base.glob("microsoft-*/prepared-meetings*.json")]:
            try:
                if path.name != "prepared-meetings.json":  # A damaged copy, or one already seen.
                    path.replace(base / path.name)
                    continue
                raw = path.read_bytes()
                items, complete = self._read(raw)
                if NEXT_ID in items and self.next:
                    waiting = items.pop(NEXT_ID)
                    event = LocalMeeting(title=waiting.event.title).event(str(uuid.uuid4()))
                    items[event.id] = Plan(event=event, preparation=waiting.preparation)
                if not complete:
                    (base / f"prepared-meetings.damaged-{uuid.uuid4().hex}.json").write_bytes(raw)
                self.commit({**items, **self.items})
                path.unlink()
            except OSError:
                pass  # Locked files stay where they are; the next start tries again.

    @staticmethod
    def _read(raw):
        """Keep every valid preparation, even if another entry is damaged."""
        items, complete = {}, True
        try:
            records = json.loads(raw.decode("utf-8"))
            if not isinstance(records, list):
                raise ValueError
        except ValueError:
            return items, False
        for record in records:
            try:
                plan = Plan.model_validate(record)
                uuid.UUID(plan.event.id)
                if plan.event.local:
                    plan.event = LocalMeeting(title=plan.event.title, start=plan.event.start).event(plan.event.id)
                elif instant(plan.event.start) >= instant(plan.event.end):
                    raise ValueError
                items[plan.event.id] = plan
            except (ValueError, TypeError, AttributeError):
                complete = False
        return items, complete

    def _damaged_files(self):
        return list(self.path.parent.glob(f"{self.path.stem}.damaged-*.json")) if self.path else []

    @property
    def damaged(self):
        """Entries could not be read; true until the user has seen this."""
        return bool(self._damaged_files())

    def acknowledge(self):
        for file in self._damaged_files():
            file.replace(file.with_name(file.name.replace(".damaged-", ".set-aside-")))

    def due(self):
        now = dt.datetime.now(dt.timezone.utc)
        return [p for p in self.items.values() if p.preview(now)["nearby"]]

    @property
    def next(self):
        return self.items.get(NEXT_ID)

    def needs_choice(self):
        """Never guess which preparation a recording belongs to."""
        return bool(self.error or self.damaged or self.due() or (self.next and self.next.passed))

    def started(self, plan):
        """Consume the preparation of a recording that was saved. Keep all others."""
        items = {k: p for k, p in self.items.items() if p is not plan}
        waiting = items.get(NEXT_ID)
        if waiting and not waiting.passed:
            items[NEXT_ID] = waiting.model_copy(update={"passed": True, "revision": uuid.uuid4().hex})
        if items != self.items:
            self.commit(items)

    def match(self, event):
        """A saved Outlook preparation for the same occurrence as a calendar candidate."""
        try:
            at = instant(event["start"])
            return next((p for p in self.items.values() if not p.event.local and instant(p.event.start) == at
                         and p.event.title == event["title"] and p.event.organizer == event.get("organizer", "")), None)
        except (KeyError, ValueError, AttributeError):
            return None

    def commit(self, items):
        if self.error or self.path is None:
            raise OSError("Preparation storage unavailable")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        content = json.dumps([p.model_dump() for p in items.values()], ensure_ascii=False)
        replace_file(self.path, content.encode("utf-8"), self.path.with_suffix(".tmp"))
        self.items = items

    def previews(self):
        now = dt.datetime.now(dt.timezone.utc)
        undated = dt.datetime.max.replace(tzinfo=dt.timezone.utc)
        ordered = sorted(self.items.values(), key=lambda p: instant(p.event.start) if p.event.start else undated)
        return sorted((p.preview(now) for p in ordered), key=lambda preview: preview["past"])

    def outlook_plans(self, within=None):
        """Outlook preparations that are not over yet."""
        now = dt.datetime.now(dt.timezone.utc)
        return [p for p in self.items.values() if not p.event.local and instant(p.event.end) > now
                and (within is None or instant(p.event.start) < now + within)]

    def follow(self, events, checked):
        """Take over changed appointment data. The preparation always stays."""
        items, taken = {}, set(self.items)
        for key, plan in self.items.items():
            if plan not in checked:
                items[key] = plan
                continue
            found, change, previous = events.get(key), plan.change, plan.previous_start
            if found is None:
                same = [e for e in events.values() if plan.event.source and e.source == plan.event.source and e.id not in taken]
                if len(same) == 1:
                    found, change, previous = same[0], "moved", plan.event.start
                else:
                    change = "missing"
            elif change == "missing":
                change = ""
            event = found or plan.event
            if event == plan.event and change == plan.change:
                items[key] = plan
            else:
                items[event.id] = plan.model_copy(update={"event": event, "change": change, "previous_start": previous,
                                                          "revision": uuid.uuid4().hex})
        if items != self.items:
            self.commit(items)
            return True
        return False

    def seen(self, key):
        self.commit({**self.items, key: self.items[key].model_copy(update={
            "change": "", "previous_start": "", "revision": uuid.uuid4().hex})})

    def add(self, keys):
        if not keys or any(key not in self.candidates for key in keys):
            raise ValueError
        items = dict(self.items)
        for key in keys:
            if key not in items:
                items[key] = Plan(event=self.candidates[key])
        self.commit(items)

    def remove(self, key):
        self.commit({k: p for k, p in self.items.items() if k != key})
