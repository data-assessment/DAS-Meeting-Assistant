const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const reports = path.resolve(__dirname, '../../reports');
  fs.mkdirSync(reports, {recursive:true});
  const server = await serveDist();
  let browser, page;
  try {
    browser = await chromium.launch({channel:'msedge', headless:true});
    page = await browser.newPage({viewport:{width:680,height:800}});
    page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const books = ['Projects', 'Vertrieb', 'V3'].map((label, i) => ({id:`b${i}`,label,sectionsUrl:`book-${i}`}));
    const review = {id:'meeting', title:'Projektabstimmung', started:'2026-09-18T10:00:00', ended:'',
      status:'Aufnahme', phase:'live', editable:true, tasksEditable:true, revision:1, busy:false,
      error:'',warning:'',storeError:'',savedPath:'C:/Test/Meeting-Notizen/meeting.md',people:[],peopleNote:'',calendarCandidates:[],calendarSelected:false,
      onenote:{mode:'local',status:'ready'},
      draft:{summary:'Die nächsten Projektschritte wurden abgestimmt.', decisions:'',openQuestions:'',people:[],tasks:[]}};
    const state = {health:'ok',storagePath:'C:/Test/Meeting-Notizen',enabled:true,active:true,currentId:'meeting',autoStart:true,
      error:'',uiView:'meeting',uiRequest:1,options:{hasSpeechKey:true,hasChatKey:true},reviews:[review]};
    const selections = []; let publishes = 0, deliveries = 0, failSave = false, failSections = false, failTargets = false;
    let slowBook = '', releaseSections, remembered = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/notes') return route.fulfill({json:state});
      if (url.pathname.includes('/notes/insights/')) return route.fulfill({json:{ok:true,context:{retainTranscript:false}}});
      if (url.pathname.endsWith('/targets')) {
        if (failTargets) return route.fulfill({json:{ok:false,error:'OneNote ist vorübergehend nicht erreichbar.'}});
        return route.fulfill({json:{ok:true,account:'account',notebooks:books,
          suggestedBook:review.onenote.target?.book || 'book-0',reason:'Passend zur E-Mail-Domäne kunde.example',
          domain:'kunde.example',rememberDomain:remembered,warning:''}});
      }
      if (url.pathname.endsWith('/sections')) {
        const book = route.request().postDataJSON().book;
        if (book === slowBook) await new Promise(resolve => { releaseSections = resolve });
        if (failSections) return route.fulfill({json:{ok:false,error:'Abschnitte nicht erreichbar.'}});
        return route.fulfill({json:{ok:true,sections:[{id:`${book}-meetings`,name:'Besprechungen'},{id:`${book}-archive`,name:'Archiv'}],suggestedSection:`${book}-meetings`}});
      }
      if (url.pathname.endsWith('/select')) {
        const data = route.request().postDataJSON(); selections.push(data);
        if (failSave) return route.fulfill({json:{ok:false,error:'Speicherort konnte nicht gesichert werden.'}});
        remembered = !!data.rememberDomain;
        review.onenote = data.mode === 'local' ? {mode:'local',status:'ready'} : {mode:'onenote',status:'ready',
          target:{account:'account',book:data.book,bookName:books.find(b => b.sectionsUrl === data.book).label,
            sectionId:data.section,sectionName:data.section.endsWith('archive') ? 'Archiv' : 'Besprechungen'}};
        if (data.mode === 'onenote' && review.phase === 'complete') {
          deliveries++; review.onenote.status = 'uncertain'; review.onenote.error = 'Übertragung noch nicht bestätigt.';
          review.editable = review.tasksEditable = false;
        }
      }
      if (url.pathname.endsWith('/publish')) {
        publishes++; review.onenote.status = 'saved'; review.onenote.error = ''; review.editable = false; review.tasksEditable = true;
      }
      if (url.pathname.endsWith('/edit')) {
        const data = route.request().postDataJSON();
        review.draft.tasks = review.draft.tasks.map(t => ({...t,...data.tasks?.[t.id]}));
        review.revision++; review.savedAt = new Date().toISOString();
        review.onenote.taskSync = {status:'pending'};
        return route.fulfill({json:{ok:true,draft:review.draft,revision:review.revision,savedAt:review.savedAt,storeError:''}});
      }
      if (url.pathname.endsWith('/tasks-sync')) review.onenote.taskSync = {status:'saved'};
      return route.fulfill({json:{ok:true}});
    });
    const draft = review.draft;
    state.compact = true;
    review.draft = null;
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes`);
    const quickActions = page.locator('.recorder-quick-actions');
    const interim = quickActions.getByRole('button',{name:'Vorläufiges Protokoll',exact:true});
    await interim.waitFor();
    assert.equal(await quickActions.getByRole('button').count(),2);
    await interim.click();
    await page.getByRole('button',{name:/Zurück zur Aufnahme/}).click();
    await interim.click();
    const menuItem = () => page.getByRole('menuitem',{name:/OneNote|Speicherort/i});
    await page.locator('.export-toggle').click();
    await menuItem().click();
    await page.locator('.onenote-page').getByRole('button',{name:/Nur lokal|Nur auf diesem PC/}).click();
    await page.locator('.export-toggle').waitFor();
    assert.equal(selections.at(-1).mode,'local','an explicit local choice overrides future destination suggestions');
    await page.locator('.export-toggle').click();
    await menuItem().click();
    const destination=page.locator('.onenote-page');
    const book=destination.getByLabel('Notizbuch',{exact:true}), section=destination.getByLabel('Abschnitt',{exact:true});
    async function choose(field, label) {
      await field.fill(label);
      await page.getByRole('option',{name:label,exact:true}).click();
    }
    await choose(section,'Archiv');
    await destination.getByRole('button',{name:'Liste neu laden'}).click();
    await choose(section,'Archiv');
    await destination.getByRole('button',{name:'Fertig',exact:true}).click();
    await page.locator('.export-toggle').waitFor();
    assert.equal(selections.at(-1).section,'book-0-archive');
    assert.equal(publishes,0); assert.equal(deliveries,0);
    await page.locator('.export-toggle').click(); await menuItem().click();
    await destination.getByRole('button',{name:/Nur lokal|Nur auf diesem PC/}).click();
    await page.locator('.export-toggle').waitFor();
    assert.equal(selections.at(-1).mode,'local');
    review.draft = draft; review.revision++;
    review.phase='complete'; review.ended='2026-09-18T10:30:00'; state.active=false;
    const launch=page.getByRole('menuitem',{name:/In OneNote speichern/});
    const done=destination.getByRole('button',{name:'Seite in OneNote erstellen'});
    failTargets=true; await page.locator('.export-toggle').click();await launch.click();
    await destination.getByRole('alert').filter({hasText:'vorübergehend'}).waitFor();
    assert(await done.isDisabled()); failTargets=false;
    await destination.getByRole('button',{name:/Zugriff/}).click();
    slowBook='book-2'; await choose(book,'V3');
    await page.waitForFunction(() => document.querySelector('.onenote-page input[aria-label="Abschnitt"]')?.disabled);
    while (!releaseSections) await new Promise(resolve=>setTimeout(resolve,10));
    assert(await done.isDisabled());
    await choose(book,'Projects'); await choose(section,'Archiv');
    releaseSections(); slowBook='';
    failSections=true; await choose(book,'Vertrieb');
    await destination.getByRole('alert').filter({hasText:'Abschnitte nicht erreichbar'}).waitFor();
    failSections=false; await destination.getByRole('button',{name:'Abschnitte erneut laden'}).click();
    await choose(section,'Archiv');
    await destination.getByRole('checkbox').check();
    failSave=true; await done.click();
    await destination.getByRole('alert').filter({hasText:'nicht gesichert'}).waitFor();
    assert.equal(await section.inputValue(),'Archiv');
    failSave=false; await done.click();
    const card=page.getByRole('region',{name:'Speicherort',exact:true});
    await card.getByRole('button',{name:'Status prüfen',exact:true}).click();
    await card.getByText('✓ In OneNote gespeichert',{exact:true}).waitFor();
    assert.equal(deliveries,1); assert.equal(publishes,1);
    assert.equal(selections.at(-1).rememberDomain,'kunde.example');
    review.people=[{id:'beate',name:'Beate Muster',email:'beate@example.org',source:'calendar'}];
    review.draft.tasks=[{id:'task',title:'Angebot prüfen',owner:'',ownerId:'',recipient:'',due:'',uncertainty:'',questions:[],included:true}];
    state.compact=false; review.revision++; await page.reload(); await page.getByRole('tab',{name:/Aufgaben/}).click();
    const owner=page.getByRole('combobox',{name:'Verantwortlich für Aufgabe 1',exact:true});
    await owner.selectOption('beate');
    await page.waitForTimeout(1000); assert.equal(review.draft.tasks[0].ownerId,'beate');
    for (const [status,name] of [['error','Aufgaben erneut übertragen'],['uncertain','Aufgabenstatus prüfen']]) {
      review.onenote.taskSync={status,error:'Übertragung prüfen'};
      const response = page.waitForResponse(r => r.url().endsWith('/tasks-sync') && r.request().method() === 'POST');
      await card.getByRole('button',{name,exact:true}).click();
      await response;
      assert.equal(review.onenote.taskSync.status,'saved');
      assert.equal(deliveries,1); assert.equal(publishes,1);
    }
    await page.reload(); await page.getByRole('tab',{name:/Aufgaben/}).click();
    assert.equal(await owner.inputValue(),'beate');
    assert.deepEqual(errors,[]);
    console.log('OneNote UI passed: destination flow, task editing after publication, owner selection, optional fields, task inclusion, sync error/retry/status, reload, no second page.');
  } catch (error) {
    if (page) await page.screenshot({path:path.join(reports,'onenote-failure.png')}).catch(() => {});
    throw error;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {console.error(error);process.exitCode=1});
