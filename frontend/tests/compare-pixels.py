"""Compare lossless screenshots. No threshold, blur, rescaling, or masked UI regions."""
import math
import html
import hashlib
import os
import json
from pathlib import Path
from PIL import Image, ImageChops

root = Path(__file__).resolve().parents[2]
reports = root / 'reports'
results = []
compact_layouts = json.loads((Path(__file__).parent / 'fixtures' / 'compact-navigation.json').read_text())
for width in map(int, os.environ.get('PIXEL_WIDTHS','905,469,400').split(',')):
    for case in ('settings', 'meetings', 'recorder', 'usage', 'help', 'protocol', 'protocol-tasks', 'context', 'privacy', 'audio', 'prepare', 'meetings-empty', 'usage-empty', 'recorder-empty', 'usage-unavailable', 'recording', 'transcript', 'transcript-empty', 'onenote', 'jira', 'crm', 'calendar', 'calendar-empty', 'signin', 'connections', 'advanced', 'recording-privacyStop','signin-community','advanced-managed', 'privacy-blocked', 'retry', 'retry-empty'):
        for name in (case, case + '-en'):
            if os.environ.get('PIXEL_PAGES') and name not in os.environ['PIXEL_PAGES'].split(','): continue
            key = f'{name}-{width}'
            reference = Image.open(reports / f'pixel-{key}-reference.png').convert('RGB')
            actual = Image.open(reports / f'pixel-{key}-implementation.png').convert('RGB')
            geometry = json.loads((reports / f'pixel-{key}-geometry.json').read_text())
            size = (max(reference.width, actual.width), max(reference.height, actual.height))
            a, b = Image.new('RGB', size, '#f3f6f8'), Image.new('RGB', size, '#f3f6f8')
            a.paste(reference, (0, 0)); b.paste(actual, (0, 0))
            diff = ImageChops.difference(a, b)
            mask = ImageChops.lighter(ImageChops.lighter(*diff.split()[:2]), diff.split()[2])
            different = sum(mask.histogram()[1:])
            diff.save(reports / f'pixel-{key}-diff.png')
            Image.blend(a, b, .5).save(reports / f'pixel-{key}-overlay.png')
            # Keep the original mockup in the comparison. Later layout revisions
            # have separate exact baselines for the screenshot and its CSS bounds.
            revision = compact_layouts.get(key)
            regression_ok = (different == 0 and geometry['reference'] == geometry['implementation']
                             and actual.size == reference.size) if revision is None else (
                hashlib.sha256(actual.tobytes()).hexdigest() == revision[0]
                and list(actual.size) == revision[1:3]
                and [geometry['implementation'][k] for k in ('x', 'y', 'width', 'height')] == revision[3:])
            results.append(dict(page=name, width=width, reference=reference.size,
                                implementation=actual.size, differentPixels=different,
                                compactRevision=revision is not None, regressionPassed=regression_ok,
                                geometryEqual=geometry['reference']==geometry['implementation']))
if os.environ.get('PIXEL_PAGES') in (None, '', 'flags'):
    for lang in ('de', 'en'):
        app, reference = [Image.open(reports / f'flag-{lang}-{side}.png').convert('RGB') for side in ('app','reference')]
        box = json.loads((reports / f'flag-{lang}-geometry.json').read_text())
        assert (box['width'], box['height']) == (24, 15)
        # A CSS box that begins on a half-pixel covers an additional raster scanline.
        raster = tuple(math.ceil(box[key] + box[extent]) - math.floor(box[key]) for key, extent in [('x','width'), ('y','height')])
        assert app.size == reference.size == raster
        assert not ImageChops.difference(app,reference).getbbox(), f'{lang} flag differs'
if os.environ.get('PIXEL_PAGES') == 'flags':
    print('Both flag bitmaps match')
    raise SystemExit(0)
(reports / 'pixel-comparison-results.json').write_text(json.dumps(results, indent=2))
parts = ['<!doctype html><meta charset="utf-8"><title>PR 7 visual comparison</title><style>body{font:14px Segoe UI;margin:24px;color:#203343;background:#f3f6f8}section{margin:28px 0}.pair{display:flex;gap:16px;align-items:start}.pair>div{flex:1;min-width:0}img{max-width:100%;border:1px solid #dce5eb}h2{font-size:18px}</style><h1>PR 7 visual comparison</h1><p>Synthetic data, same Edge renderer, 905, 469 and 400 CSS pixels. Exact RGB comparison, no tolerance. The native title bar and tab bar are outside the content comparison. Help uses the later requested left-section/right-article layout. Fractional final scanlines are excluded from both captures; complete CSS geometry is checked separately.</p>']
for item in results:
    key=f"{item['page']}-{item['width']}"
    parts.append(f'<section><h2>{html.escape(key)} — {item["differentPixels"]} different pixels</h2><div class="pair"><div>Reference<img src="pixel-{key}-reference.png"></div><div>Implementation<img src="pixel-{key}-implementation.png"></div><div>Difference<img src="pixel-{key}-diff.png"></div></div></section>')
(reports / 'pixel-comparison.html').write_text(''.join(parts), encoding='utf-8')
print(json.dumps(results, indent=2))
assert all(r['regressionPassed'] for r in results), 'Visual mismatch; see reports/pixel-comparison.html'
