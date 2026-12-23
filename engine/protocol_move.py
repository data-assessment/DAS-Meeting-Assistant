"""Move meetings from the folder name of earlier releases into the current one."""
import json
import os

from engine.protocol_folders import EARLIER, NAME, ProtocolFolders


def _files(folder):
    return [path for path in folder.rglob("*") if path.is_file()] if folder.is_dir() else []


def _unknown(folder, schemas):
    """A different app version saved meetings here. Leave them where it finds them."""
    for path in folder.rglob("Meeting-Notizen-*.json"):
        try:
            if json.loads(path.read_text(encoding="utf-8")).get("schemaVersion") not in schemas:
                return True
        except (OSError, ValueError, AttributeError, RecursionError):
            continue  # Damaged files simply move along.
    return False


def _merge(earlier, folder):
    """Both folders hold data, for example after an interruption. Nothing is ever overwritten."""
    old, new = ProtocolFolders(earlier), ProtocolFolders(folder)
    if old.damaged or new.damaged:
        return
    if old.index.exists():
        locations = {key: new.moved(path) for key, path in old.locations.items()}
        new.commit(new.current if new.index.exists() else new.moved(old.current), {**locations, **new.locations})
        old.index.unlink()
    # Readable protocols first: a meeting must not arrive before its document.
    for path in sorted(_files(earlier), key=lambda path: (path.suffix == ".json", str(path))):
        target = folder / path.relative_to(earlier)
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            path.rename(target)
        elif target.read_bytes() == path.read_bytes():
            path.unlink()
    for path in sorted((p for p in [earlier, *earlier.rglob("*")] if p.is_dir()), reverse=True):
        if not any(path.iterdir()):
            path.rmdir()


def open_folder(data, schemas, running=lambda: False):
    """The folder for meetings. If moving is not possible now, the next start tries again."""
    earlier, folder = data / EARLIER, data / NAME
    if _files(earlier) and not earlier.is_symlink() and not running() and not _unknown(earlier, schemas):
        try:
            if folder.exists():
                _merge(earlier, folder)
            else:
                os.rename(earlier, folder)  # One step on the same drive: everything or nothing.
        except OSError:
            print("[protocols] earlier folder is in use; it will be moved at a later start")
    return earlier if _files(earlier) and not _files(folder) else folder
