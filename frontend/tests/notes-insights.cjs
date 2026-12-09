const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  let browser, page;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    page = await browser.newPage({ viewport: { width: 680, height: 900 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const review = { id:'synthetic', title:'Synthetic meeting', started:'2026-12-08T10:00:00', ended:'', status:'Aufnahme',
      error:'', warning:'', busy:false, canSummarize:false, sourceCharacters:24, savedPath:'', savedAt:'', storeError:'',
      revision:0, phase:'live', editable:false, autoRetry:false, people:[], peopleNote:'', draft:null };
    const state = { health:'ok', storagePath:'C:/Test/Notes', enabled:true, active:true, currentId:review.id,
      autoStart:true, error:'', uiView:'meeting', uiRequest:1, options:{managed:false,hasSpeechKey:true,hasChatKey:true,language:'de-DE',uiLanguage:'en'},reviews:[review] };
    let context = { project:'', background:'', agenda:'', vocabulary:'', template:'general', retainEvidence:false };
    let requests = [], failSave = false, saved = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/notes') return route.fulfill({ json:state });
      if (url.pathname.endsWith('/forget-evidence')) { context.retainEvidence=false; return route.fulfill({json:{ok:true}}); }
      if (url.pathname === '/api/notes/insights/synthetic') {
        if (route.request().method() === 'POST') {
          if (failSave) return route.fulfill({status:500,json:{ok:false,error:'Synthetic save failure'}});
          context=route.request().postDataJSON(); saved=true; return route.fulfill({json:{ok:true}});
        }
        requests.push(url.searchParams.get('transcript'));
        return route.fulfill({json:{ok:true,privacyPolicy:{retentionAllowed:true,retentionDays:7},context,editable:true,
          diagnostics:{recognitionLanguage:'de-DE',segmentCount:1,lastSpeechSeconds:12,warning:'',devices:[{source:'mic',device:'Synthetic mic',dbfs:-30,receiving:true},{source:'loopback',device:'Synthetic playback',dbfs:-100,receiving:false}]},
          segments:url.searchParams.get('transcript')==='true'?[{id:'S1',source:'mixed',speaker:'Guest-1',seconds:12,text:'SYNTHETIC TRANSCRIPT ONLY'}]:[],
          evidence:context.retainEvidence?[
            {target:'decisions',segmentId:'S1',quote:'SYNTHETIC QUOTE',seconds:12,source:'mixed'},
            {target:'Synthetic task',taskId:'task-1',segmentId:'S1',quote:'SYNTHETIC TASK SOURCE',seconds:12,source:'mixed'}]:[]}});
      }
      return route.fulfill({json:{ok:true}});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=en`);
    await page.locator('.protocol-context-title').click();
    await page.getByText('Context, diagnostics and sources',{exact:true}).click();
    await page.getByText('Configured recognition language (not detected): de-DE').waitFor();
    assert(requests.every(v=>v==='false'));
    assert.equal(await page.getByText('SYNTHETIC TRANSCRIPT ONLY').count(),0);
    await page.getByRole('checkbox',{name:'Show live transcript',exact:true}).check();
    await page.getByText('SYNTHETIC TRANSCRIPT ONLY',{exact:true}).waitFor();
    await page.getByRole('checkbox',{name:'Show live transcript',exact:true}).uncheck();
    assert.equal(await page.getByText('SYNTHETIC TRANSCRIPT ONLY').count(),0);
    await page.getByLabel('Project / customer',{exact:true}).fill('Synthetic project');
    await page.getByLabel('Summary structure',{exact:true}).selectOption('project');
    await page.getByLabel('Keep supporting quotations locally after the meeting',{exact:true}).check();
    failSave=true;
    await page.getByRole('button',{name:'Save meeting context',exact:true}).click();
    await page.getByText('Synthetic save failure',{exact:true}).waitFor();
    failSave=false;
    await page.getByRole('button',{name:'Save meeting context',exact:true}).click();
    await page.getByText('Saved',{exact:true}).waitFor();
    assert(saved); assert.equal(context.project,'Synthetic project'); assert.equal(context.template,'project');
    await page.getByText('SYNTHETIC QUOTE',{exact:true}).waitFor();
    review.draft={summary:'Synthetic summary',decisions:'Synthetic decision',openQuestions:'',people:[],
      tasks:[{id:'task-1',title:'Synthetic task',owner:'',ownerId:'',recipient:'',due:'',uncertainty:'',questions:[],included:true,suggested:true}]};
    review.revision=1;
    await page.getByRole('tab',{name:/Tasks/}).click();
    await page.getByRole('button',{name:'View source',exact:true}).click();
    await page.getByText('SYNTHETIC TASK SOURCE',{exact:true}).waitFor();
    assert.equal(await page.getByText('SYNTHETIC QUOTE',{exact:true}).count(),0);
    await page.getByRole('button',{name:'Show all sources',exact:true}).click();
    await page.getByText('SYNTHETIC QUOTE',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Delete retained quotations and stop retaining',exact:true}).click();
    await page.waitForFunction(()=>!document.body.textContent.includes('SYNTHETIC QUOTE'));
    assert.equal(context.retainEvidence,false);
    assert.deepEqual(errors,[]);
    await page.screenshot({path:'reports/meeting-insights.png',fullPage:true});
    await page.setViewportSize({width:360,height:720});
    await page.screenshot({path:'reports/meeting-insights-narrow.png',fullPage:true});
    console.log('Meeting insights browser checks passed');
  } catch(error) {
    if(page) await page.screenshot({path:'reports/meeting-insights-failure.png',fullPage:true});
    throw error;
  } finally { const closed=new Promise(resolve=>server.close(resolve)); server.closeAllConnections(); if(browser) await browser.close(); await closed; }
})().catch(error=>{console.error(error);process.exitCode=1;});
