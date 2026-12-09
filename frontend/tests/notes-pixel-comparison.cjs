const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const serveDist = require('./serve-dist.cjs')
;(async () => {
  const server = await serveDist()
  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    const page = await browser.newPage({
      viewport: { width: 520, height: 640 },
      timezoneId:'Europe/Berlin', colorScheme:'light', deviceScaleFactor:1,
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const review = {
      id: 'synthetic',
      title: 'Project Atlas',
      started: '2026-12-09T10:00:00Z',
      ended: '2026-12-09T10:20:00Z',
      phase: 'complete',
      revision: 1,
      editable: true,
      busy: false,
      storeError: '',
      error: '',
      warning: '',
      people: [],
      peopleNote: '',
      savedPath: 'synthetic.md',
      onenote: { mode: 'local', status: 'ready' },
      draft: {
        summary: 'Synthetic minutes',
        decisions: '',
        openQuestions: '',
        people: [],
        tasks: [],
      },
    }
    const state = {
      compact: true,
      health: 'ok',
      enabled: true,
      active: false,
      currentId: null,
      autoStart: false,
      error: '',
      storagePath: 'C:/Synthetic',
      uiView: 'meeting',
      uiRequest: 1,
      usageEnabled: true,
      options: {
        managed: true,
        setupComplete: true,
        onboardingComplete: true,
        uiLanguage: 'en',
      },
      reviews: [review],
    }
    const requests = []
    await page.route('**/api/**', async (route) => {
      const req = route.request(),
        p = new URL(req.url()).pathname
      const body = req.postDataJSON()
      requests.push({ p, body })
      if (p === '/api/notes') return route.fulfill({ json: state })
      if (p === '/api/settings')
        return route.fulfill({
          json: {
            ok: true,
            values: {
              MAX_RECORDING_MINUTES: '240',
              STT_DICTIONARY: ['Atlas', 'decídalo'],
              JIRA_ENABLED: true,
              JIRA_SERVICE_DESK_KEY: 'ATLAS',
            },
            schema: [],
          },
        })
      if (p === '/api/graph/status')
        return route.fulfill({ json: { ok: true, connected: true } })
      if (p === '/api/notes/insights/next')
        return route.fulfill({
          json: {
            ok: true,
            editable: true,
            context: {
              title: '',
              customer: '',
              project: '',
              agenda: '',
              template: 'project',
              outputLanguage: 'de',
              retainTranscript: false,
              retainEvidence: false,
              includeTranscriptInOneNote: false,
            },
          },
        })
      if (p.endsWith('/rename')) {
        assert.equal(body.expectedTitle, review.title)
        review.title = body.title
        return route.fulfill({
          json: { ok: true, saved: true, title: review.title },
        })
      }
      if (p === '/api/notes/ui-language')
        state.options.uiLanguage = body.language
      if (p === '/api/docs')
        return route.fulfill({
          json: {
            ok: true,
            docs: [
              {
                id: 'start',
                title: 'Getting started',
                summary: 'Record and review',
              },
              {
                id: 'privacy',
                title: 'Privacy',
                summary: 'Storage and retention',
              },
            ],
          },
        })
      if (p.startsWith('/api/docs/'))
        return route.fulfill({
          json: {
            ok: true,
            content: p.endsWith('privacy')
              ? '# Privacy\nMinutes and tasks are saved.\n- Full transcript retention is off by default.'
              : '# Getting started\nInform participants before recording.\n- Start recording\n- Review minutes and tasks\n- Choose an export destination',
          },
        })
      if (p === '/api/usage/summary') {
        const group = {
          requests: 12,
          inputTokens: 12000,
          outputTokens: 3200,
          totalTokens: 15200,
          audioSeconds: 1800,
          sessionSeconds: 3600,
        }
        return route.fulfill({
          json: {
            ok: true,
            period: '2026-12',
            operations: {
              chat: group,
              batch_stt: group,
              realtime_stt: { ...group, sessions: 12 },
            },
          },
        })
      }
      return route.fulfill({ json: { ok: true, devices: [] } })
    })

    state.options.language = 'de-DE,en-US'
    state.options.uiLanguage = 'de'
    state.reviews = [
      {
        ...review,
        id: 'atlas',
        title: 'Projekt Atlas · Wochenabstimmung',
        started: '2026-12-08T09:30:00+01:00',
        ended: '2026-12-08T10:02:00+01:00',
        customer: 'Nordlicht',
        onenote: { mode: 'onenote', status: 'saved' },
        draft: { ...review.draft, tasks: [{}, {}, {}] },
      },
      {
        ...review,
        id: 'portal',
        title: 'Workshop · Kundenportal',
        started: '2026-12-07T14:00:00+01:00',
        ended: '2026-12-07T14:54:00+01:00',
        phase: 'review',
        draft: { ...review.draft, openQuestions: 'Termin offen' },
      },
    ]
    for (const width of [905, 469, 400])
      for (const [id, name, view] of [
        ['12', 'settings', 'settings'],
        ['7', 'meetings', 'history'],
        ['2', 'recorder', 'meeting'],
        ['19', 'usage', 'meeting'],
        ['20', 'help', 'meeting'],
      ]) {
        state.reviews[0].onenote =
          id === '7'
            ? { mode: 'onenote', status: 'saved' }
            : { mode: 'local', status: 'ready' }
        state.uiView = view
        state.uiRequest++
        await page.setViewportSize({ width, height: 1600 })
        await page.goto(
          `http://127.0.0.1:${server.address().port}/?view=notes&lang=de`,
        )
        if (id === '12')
          await page.locator('.chip-terms span').first().waitFor()
        else if (id === '7') await page.locator('.meeting-list').waitFor()
        else await page.locator('.recorder-hero').waitFor()
        if (id === '20') {
          await page.getByRole('button', { name: 'Hilfe', exact: true }).click()
          await page.locator('.docs-panel h1').waitFor()
        }
        if (id === '19') {
          await page
            .getByRole('button', { name: 'Nutzung', exact: true })
            .click()
          await page.locator('.usage-card').first().waitFor()
        }
        fs.writeFileSync(
          `reports/pixel-${name}-${width}-implementation.json`,
          JSON.stringify(
            await page
              .locator('.meeting-notes:visible .notes-content')
              .evaluate((el) =>
                [el, ...el.querySelectorAll('*')].map((e) => {
                  const s = getComputedStyle(e),
                    r = e.getBoundingClientRect()
                  return {
                    tag: e.tagName,
                    cls: e.className,
                    text: e.textContent.slice(0, 90),
                    rect: { x: r.x, y: r.y, w: r.width, h: r.height },
                    css: Object.fromEntries(
                      [
                        'fontFamily',
                        'fontSize',
                        'fontWeight',
                        'lineHeight',
                        'padding',
                        'margin',
                        'border',
                        'gap',
                        'display',
                        'color',
                        'backgroundColor',
                        'boxShadow',
                      ].map((k) => [k, s[k]]),
                    ),
                  }
                }),
              ),
            null,
            2,
          ),
        )
        const actualBox = await page
          .locator('.meeting-notes:visible .notes-content')
          .boundingBox()
        await page.screenshot({
          clip: { ...actualBox, height: Math.floor(actualBox.height) },
          path: `reports/pixel-${name}-${width}-implementation.png`,
        })
        const reference = await browser.newPage({
          viewport: { width, height: 1600 },
        })
        await reference.goto(
          pathToFileURL(
            path.resolve(__dirname, `fixtures/approved-mockup/${name}.html`),
          ).href,
        )
        const origin = (
          await page
            .locator('.meeting-notes:visible .notes-content')
            .boundingBox()
        ).y
        await reference.evaluate(
          ({ origin, width }) => {
            const root = document.querySelector('#das-design-atlas'),
              stage = document.querySelector('#atlas-stage')
            root.replaceChildren(stage)
            root.style.width = width + 'px'
            root.style.margin = '0'
            root.style.padding = '0'
            root.style.background = '#f3f6f8'
            document.body.style.margin = '0'
            document.body.style.paddingTop = origin + 'px'
            document.body.style.background = '#f3f6f8'
            stage.style.width = width + 'px'
            stage.style.background = 'var(--da-bg)'
            const p = stage.querySelector('.page-heading p')
            if (p) p.textContent = p.textContent.replace(' · Beispieldaten', '')
          },
          { origin, width },
        )
        fs.writeFileSync(
          `reports/pixel-${name}-${width}-reference.json`,
          JSON.stringify(
            await reference.locator('#atlas-stage').evaluate((el) =>
              [el, ...el.querySelectorAll('*')].map((e) => {
                const s = getComputedStyle(e),
                  r = e.getBoundingClientRect()
                return {
                  tag: e.tagName,
                  cls: e.className,
                  text: e.textContent.slice(0, 90),
                  rect: { x: r.x, y: r.y, w: r.width, h: r.height },
                  css: Object.fromEntries(
                    [
                      'fontFamily',
                      'fontSize',
                      'fontWeight',
                      'lineHeight',
                      'padding',
                      'margin',
                      'border',
                      'gap',
                      'display',
                      'color',
                      'backgroundColor',
                      'boxShadow',
                    ].map((k) => [k, s[k]]),
                  ),
                }
              }),
            ),
            null,
            2,
          ),
        )
        const refBox = await reference.locator('#atlas-stage').boundingBox()
        fs.writeFileSync(
          `reports/pixel-${name}-${width}-geometry.json`,
          JSON.stringify({ reference: refBox, implementation: actualBox }),
        )
        await reference.screenshot({
          clip: { ...refBox, height: Math.floor(refBox.height) },
          path: `reports/pixel-${name}-${width}-reference.png`,
        })
        await reference.close()
        console.log('Captured', name)
      }
    assert.deepEqual(errors, [], 'No application script errors')
    const python =
      process.env.PYTHON ||
      path.resolve(__dirname, '../../.venv/Scripts/python.exe')
    const result = spawnSync(
      python,
      [path.join(__dirname, 'compare-pixels.py')],
      { encoding: 'utf8' },
    )
    console.log(result.stdout)
    if (result.stderr) console.error(result.stderr)
    assert.equal(result.status, 0, 'Pixel comparison failed')
  } catch (e) {
    console.error(e)
    process.exitCode = 1
  } finally {
    server.closeAllConnections()
    if (browser) await browser.close()
    await new Promise((r) => server.close(r))
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
