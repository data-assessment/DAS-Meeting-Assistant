const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.NOTES_BROWSER || 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 680, height: 800 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const state = { health:'auth', autoStartSuppressed:false, storagePath:'C:/Test/Meeting-Notizen', enabled:true, active:false,
      currentId:null, autoStart:false, error:'', uiView:'meeting', uiRequest:1,
      options:{managed:false, hasSpeechKey:false, hasChatKey:false, language:'en-US'}, reviews:[] };
    let starts = 0, failStart = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/notes') return route.fulfill({ json: state });
      if (url.pathname === '/api/start') {
        starts++;
        if (failStart) return route.fulfill({json:{ok:false, error:'Bitte den Audio-Abschluss des vorherigen Meetings abwarten.'}});
        state.active = true; state.currentId = 'm1';
        state.reviews = [{ id:'m1', title:'Recording', started:'2026-01-05T10:00:00', ended:'', people:[], peopleNote:'', draft:null,
          busy:false, canSummarize:false, sourceCharacters:0, savedPath:'', savedAt:'', storeError:'', revision:0, phase:'meeting', editable:false, autoRetry:false }];
      }
      if (url.pathname === '/api/stop') {
        state.active = false;
        Object.assign(state.reviews[0], { ended:'2026-01-05T10:05:00', phase:'complete' });
      }
      return route.fulfill({json:{ok:true}});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes`);

    // Without Azure keys there is nothing to start.
    await page.getByText('Azure-Zugang fehlt', {exact:true}).waitFor();
    assert.equal(await page.getByRole('button', {name:'Jetzt starten', exact:true}).count(), 0);

    // Manual start needs neither Teams sign-in nor automatic start.
    state.options.hasSpeechKey = true; state.options.hasChatKey = true;
    await page.getByText('Automatischer Start ist aus', {exact:true}).waitFor();
    assert.equal(await page.getByRole('button', {name:'Automatischen Start einschalten', exact:true}).count(), 1);
    await page.getByRole('button', {name:'Jetzt starten', exact:true}).click();
    await page.getByText('Meeting läuft', {exact:true}).waitFor();
    assert.equal(starts, 1);
    assert.equal(await page.getByRole('button', {name:'Neues Meeting starten', exact:true}).count(), 0);

    // After Stop the finished meeting stays visible and offers the next start.
    await page.getByRole('button', {name:'Stoppen', exact:true}).click();
    await page.getByRole('button', {name:'Recorder', exact:true}).click();
    const next = page.getByRole('button', {name:'Meeting starten', exact:true});
    await page.locator('.recorder-hero').getByRole('heading',{name:'Ihr nächstes Meeting',exact:true}).waitFor();
    await next.waitFor();
    // A wrapped action row still leaves room for the audio hint in the desktop window.
    state.options.uiLanguage = 'en';
    state.options.captureLoopback = 'true';
    state.autoStart = true;
    state.reviews[0].title = 'Training session · Budget planning for 2027';
    await page.setViewportSize({width:366, height:480});
    const info = page.getByRole('button', {name:'Audio capture', exact:true});
    const tip = page.getByRole('tooltip');
    const size = () => page.locator('.notes-scroll').evaluate(el =>
      [el.scrollHeight, el.clientHeight, el.scrollWidth, el.clientWidth, el.scrollTop]);
    await info.waitFor();
    const before = await size();
    assert.equal(before[0], before[1]);
    const card = page.locator('.compact-meeting-actions');
    const pencil = card.locator('.title-pencil');
    const bounds = await card.boundingBox();
    await page.mouse.move(0,0);
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('.title-pencil')).opacity==='0');
    await card.locator('.meeting-title-display strong').hover();
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('.title-pencil')).opacity==='1');
    assert.equal((await pencil.locator('svg').boundingBox()).width,14);
    assert.deepEqual(await card.boundingBox(),bounds);
    await pencil.click();
    assert.deepEqual(await card.boundingBox(),bounds);
    await page.keyboard.press('Escape');
    await info.hover();
    assert.equal(await tip.innerText(), 'Start captures your microphone and PC playback.');
    assert.deepEqual(await size(), before);
    await page.keyboard.press('Escape');
    await tip.waitFor({state:'hidden'});
    await info.click();
    await tip.waitFor();
    assert.deepEqual(await size(), before);
    await page.mouse.move(0,0);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await tip.waitFor();
    assert.equal(await info.getAttribute('aria-describedby'), await tip.getAttribute('id'));
    state.options.captureLoopback = 'false';
    await page.getByText('Start captures your microphone only.', {exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await tip.waitFor({state:'hidden'});
    state.options.uiLanguage = 'de';
    state.autoStart = false;
    await page.setViewportSize({width:680, height:800});
    await next.waitFor();
    failStart = true;
    await next.click();
    await page.getByRole('alert').filter({hasText:'Audio-Abschluss'}).waitFor();
    assert.equal(starts, 2);

    // A managed profile must finish onboarding before capture can start.
    state.reviews = []; state.currentId = null; state.health = 'ok'; state.autoStart = true;
    state.options = {managed:true, setupComplete:true, onboardingComplete:true, language:'de-DE'};
    await page.reload();
    await page.getByText('Bereit für Teams-Anrufe', {exact:true}).waitFor();
    assert.equal(await page.getByRole('button', {name:'Jetzt starten', exact:true}).count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
