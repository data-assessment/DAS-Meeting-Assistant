const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.NOTES_BROWSER || 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 680, height: 900 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const state = { health:'ok', storagePath:'C:/Test/Meeting-Notizen', enabled:true, active:true,
      currentId:null, autoStart:true, error:'', uiView:'settings', uiRequest:1,
      options:{managed:false, hasSpeechKey:true, hasChatKey:true, language:'de-DE', uiLanguage:'de'}, reviews:[] };
    const saved = [];
    const stored = { STT_DICTIONARY:['decídalo'], COMPANY_CONTEXT:'Wir beraten.' };
    let failSave = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/notes') return route.fulfill({ json: state });
      if (url.pathname === '/api/notes/devices') return route.fulfill({ json:{ok:true, devices:[]} });
      if (url.pathname === '/api/settings' && route.request().method() === 'GET')
        return route.fulfill({ json:{ schema:[], values: stored } });
      if (url.pathname === '/api/settings') {
        if (failSave) return route.fulfill({ json:{ok:false, error:'Der Unternehmenskontext kann höchstens 4000 Zeichen lang sein.'} });
        const { values } = route.request().postDataJSON();
        saved.push(values);
        // Like the backend: case-insensitive duplicates are dropped.
        stored.STT_DICTIONARY = values.STT_DICTIONARY.filter((term, i, all) => all.findIndex(other => other.toLowerCase() === term.toLowerCase()) === i);
        stored.COMPANY_CONTEXT = values.COMPANY_CONTEXT;
        return route.fulfill({ json:{ok:true, changed:[]} });
      }
      return route.fulfill({ json:{ok:true} });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=de`);
    assert.equal(await page.getByLabel('Erkennungssprache',{exact:true}).isDisabled(),true);
    await page.setViewportSize({width:366,height:480});
    await page.getByRole('button', {name:'Kontext bearbeiten', exact:true}).click();
    await page.getByRole('heading', {name:'Kontext', exact:true}).waitFor();

    // Loaded values, editable even while a meeting runs (devices and access are locked then).
    const terms = page.getByLabel('Begriff ergänzen', {exact:true});
    const chips = page.locator('.pref-tags li span');
    const context = page.getByLabel('Unternehmenshintergrund');
    const save = page.getByRole('button', {name:'Speichern', exact:true});
    await chips.first().waitFor();
    assert.deepEqual(await chips.allTextContents(), ['decídalo']);
    assert.equal(await context.inputValue(), 'Wir beraten.');

    await terms.fill('with,comma');
    await save.click();
    await page.getByRole('alert').filter({hasText:'with,comma'}).waitFor();
    assert.equal(saved.length,0);
    await terms.fill('  Review-Agent \n\nTemporary');
    await terms.press('Enter');
    await page.getByRole('button',{name:'Temporary entfernen'}).click();
    assert.deepEqual(await chips.allTextContents(), ['decídalo','Review-Agent']);
    await page.getByRole('button',{name:'Review-Agent bearbeiten'}).click();
    await page.getByRole('button',{name:'Nach vorne'}).click();
    assert.deepEqual(await chips.allTextContents(), ['Review-Agent', 'decídalo']);
    await page.getByRole('button',{name:'Nach hinten'}).click();
    await terms.fill('Review-Agent v2');
    await page.locator('.advanced-search').click();
    await page.keyboard.type('audio');
    assert.equal(await page.locator('.advanced-search').inputValue(), 'audio');
    await page.keyboard.press('Escape');
    assert.equal(await terms.inputValue(), 'Review-Agent v2');
    await page.getByRole('button',{name:'Ändern',exact:true}).click();
    await terms.fill('Decídalo\nData Assessment Solutions');
    const about = 'Data Assessment Solutions GmbH entwickelt decídalo.\n\nTeams: Plattform, Beratung.';
    await context.fill(about);
    await page.locator('[data-settings-detail="connections"]').click();
    await page.locator('[data-settings-detail="home"]').click();
    await page.locator('[data-settings-detail="context"]').click();
    assert.equal(await context.inputValue(), about);
    assert.equal(await terms.inputValue(),'Decídalo\nData Assessment Solutions');
    assert.equal(await context.getAttribute('maxlength'),'4000');
    await page.getByText('auch mit Zwischenständen', {exact:false}).waitFor();
    await page.getByText('Kein Komma, =, < oder >', {exact:false}).waitFor();
    await save.click();
    await page.getByRole('status').filter({hasText:'Kontext gespeichert'}).waitFor();
    assert.deepEqual(saved, [{
      STT_DICTIONARY: ['decídalo', 'Review-Agent v2', 'Decídalo', 'Data Assessment Solutions'], COMPANY_CONTEXT: about }]);
    // The fields now show what was stored: the duplicate is gone.
    assert.deepEqual(await chips.allTextContents(), ['decídalo','Review-Agent v2','Data Assessment Solutions']);
    assert.equal(await terms.inputValue(), '');
    assert.equal(await page.locator('.notes-scroll').evaluate(e=>e.scrollWidth<=e.clientWidth),true);

    // A rejected save shows the (translated) reason and keeps what the user typed.
    failSave = true;
    await terms.fill('Neuer Begriff');
    await save.click();
    await page.getByRole('alert').filter({hasText:'höchstens 4000 Zeichen'}).waitFor();
    assert.equal(await terms.inputValue(), 'Neuer Begriff');
    assert.equal(await chips.count(),3);
    await page.locator('.pref-context .detail-back').click();
    assert.equal(await page.locator('[data-settings-detail="context"]').evaluate(el=>el===document.activeElement),true);
    assert.deepEqual(errors, []);
    console.log('Company context UI passed: loads saved values, editable during a meeting, hints name limits and interim updates, saves and shows the stored values, keeps input on a rejected save.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exit(1); });
