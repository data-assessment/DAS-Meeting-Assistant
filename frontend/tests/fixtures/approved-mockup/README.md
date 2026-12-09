# Approved tab reference fixtures

The 20 page fixtures and six distinct empty states use rendered content from the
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
- The flag is reduced to 24 × 15 CSS pixels; the clickable dropdown remains larger.
- `Protokoll & Aufgaben`, never `Minuten & Aufgaben` in German.
- Help uses section navigation on the left and article content on the right. `help.html`
  and `help.css` describe that later layout; they are not an unchanged capture of the
  earlier quick-start/FAQ mockup.
- The native title bar supplies branding; the product tab bar has no duplicate logo,
  includes Usage, and contains the compact flag dropdown. These shell requirements
  are verified by the navigation/language/window tests, outside the content pixel diff.

The expanded fixtures come from the agreed interactive comparison (SHA-256
`33066e6f50bddb26dd2a2d86b5a24d180dd6b04447792798b45feebb306e448d`).
Standard and empty are captured wherever the atlas defines them. Protocol also
has a separate Tasks view. Other pages have one standard layout, with live data.

The reference uses Protocol/Protokoll, actual retention wording and a proposed-source
label for Jira. Sample-data labels are omitted. The standalone mockup leaves its
stop icon as an unpainted Lucide placeholder. The recording fixture includes the
white stop square shown in the approved recording screenshot. Empty views specify
an inbox icon rendered at 17 CSS pixels. The offline fixtures inline that glyph so the placeholder does
not render as a blank tile. The English Recorder empty fixture comes from the
atlas language switch. The comparison also checks the five visible tabs and that
the flag is the last navigation control in both languages. Empty retry uses
Protokoll-Modus. The settings fixtures use the same synthetic schema and permissions
as the corresponding run. Managed installations omit organization-controlled fields. Matching synthetic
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

The compact navigation revision keeps these original mockups in the three-way
comparison. Settings, its detail pages, preparation and transcript views have
separate implementation snapshots in `../compact-navigation.json`. Each entry
records the SHA-256 of the RGB pixels, image dimensions and CSS bounds from the
December 9 compact-layout change. The comparison still reports differences from
the original design. The regression check compares revised views with these
snapshots and other views with the original fixtures.

The English content fixtures use the same reviewed layout and the interactive atlas's
English labels. Dates, durations and counts use the selected locale. Meeting text,
names, device labels and task descriptions preserve the source language. The fixtures
retain the later requested Protocol terminology. Additional comparisons cover Usage
without a gateway, Community setup, managed preferences, retention blocked by policy
and the confirmation before erasing source text. The managed profile only exposes
settings supplied by its public schema. Usage numbers appear only in gateway fixtures.
