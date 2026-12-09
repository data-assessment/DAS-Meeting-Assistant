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
    await page.clock.setFixedTime(new Date('2026-12-08T08:32:00Z'))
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
    let currentCase = ""
    const requests = []
    await page.route('**/api/**', async (route) => {
      const req = route.request(),
        p = new URL(req.url()).pathname
      const body = req.postDataJSON()
      requests.push({ p, body })
      if (p === '/api/notes') return route.fulfill({ json: state })
      if(p==='/api/notes/preparation/calendar')return route.fulfill({json:{ok:true,candidates:currentCase==='calendar-empty'?[]:[{id:'a',title:'Projekt Atlas · Wochenabstimmung',start:'2026-12-08T08:30:00Z',end:'2026-12-08T09:00:00Z',organizer:'Lena Müller',people:[{name:'Lena Müller'},{name:'Jonas Weber'},{name:'Mara Schmidt'}]},{id:'b',title:'Offene Sprechstunde',start:'2026-12-08T08:00:00Z',end:'2026-12-08T10:00:00Z',organizer:'Jonas Weber',people:Array.from({length:12},(_,i)=>({name:'Synthetic '+i}))}]}})
      if(p==='/api/jira/context')return route.fulfill({json:{ok:true,projectKey:'ATLAS',title:'Feldzuordnungen für den Testlauf prüfen',description:'',selectedTranscriptId:'notes:atlas',spaces:[{id:'p',key:'ATLAS',name:'Kundenportal'}],organizations:[{id:'o',name:'Nordlicht GmbH'}],defaultOrgId:'o',issueTypes:[{id:'t',name:'Task'}],defaultIssueType:'Task',transcripts:[]}})
      if(p==='/api/jira/topics')return route.fulfill({json:{ok:true,topics:[{title:'Feldzuordnungen für den Testlauf prüfen'},{title:'Rollback-Plan ergänzen'}]}})
      if(p==='/api/jira/drafts')return route.fulfill({json:{ok:true,tickets:[{title:'Feldzuordnungen für den Testlauf prüfen',description:'Die zwei offenen Feldzuordnungen vor dem Testlauf prüfen.\n\nErgebnis: geprüfte Zuordnung und dokumentierte Abweichungen.\nTermin: im Meeting nicht festgelegt.',evidence:'„Ich prüfe noch die zwei offenen Feldzuordnungen.“'},{title:'Rollback-Plan ergänzen',description:'Verantwortliche Person noch klären.'}]}})
      if(p==='/api/crm/context')return route.fulfill({json:{ok:true,crmUrl:'https://synthetic.crm4.dynamics.com',targets:{account:[],contact:[],opportunity:[{id:'o',name:'Nordlicht · Kundenportal 2027'}]},selectedTargetType:'opportunity',selectedTargetId:'o',selectedTranscriptId:'notes:atlas',subject:'Projekt Atlas · Abstimmung zum Testlauf',description:'Der erste Testlauf erfolgt mit einem begrenzten Datensatz. Feldzuordnungen und Rollback-Plan werden vorher geprüft.',sourceText:'Synthetic protocol',sourceHash:'synthetic',sourceKind:'notes',durationMinutes:32,defaultDirection:'outgoing',transcripts:[]}})
      if(p==='/api/notes/atlas/onenote/targets')return route.fulfill({json:{ok:true,account:'synthetic',notebooks:[{id:'b',label:'Nordlicht · Zusammenarbeit',sectionsUrl:'synthetic-book'}],suggestedBook:'synthetic-book',suggestedSection:'s',reason:'',domain:'synthetic.example',warning:''}})
      if(p==='/api/notes/onenote/sections')return route.fulfill({json:{ok:true,sections:[{id:'s',name:'Projekt Atlas'}],suggestedSection:'s'}})

      if(p==='/api/retry-transcription/recordings') return route.fulfill({json:{ok:true,language:'de',summarize:true,recordings:nameForRetry()}})
      function nameForRetry(){return currentCase==='retry-empty'?[]:[{title:'Workshop Kundenportal',id:'Workshop-Kundenportal.wav',startedAt:'2026-12-07T09:00:00Z',durationSeconds:3240}]}
      if (p === '/api/settings')
        return route.fulfill({
          json: {
            ok: true,
            values: {
              AOAI_ENDPOINT:'https://example.openai.azure.com',AOAI_API_VERSION:'2024-10-21',SUMMARY_MODELS:['summary-primary','summary-fallback'],
              MAX_RECORDING_MINUTES: '240',
              STT_DICTIONARY: currentCase === 'context' ? ['decídalo','Data Assessment Solutions','Projekt Atlas','Mandantenmigration'] : ['Atlas', 'decídalo'],
              COMPANY_CONTEXT:'Wir beraten Unternehmen bei Datenmigration und digitalen Prozessen. Projekt Atlas betrifft die Einführung eines Kundenportals.',
              JIRA_ENABLED: true,
              JIRA_SERVICE_DESK_KEY: 'ATLAS',
            },
            envInfo:{managedBuild:currentCase==='advanced-managed'},
            secretsSet:{AOAI_API_KEY:currentCase==='advanced'},
            schema:currentCase.startsWith('advanced') ? [
              {group:'Microsoft sign-in (Graph)',fields:[]},
              {group:'Meeting and transcription', fields:[{key:'MAX_RECORDING_MINUTES',label:'Maximum duration',type:'number'}]},
              {group:'Summary', fields:[{key:'SUMMARY_LANGUAGE',type:'text',label:'Summary language'}]},
              {group:'OneNote', fields:[{key:'ONENOTE_ENABLED',type:'bool',label:'Enable OneNote'}]},
              {group:'Jira', fields:[{key:'JIRA_ENABLED',type:'bool',label:'Enable Jira'}]},
              {group:'Dynamics 365 CRM', fields:[{key:'CRM_ENABLED',type:'bool',label:'Enable Dynamics'}]},
              {group:'Local storage and recording', fields:[{key:'AUDIO_DIR',type:'text',label:'Recordings folder'}]},
              ...(currentCase === 'advanced' ? [{group:'Azure OpenAI — primary connection',fields:[
                {key:'AOAI_ENDPOINT',type:'text',label:'Endpoint'}, {key:'AOAI_API_KEY',type:'secret',label:'API key'}]}] : []),
            ] : [],
          },
        })
      if(p==='/api/jira/status')return route.fulfill({json:{ok:true,connected:false}})
      if(p==='/api/crm/status')return route.fulfill({json:{ok:true,connected:true}})
      if (p === '/api/graph/status')
        return route.fulfill({ json: { ok: true, connected: true } })
      if (p === '/api/notes/insights/next')
        return route.fulfill({
          json: {
            ok: true,
            editable: true,
            privacyPolicy:{retentionAllowed:currentCase!=='privacy-blocked',retentionDays:7},
            context: {
              title: '',
              customer: '',
              project: currentCase==='prepare'?'Projekt Atlas · Nordlicht GmbH':'',
              background:'Das Team bereitet die Einführung des neuen Kundenportals vor.',
              vocabulary:'Atlas, decídalo, Mandant',
              agenda:'1. Stand der Datenmigration\n2. Verantwortlichkeiten für den Testlauf\n3. Entscheidung zum nächsten Meilenstein',
              template: 'project',
              outputLanguage: 'de',
              retainTranscript: false,
              retainEvidence: false,
              includeTranscriptInOneNote: false,
            },
          },
        })
      if (p==='/api/notes/insights/atlas') return route.fulfill({json:{ok:true,context:{retainTranscript:false,retainEvidence:false},privacyPolicy:{retentionAllowed:currentCase!=='privacy-blocked',retentionDays:7},segments:currentCase==='transcript-empty'?[]:[{id:'s1',seconds:728,speaker:'Sprecher A',source:'mic',text:'Die Migration ist vorbereitet. Ich prüfe noch die zwei offenen Feldzuordnungen.'},{id:'s2',seconds:743,speaker:'Sprecher B',source:'loopback',text:'Dann starten wir den Testlauf zuerst mit dem begrenzten Datensatz.'},{id:'s3',seconds:761,speaker:'Sprecher A',source:'mic',text:'Wer ergänzt vorher noch den Rollback-Plan?'}],evidence:[],editable:true,diagnostics:{recognitionLanguage:'Deutsch + English',segmentCount:86,lastSpeechSeconds:1116,warning:'',devices:[{source:'mic',device:'Headset · Windows-Standard',dbfs:-24,receiving:true},{source:'loopback',device:'Kopfhörer · Windows-Standard',dbfs:-31,receiving:true}]}}})
      if (p.endsWith('/rename')) {
        assert.equal(body.expectedTitle, review.title)
        review.title = body.title
        return route.fulfill({
          json: { ok: true, saved: true, title: review.title },
        })
      }
      if (p === '/api/notes/ui-language')
        state.options.uiLanguage = body.language
      if (p === '/api/docs') {
        const lang = new URL(req.url()).searchParams.get('lang')
        const dir = path.resolve(__dirname, '../../docs/app', lang === 'de' ? 'de' : '')
        const docs = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'))
        for (const doc of docs) doc.content = fs.readFileSync(path.join(dir, doc.id + '.md'), 'utf8')
        return route.fulfill({ json: { ok: true, docs } })
      }
      if (p === '/api/usage/summary') {
        const group = {
          requests: 12,
          inputTokens: 12000,
          outputTokens: 3200,
          totalTokens: 15200,
          audioSeconds: 1800,
          sessionSeconds: 3600,
        }
        if(currentCase==='usage-empty') Object.keys(group).forEach(key=>group[key]=0)
        return route.fulfill({
          json: {
            ok: true,
            period: '2026-12',
            operations: {
              chat: group,
              batch_stt: group,
              realtime_stt: { ...group, sessions: currentCase==='usage-empty'?0:12 },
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
        language:'de',
        draft: { ...review.draft, summary:'Der Testlauf startet mit einem begrenzten Datensatz.', decisions:'- Der erste Testlauf nutzt einen begrenzten Datensatz.\n- Die vollständige Migration wird nach Prüfung der Ergebnisse freigegeben.', openQuestions:'Wer übernimmt die abschließende Prüfung des Rollback-Plans?', tasks: ['Feldzuordnungen prüfen','Rollback-Plan ergänzen','Ergebnisse des Testlaufs teilen'].map((title,i)=>({id:String(i),title,owner:i===1?'':i===0?'Lena Müller':'Jonas Weber',ownerId:'',recipient:'',due:'',questions:[],uncertainty:'',included:true})) },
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
    const populatedReviews=structuredClone(state.reviews)
    for (const width of (process.env.PIXEL_WIDTHS || '905,469,400').split(',').map(Number))
      for (const [id, name, view] of [
        ['16','advanced','settings'],['16','advanced-managed','settings'],['15','privacy-blocked','settings'],['17','retry','meeting'],['17','retry-empty','meeting'],
        ['12', 'settings', 'settings'],
        ['7', 'meetings', 'history'],
        ['2', 'recorder', 'meeting'],
        ['19', 'usage', 'meeting'],
        ['20', 'help', 'meeting'],
        ['6', 'protocol', 'meeting'],
        ['6t','protocol-tasks','meeting'],
        ['13','context','settings'],
        ['15','privacy','settings'],
        ['18','audio','settings'],
        ['3','prepare','meeting'],
        ['14','connections','settings'],
        ['8','calendar','meeting'],
        ['8','calendar-empty','meeting'],
        ['1','signin','settings'],['1','signin-community','settings'],['4','recording-privacyStop','meeting'],
        ['9','onenote','meeting'],
        ['10','jira','meeting'],
        ['11','crm','meeting'],
        ['4','recording','meeting'],
        ['5','transcript','meeting'],
        ['5','transcript-empty','meeting'],
        ['7','meetings-empty','history'],
        ['2','recorder-empty','meeting'],
        ['19','usage-unavailable','meeting'],
        ['19','usage-empty','meeting'],
      ]) for (const language of ['de', 'en']) {
        const screenshot = name + (language === 'en' ? '-en' : '')
        if(process.env.PIXEL_PAGES && !process.env.PIXEL_PAGES.split(',').includes(screenshot)) continue
        currentCase = name
        const emptyRecorder = name === 'recorder-empty' || name === 'recorder-empty-en'
        state.options.uiLanguage = id === '17' ? language : 'de'
        state.directEntra = name === 'usage-unavailable'
        state.usageEnabled = name !== 'usage-unavailable'
        state.reviews = structuredClone(populatedReviews)
        state.options.managed=name!=='signin-community'
        state.options.setupComplete=!name.startsWith('signin')
        state.options.onboardingComplete=!name.startsWith('signin')
        state.active = ['audio','recording','recording-privacyStop','transcript','transcript-empty'].includes(name)
        state.currentId = state.active ? 'atlas' : null
        if(['recording','recording-privacyStop','transcript','transcript-empty'].includes(name)){state.reviews[0].ended='';state.reviews[0].phase='live'}
        state.reviews[0].onenote =
          id === '7'
            ? { mode: 'onenote', status: 'saved' }
            : { mode: 'local', status: 'ready' }
        if(name==='meetings-empty' || emptyRecorder)state.reviews=[]
        state.compact = !['6','6t'].includes(id)
        state.uiView = view
        state.uiRequest++
        await page.setViewportSize({ width, height: 1600 })
        await page.goto(
          `http://127.0.0.1:${server.address().port}/?view=${id==='17'?'retry':'notes'}&lang=${state.options.uiLanguage}`,
        )
        if (id==='17') await page.locator(name==='retry-empty'?'.empty-state':'.document-preview').waitFor()
        else if (['12','13','14','15','16','18'].includes(id))
          await page.locator('.chip-terms span').first().waitFor()
        else if (id==='1')await page.locator(name==='signin-community'?'.community-setup':'.signin-page').waitFor()
        else if (id === '7') await page.locator(name==='meetings-empty'?'.empty-state':'.meeting-list').waitFor()
        else if (['6','6t'].includes(id)) await page.locator('.protocol-page').waitFor()
        else await page.locator(emptyRecorder?'.recorder-empty':'.recorder-hero').waitFor()
        if (id === '20') {
          await page.getByRole('button', { name: 'Hilfe', exact: true }).click()
          await page.locator('.docs-panel h1').waitFor()
        }
        if (id === '19') {
          await page
            .getByRole('button', { name: 'Nutzung', exact: true })
            .click()
          await page.locator(name==='usage' ? '.usage-card' : '.empty-state').first().waitFor()
        }

        if(id==='16'){await page.getByRole('button',{name:'Erweiterte Einstellungen',exact:true}).click();await page.locator('.advanced-page .advanced-disclosure').first().waitFor()}
        if(id==='14'){await page.getByRole('button',{name:'Verbindungen',exact:true}).click();await page.locator('.connections-page').waitFor();await page.waitForTimeout(100)}
        if(id==='8'){await page.getByRole('button',{name:'Nächstes Meeting vorbereiten',exact:true}).click();await page.getByRole('button',{name:'Outlook-Termin wählen →',exact:true}).click();await page.locator('.calendar-page').waitFor()}
        if(['9','10','11'].includes(id)){const label=id==='9'?'+ OneNote-Seite':id==='10'?'+ Jira-Ticket':'+ CRM-Eintrag';await page.getByRole('button',{name:label,exact:true}).click();await page.locator('.'+name+'-page').waitFor();if(id==='9')await page.getByRole('button',{name:'Seite in OneNote erstellen',exact:true}).waitFor();if(id==='10'){await page.getByRole('button',{name:'Themen erkennen',exact:true}).click();await page.getByRole('button',{name:'Ticketentwürfe erstellen',exact:true}).click();await page.getByRole('heading',{name:'Ticket 1',exact:true}).waitFor()}await page.waitForTimeout(100)}
        if(id==='5'){await page.getByRole('button',{name:'Transkript',exact:true}).click();await page.locator('.transcript-page').waitFor();await page.locator(name==='transcript-empty'?'.empty-state':'.transcript-lines').waitFor()}
        if(name==='protocol-tasks') await page.getByRole('tab',{name:/Aufgaben/}).click()
        if(name==='context') {await page.getByRole('button',{name:/Unternehmenskontext bearbeiten/}).click();await page.locator('.company-context textarea').first().waitFor();await page.waitForTimeout(100)}
        if(id==='15') {await page.getByRole('button',{name:/Aufbewahrung & Freigaben/}).click();await page.locator('.privacy-page input').first().waitFor();await page.waitForTimeout(100)}
        if(name==='audio') {await page.getByRole('button',{name:/Audio-Diagnose öffnen/}).click();await page.locator('.audio-level').first().waitFor()}
        if(name==='prepare') {await page.getByRole('button',{name:'Nächstes Meeting vorbereiten',exact:true}).click();await page.locator('.preparation-page input').first().waitFor()}
        if (name==='recording-privacyStop') {
          await page.locator('.mini-privacy-stop').click()
          await page.locator('.stop-source-page').waitFor()
        }
        if (language === 'en' && id !== '17') {
          const menu = page.locator('.language-switch:visible')
          await menu.locator('.language-toggle').click()
          await menu.getByRole('menuitemradio', {name:'English'}).click()
          await page.waitForFunction(() => document.documentElement.lang === 'en')
          await page.waitForFunction(() => !document.querySelector('.language-toggle[aria-disabled="true"]'))
        }
        if (name === 'help') await page.locator('.docs-panel').getByRole('heading', {name:language === 'de' ? 'Erste Schritte' : 'Getting started',exact:true}).waitFor()
        if (emptyRecorder) {
          const nav = page.locator('.recorder-navigation:visible')
          const tabs = state.options.uiLanguage === 'en'
            ? ['Recorder', 'Meetings', 'Settings', 'Help', 'Usage']
            : ['Recorder', 'Meetings', 'Einstellungen', 'Hilfe', 'Nutzung']
          assert.deepEqual(await nav.locator(':scope > button').allInnerTexts(), tabs)
          assert(await nav.locator(':scope > .language-switch:last-child .language-toggle').isVisible())
        }
        await page.mouse.move(0,0)
        fs.writeFileSync(
          `reports/pixel-${screenshot}-${width}-implementation.json`,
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
                        'boxShadow','accentColor','filter','opacity','colorScheme','appearance',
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
          path: `reports/pixel-${screenshot}-${width}-implementation.png`,
        })
        const reference = await browser.newPage({
          viewport: { width, height: 1600 },
        })
        await reference.goto(
          pathToFileURL(
            path.resolve(__dirname, `fixtures/approved-mockup/${screenshot}.html`),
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
          `reports/pixel-${screenshot}-${width}-reference.json`,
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
                      'boxShadow','accentColor','filter','opacity','colorScheme','appearance',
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
          `reports/pixel-${screenshot}-${width}-geometry.json`,
          JSON.stringify({ reference: refBox, implementation: actualBox }),
        )
        await reference.screenshot({
          clip: { ...refBox, height: Math.floor(refBox.height) },
          path: `reports/pixel-${screenshot}-${width}-reference.png`,
        })
        await reference.close()
        console.log('Captured', screenshot, width)
      }
    if (!process.env.PIXEL_PAGES || process.env.PIXEL_PAGES==='flags') {
      const flags = await browser.newPage({viewport:page.viewportSize(),deviceScaleFactor:1,colorScheme:'light'})
      await flags.goto(pathToFileURL(path.resolve(__dirname,'fixtures/approved-mockup/flags.html')).href)
      for (const language of ['de','en']) {
        state.options.uiLanguage = language
        await page.setViewportSize({width:400,height:1600})
        await flags.setViewportSize(page.viewportSize())
        await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=${language}`)
        await page.locator('.language-toggle:visible[aria-label*="'+(language==='en'?'English':'Deutsch')+'"]').waitFor()
        const flag = page.locator('.language-toggle:visible img').first()
        await page.mouse.move(0,0)
        await flag.waitFor()
        const box = await flag.boundingBox()
        assert.deepEqual([box.width,box.height],[24,15])
        fs.writeFileSync(`reports/flag-${language}-geometry.json`, JSON.stringify(box))
        await flag.screenshot({path:`reports/flag-${language}-app.png`})
        // Use the same raster origin for rounded-edge antialiasing.
        await flags.locator('img').evaluateAll((els,lang)=>els.forEach(el=>el.style.display=el.id===lang?'block':'none'),language)
        await flags.locator('#'+language).evaluate((image,rect)=>Object.assign(image.style,{position:'absolute',left:rect.x+'px',top:rect.y+'px'}),box)
        await flags.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await flags.locator('#'+language).screenshot({path:`reports/flag-${language}-reference.png`})
      }
      await flags.close()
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
