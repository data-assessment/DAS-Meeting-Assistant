"""Replace private files in one step, also while Windows briefly holds them."""
import os
import time


def replace_file(target, content, temp):
    """Replace a file in one step, with its content flushed to disk before."""
    try:
        with temp.open("wb") as file:
            file.write(content)
            file.flush()
            os.fsync(file.fileno())
        for wait in (0.02, 0.05, 0.1, None):
            try:
                temp.replace(target)
                break
            except PermissionError:
                # Virus scanners and indexers briefly hold new files on Windows.
                if wait is None:
                    raise
                time.sleep(wait)
    finally:
        try:
            temp.unlink(missing_ok=True)
        except OSError:
            pass  # A leftover is replaced by the next save.
