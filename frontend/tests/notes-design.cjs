const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist(); let browser;
  try {
    browser = await chromium.launch({channel:'msedge',headless:true});
    const page = await browser.newPage({viewport:{width:830,height:900}});
    const errors=[]; page.on('pageerror', e=>errors.push(e.message));
    const state={health:'ok',storagePath:'C:/Synthetic',enabled:true,active:false,currentId:null,autoStart:false,error:'',uiView:'settings',uiRequest:1,
      options:{managed:true,setupComplete:true,onboardingComplete:true,language:'de-DE',uiLanguage:'de'},reviews:[]};
    const schema=[{group:'Microsoft sign-in (Graph)',fields:[]},{group:'Managed service',fields:[]},
      {group:'Meeting and transcription',fields:[{key:'MAX_RECORDING_MINUTES',label:'Max recording minutes (0 = off)',type:'number'},
        {key:'FETCH_ATTENDEES',label:'Fetch Teams attendance report',type:'bool'},
        {key:'STT_LANGUAGE',label:'Language',type:'select',options:['','de','en']},
        {key:'STT_DICTIONARY',label:'Important business terms',type:'list'}]},
      {group:'Summary',fields:[{key:'SUMMARIZE',label:'Generate a summary',type:'bool'}, {key:'COMPANY_CONTEXT',label:'Company context',type:'textarea'}]},
      {group:'Jira',fields:[{key:'JIRA_ENABLED',label:'Offer Jira',type:'bool'},{key:'JIRA_SERVICE_DESK_KEY',label:'Project key',type:'text'}]}];
    let saved, startRelease, startArrived, starts=0;
    const arrived = new Promise(resolve=>{startArrived=resolve});
    await page.route('**/api/**',async route=>{
      const p=new URL(route.request().url()).pathname;
      if(p==='/api/start') { starts++; startArrived(); await new Promise(resolve=>{startRelease=resolve}); return route.fulfill({json:{ok:true}}); }
      if(p==='/api/notes') return route.fulfill({json:state});
      if(p==='/api/settings') {
        if(route.request().method()==='POST') {saved=route.request().postDataJSON();return route.fulfill({json:{ok:true}});}
        return route.fulfill({json:{schema,values:{MAX_RECORDING_MINUTES:'240',FETCH_ATTENDEES:true,STT_LANGUAGE:'de',STT_DICTIONARY:['decídalo'],SUMMARIZE:true,COMPANY_CONTEXT:'Synthetic company context',JIRA_ENABLED:false,JIRA_SERVICE_DESK_KEY:'TEST'},envInfo:{managedBuild:true,version:'test'}}});
      }
      if(p==='/api/graph/status') return route.fulfill({json:{configured:true,connected:true,aiMode:'entra',cloudConnected:true}});
      if(p==='/api/jira/status') return route.fulfill({json:{configured:true,connected:false,mode:'central'}});
      return route.fulfill({json:{ok:true,devices:[]}});
    });
    const base=`http://127.0.0.1:${server.address().port}`;
    fs.mkdirSync(path.resolve(__dirname,'../../reports'),{recursive:true});
    const shot=name=>page.screenshot({path:path.resolve(__dirname,`../../reports/design-${name}.png`)});
    await page.goto(base+'/?view=notes');
    await page.getByRole('heading',{name:'Einstellungen',exact:true}).waitFor();
    await shot('settings');
    await page.getByRole('button',{name:'Verbindungen',exact:true}).click();
    await page.getByRole('button',{name:'Technische Verbindungsdaten →',exact:true}).click();
    await page.getByRole('heading',{name:'Erweiterte Einstellungen'}).waitFor();
    const field=page.getByLabel('Maximale Aufnahmedauer in Minuten (0 = unbegrenzt)',{exact:true});
    await page.locator('.advanced-all > summary').click()
    await page.locator('.advanced-page details').filter({has:field}).last().locator('summary').first().click()
    await field.fill('180');
    const search=page.getByRole('searchbox',{name:'Einstellung suchen'});
    await search.fill('Jira');
    assert.equal(await page.locator('.advanced-all details.surface').count(),1);
    await page.getByLabel('Projektschlüssel',{exact:true}).fill('DEMO');
    await search.fill('nothing-matches');
    await page.getByText('Keine passenden Einstellungen. Versuchen Sie einen anderen Suchbegriff.').waitFor();
    await search.fill('');
    if (!(await field.isVisible())) {
      const storage=page.locator('.advanced-all')
      if (!(await storage.evaluate(el=>el.open))) await storage.locator(':scope > summary').click()
      const group=storage.locator('details').filter({has:field})
      if (!(await group.evaluate(el=>el.open))) await group.locator('summary').click()
    }
    assert.equal(await field.inputValue(),'180','filtering must preserve unsaved settings');
    await page.locator('.advanced-page').scrollIntoViewIfNeeded();
    await shot('embedded');
    for (const width of [830,360]) {
      await page.setViewportSize({width,height:900});
      const check=page.getByLabel('Teams-Anwesenheitsbericht abrufen',{exact:true});
      const box=await check.boundingBox(); assert.ok(box.width>=16 && box.width<=24,'checkbox must remain compact');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no horizontal page overflow');
      assert.equal(await page.locator('.advanced-page').evaluate(el=>el.scrollWidth>el.clientWidth+1),false,'no embedded panel overflow');
    }
    await page.getByRole('button',{name:'Einstellungen speichern',exact:true}).click();
    assert.equal(saved.values.MAX_RECORDING_MINUTES,'180'); assert.equal(saved.values.JIRA_SERVICE_DESK_KEY,'DEMO');
    assert.equal(saved.values.SUMMARIZE,true,'hidden settings remain in the save payload');
    await page.setViewportSize({width:830,height:900});
    await page.goto(base+'/?view=settings&lang=de');
    await page.getByRole('heading',{name:'Erweiterte Einstellungen'}).waitFor();
    await shot('advanced');
    await page.setViewportSize({width:360,height:500});
    await shot('advanced-small');
    const save=await page.getByRole('button',{name:'Einstellungen speichern',exact:true}).boundingBox();
    assert.ok(save.y>=0 && save.y+save.height<=500,'Save stays visible');
    await page.goto(base+'/?view=settings&lang=en');
    await page.getByRole('heading',{name:'Advanced settings'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Save settings',exact:true}).count(),1);
    state.uiView='meeting';state.uiRequest++;
    await page.setViewportSize({width:830,height:900});
    await page.goto(base+'/?view=notes');
    await page.getByRole('heading',{name:'Ihr nächstes Meeting'}).waitFor();
    await shot('ready');
    await page.getByRole('button',{name:'Jetzt starten',exact:true}).click();
    await arrived;
    assert.equal(await page.getByRole('button',{name:'Bitte warten …',exact:true}).isDisabled(),true);
    assert.equal(starts,1);
    startRelease();
    await page.getByRole('button',{name:'Jetzt starten',exact:true}).waitFor();
    state.uiView='history'; state.uiRequest++;
    state.reviews=Array.from({length:100},(_,i)=>({id:`synthetic-${i}`,title:`Project ${i}`,started:'2026-12-08T10:00:00',ended:'2026-12-08T10:30:00',phase:'complete',revision:1,draft:null}));
    await page.goto(base+'/?view=notes');
    await page.waitForFunction(()=>document.querySelectorAll('.history-row').length===100);
    await page.locator('.history-search').evaluate(el=>{
      el.addEventListener('input',()=>{const start=performance.now();requestAnimationFrame(()=>requestAnimationFrame(()=>{window.searchPaintMs=performance.now()-start}));},{once:true});
    });
    await page.locator('.history-search').fill('Project 99');
    await page.waitForFunction(()=>document.querySelectorAll('.history-row').length===1 && window.searchPaintMs!==undefined);
    console.log('100-meeting history search, input to paint:',Math.round(await page.evaluate(()=>window.searchPaintMs)),'ms (local synthetic UI, not cloud latency)');
    await shot('history');
    assert.deepEqual(errors,[]);
    console.log('Design: desktop/narrow layouts, embedded/standalone settings, German/English, visible footer, compact toggles, search and preserved save payload passed.');
  } finally { if(browser) await browser.close(); await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exit(1)});
