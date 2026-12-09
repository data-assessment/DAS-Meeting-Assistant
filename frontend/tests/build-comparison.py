"""Build an offline review of the most recent full pixel run and original Voice captures."""
import base64
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORTS = ROOT / "reports"
PAGES = [
    ("signin", "Anmeldung", "signin"), ("recorder", "Recorder", "home"),
    ("prepare", "Meeting vorbereiten", None), ("recording", "Aufnahme", "live"),
    ("transcript", "Transkript", "transcript"), ("protocol", "Protokoll", None),
    ("meetings", "Meetings", None), ("calendar", "Outlook-Termin", None),
    ("onenote", "OneNote", "onenote"), ("jira", "Jira", "jira"), ("crm", "Dynamics 365", "crm"),
    ("settings", "Einstellungen", "settings"), ("context", "Unternehmenskontext", None),
    ("connections", "Verbindungen", None), ("privacy", "Aufbewahrung & Freigaben", None),
    ("advanced", "Erweiterte Einstellungen", "settings"), ("retry", "Aufnahme erneut verarbeiten", "retry"),
    ("audio", "Audio-Diagnose", None), ("usage", "Nutzung", "usage"), ("help", "Hilfe", "help"),
]
images = {}
voice_updates = {
    "audio": ("voice-nov-audio.png", "Voice Transcriber 0.32.0 · Settings → Test devices · simulierte Eingangspegel."),
    "recording": ("voice-nov-live.png", "Voice Transcriber 0.32.0 · Mic und Speaker während der Aufnahme · simulierte Eingangspegel."),
}
def embed(path):
    data = path.read_bytes()
    key = hashlib.sha256(data).hexdigest()[:20]
    if key not in images:
        images[key] = "data:image/png;base64," + base64.b64encode(data).decode()
    return key

results = json.loads((REPORTS / "pixel-comparison-results.json").read_text())
rows = []
for case, label, voice in PAGES:
    states = {}
    for item in results:
        name = item["page"]
        if name != case and not name.startswith(case + "-"):
            continue
        key = f"pixel-{name}-{item['width']}"
        screenshots = {s: embed(REPORTS / f"{key}-{s}.png") for s in ("reference", "implementation", "diff")}
        states.setdefault(name.removeprefix(case).strip("-") or "standard", {})[item["width"]] = dict(**item, **{"images": screenshots})
    if not states or any(set(widths) != {400,469,905} for widths in states.values()):
        raise ValueError(f"Missing comparison for {label}")
    image = REPORTS / "comparison" / f"voice-{voice}.png" if voice else None
    caption = ""
    if case in voice_updates:
        filename, november_caption = voice_updates[case]
        updated = REPORTS / "comparison" / filename
        if updated.is_file():
            image, caption = updated, november_caption
    rows.append(dict(case=case, label=label, states=states, voice=embed(image) if image else None, voiceCaption=caption))

menus = {lang:{width:{side:embed(REPORTS / f"menu-{lang}-{width}-{side}.png") for side in ('app','mockup')}
               for width in (400,469,905)} for lang in ('de','en')}
template = Path(__file__).with_name("comparison-template.html").read_text(encoding="utf-8")
content = template.replace("__DATA__",json.dumps(dict(rows=rows,images=images,menus=menus),ensure_ascii=False))
output = REPORTS / "DAS-Meeting-Assistant-Vergleich.html"
output.write_text(content, encoding="utf-8")
print(output)
