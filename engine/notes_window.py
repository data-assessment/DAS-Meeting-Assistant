"""Show and resize the notes WebView through its owning WinForms control."""
import ctypes
from ctypes import wintypes


def set_on_top(window, on_top: bool) -> None:
    """Change stacking on the owning thread without showing or activating the window."""
    from System import Action
    from webview.platforms.winforms import BrowserView

    form = BrowserView.instances[window.uid]
    form.Invoke(Action(lambda: setattr(form, 'TopMost', on_top)))


def present(window, activate: bool) -> None:
    from System import Action
    from System.Windows.Forms import FormWindowState
    from webview.platforms.winforms import BrowserView

    form = BrowserView.instances[window.uid]

    def show():
        user32 = ctypes.windll.user32
        get_style, set_style = user32.GetWindowLongW, user32.SetWindowLongW
        get_style.argtypes, get_style.restype = [wintypes.HWND, ctypes.c_int], ctypes.c_long
        set_style.argtypes, set_style.restype = [wintypes.HWND, ctypes.c_int, ctypes.c_long], ctypes.c_long
        hwnd = int(form.Handle.ToInt64())
        style = get_style(hwnd, -20)
        # ShowWindow alone leaves WinForms.Visible and its child WebView false.
        # Use managed Show, temporarily preventing activation for automatic opens.
        window.focus = activate
        set_style(hwnd, -20, (style & ~0x08000000) if activate else (style | 0x08000000))
        try:
            form.Show()
            if activate:
                form.WindowState = FormWindowState.Normal
                form.Activate()
        finally:
            window.focus = True
            set_style(hwnd, -20, style & ~0x08000000)

    form.Invoke(Action(show))


def resize(window, width: int, height: int, *, visible_frame: bool = False) -> None:
    from System import Action
    from System.Drawing import Size, Point
    from System.Windows.Forms import Screen
    from webview.platforms.winforms import BrowserView

    form = BrowserView.instances[window.uid]

    def fit():
        # pywebview.resize uses SWP_SHOWWINDOW, which can reveal/activate a hidden
        # native frame without showing its managed children. Size has no such side effect.
        scale = form._scale
        area = Screen.FromControl(form).WorkingArea
        target_width, target_height = round(width * scale), round(height * scale)
        if visible_frame:
            # WinForms Size includes the invisible resize margins around the DWM frame.
            hwnd = wintypes.HWND(form.Handle.ToInt64())
            outer, frame = wintypes.RECT(), wintypes.RECT()
            if (ctypes.windll.user32.GetWindowRect(hwnd, ctypes.byref(outer))
                    and ctypes.windll.dwmapi.DwmGetWindowAttribute(
                        hwnd, 9, ctypes.byref(frame), ctypes.sizeof(frame)) == 0
                    and frame.right > frame.left and frame.bottom > frame.top):
                target_width += (outer.right - outer.left) - (frame.right - frame.left)
                target_height += (outer.bottom - outer.top) - (frame.bottom - frame.top)
        form.Size = Size(min(target_width, area.Width), min(target_height, area.Height))
        form.Location = Point(max(area.Left, min(form.Left, area.Right - form.Width)),
                              max(area.Top, min(form.Top, area.Bottom - form.Height)))

    form.Invoke(Action(fit))


def choose_folder(window, directory: str) -> str | None:
    """Run the Windows folder picker on the owning WebView's STA thread."""
    from System import Action
    from webview import FileDialog
    from webview.platforms.winforms import BrowserView

    form = BrowserView.instances[window.uid]
    selection = []

    def choose():
        if form.Visible and not form.IsDisposed:
            paths = window.create_file_dialog(FileDialog.FOLDER, directory=directory)
            selection.append(paths[0] if paths else None)

    form.Invoke(Action(choose))
    if not selection:
        raise RuntimeError("Meeting window unavailable")
    return selection[0]


def copy_text(window, text: str) -> None:
    """Clipboard writes must run on the window's STA thread in WebView2."""
    from System import Action
    from System.Windows.Forms import Clipboard, TextDataFormat
    from webview.platforms.winforms import BrowserView
    if window is None: raise RuntimeError("Meeting window unavailable")
    form = BrowserView.instances[window.uid]
    failure = []
    def copy():
        try: Clipboard.SetText(text, TextDataFormat.UnicodeText)
        except Exception: failure.append(True)
    form.Invoke(Action(copy))
    if failure: raise RuntimeError("Clipboard unavailable")
