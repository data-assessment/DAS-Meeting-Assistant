// Workflow settings share the same controls across search and section navigation.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  let browser;
  try {
    browser = await chromium.launch({channel: process.env.NOTES_BROWSER || 'msedge', headless:true});
    const page = await browser.newPage({viewport:{width:366,height:480},deviceScaleFactor:1.25});
    page.setDefaultTimeout(7500);
    const errors = [], writes = [];
    let selectedFolder=null;
    let releaseSettings, releaseDevices;
    const loadingSettings=new Promise(resolve=>{releaseSettings=resolve});
    const loadingDevices=new Promise(resolve=>{releaseDevices=resolve});
    await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async text=>{window.copiedPath=text}
    }}));
    page.on('pageerror', e => errors.push(e.message));
    const groups = {
      'Microsoft sign-in (Graph)':[], 'Managed service':[],
      'Meeting and transcription':['MAX_RECORDING_MINUTES','FETCH_ATTENDEES','USE_TEAMS_TRANSCRIPT','STT_LANGUAGE','STT_DICTIONARY','CLEAN_TRANSCRIPT'],
      Summary:['SUMMARIZE','SUMMARY_LANGUAGE','COMPANY_CONTEXT'],
      OneNote:['ONENOTE_ENABLED','ONENOTE_NOTEBOOK','ONENOTE_SECTION','ONENOTE_SITE_PATHS'],
      'Local storage and recording':['TRANSCRIPT_DIR','AUDIO_DIR','AUDIO_SILENCE_PROMPT_SECONDS'],
    };
    const values = {MAX_RECORDING_MINUTES:'240',AUDIO_SILENCE_PROMPT_SECONDS:'120.0',
      STT_DICTIONARY:[],SUMMARIZE:true,CLEAN_TRANSCRIPT:true,
      FETCH_ATTENDEES:false,USE_TEAMS_TRANSCRIPT:false,ONENOTE_ENABLED:false,ONENOTE_SITE_PATHS:['https://example.sharepoint.com'],
      ONENOTE_NOTEBOOK:'Product team',ONENOTE_SECTION:'Review',AUDIO_DIR:'C:/Test/Audio',TRANSCRIPT_DIR:'C:/Test/Transcripts'};
    const schema = Object.entries(groups).map(([group,keys])=>({group, fields:keys.map(key=>({
      key, label:key, options:['','de','en'], type:typeof values[key]==='boolean'?'bool':Array.isArray(values[key])?'list':
        key.endsWith('LANGUAGE')?'select':key.endsWith('SECONDS')||key.endsWith('MINUTES')?'number':'text',
      ...(key==='ONENOTE_NOTEBOOK' && {visibleWhenEquals:{key:'ONENOTE_ENABLED',value:'true'}}),
    }))}));
    const state = {health:'ok',storagePath:'C:/Test',enabled:true,autoStart:false,active:false,currentId:null,uiView:'settings',
      uiRequest:1,reviews:[],error:'',options:{uiLanguage:'en',language:'auto',managed:true,onboardingComplete:true,setupComplete:true}};
    await page.route('**/api/**', async route => {
      const req=route.request(), path=new URL(req.url()).pathname;
      let body={};
      if (req.method()==='POST') {
        writes.push([path, req.postDataJSON()]);
        if (path==='/api/settings') Object.assign(values,req.postDataJSON().values);
      }
      if(path==='/api/notes/audio-test/start') body={started:true};
      if(path==='/api/notes/audio-test/levels') body={levels:{mic:-22,loopback:-36}};
      if(path==='/api/notes') body=state;
      if(path==='/api/notes/account') body={username:'alex@example.org'};
      if(path==='/api/graph/status') body={connected:true,cloudConnected:true,configured:true};
      if(path==='/api/settings') {
        await loadingSettings;
        body={schema,values,envInfo:{managedBuild:true,version:'0.40.17',userEnvPath:'C:/Test/.env'}};
      }
      if(path==='/api/notes/devices') {await loadingDevices;body={devices:[]}}
      if(path==='/api/notes/choose-folder') body={path:selectedFolder};
      if(path==='/api/notes/protocol-folder') state.storagePath=req.postDataJSON().path;
      if(path==='/api/retry-transcription/recordings') body={recordings:[]};
      return route.fulfill({json:{ok:true,...body}});
    });
    const item = name=>page.locator('[data-settings-detail="'+name+'"]');
    const go = name=>item(name).click();
    const back = () => page.locator('.detail-back').click();
    const search=page.locator('.advanced-search');
    const scroll=page.locator('.page-scroll');
    const shot=async name=>{
      assert(await scroll.evaluate(el=>el.clientWidth>=el.scrollWidth),name+' must fit the compact view');
    };
    await page.goto('http://127.0.0.1:'+server.address().port+'/?view=notes&lang=en');
    const reload=page.locator('.reload-devices');
    const actionPositions=()=>Promise.all([item('diagnostics').boundingBox(),reload.boundingBox()]);
    await reload.locator('.notes-spinner').waitFor();
    const startPositions=await actionPositions();
    releaseSettings();
    await page.locator('[data-key=MAX_RECORDING_MINUTES] input:enabled').waitFor();
    assert.deepEqual(await actionPositions(),startPositions);
    releaseDevices();
    await reload.locator('svg').waitFor();
    assert.deepEqual(await actionPositions(),startPositions);
    await go('advanced');
    await search.waitFor();
    await shot('menu');
    const header=page.locator('.preferences-head');
    const head=await header.boundingBox();
    assert((await scroll.boundingBox()).y>=head.y+head.height);
    await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);
    assert(await scroll.evaluate(el=>el.scrollTop>0));
    assert.deepEqual(await header.boundingBox(),head);
    assert(await page.locator('.notes-scroll').evaluate(el=>el.scrollHeight<=el.clientHeight));
    await scroll.evaluate(el=>el.scrollTop=0);
    const pages = {advanced:['files'],connections:['account','defaults'],home:['context','diagnostics']};
    for (const [section,details] of Object.entries(pages)) {
      await go(section);
      for(const name of details) {
        await item(name).scrollIntoViewIfNeeded();
        const position=await scroll.evaluate(el=>el.scrollTop);
        await go(name);
        await page.locator('.detail-back').waitFor();
        assert.equal(await page.locator('.detail-back').innerText(),await item(section).innerText(),name);
        assert.equal(await search.count(),1);
        assert.equal(await scroll.evaluate(el=>el.scrollTop),0,name);
        await shot(name);
        if(name==='files'){
          const summary=page.locator('[data-key=SUMMARIZE] input');
          const language=page.locator('[data-key=SUMMARY_LANGUAGE] select');
          await summary.uncheck();
          assert(await language.isDisabled());
          await summary.check();
          assert(await language.isEnabled());
          assert.equal(await page.locator('[data-key=outputLanguage]').count(),0);
        }
        await back();
        assert.equal(await item(section).getAttribute('aria-pressed'),'true');
        assert(Math.abs(await scroll.evaluate(el=>el.scrollTop)-position)<2,name+' scroll position');
      }
    }
    assert.deepEqual(writes,[]);
    const language=page.locator('[data-key=language] select');
    for(const code of ['es-ES','it-IT','auto']) await language.selectOption(code);
    await go('diagnostics');
    await page.getByRole('button',{name:'Start test'}).click();
    await page.getByText('-22 dBFS').waitFor();
    await Promise.all([page.waitForResponse(res=>res.url().endsWith('/audio-test/stop')),back()]);
    assert(writes.some(([url])=>url.endsWith('/audio-test/stop')));
    assert(writes.every(([url])=>url.includes('/audio-test/')));
    writes.length=0;
    await search.fill('notebook');
    await page.locator('[data-field=ONENOTE_NOTEBOOK]').click();
    const input=page.locator('[data-key=ONENOTE_NOTEBOOK] input');
    assert(await input.evaluate(el=>el===document.activeElement));
    await input.fill('Team planning');
    await back();
    assert.equal(await search.inputValue(),'notebook');
    await go('connections');
    await go('defaults');
    assert.equal(await input.inputValue(),'Team planning');
    await page.getByRole('button',{name:'Save',exact:true}).click();
    await page.getByText('Settings saved.', {exact:true}).waitFor();
    assert.deepEqual(writes,[['/api/settings',{values:{ONENOTE_NOTEBOOK:'Team planning'}}]]);
    assert.equal(values.ONENOTE_ENABLED,false);
    writes.length=0;
    const parent='C:\\Users\\Example\\AppData\\Local\\MeetingTranscriber\\Managed\\';
    state.storagePath=parent+'Meeting-Notizen';
    values.TRANSCRIPT_DIR=parent+'transcripts';
    values.AUDIO_DIR=parent+'recordings';
    for (const [lang,width] of [['en',366],['de',320]]) {
      state.options.uiLanguage=lang;
      await page.setViewportSize({width,height:520});
      await page.goto('http://127.0.0.1:'+server.address().port+'/?view=notes&lang='+lang);
      await go('advanced');
      const card=page.locator('[data-key=storage]');
      await card.waitFor();
      await shot('long paths');
      assert.equal(await card.locator('.folder-path').count(),3);
      for (const key of ['PROTOCOL_DIR','TRANSCRIPT_DIR','AUDIO_DIR']) {
        const row=card.locator('[data-key='+key+']');
        const path=await row.locator('input').inputValue();
        const label=await row.locator('label').boundingBox();
        assert((await row.locator('input').boundingBox()).y>=label.y+label.height-1);
        assert(await row.locator('.folder-preview span:last-child').evaluate(el=>el.clientWidth>=el.scrollWidth));
        if (key==='AUDIO_DIR') await row.locator('.folder-actions > button').evaluate(el=>el.scrollIntoView({block:'end'}));
        await row.locator('.folder-actions > button').click();
        const bounds=await row.locator('.folder-options').boundingBox();
        assert(bounds.y>=0 && bounds.y+bounds.height<=page.viewportSize().height, 'folder actions must fit');
        await row.locator('.folder-options button').nth(1).click();
        assert.equal(await page.evaluate(()=>window.copiedPath),path);
      }
    }
    const protocols=page.locator('[data-key=PROTOCOL_DIR]');
    const choose=async row=>{
      await row.locator('.folder-actions > button').click();
      await row.locator('.folder-options button').first().click();
      await row.locator('.folder-actions > button:enabled').waitFor();
    };
    await choose(protocols);
    assert.equal(await protocols.locator('input').inputValue(),state.storagePath);
    selectedFolder='D:\\Team';
    await choose(protocols);
    const move=page.locator('.folder-move input');
    assert(!await move.isChecked());
    await move.check();
    assert(writes.every(([url])=>url.endsWith('choose-folder')));
    await page.getByRole('button',{name:'Speichern',exact:true}).click();
    await move.waitFor({state:'hidden'});
    assert.deepEqual(writes.at(-1),['/api/notes/protocol-folder',{path:selectedFolder,move:true}]);
    selectedFolder='D:\\Audio';
    await choose(page.locator('[data-key=AUDIO_DIR]'));
    await page.getByRole('button',{name:'Speichern',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('.pending-dot'));
    assert.deepEqual(writes.at(-1),['/api/settings',{values:{AUDIO_DIR:selectedFolder}}]);
    assert.deepEqual(errors,[]);
    console.log('Settings sections, audio meters, languages, Back, search and isolated saves passed.');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
