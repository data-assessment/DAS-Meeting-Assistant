# Approved tab reference fixtures

Recorder, Meetings, Settings and Usage are static rendered content extracted from the
agreed interactive mockup, not generated from the application under test. The original
runtime-generated Settings page is used (the static template is a different design).
The fixtures have no remote scripts, accounts, recordings or API calls.

Source: `DAS-Meeting-Assistant-Mockup.html` (local review artifact).
Source SHA-256: `ecc5fa9fd2268d717bb8c2aac08d269c7b0a158c469364724304db03fde6d911`.

Explicit later user revisions:
- Desktop control typography also applies in the compact native window.
  `desktop-controls.css` removes the reference's mobile-browser enlargement of
  settings inputs/selects and the meeting search field. The original reference
  stylesheet is retained.
- The flag is reduced to 20 × 17 CSS pixels; the clickable dropdown remains larger.
- `Protokoll & Aufgaben`, never `Minuten & Aufgaben` in German.
- Help uses section navigation on the left and article content on the right. `help.html`
  and `help.css` describe that later layout; they are not an unchanged capture of the
  earlier quick-start/FAQ mockup.
- The native title bar supplies branding; the product tab bar has no duplicate logo,
  includes Usage, and contains the compact flag dropdown. These shell requirements
  are verified by the navigation/language/window tests, outside the content pixel diff.

Only the mock-only `Beispieldaten` marker is omitted from Usage. Matching synthetic
meeting, connection and usage data are supplied to the application. Production data,
errors and unavailable-service states remain real and are not replaced with fixtures.

Run from the repository root, after building the frontend:

```powershell
node frontend/tests/notes-pixel-comparison.cjs
```

Playwright/Edge and Python with Pillow must be available. `PYTHON` can override the
repository Windows virtualenv interpreter. The test compares 905-, 469- and 400-CSS-pixel
viewports, checks complete element geometry, and demands **zero different RGB pixels**.
Both screenshots use the same integer scanline crop; only the incomplete fractional
scanline after the content is excluded. No blur, rescaling, tolerance or UI masking.

Results, overlays, difference images and a side-by-side HTML report are written under
`reports/`. Changing production CSS never updates these fixtures. Review any deliberate
reference change separately from the implementation.
