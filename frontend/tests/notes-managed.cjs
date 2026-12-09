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
    let attempts = 0, settings, releaseLogin, closes = 0, failSave = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/notes') return route.fulfill({ json: state });
      if (url.pathname === '/api/notes/devices') return route.fulfill({ json:{ok:true, devices:[{name:'Headset',loopback:false}]} });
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
        closes++;
      }
      if(url.pathname==='/api/notes/configure'){if(failSave)return route.fulfill({json:{ok:false,error:'Einstellungen konnten nicht gespeichert werden.'}});settings=route.request().postDataJSON();}
      if(url.pathname==='/api/auto-start/off')state.autoStart=false;
      if (url.pathname === '/api/notes/close') closes++;
      return route.fulfill({json:{ok:true}});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes`);
    await page.getByRole('heading', {name:'Willkommen bei DAS Meeting Assistant', exact:true}).waitFor();
    assert.equal(await page.locator('input[type=password]').count(), 0);
    assert.equal(await page.getByLabel('Textmodell-Endpunkt', {exact:true}).count(), 0);
    assert.equal(await page.getByRole('button', {name:'Fertig', exact:true}).count(), 0);
    assert.equal(await page.getByRole('button', {name:'Meetings', exact:true}).count(), 0);
    assert.equal(await page.locator('summary').count(), 0);
    fs.mkdirSync(path.resolve(__dirname, '../../reports'), {recursive:true});
    await page.screenshot({path:path.resolve(__dirname, '../../reports/managed-signin.png')});
    await page.getByRole('button', {name:'Mit Microsoft anmelden', exact:true}).click();
    await page.getByText('Anmeldung und DAS-Zugang werden geprüft …', {exact:true}).waitFor();
    assert.equal(await page.getByRole('button', {name:'Bitte warten …', exact:true}).isDisabled(), true);
    releaseLogin();
    await page.getByRole('alert').filter({hasText:'noch nicht bereit'}).waitFor();
    assert.equal(state.options.setupComplete, false);
    assert.equal(await page.getByRole('button', {name:'Fertig', exact:true}).count(), 0);
    await page.getByRole('button', {name:'Mit Microsoft anmelden', exact:true}).click();
    await page.getByRole('heading', {name:'Anmeldung erfolgreich', exact:true}).waitFor();
    assert.equal(await page.locator('details').getAttribute('open'), null);
    await page.screenshot({path:path.resolve(__dirname, '../../reports/managed-setup.png')});
    await page.setViewportSize({width:360,height:400});
    const finish = page.getByRole('button', {name:'Fertig', exact:true});
    const bounds = await finish.boundingBox();
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 400, 'Finish stays in the visible footer');
    await page.screenshot({path:path.resolve(__dirname, '../../reports/managed-setup-small.png')});
    await finish.click();
    await page.getByRole('heading', {name:'Einstellungen', exact:true}).waitFor();
    assert.equal(closes, 1);
    assert.deepEqual(settings, {enabled:true, language:'de-DE', mic:'', loopback:'', autoStart:true});
    await page.setViewportSize({width:680,height:800});
    const recognition=page.getByLabel('Erkennungssprache',{exact:true});
    await recognition.selectOption('en-US');
    await page.getByLabel('Mikrofon',{exact:true}).selectOption('Headset');
    await page.getByLabel('Automatisch bei Meeting starten',{exact:true}).uncheck();
    failSave=true;
    await page.getByRole('button',{name:'Speichern',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'nicht gespeichert'}).waitFor();
    assert.equal(closes,1,'Saving settings never closes the application');
    failSave=false;
    await page.getByRole('button',{name:'Speichern',exact:true}).click();
    await page.getByText('Einstellungen gespeichert.',{exact:true}).waitFor();
    assert.equal(settings.language,'en-US');assert.equal(settings.mic,'Headset');assert.equal(settings.captureLoopback,'true');assert.equal(state.autoStart,false);
    state.active=true;state.uiRequest++;
    await page.getByText('Geräte und Zugänge können nach dem Meeting geändert werden.',{exact:false}).waitFor();
    assert.equal(await recognition.isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'Speichern',exact:true}).isDisabled(),true);
    state.active=false;state.options.managed=false;state.options.onboardingComplete=false;state.uiRequest++;
    await page.getByRole('heading',{name:'Azure-Verbindungen',exact:true}).waitFor();
    assert.equal(await page.locator('input[type=password]').count(),2);
    assert.deepEqual(errors, []);
    console.log('DAS setup UI: mandatory login, busy/failure/retry, optional settings, visible Finish at 360x400, save failure, close, active meeting and Community isolation passed.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode=1; });
