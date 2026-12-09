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
              template: 'standard',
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
            operations: { chat: group, batch_stt: group, realtime_stt: group },
          },
        })
      }
      return route.fulfill({ json: { ok: true, devices: [] } })
    })

    state.options.uiLanguage = 'de'
    state.uiView = 'history'
    state.reviews = [
      {
        ...review,
        id: 'atlas',
        title: 'Projekt Atlas · Wochenabstimmung',
        started: '2026-12-08T09:30:00+01:00',
        ended: '2026-12-08T10:02:00+01:00',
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
    await page.setViewportSize({ width: 905, height: 530 })
    await page.goto(
      `http://127.0.0.1:${server.address().port}/?view=notes&lang=de`,
    )
    await page.locator('.meeting-list').waitFor()
    await page.screenshot({ path: 'reports/meetings-reference-wide.png' })
    assert.equal(
      await page.locator('.recorder-navigation .das-logo').count(),
      0,
    )
    assert.equal(
      await page
        .getByRole('button', { name: 'Protokoll öffnen', exact: true })
        .count(),
      2,
    )
    for (const width of [400, 877]) {
      await page.setViewportSize({ width, height: 520 })
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      )
    }
    state.usageEnabled = false
    await page.waitForTimeout(1200)
    await page.getByRole('button', { name: 'Nutzung', exact: true }).click()
    await page
      .getByText('Für diese Verbindung sind keine Nutzungsdaten verfügbar.', {
        exact: false,
      })
      .waitFor()
    assert(!requests.some((r) => r.p === '/api/usage/summary'))
    const flag = await page
      .locator('.language-toggle .language-flag:visible')
      .boundingBox()
    assert.deepEqual([flag.width, flag.height], [24, 15])
    assert.deepEqual(errors, [])
    console.log(
      'Reference layout: date tiles, German metadata, two rows, no menu logo, narrow and wide bounds passed',
    )
  } finally {
    if (browser) await browser.close()
    await new Promise((r) => server.close(r))
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
