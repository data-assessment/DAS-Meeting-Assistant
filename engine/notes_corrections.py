"""Suggestions are anchored in the original; no generated text overwrites evidence."""
import json


def validate_corrections(output, source, terms):
    raw = json.loads(output)
    values = raw.get("corrections") if isinstance(raw, dict) else None
    if not isinstance(values, list):
        raise ValueError("Invalid corrections")
    indexed = {s["id"]: s["text"] for s in source}
    result = []
    for item in values[:100]:
        if not isinstance(item, dict):
            continue
        identity, original, corrected = (item.get(k) for k in ("segmentId", "from", "to"))
        if (all(isinstance(v, str) for v in (identity, original, corrected))
                and identity in indexed and original.strip() and len(original) <= 200
                and original in indexed[identity] and corrected in terms and corrected != original):
            value = {"segmentId": identity, "from": original, "to": corrected}
            if value not in result:
                result.append(value)
    return result


def preview(source, corrections):
    lines = []
    for segment in source:
        text = segment["text"]
        for correction in corrections:
            if correction["segmentId"] == segment["id"]:
                text = text.replace(correction["from"], correction["to"], 1)
        lines.append(f"[{segment['seconds']:.1f}s {segment['speaker']}] {text}")
    return "\n".join(lines)
