const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.NOTES_BROWSER || 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 680, height: 800 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const state = { health:'ok', storagePath:'C:/Test/Meeting-Notizen', enabled:true, active:false,
      currentId:null, autoStart:true, alwaysOnTop:true, error:'', uiView:'history', uiRequest:1,
      options:{managed:true, setupComplete:false, onboardingComplete:false, hasSpeechKey:false, hasChatKey:false, language:'de-DE'}, reviews:[] };
    let language = 'de';
    let graphConnected = false, cloudConnected = true, logins = 0, releaseAccess;
    let accessChecks = 0, duration = '240';
    let silenceSeconds = '120.0', lastUpdate;
    const schema = [
      {group:'Local storage and recording',fields:[
        {key:'AUDIO_DIR',type:'text',label:'Recordings folder'},
        {key:'AUDIO_SILENCE_PROMPT_SECONDS',type:'number',label:'Silence prompt'},
      ]},
      {group:'Microsoft sign-in (Graph)',fields:[]},
      {group:'OneNote',fields:[{key:'ONENOTE_NOTEBOOK',type:'text',label:'Notebook'}]},
      {group:'Meeting and transcription',fields:[{key:'MAX_RECORDING_MINUTES',type:'number',label:'Duration'}]},
    ];
    let saved;
    const prepared = {project:'',agenda:'',background:'',vocabulary:''};
    let attempts = 0, settings, releaseLogin, closes = 0, failSave = false;
    let holdPin, rejectPin = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/notes/always-on-top') {
        const payload = route.request().postDataJSON();
        assert.deepEqual(payload,{alwaysOnTop:!state.alwaysOnTop});
        await holdPin;
        if (rejectPin) return route.fulfill({status:500,json:{ok:false,error:'Pin failed'}});
        state.alwaysOnTop = payload.alwaysOnTop;
        return route.fulfill({json:{ok:true,alwaysOnTop:state.alwaysOnTop}});
      }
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
        if (route.request().method()==='POST') {
          const values = route.request().postDataJSON().values;
          lastUpdate = values;
          silenceSeconds = values.AUDIO_SILENCE_PROMPT_SECONDS ?? silenceSeconds;
          duration = values.MAX_RECORDING_MINUTES ?? duration;
        }
        return route.fulfill({json:{ok:true,schema,envInfo:{managedBuild:true},values:{
          MAX_RECORDING_MINUTES:duration,AUDIO_SILENCE_PROMPT_SECONDS:silenceSeconds,AUDIO_DIR:'C:/Test'}}});
      }
      if (url.pathname === '/api/notes/plans/new/save') {
        saved=route.request().postDataJSON();
        return route.fulfill({json:{ok:true,id:'local',revision:'saved'}});
      }
      if (url.pathname === '/api/notes/plans/local') {
        return route.fulfill({json:{ok:true,revision:'saved',preparation:saved.preparation,event:{id:'local',local:true,start:'',end:'',organizer:'',people:[],...saved.meeting}}});
      }
      if (url.pathname === '/api/notes/plans/new') {
        return route.fulfill({json:{ok:true,revision:'next',preparation:prepared}});
      }
      if (url.pathname === '/api/notes') return route.fulfill({ json: {...state,plans:saved ? [{id:'local',local:true,start:'',end:'',organizer:'',revision:'saved',project:'Pilot review',...saved.meeting}] : []} });
      if (url.pathname === '/api/notes/devices') return route.fulfill({ json:{ok:true, devices:[{name:'Headset',loopback:false,default:true},{name:'Test playback',loopback:true,default:true}]} });
      if (url.pathname === '/api/notes/account') return route.fulfill({json:{username:'test@example.invalid'}});
      if (url.pathname === '/api/graph/status') return route.fulfill({json:{connected:graphConnected, cloudConnected}});
      if (url.pathname === '/api/sign-in') {
        assert.equal(route.request().method(), 'POST');
        logins++;
        graphConnected = cloudConnected = true;
        return route.fulfill({json:{ok:true}});
      }
      if (url.pathname === '/api/notes/check-access') {
        accessChecks++;
        await new Promise(resolve => { releaseAccess = resolve; });
        return route.fulfill({json:{ok:true}});
      }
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
    const docs = page.locator('.reference-help .docs-nav button');
    const topicCount = await docs.count();
    assert(topicCount > 5);
    assert(await page.locator('.reference-help .section-header .docs-search').isVisible());
    await page.locator('.docs-search').fill('OneNote');
    assert(await docs.count() < topicCount && await docs.count() > 0);
    await page.locator('.docs-search').fill('');
    await tab('Einrichtung').click();
    await page.getByRole('heading',{name:'Bei Microsoft anmelden'}).waitFor();
    await tab('Einstellungen').click();
    const setupTabs = page.locator('.pref-tabs button');
    assert.deepEqual(await setupTabs.allTextContents(),['Allgemein','Verbindungen','System']);
    await setupTabs.last().click();
    await page.locator('[data-settings-detail="files"]').waitFor();
    await setupTabs.first().click();
    await page.getByLabel('Mikrofon',{exact:true}).selectOption('Headset');
    await page.getByLabel('Erkennungssprache', {exact:true}).selectOption('auto');
    await page.getByLabel('Protokollsprache', {exact:true}).selectOption('en');
    await page.getByLabel('Vorlage', {exact:true}).selectOption('customer');
    await tab('Hilfe').click();
    await page.locator('.language-toggle').click();
    await page.getByRole('menuitemradio',{name:'English'}).click();
    assert.equal(await tab('Help').getAttribute('aria-current'),'page');
    await tab('Setup').click();
    await page.getByRole('button',{name:'Use your own Azure resources', exact:true}).click();
    await page.locator('.docs-panel').getByRole('heading',{name:'Use your own Azure resources',exact:true}).waitFor();
    await tab('Settings').click();
    await page.getByLabel('Template',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Template',{exact:true}).inputValue(),'customer');
    assert.equal(await page.getByLabel('Protocol language',{exact:true}).inputValue(),'en');
    const setupLanguage = page.getByLabel('Recognition language', {exact:true});
    assert.equal(await setupLanguage.inputValue(), 'auto');
    assert.equal(await setupLanguage.getAttribute('title'), 'Detects German, English and French.');
    assert.equal(await page.getByText('Detects German, English and French.', {exact:true}).count(), 0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    await page.locator('.language-toggle').click();
    await page.getByRole('menuitemradio',{name:'Deutsch'}).click();
    await page.locator('.settings-heading button.primary').click();
    await page.locator('#setup-title').waitFor();
    assert.equal(settings,undefined,'Setup choices must wait for successful sign-in and Done');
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
    // The shortcut is a compact text button; hovering must not stretch it across the page.
    const shortcut=page.getByRole('button',{name:'Nächstes Meeting vorbereiten',exact:true});
    await shortcut.hover();
    const area=await shortcut.boundingBox(), card=await hero.boundingBox();
    assert(area.width<card.width*.8 && area.x>=0);
    await shortcut.click();
    // It opens the same form as Meetings → New meeting, and leads back to the Recorder.
    const nextPage=page.locator('.prepared-detail');
    const prepCard=nextPage.locator('.follow-preparation');
    const title=prepCard.locator('.plan-local input[maxlength="500"]'), project=prepCard.locator('input[maxlength="200"]');
    await title.waitFor();
    await nextPage.getByRole('heading',{name:'Neues Meeting',exact:true}).waitFor();
    assert.equal(await prepCard.locator('.plan-local input').count(),2);
    await nextPage.getByRole('button',{name:'Zurück zum Recorder'}).click();
    await shortcut.click();
    for (const [width,height] of [[460,640],[340,480],[366,542]]) {
      await page.setViewportSize({width,height});
      assert(await nextPage.locator('.page-scroll,.brief-head').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1)));
      if(process.env.PLANNER_SHOTS)await page.screenshot({path:process.env.PLANNER_SHOTS+'/plan-recorder-'+width+'.png'});
    }
    await title.fill('Verwerfen');
    await nextPage.locator('.detail-back').click();
    await nextPage.locator('.plan-confirm .danger').click();
    await hero.waitFor();
    assert.equal(saved,undefined);
    await shortcut.click();
    await title.fill('Kundentermin');
    await project.fill('Pilot review');
    await page.getByRole('button',{name:'Vorbereitung speichern'}).click();
    await nextPage.locator('.plan-start').waitFor();
    assert.equal(saved.meeting.title,'Kundentermin'); assert.equal(saved.preparation.project,'Pilot review');
    await nextPage.locator('.detail-back').click();
    await page.locator('.planned-row').getByText('Kundentermin').waitFor();
    await tab('Recorder').click();
    await hero.waitFor();
    assert.equal(closes, 0);
    assert.deepEqual(settings, {enabled:true, language:'auto', mic:'Headset', loopback:'', captureLoopback:'true', autoStart:true, outputLanguage:'en', template:'customer'});
    await page.setViewportSize({width:460,height:640});
    await tab('Einstellungen').click();
    const saveButton=page.getByRole('button',{name:'Speichern',exact:true});
    const minutes=page.getByLabel('Maximale Dauer (Minuten)',{exact:true});
    await minutes.waitFor();
    const microsoft = page.locator('.connection-dense');
    const open = name => page.locator('[data-settings-detail="'+name+'"]').click();
    const back = () => page.locator('.detail-back').click();
    const tabs = page.locator('.pref-tabs');
    const selected = () => tabs.locator('button[aria-pressed=true]').getAttribute('data-settings-detail');
    assert.deepEqual(await tabs.locator('button').allTextContents(),['Allgemein','Verbindungen','System']);
    assert.equal(await selected(),'home');
    const reconnect = microsoft.getByRole('button', {name:'Neu anmelden',exact:true});
    const connected = microsoft.getByText('Verbunden', {exact:true});
    const scroll = page.locator('.page-scroll');
    for (const height of [544,480]) {
      await page.setViewportSize({width:366,height});
      assert(await scroll.evaluate(el=>el.clientHeight>=el.scrollHeight && el.clientWidth>=el.scrollWidth),
        'The default Managed settings must fit the compact window');
    }
    await open('diagnostics');
    await page.getByText('Headset',{exact:true}).waitFor();
    assert.equal(await page.locator('.audio-level').count(),2);
    await back();
    await open('connections');
    await page.getByText('test@example.invalid', {exact:true}).waitFor();
    await open('account');
    await microsoft.getByText('Nicht verbunden', {exact:true}).waitFor();
    assert.equal(logins, 0);
    assert(await reconnect.isVisible(), 'A cached email must not hide sign-in after the session expires');
    const checkAccountLayout = async () => {
      const bounds = await microsoft.evaluate(card => {
        const status = card.querySelector('.account-status');
        const actions = [...card.querySelectorAll('.account-actions button')];
        return {overflow:card.scrollWidth > card.clientWidth, badgeHeight:status.offsetHeight,
          actionRows:new Set(actions.map(el=>el.offsetTop)).size,
          overlaps:actions.some(el => el.getBoundingClientRect().right > card.getBoundingClientRect().right)};
      });
      assert.deepEqual(bounds, {overflow:false,badgeHeight:20,actionRows:1,overlaps:false});
    };
    await checkAccountLayout();
    await page.setViewportSize({width:320,height:490});
    await checkAccountLayout();
    await page.setViewportSize({width:368,height:490});
    assert.equal(await page.getByRole('button',{name:'DAS prüfen'}).count(), 0);
    await reconnect.click();
    await connected.waitFor();
    assert.equal(logins, 1);
    await checkAccountLayout();
    await page.setViewportSize({width:460,height:640});
    assert.equal(await reconnect.count(), 0);
    assert(await microsoft.getByRole('button',{name:'Konto wechseln'}).isEnabled());
    assert(await microsoft.getByRole('button',{name:'Abmelden'}).isEnabled());

    // A cached Graph session can outlive the managed cloud session.
    cloudConnected = false;
    await microsoft.getByRole('button', {name:'Microsoft-Verbindung prüfen',exact:true}).click();
    await reconnect.waitFor();
    await page.locator('[data-settings-detail="connections"]').click();
    assert.equal(await selected(),'connections');
    assert.equal(await page.locator('.detail-back').count(),0);
    await open('account');
    await reconnect.click();
    await connected.waitFor();
    await back();
    assert.equal(await selected(),'connections');
    await page.locator('[data-settings-detail="account"] .account-status.connected').waitFor({timeout:5000});
    await open('home');
    assert.equal(logins, 2);
    assert(await saveButton.isDisabled());
    await minutes.fill('37');
    const onTop = page.getByRole('checkbox',{name:'Immer im Vordergrund'});
    const pinReady = page.locator('.window-preference input[aria-busy=false]');
    let releasePin;
    holdPin = new Promise(resolve=>{ releasePin=resolve; });
    const controls = () => page.locator('.reference-settings').evaluate(host =>
      Array.from(host.querySelectorAll('button,input,select,fieldset')).filter(el=>!el.closest('.window-preference'))
        .map(el=>[el.matches(':disabled'),getComputedStyle(el).opacity,el.offsetHeight,el.offsetTop]));
    const beforePin = await controls();
    await onTop.uncheck();
    await page.locator('.window-preference input[aria-busy=true]').waitFor();
    assert.deepEqual(await controls(),beforePin);
    assert.equal(await minutes.inputValue(),'37');
    assert(await saveButton.isEnabled());
    releasePin();
    await pinReady.waitFor();
    assert.equal(state.alwaysOnTop,false);
    assert(!await onTop.isChecked());
    rejectPin = true;
    // The failed request may roll the switch back before check() verifies its state.
    await onTop.click();
    await page.getByText('Pin failed',{exact:true}).waitFor();
    assert(!await onTop.isChecked());
    rejectPin = false;
    await onTop.check();
    await pinReady.waitFor();
    assert.equal(await page.getByText('Pin failed',{exact:true}).count(),0);
    assert.equal(state.alwaysOnTop,true);
    assert.equal(await minutes.inputValue(),'37');
    await tab('Meetings').click(); await tab('Einstellungen').click();
    assert.equal(await minutes.inputValue(),'37');
    assert.equal(duration,'240');
    await minutes.fill('240');
    assert(await saveButton.isDisabled());
    await minutes.fill('37');
    await open('connections');
    assert.equal(await tabs.locator('.pending-dot').count(),1);
    await page.setViewportSize({width:366,height:480});
    assert.equal(await page.locator('.pref-connections .connection-row-link').count(),2);
    await open('defaults');
    const search = page.locator('.advanced-search');
    await page.locator('.advanced-controls input[type=text]').waitFor();
    assert.equal(await search.count(),1);
    assert.equal(await page.locator('.detail-back').innerText(),'Verbindungen');
    await back();
    assert.equal(await selected(),'connections');
    await open('account');
    await page.locator('.advanced-connection').waitFor();
    assert.equal(await search.count(),1);
    await back();
    assert.equal(await selected(),'connections');
    await open('advanced');
    await open('files');
    const timer = page.locator('[data-key=AUDIO_SILENCE_PROMPT_SECONDS] input');
    await timer.waitFor();
    assert.equal(await timer.inputValue(),'120');
    assert(await saveButton.isDisabled());
    await timer.fill('90');
    await open('home');
    assert.equal(await minutes.inputValue(),'37');
    await open('advanced');
    await open('files');
    await timer.waitFor();
    assert.equal(await timer.inputValue(),'90');
    await search.fill('audio_silence');
    await page.locator('[data-field=AUDIO_SILENCE_PROMPT_SECONDS]').click();
    assert.equal(await timer.inputValue(),'90');
    await timer.fill('75');
    await back();
    assert.equal(await search.inputValue(),'audio_silence');
    await search.press('Escape');
    assert.equal(await timer.inputValue(),'75');
    await saveButton.click();
    await page.getByText('Einstellungen gespeichert.',{exact:true}).waitFor();
    assert.equal(await selected(),'advanced');
    assert.deepEqual(lastUpdate,{AUDIO_SILENCE_PROMPT_SECONDS:'75'});
    assert.equal(duration,'240');
    await page.setViewportSize({width:460,height:640});
    await open('home');
    const recognition=page.getByLabel('Erkennungssprache',{exact:true});
    await open('connections');
    await open('account');
    await page.getByRole('button',{name:'DAS prüfen'}).click();
    await page.locator('.account-service .notes-spinner').waitFor();
    assert(await microsoft.getByRole('button',{name:'Microsoft-Verbindung prüfen',exact:true}).isEnabled());
    for (let i=0; !accessChecks && i<100; i++) await page.waitForTimeout(20);
    assert.equal(accessChecks,1); assert.equal(attempts,2);
    releaseAccess();
    await page.locator('.account-service .notes-spinner').waitFor({state:'hidden'});
    await back();
    await open('home');
    assert(await minutes.isEnabled());
    await page.getByLabel('Teams-Wiedergabe / Headset',{exact:true}).selectOption('Test playback');
    assert.equal(await recognition.inputValue(), 'auto');
    const autoHint = 'Erkennt Deutsch, Englisch und Französisch.';
    await recognition.hover();
    assert.equal(await recognition.getAttribute('title'), autoHint);
    assert.equal(await page.getByText(autoHint, {exact:true}).count(), 0);
    const microphone = page.getByLabel('Mikrofon', {exact:true});
    const micOffset = () => microphone.evaluate(el => el.getBoundingClientRect().top - el.closest('fieldset').getBoundingClientRect().top);
    const before = await micOffset();
    await recognition.selectOption('en-US');
    assert.equal(await recognition.getAttribute('title'), null);
    assert.equal(await recognition.locator('option[value="auto"]').getAttribute('title'), autoHint);
    assert.equal(await micOffset(), before);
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
    assert.equal(duration,'37');
    await open('home');
    await minutes.fill('42');
    assert.equal(await page.getByText('Einstellungen gespeichert.',{exact:true}).count(),0);
    await minutes.fill('37'); assert(await saveButton.isDisabled());
    // A field has one shared draft whichever navigation path the user took.
    const findDuration = async () => {
      await open('advanced');
      await search.fill('max_recording_minutes');
      await page.locator('[data-field=MAX_RECORDING_MINUTES]').click();
      assert(await minutes.evaluate(el => el === document.activeElement));
    };
    await findDuration();
    await minutes.fill('55');
    await back();
    await open('home');
    assert.equal(await minutes.inputValue(),'55');
    await minutes.fill('45');
    await saveButton.click();
    await page.getByText('Einstellungen gespeichert.',{exact:true}).waitFor();
    await findDuration();
    assert.equal(await minutes.inputValue(),'45');
    assert(await saveButton.isDisabled());
    await minutes.fill('60');
    await saveButton.click();
    await page.getByText('Einstellungen gespeichert.',{exact:true}).waitFor();
    await back();
    await open('home');
    assert.equal(await minutes.inputValue(),'60');
    assert(await saveButton.isDisabled());
    state.active=true;state.uiView='settings';state.uiRequest++;
    await page.getByText('Geräte und Zugänge können nach dem Meeting geändert werden.',{exact:false}).waitFor();
    assert(await onTop.isChecked());
    assert(await onTop.evaluate(input=>input.closest('.settings-heading').offsetHeight<=34));
    await onTop.uncheck();
    await pinReady.waitFor();
    assert.equal(state.alwaysOnTop,false);
    assert.equal(state.active,true);
    assert.equal(await recognition.isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'Speichern',exact:true}).isDisabled(),true);
    await open('diagnostics');
    await page.locator('.audio-inputs').waitFor();
    await back();
    assert.equal(await selected(),'home');
    assert(!await onTop.isChecked());
    await onTop.check();
    await pinReady.waitFor();
    assert.equal(state.alwaysOnTop,true);
    await open('connections');
    await open('account');
    assert(await microsoft.getByRole('button',{name:'Konto wechseln'}).isDisabled());
    await back();
    await open('advanced');
    await open('files');
    await timer.waitFor();
    assert(await timer.isDisabled());
    assert(await saveButton.isDisabled());
    await open('home');
    await recognition.waitFor();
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
