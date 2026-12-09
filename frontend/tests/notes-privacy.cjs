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
    let pendingTransform = null, deferTransform = false, stopped = false; let expired = false; let requests = [], failSave = false, saved = false;
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/stop-processing')) { stopped=true; return route.fulfill({json:{ok:true}}); }
      if (url.pathname.endsWith('/transform')) {
        if (deferTransform) { pendingTransform=route; return; }
        return route.fulfill({json:{ok:true,text:'SYNTHETIC TRANSLATED TRANSCRIPT',correctedText:'SYNTHETIC CORRECTED TRANSCRIPT'}});
      }
      if (url.pathname === '/api/notes') return route.fulfill({ json:state });
      if (url.pathname.endsWith('/forget-evidence')) { context.retainEvidence=false; return route.fulfill({json:{ok:true}}); }
      if (url.pathname === '/api/notes/insights/synthetic') {
        if (route.request().method() === 'POST') {
          if (failSave) return route.fulfill({status:500,json:{ok:false,error:'Synthetic save failure'}});
          context=route.request().postDataJSON(); saved=true; return route.fulfill({json:{ok:true}});
        }
        requests.push(url.searchParams.get('transcript'));
        return route.fulfill({json:{ok:true,context,editable:true,
          diagnostics:{recognitionLanguage:'de-DE',segmentCount:1,lastSpeechSeconds:12,warning:'',devices:[{source:'mic',device:'Synthetic mic',dbfs:-30,receiving:true},{source:'loopback',device:'Synthetic playback',dbfs:-100,receiving:false}]},
          segments:!expired && url.searchParams.get('transcript')==='true'?[{id:'S1',source:'mixed',speaker:'Guest-1',seconds:12,text:'SYNTHETIC TRANSCRIPT ONLY'}]:[],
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
    await page.getByRole('button',{name:'English',exact:true}).click();
    await page.getByText('SYNTHETIC TRANSLATED TRANSCRIPT',{exact:true}).waitFor();
    expired=true;
    await page.getByText('SYNTHETIC TRANSCRIPT ONLY',{exact:true}).waitFor({state:'hidden'});
    assert.equal(await page.getByText('SYNTHETIC TRANSLATED TRANSCRIPT',{exact:true}).count(),0,'Translation must expire with its source');
    assert.equal(await page.getByText('SYNTHETIC CORRECTED TRANSCRIPT',{exact:true}).count(),0);
    expired=false;
    await page.getByText('SYNTHETIC TRANSCRIPT ONLY',{exact:true}).waitFor();
    deferTransform=true;
    await page.getByRole('button',{name:'English',exact:true}).click();
    await page.getByRole('checkbox',{name:'Show live transcript',exact:true}).uncheck();
    assert(pendingTransform);
    const responseDone=page.waitForResponse(r=>r.url().endsWith('/transform'));
    await pendingTransform.fulfill({json:{ok:true,text:'LATE TRANSCRIPT COPY'}});
    await responseDone;
    await page.getByRole('checkbox',{name:'Show live transcript',exact:true}).check();
    await page.getByRole('button',{name:'English',exact:true}).waitFor();
    assert.equal(await page.getByText('LATE TRANSCRIPT COPY',{exact:true}).count(),0);
    await page.getByRole('button',{name:'Stop and erase transcript',exact:true}).click();
    assert(stopped);
    Object.assign(review,{phase:'review',ended:'2026-12-08T10:03:00',error:'Processing stopped; transcript and quotations erased. The existing protocol remains.'});
    state.active=false;
    const warning=page.locator('.protocol-warning');
    await warning.waitFor();
    assert.equal(await warning.evaluate(el=>el.open),false);
    assert((await warning.boundingBox()).height<=24);
    await warning.locator('summary').focus();
    await warning.locator('summary').press('Enter');
    await warning.getByText(review.error,{exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('Privacy browser checks passed: expiry clears translations/corrections, hidden views reject late replies, privacy stop is available');
  } catch(error) {
    if(page) await page.screenshot({path:'reports/meeting-insights-failure.png',fullPage:true});
    throw error;
  } finally { if(browser) await browser.close(); await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
