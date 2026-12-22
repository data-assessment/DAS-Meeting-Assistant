"""Field-level user edits and stable task reconciliation across AI updates."""
import copy
import hashlib
import json
import re
from difflib import SequenceMatcher
from engine.notes_i18n import t
from engine.notes_schema import Draft, Person, TaskDraft

TASK_FIELDS = {"title", "owner", "ownerId", "recipient", "due", "questions", "included"}
TEXT_FIELDS = {"summary", "decisions", "openQuestions"}
PROTOCOL_FIELDS = TEXT_FIELDS | {"keyPoints"}


def remember_edits(review, draft):
    """Persist only field names and task IDs, never a second copy of the text."""
    old = review.draft
    review.edited_fields.update(key for key in PROTOCOL_FIELDS if old.get(key, "") != draft[key])
    before = {task["id"]: task for task in old["tasks"]}
    review.edited_tasks.update(task["id"] for task in draft["tasks"] if before.get(task["id"]) != task)


def normalized(title):
    return " ".join(re.findall(r"\w+", title.casefold()))

def merge_generated(review, generated):
    incoming = copy.deepcopy(generated)
    if not review.draft:
        review.draft = incoming
        for task in incoming["tasks"]:
            review.task_titles[task["id"]] = [task["title"]]
        return
    old = review.draft
    remaining = list(incoming["tasks"])
    merged = []
    for previous in old["tasks"]:
        identity = previous["id"]
        if identity.startswith("manual:") and identity in review.task_edits:
            # A user-created row is not a withdrawn model suggestion.
            merged.append(copy.deepcopy(previous))
            remaining = [row for row in remaining if row["id"] != identity]
            continue
        titles = review.task_titles.setdefault(identity, [previous["title"]])
        match = next((candidate for candidate in remaining if candidate["id"] == identity), None)
        if match is None:
            exact = [candidate for candidate in remaining if normalized(candidate["title"]) in {normalized(v) for v in titles}]
            if len(exact) == 1:
                match = exact[0]
        if match is None:
            # Conservative fallback for model wording changes; ambiguous tasks stay separate.
            scores = sorted([(max(SequenceMatcher(None, normalized(v), normalized(candidate["title"])).ratio() for v in titles), i) for i,candidate in enumerate(remaining)], reverse=True)
            if scores and scores[0][0] >= .86 and (len(scores) == 1 or scores[0][0] - scores[1][0] >= .12):
                match = remaining[scores[0][1]]
        overrides = review.task_edits.get(identity, {})
        if match is not None:
            remaining.remove(match)
            if match["title"] not in titles: titles.append(match["title"])
            task = match | {"id": identity, "suggested": True}
            task.update(copy.deepcopy(overrides))
        else:
            # Keep rows stable (also while an editor has focus). Withdrawn proposals
            # are no longer selected unless the user explicitly changed this task.
            task = copy.deepcopy(previous)
            task["suggested"] = False
            if not overrides: task["included"] = False
        merged.append(task)
    for task in remaining:
        if len(merged) >= 40:
            review.warning = t("edits.warnings.taskLimit")
            break
        if task["id"] in {existing["id"] for existing in merged}: continue
        review.task_titles[task["id"]] = [task["title"]]
        merged.append(task)
    incoming["tasks"] = merged
    incoming["people"] = old.get("people", [])
    review.draft = Draft.model_validate(incoming).model_dump()

def apply_edit(review, data):
    if review.discarded or review.draft is None or not isinstance(data, dict):
        raise ValueError(t("edits.errors.notesUnavailable"))
    if set(data) - {"operationId", "tasks", "people", "text", "addTask"}:
        raise ValueError(t("edits.errors.unknownField"))
    operation = data.get("operationId")
    if not isinstance(operation, str) or not 1 <= len(operation) <= 100:
        raise ValueError(t("edits.errors.operationRequired"))
    digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode("utf-8")).hexdigest()
    if operation in review.edit_operations:
        if review.edit_operations[operation] != digest: raise ValueError(t("edits.errors.operationChanged"))
        return
    draft = copy.deepcopy(review.draft)
    overrides = copy.deepcopy(review.task_edits)
    if "addTask" in data:
        title = data["addTask"]
        identity = "manual:" + hashlib.sha256(operation.encode()).hexdigest()
        if (set(data) != {"operationId", "addTask"} or not isinstance(title, str)
                or not title.strip() or len(title) > 1000 or len(draft["tasks"]) >= 40
                or any(row["id"] == identity for row in draft["tasks"])):
            raise ValueError(t("edits.errors.invalidTask"))
        row = TaskDraft(id=identity, title=title.strip(), owner="", recipient="", due="", uncertainty="")
        draft["tasks"].append(row.model_dump())
        overrides[identity] = {"title": row.title}
    patches = data.get("tasks", {})
    if not isinstance(patches, dict) or len(patches) > 40: raise ValueError(t("edits.errors.invalidTasks"))
    for identity, patch in patches.items():
        task = next((candidate for candidate in draft["tasks"] if candidate["id"] == identity), None)
        if task is None or not isinstance(patch, dict) or set(patch) - TASK_FIELDS:
            raise ValueError(t("edits.errors.invalidTask"))
        task.update(patch)
        overrides.setdefault(identity, {}).update(copy.deepcopy(patch))
    if "people" in data:
        values = data["people"]
        if not isinstance(values, list) or len(values) > 100: raise ValueError(t("edits.errors.invalidPeople"))
        people = {p["id"]: p for p in draft["people"]}
        for value in values:
            person = Person.model_validate(value).model_dump()
            if person["source"] != "manual": raise ValueError(t("edits.errors.manualOnly"))
            people[person["id"]] = person
        draft["people"] = list(people.values())
    if "text" in data:
        if not review.public()["editable"]: raise ValueError(t("edits.errors.summaryUpdating"))
        if not isinstance(data["text"], dict) or set(data["text"]) not in (TEXT_FIELDS, PROTOCOL_FIELDS):
            raise ValueError(t("edits.errors.invalidSummary"))
        draft.update(data["text"])
    draft = Draft.model_validate(draft).model_dump()
    remember_edits(review, draft)
    review.draft, review.task_edits, review.edited = draft, overrides, True
    review.revision += 1
    review.edit_operations[operation] = digest
    # Covers HTTP retries without retaining an unbounded editing history.
    while len(review.edit_operations) > 2000:
        review.edit_operations.pop(next(iter(review.edit_operations)))
