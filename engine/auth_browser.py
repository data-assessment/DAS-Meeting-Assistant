"""Static completion pages for MSAL's system-browser sign-in."""
from base64 import b64encode
from html import escape

import paths
from engine import notes_i18n


def callback_page(success: bool) -> str:
    language = notes_i18n.app_language()
    with notes_i18n.using(language):
        title = escape(notes_i18n.t("browserAuth.received" if success else "browserAuth.failed"))
        message = escape(notes_i18n.t("browserAuth.return" if success else "browserAuth.retry"))
    logo = b64encode(paths.resource_path("favicon.ico").read_bytes()).decode("ascii")
    mark, color, background = ("✓", "#076c5f", "#e7f5ef") if success else ("!", "#943d28", "#fbeee8")
    return f"""<!doctype html>
<html lang="{language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>{title} · DAS Meeting Assistant</title>
<style>
* {{ box-sizing:border-box }} body {{ margin:0; color:#18354a; background:#f3f6f8; font:16px/1.5 "Segoe UI",system-ui,sans-serif }}
main {{ width:min(440px,calc(100% - 32px)); margin:clamp(24px,15vh,140px) auto; background:white; border:1px solid #d5e1e7; border-radius:14px; box-shadow:0 6px 24px #14394b0c }}
header {{ display:flex; align-items:center; gap:9px; padding:16px 24px; border-bottom:1px solid #e4ecef; font-size:14px; font-weight:600 }}
section {{ padding:24px }} .status {{ display:inline-grid; place-items:center; width:36px; height:36px; border-radius:50%; font-size:20px; font-weight:600; color:{color}; background:{background} }}
h1 {{ margin:12px 0 6px; font-size:24px; line-height:1.2 }} p {{ margin:0; color:#476173 }}
</style></head><body><main><header><img src="data:image/x-icon;base64,{logo}" width="24" height="24" alt="">DAS Meeting Assistant</header>
<section><span class="status" aria-hidden="true">{mark}</span><h1>{title}</h1><p>{message}</p></section></main></body></html>"""
