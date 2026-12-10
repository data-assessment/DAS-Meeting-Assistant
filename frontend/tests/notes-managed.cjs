const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 680, height: 800 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const state = { health:'ok', storagePath:'C:/Test/Meeting-Notizen', enabled:true, active:false,
      currentId:null, autoStart:true, error:'', uiView:'history', uiRequest:1,
      options:{managed:true, setupComplete:false, onboardingComplete:false, hasSpeechKey:false, hasChatKey:false, language:'de-DE'}, reviews:[] };
    let language = 'de';
    let accessChecks = 0, duration = '240';
    const prepared = {project:'',agenda:'',background:'',vocabulary:''};
    const appointment = {id:'event',title:'Atlas planning',start:'2026-12-10T09:30:00',end:'2026-12-10T10:00:00',organizer:'Test',people:[]};
    let attempts = 0, settings, releaseLogin, closes = 0, failSave = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/notes/ui-language') {
        language = state.options.uiLanguage = route.request().postDataJSON().language;
        return route.fulfill({ json:{ ok:true } });
      }
      if (url.pathname === '/api/docs') {
        const folder = path.resolve(__dirname, '../../docs/app', language === 'de' ? 'de' : '');
        const docs = JSON.parse(fs.readFileSync(path.join(folder, 'index.json'), 'utf8'));
        for (const doc of docs) doc.content = fs.readFileSync(path.join(folder, doc.id + '.md'), 'utf8');
        return route.fulfill({ json:{ ok:true, docs } });
      }
      if (url.pathname === '/api/settings') {
        if (route.request().method()==='POST') duration = route.request().postDataJSON().values.MAX_RECORDING_MINUTES;
        return route.fulfill({json:{ok:true,values:{MAX_RECORDING_MINUTES:duration}}});
      }
      if (url.pathname === '/api/notes/preparation/calendar') {
        if (route.request().method()==='POST') state.preparedMeeting = route.request().postDataJSON().id ? appointment : null;
        return route.fulfill({json:{ok:true,candidates:[appointment]}});
      }
      if (url.pathname === '/api/notes/preparation/next') {
        if (route.request().method()==='POST') Object.assign(prepared,route.request().postDataJSON());
        return route.fulfill({json:{ok:true,context:prepared,calendarId:state.preparedMeeting?.id,calendarTitle:state.preparedMeeting?.title}});
      }
      if (url.pathname === '/api/notes') return route.fulfill({ json: {...state,preparedMeeting:state.preparedMeeting || (prepared.project ? {title:prepared.project} : null)} });
      if (url.pathname === '/api/notes/devices') return route.fulfill({ json:{ok:true, devices:[{name:'Headset',loopback:false},{name:'Test playback',loopback:true}]} });
      if (url.pathname === '/api/notes/check-access') { accessChecks++; return route.fulfill({json:{ok:true}}); }
      if (url.pathname === '/api/notes/connect') {
        attempts++;
        if (attempts === 1) {
          await new Promise(resolve => { releaseLogin = resolve });
          return route.fulfill({json:{ok:false,error:'Der DAS-Sprachdienst ist noch nicht bereit.'}});
        }
        state.options.setupComplete = true;
        state.uiView = 'settings'; state.uiRequest++;
      }
      if (url.pathname === '/api/notes/finish-setup') {
        if (failSave) return route.fulfill({json:{ok:false,error:'Einstellungen konnten nicht gespeichert werden.'}});
        settings = route.request().postDataJSON();
        state.options.onboardingComplete = true;
        state.options.language = settings.language;
        state.autoStart = settings.autoStart;
        state.uiView = 'meeting'; state.uiRequest++;
      }
      if(url.pathname==='/api/notes/configure'){if(failSave)return route.fulfill({json:{ok:false,error:'Einstellungen konnten nicht gespeichert werden.'}});settings=route.request().postDataJSON();Object.assign(state.options,settings);}
      if(url.pathname==='/api/auto-start/off')state.autoStart=false;
      if (url.pathname === '/api/notes/close') closes++;
      return route.fulfill({json:{ok:true}});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes`);
    await page.getByRole('heading', {name:'Bei Microsoft anmelden', exact:true}).waitFor();
    assert.equal(await page.locator('input[type=password]').count(), 0);
    assert.equal(await page.getByLabel('Textmodell-Endpunkt', {exact:true}).count(), 0);
    assert.equal(await page.getByRole('button', {name:'Fertig', exact:true}).count(), 0);
    assert.equal(await page.getByRole('button', {name:'Meetings', exact:true}).count(), 0);
    assert.equal(await page.locator('summary').count(), 0);
    const tab = name => page.getByRole('navigation').getByRole('button', { name, exact:true });
    await page.setViewportSize({width:360,height:400});
    await page.getByRole('button', {name:'Eigene Azure-Ressourcen verwenden',exact:true}).click();
    await page.locator('.docs-panel').getByRole('heading', {name:'Eigene Azure-Ressourcen verwenden'}).waitFor();
    assert.equal(await tab('Hilfe').getAttribute('aria-current'),'page');
    await tab('Einrichtung').click();
    await page.getByRole('heading',{name:'Bei Microsoft anmelden'}).waitFor();
    await tab('Einstellungen').click();
    await page.getByLabel('Mikrofon',{exact:true}).selectOption('Headset');
    await page.getByLabel('Sprache der Notizen', {exact:true}).selectOption('en');
    await page.getByLabel('Vorlage', {exact:true}).selectOption('customer');
    await tab('Hilfe').click();
    await page.locator('.language-toggle').click();
    await page.getByRole('menuitemradio',{name:'English'}).click();
    assert.equal(await tab('Help').getAttribute('aria-current'),'page');
    await tab('Setup').click();
    await page.getByRole('button',{name:'Use your own Azure resources', exact:true}).click();
    await page.locator('.docs-panel').getByRole('heading',{name:'Use your own Azure resources',exact:true}).waitFor();
    await tab('Settings').click();
    assert.equal(await page.getByLabel('Template',{exact:true}).inputValue(),'customer');
    assert.equal(await page.getByLabel('Notes language',{exact:true}).inputValue(),'en');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    await page.locator('.language-toggle').click();
    await page.getByRole('menuitemradio',{name:'Deutsch'}).click();
    await tab('Einrichtung').click();
    assert.equal(attempts,0);
    fs.mkdirSync(path.resolve(__dirname, '../../reports'), {recursive:true});
    await page.screenshot({path:path.resolve(__dirname, '../../reports/managed-signin.png')});
    await page.getByRole('button', {name:'Anmelden', exact:true}).click();
    await page.getByText('Anmeldung und DAS-Zugang werden geprüft …', {exact:true}).waitFor();
    assert.equal(await page.getByRole('button', {name:'Bitte warten …', exact:true}).isDisabled(), true);
    releaseLogin();
    await page.getByRole('alert').filter({hasText:'noch nicht bereit'}).waitFor();
    assert.equal(state.options.setupComplete, false);
    assert.equal(await page.getByRole('button', {name:'Fertig', exact:true}).count(), 0);
    await page.getByRole('button', {name:'Anmelden', exact:true}).click();
    await page.getByRole('heading', {name:'Bereit für Ihr erstes Meeting', exact:true}).waitFor();
    assert.equal(await tab('Einrichtung').getAttribute('aria-current'), 'page');
    await page.screenshot({path:path.resolve(__dirname, '../../reports/managed-setup.png')});
    await page.setViewportSize({width:360,height:400});
    const finish = page.getByRole('button', {name:'Fertig', exact:true});
    const bounds = await finish.boundingBox();
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 400, 'Finish is visible without scrolling');
    await page.screenshot({path:path.resolve(__dirname, '../../reports/managed-setup-small.png')});
    failSave = true;
    await finish.click();
    await page.getByRole('alert').filter({hasText:'nicht gespeichert'}).waitFor();
    assert.equal(await tab('Einrichtung').getAttribute('aria-current'),'page');
    failSave = false;
    await finish.click();
    const hero = page.locator('.recorder-hero');
    const firstMeeting = hero.getByRole('heading',{name:'Starten Sie Ihr erstes Meeting',exact:true});
    await firstMeeting.waitFor();
    assert(await hero.getByRole('button',{name:'Meeting starten',exact:true}).isEnabled());
    await page.getByRole('button',{name:'Nächstes Meeting vorbereiten',exact:true}).click();
    await page.getByRole('button',{name:'Outlook-Termin wählen →'}).click();
    await page.getByRole('button',{name:'Termin übernehmen'}).click();
    await page.getByRole('button',{name:'Vorbereitung speichern'}).click();
    await page.getByRole('status').filter({hasText:/gespeichert/i}).waitFor();
    await tab('Recorder').click();
    await hero.getByRole('heading',{name:appointment.title}).waitFor();
    assert.equal(await hero.locator('time').getAttribute('datetime'),appointment.start);
    assert.match(await hero.locator('time').innerText(),/09:30/);
    assert.equal(await tab('Recorder').getAttribute('aria-current'), 'page');
    await page.getByRole('button',{name:'Nächstes Meeting vorbereiten',exact:true}).click();
    await page.getByRole('button',{name:'Outlook-Termin wählen →'}).click();
    assert(await page.locator('input[name=preparation-calendar]').first().isChecked());
    await page.locator('input[name=preparation-calendar]').last().check();
    await page.getByRole('button',{name:'Termin übernehmen'}).click();
    const project=page.locator('.preparation-page input[maxlength="200"]');
    assert.equal(await project.inputValue(),'');
    await project.fill('Pilot review');
    await page.getByRole('button',{name:'Vorbereitung speichern'}).click();
    await page.getByRole('status').filter({hasText:/gespeichert/i}).waitFor();
    await tab('Recorder').click();
    await hero.getByRole('heading',{name:'Pilot review'}).waitFor();
    assert.equal(await hero.locator('time').count(),0);
    assert.equal(closes, 0);
    assert.deepEqual(settings, {enabled:true, language:'de-DE', mic:'Headset', loopback:'', autoStart:true, outputLanguage:'en', template:'customer'});
    await page.setViewportSize({width:460,height:640});
    await tab('Einstellungen').click();
    const saveButton=page.getByRole('button',{name:'Speichern',exact:true});
    const minutes=page.getByLabel('Maximale Dauer (Minuten)',{exact:true});
    await minutes.waitFor();
    assert(await saveButton.isDisabled());
    await minutes.fill('37');
    await tab('Meetings').click(); await tab('Einstellungen').click();
    assert.equal(await minutes.inputValue(),'37');
    assert.equal(duration,'240');
    await minutes.fill('240');
    assert(await saveButton.isDisabled());
    await minutes.fill('37');
    const recognition=page.getByLabel('Erkennungssprache',{exact:true});
    await page.getByRole('button',{name:'DAS-Verbindung erneut prüfen'}).click();
    assert.equal(accessChecks,1); assert.equal(attempts,2);
    await page.getByLabel('Teams-Wiedergabe / Headset',{exact:true}).selectOption('Test playback');
    await recognition.selectOption('en-US');
    await page.getByLabel('Mikrofon',{exact:true}).selectOption('Headset');
    await page.getByLabel('Automatisch bei Meeting starten',{exact:true}).uncheck();
    failSave=true;
    await page.getByRole('button',{name:'Speichern',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'nicht gespeichert'}).waitFor();
    assert.equal(closes,0,'Saving settings keeps the application open');
    failSave=false;
    await page.getByRole('button',{name:'Speichern',exact:true}).click();
    await page.getByText('Einstellungen gespeichert.',{exact:true}).waitFor();
    assert.equal(settings.language,'en-US');assert.equal(settings.mic,'Headset');assert.equal(settings.loopback,'Test playback');assert.equal(settings.captureLoopback,'true');assert.equal(state.autoStart,false);
    assert.equal(duration,'37'); assert(await saveButton.isDisabled());
    await minutes.fill('42');
    assert.equal(await page.getByText('Einstellungen gespeichert.',{exact:true}).count(),0);
    await minutes.fill('37'); assert(await saveButton.isDisabled());
    state.active=true;state.uiView='settings';state.uiRequest++;
    await page.getByText('Geräte und Zugänge können nach dem Meeting geändert werden.',{exact:false}).waitFor();
    assert.equal(await recognition.isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'Speichern',exact:true}).isDisabled(),true);
    state.active=false;state.options.managed=false;state.options.onboardingComplete=false;state.uiRequest++;
    await page.getByRole('heading',{name:'Azure einrichten',exact:true}).waitFor();
    assert.equal(await page.locator('input[type=password]').count(),2);
    state.options.hasChatKey = state.options.hasSpeechKey = true;
    await page.getByRole('button',{name:'Azure-Zugang und Aufnahmemodus'}).click();
    await page.getByRole('heading',{name:'Azure einrichten'}).waitFor();
    await page.locator('.community-setup details > summary').click();
    await page.getByLabel('Meeting-Notizen statt Dateiaufzeichnung').uncheck();
    assert.equal(await page.locator('input[type=password]:visible').count(),2);
    assert.deepEqual(errors, []);
    console.log('DAS setup UI passed, including save failure, retry and Done opening Recorder in the same window.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode=1; });
