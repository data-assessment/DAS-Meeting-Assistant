"""Route readable .md files separately from private meeting history."""
import hashlib
import json
import os
import tempfile
import uuid
from pathlib import Path


def digest(path):
    if path.is_symlink() or not path.is_file():
        raise OSError("Expected a regular protocol")
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ProtocolFolders:
    def __init__(self, base: Path):
        self.base = base
        self.index = base / ".app-state" / "protocol-folders.json"
        self.current = base
        # Older records have no entry and always belong to the original folder.
        self.locations = {}
        self.damaged = False
        if self.index.exists():
            try:
                stored = json.loads(self.index.read_text(encoding="utf-8"))
                locations = {str(uuid.UUID(k)): Path(v) for k, v in stored["locations"].items()}
                current = Path(stored["current"])
                if any(not p.is_absolute() for p in (current, *locations.values())):
                    raise ValueError("Invalid protocol folder")
                self.current, self.locations = current, locations
            except (OSError, ValueError, TypeError, KeyError, AttributeError):
                self.damaged = True

    def directory(self, identity):
        return self.locations.get(identity, self.base)

    def commit(self, current, locations):
        if self.damaged:
            raise OSError("Invalid protocol folder index")
        self.index.parent.mkdir(parents=True, exist_ok=True)
        data = {"current": str(current), "locations": {k: str(v) for k, v in locations.items()}}
        temp = self.index.with_suffix(".tmp")
        try:
            temp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            temp.replace(self.index)
        finally:
            temp.unlink(missing_ok=True)
        self.current, self.locations = current, locations

    def register(self, identity):
        if identity not in self.locations and self.current != self.base:
            self.commit(self.current, {**self.locations, identity: self.current})

    def plan(self, destination):
        # Include protocols older than the UI's 100-meeting history limit. Never
        # trust an absolute documentPath from an imported meeting manifest.
        for manifest in self.index.parent.glob("Meeting-Notizen-*.json"):
            if manifest.is_symlink() or manifest.stat().st_size > 32_000_000:
                raise ValueError("Invalid manifest")
            data = json.loads(manifest.read_text(encoding="utf-8"))
            identity = str(uuid.UUID(data["meetingId"]))
            if manifest.name != f"Meeting-Notizen-{identity}.json":
                raise ValueError("Mismatched meeting")
            folder = self.directory(identity)
            if folder == destination or not data.get("documentPath"):
                continue
            name = data["documentName"]
            if (not name.endswith(".md") or Path(name).name != name or any(c in name for c in "/\\:")
                    or Path(data["documentPath"]).name != name):
                raise ValueError("Invalid document name")
            source = folder / name
            target = destination / name
            found = digest(source)
            # An interrupted save leaves either the previous or the pending version.
            if (target.exists() or target.is_symlink()
                    or found not in {data.get("documentHash"), data.get("documentPending")}):
                raise OSError("Document conflict")
            yield identity, source, target, found

    def change(self, destination, move):
        """Copy exclusively, commit ownership once, then remove verified originals."""
        destination = Path(destination).resolve(strict=True)
        if not destination.is_dir() or destination.is_relative_to(self.index.parent.resolve()):
            raise ValueError("Invalid destination")
        with tempfile.TemporaryFile(dir=destination):
            pass
        entries = list(self.plan(destination)) if move else []
        locations = dict(self.locations)
        copied = []
        try:
            for identity, source, target, expected in entries:
                raw = source.read_bytes()
                if hashlib.sha256(raw).hexdigest() != expected:
                    raise OSError("Changed during move")
                with target.open("xb") as file:
                    copied.append((target, expected))
                    file.write(raw)
                    file.flush()
                    os.fsync(file.fileno())
                if digest(target) != expected:
                    raise OSError("Copy failed")
                locations[identity] = destination
            self.commit(destination, locations)
        except Exception:
            for path, expected in copied:
                try:
                    if digest(path) == expected:
                        path.unlink()
                except OSError:
                    pass
            raise

        kept = 0
        for _, source, target, expected in entries:
            try:
                if digest(target) != expected or digest(source) != expected:
                    raise OSError("File changed")
                source.unlink()
            except OSError:
                kept += 1
        return entries, kept
