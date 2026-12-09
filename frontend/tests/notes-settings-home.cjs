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
    page.setDefaultTimeout(10000)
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
    let releaseGraph, releaseSettings
    let graphGate = new Promise(resolve => { releaseGraph = resolve })
    let graphFails = false
    const settingsGate = new Promise(resolve => { releaseSettings = resolve })
    let failFirstSettingsRead = true
    let fail = false
    let context = {
      project: '',
      background: '',
      agenda: '',
      vocabulary: '',
      template: 'project',
      outputLanguage: 'de',
      retainTranscript: false,
      retainEvidence: false,
      includeTranscriptInOneNote: false,
    }
    await page.route('**/api/**', async (route) => {
      const req = route.request(),
        p = new URL(req.url()).pathname
      const body = req.postDataJSON()
      requests.push({ p, body })
      if (p === '/api/notes') return route.fulfill({ json: state })
      if (p === '/api/notes/configure')
        return route.fulfill({
          json: fail
            ? { ok: false, error: 'Synthetic save failure' }
            : { ok: true },
        })
      if (p === '/api/notes/insights/next') {
        if (req.method() === 'POST') context = body
        return route.fulfill({ json: { ok: true, editable: true, context } })
      }
      if (p === '/api/settings') {
        await settingsGate
        if (failFirstSettingsRead) {
          failFirstSettingsRead = false
          return route.fulfill({ status: 503, json: { error: 'Synthetic settings read failure' } })
        }
        return route.fulfill({
          json: {
            ok: true,
            values: {
              MAX_RECORDING_MINUTES: '90',
              STT_DICTIONARY: ['Atlas', 'decídalo'],
              JIRA_ENABLED: true,
              JIRA_SERVICE_DESK_KEY: 'ATLAS',
            },
            schema: [],
          },
        })
      }
      if (p === '/api/graph/status') {
        await graphGate
        if (graphFails) return route.fulfill({ status: 503, json: { ok: false } })
        return route.fulfill({ json: { ok: true, connected: true } })
      }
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
      if (p === '/api/retry-transcription/recordings') return route.fulfill({json:{ok:true,recordings:[]}})
      return route.fulfill({ json: { ok: true, devices: [] } })
    })

    state.uiView = 'settings'
    state.options.uiLanguage = 'de'
    await page.goto(
      `http://127.0.0.1:${server.address().port}/?view=notes&lang=de`,
    )
    const settings = page.locator('.reference-settings')
    const firstDuration = settings.locator('input[type=number]')
    await firstDuration.waitFor()
    const firstPaintField = await firstDuration.elementHandle()
    assert.equal(await firstDuration.inputValue(), '')
    assert(await firstDuration.isDisabled())
    assert(await settings.getByRole('button', { name: 'Speichern' }).isDisabled())
    const check = settings.getByRole('button', { name: 'Prüfen' })
    const status = settings.locator('.connection-dense [role=status]')
    const spinner = status.locator('.notes-spinner')
    assert(await check.isDisabled())
    assert(await spinner.isVisible())
    assert.match(await status.textContent(), /Microsoft-Anmeldung wird geprüft/)
    const pendingRow = await status.locator('..').boundingBox()
    assert.doesNotMatch(await settings.innerText(), /please wait|bitte warten/i)
    releaseSettings()
    await settings.getByRole('alert').filter({ hasText: 'Synthetic settings read failure' }).waitFor()
    assert(await firstDuration.isDisabled())
    await settings.getByRole('alert').getByRole('button').click()
    await page.locator('.chip-terms span').first().waitFor()
    assert(await firstDuration.evaluate((field, original) => field === original, firstPaintField))
    assert.equal(await settings.getByRole('alert').count(), 0)
    assert.doesNotMatch(await settings.innerText(), /please wait|bitte warten/i)
    assert.equal(await firstDuration.inputValue(),'90')
    assert(await firstDuration.isEnabled(),'Saved settings should be editable while Graph is checking')
    await firstDuration.fill('135')
    releaseGraph()
    await page.locator('.connection-dense').getByText(/Verbunden/).waitFor()
    assert.equal(await spinner.count(), 0)
    assert.deepEqual(await status.locator('..').boundingBox(), pendingRow)
    graphGate = new Promise(resolve => { releaseGraph = resolve })
    graphFails = true
    await check.click()
    await spinner.waitFor()
    releaseGraph()
    await status.getByText('Verbindung konnte nicht geprüft werden').waitFor()
    assert.equal(await spinner.count(), 0)
    graphFails = false
    await check.click()
    await status.getByText(/Verbunden/).waitFor()
    assert.equal(await firstDuration.inputValue(),'135')
    const nav = page.locator('.recorder-navigation:visible')
    const countSettingsReads = () => requests.filter(r => r.p === '/api/settings' && !r.body).length
    const reads = countSettingsReads()
    const originalField = await firstDuration.elementHandle()
    await nav.getByRole('button',{name:'Einstellungen',exact:true}).click()
    await nav.getByRole('button',{name:'Nutzung',exact:true}).click()
    await nav.getByRole('button',{name:'Einstellungen',exact:true}).click()
    assert(await firstDuration.evaluate((field,original)=>field===original, originalField))
    assert.equal(await firstDuration.inputValue(),'135')
    assert.equal(countSettingsReads(),reads)
    for (const width of [400,469,905]) {
      await page.setViewportSize({width,height:900})
      const fonts=await page.evaluate(()=>{
        const font=s=>{const c=getComputedStyle(document.querySelector(s));return [c.fontFamily,c.fontSize,c.fontWeight]}
        return {menu:font('.recorder-navigation button'),active:font('.recorder-navigation button[aria-current=page]'),button:font('.reference-settings button.action'),select:font('.reference-settings select'),input:font('.reference-settings input[type=number]')}
      })
      assert.deepEqual(fonts.menu,['"Segoe UI", sans-serif','11px','400'])
      assert.equal(fonts.active[2],'600')
      assert.deepEqual(fonts.button,['"Segoe UI", sans-serif','12px','500'])
      assert.equal(fonts.select[1],'12px');assert.equal(fonts.input[1],'12px')
      await page.getByRole('button',{name:'App-Sprache: Deutsch',exact:true}).click()
      assert.equal(await page.getByRole('menuitemradio',{name:'English',exact:true}).evaluate(e=>getComputedStyle(e).fontSize),'13px')
      await page.keyboard.press('Escape')
    }
    await page.getByRole('button',{name:'App-Sprache: Deutsch',exact:true}).click()
    await page.getByRole('menuitemradio',{name:'English',exact:true}).click()
    await page.getByText('Protocol & tasks',{exact:true}).waitFor()
    await page.getByLabel('Maximum duration (minutes)',{exact:true}).waitFor()
    await page.getByRole('button',{name:'App language: English',exact:true}).click()
    await page.getByRole('menuitemradio',{name:'Deutsch',exact:true}).click()
    const duration = page.getByLabel('Maximale Dauer (Minuten)', {
      exact: true,
    })
    assert.equal(await duration.getAttribute('step'),'1')
    await duration.fill('180.5')
    const writesBefore=requests.filter(r=>r.body).length
    await page.getByRole('button',{name:'Speichern',exact:true}).click()
    await page.getByText('Geben Sie eine ganze Zahl ab 0 für die maximale Dauer ein.',{exact:true}).waitFor()
    assert.equal(requests.filter(r=>r.body).length,writesBefore)
    await duration.fill('180')
    await page.getByRole('button', { name: 'Prüfen', exact: true }).click()
    assert.equal(
      await duration.inputValue(),
      '180',
      'Checking Microsoft must preserve edits',
    )
    await page.getByLabel('PC-Wiedergabe erfassen', { exact: true }).uncheck()
    await page
      .getByLabel('Sprache der Notizen', { exact: true })
      .selectOption('en')
    context.retainEvidence = true
    await page.getByRole('button', { name: 'Speichern', exact: true }).click()
    await page
      .getByText('Einstellungen gespeichert.', { exact: true })
      .waitFor()
    assert.equal(
      requests.findLast((x) => x.p === '/api/notes/configure').body
        .captureLoopback,
      'false',
    )
    assert.equal(
      requests.findLast((x) => x.p === '/api/settings' && x.body).body.values
        .MAX_RECORDING_MINUTES,
      '180',
    )
    assert.equal(context.outputLanguage, 'en')
    assert.equal(context.retainEvidence, true)
    assert.equal(context.retainTranscript, false)
    assert.equal(context.includeTranscriptInOneNote, false)
    assert(
      !requests.some((r) =>
        /finish-setup|\/create|\/publish|\/api\/start/.test(r.p),
      ),
    )
    fail = true
    await duration.fill('60')
    await page.getByRole('button', { name: 'Speichern', exact: true }).click()
    await page.getByRole('alert').getByText('Synthetic save failure').waitFor()
    assert.equal(await duration.inputValue(), '60')
    await page.setViewportSize({ width: 400, height: 460 })
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    )
    for (const managed of [true, false]) {
      state.options.managed = managed
      state.active = managed
      state.options.uiLanguage = managed ? 'de' : 'en'
      state.uiView = 'meeting'
      state.reviews = []
      const buttons = managed
        ? ['Einstellungen','Verbindungen','Erweiterte Einstellungen','Aufnahme erneut verarbeiten','Zurück zu Einstellungen']
        : ['Settings','Connections','Advanced settings','Reprocess recording','Back to Settings']
      await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=${state.options.uiLanguage}`)
      await page.locator('.recorder-navigation:visible').getByRole('button',{name:buttons[0],exact:true}).click()
      for (const name of buttons.slice(1,3)) {
        await settings.getByRole('button',{name,exact:true}).click()
        await page.getByRole('heading',{name,exact:true}).waitFor()
        if (name === buttons[2]) {
          if (state.active) {
            assert(await page.locator('.advanced-page button.primary').isDisabled())
          } else {
            await page.getByRole('searchbox').fill(buttons[3])
            await page.locator('.advanced-page').getByRole('button',{name:buttons[3],exact:true}).click()
            await page.locator('.retry-page .empty-state').waitFor()
            await page.locator('.retry-page .empty-state button').click()
          }
        }
        await page.getByRole('button',{name:buttons[4],exact:true}).click()
        assert(await settings.getByRole('button',{name,exact:true}).evaluate(el=>el===document.activeElement))
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'Settings: visible groups, real saves, playback option, preserved privacy, refresh preserves edits, failure visible, no exports, narrow layout passed',
    )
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
