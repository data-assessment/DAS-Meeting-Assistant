const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  const browser = await chromium.launch({channel: process.env.NOTES_BROWSER || 'msedge'});
  try {
    const page = await browser.newPage({viewport:{width:460,height:640}});
    page.setDefaultTimeout(10000);
    const reviews = ['Atlas', 'Workshop'].map((title,i) => ({
      id:'sample-'+i,title,started:'2026-12-08T09:30:00',ended:'2026-12-08T10:02:00',
      editable:true, tasksEditable:true, phase:'complete',revision:1,people:[],completedTaskIds:[],
      draft:{summary:'Check the pilot.',decisions:'Start in January.',openQuestions:'Which team?',people:[],
        tasks:i?[]:[{id:'one',title:'Review the pilot',owner:'',due:'',questions:[],included:true}]},
    }));
    for (let i=0;i<20;i++) reviews.push({...reviews[0],id:'extra-'+i,title:'Atlas review '+i});
    const context = {project:'',agenda:'',background:'',vocabulary:''};
    const requests=[];
    await page.route('**/api/**', route=>{
      const req=route.request(), p=new URL(req.url()).pathname;
      requests.push(p);
      if(p==='/api/notes')return route.fulfill({json:{compact:true,health:'ok',enabled:true,active:false,
        uiView:'history',uiRequest:1,storagePath:'C:/Synthetic',options:{managed:true,setupComplete:true,onboardingComplete:true,uiLanguage:'en'},reviews}});
      if(p.includes('/preparation/'))return route.fulfill({json:{ok:true,context}});
      if(p.endsWith('/preparation')){
        const {values,previous}=req.postDataJSON();
        assert.deepEqual(previous,{agenda:'',vocabulary:''});
        assert.deepEqual(values,{agenda:'Review release',vocabulary:'Q1, pilot team'});
        Object.assign(context,values);return route.fulfill({json:{ok:true,context}});
      }
      if(p.endsWith('/task-status')){assert.deepEqual(req.postDataJSON(),{id:'one',completed:true});reviews[0].completedTaskIds=['one'];}
      if(p.endsWith('/delete')){assert.deepEqual(req.postDataJSON(),{expectedTitle:'Atlas',expectedRevision:1});reviews.shift();}
      return route.fulfill({json:{ok:true}});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=en`);
    const row=page.locator('[data-meeting-id="sample-0"]');
    await row.waitFor();
    await page.setViewportSize({width:366,height:480});
    const header=page.locator('.history-head');
    const pane=page.locator('.page-scroll');
    const stamp=row.locator('.follow-date');
    assert.equal(await stamp.locator('b').textContent(),'08');
    assert.match(await stamp.innerText(),/DEC/i);
    assert.equal(await row.locator('.follow-pill').innerText(),'1 open');
    assert.equal(await page.locator('[data-meeting-id="sample-1"] .follow-clear').innerText(),'No tasks');
    const card=page.locator('.follow-row').first();
    const before=await card.boundingBox();
    const tileColour=()=>stamp.evaluate(el=>getComputedStyle(el).backgroundColor);
    const rest=await tileColour();
    await row.hover();
    assert.notEqual(await tileColour(),rest);
    assert.deepEqual(await card.boundingBox(),before);
    assert.deepEqual(await row.evaluate(el=>[getComputedStyle(el).boxShadow,getComputedStyle(el).backgroundImage]),['none','none']);
    const more=card.locator('.dots');
    await more.hover();
    assert.equal(await tileColour(),rest);
    await more.click();
    const editMeeting=page.getByRole('menuitem',{name:'Edit meeting',exact:true});
    await editMeeting.waitFor();
    assert.equal(await editMeeting.evaluate(el=>getComputedStyle(el).fontSize),'12px');
    await page.keyboard.press('Escape');
    assert(await more.evaluate(el=>document.activeElement===el));
    await page.setViewportSize({width:366,height:269});
    await more.click();
    assert(await page.getByRole('menu').evaluate(el=>{
      const box=el.getBoundingClientRect();
      return box.top>=0 && box.bottom<=innerHeight && box.left>=0 && box.right<=innerWidth;
    }));
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:366,height:480});
    await more.click();
    await editMeeting.click();
    const editor=page.getByRole('dialog',{name:'Edit meeting'});
    assert.equal(await editor.getByRole('textbox',{name:'Meeting title'}).inputValue(),'Atlas');
    assert.equal(await editor.getByRole('textbox',{name:'Discussion'}).inputValue(),'Check the pilot.');
    await editor.getByRole('button',{name:'Cancel'}).click();
    await page.getByRole('button',{name:'Back to Meetings',exact:true}).click();
    await row.waitFor();
    assert(await pane.evaluate(el=>el.scrollWidth===el.clientWidth));
    await page.setViewportSize({width:366,height:545});
    const recorded=page.getByRole('button',{name:'Recorded',exact:true});
    await recorded.click();
    assert.equal(await page.locator('.follow-row').count(),22);
    await page.locator('.history-search').fill('Atlas');
    assert.equal(await page.locator('.follow-row').count(),21);
    const last=page.locator('[data-meeting-id="extra-19"]');
    const head=await header.boundingBox();
    await last.scrollIntoViewIfNeeded();
    assert.deepEqual(await header.boundingBox(),head);
    assert((await pane.boundingBox()).y>=head.y+head.height);
    assert(await page.locator('.notes-scroll').evaluate(el=>el.scrollHeight<=el.clientHeight));
    const lastMenu=page.locator('.follow-row .dots').last();
    await lastMenu.click();
    const popup=page.getByRole('menu');
    await popup.waitFor();
    assert(await popup.evaluate(el=>{
      const menu=el.getBoundingClientRect(),scroll=el.closest('.page-scroll').getBoundingClientRect();
      return menu.top>=scroll.top && menu.bottom<=scroll.bottom;
    }));
    await page.keyboard.press('Escape');
    const scroll=await pane.evaluate(el=>el.scrollTop);
    assert(scroll>0);
    await last.click();
    const back = page.getByRole('button',{name:'Back to Meetings',exact:true});
    await back.hover();
    assert.equal(await back.evaluate(el=>getComputedStyle(el).boxShadow),'none');
    await back.click();
    assert.equal(await page.locator('.history-search').inputValue(),'Atlas');
    assert.equal(await recorded.getAttribute('aria-pressed'),'true');
    assert(await last.evaluate((el,top)=>el===document.activeElement && Math.abs(el.closest('.page-scroll').scrollTop-top)<=1,scroll));
    await page.locator('.history-search').fill('');
    await page.locator('.follow-filters button').first().click();
    await page.setViewportSize({width:460,height:640});
    await row.click();
    assert.equal(await page.getByRole('tab',{name:'Context',exact:true}).getAttribute('aria-selected'),'true');
    const prep=page.locator('.follow-preparation');
    await prep.getByRole('button',{name:'Add manually',exact:true}).click();
    const agenda=prep.getByRole('textbox',{name:'Agenda',exact:true});
    const term=prep.getByRole('textbox',{name:'Add term'});
    await agenda.fill('Discard me');
    await page.keyboard.press('Escape');
    await prep.getByRole('button',{name:'Add manually',exact:true}).click();
    assert.equal(await agenda.inputValue(),'');
    await agenda.fill('Review release');
    await prep.getByRole('button',{name:'Add topic'}).click();
    await prep.getByRole('textbox',{name:'Agenda 2'}).fill('Another topic');
    await prep.getByRole('button',{name:'Remove Agenda 2'}).click();
    await term.fill('Q1');await term.press('Enter');
    await term.fill('temporary');await term.press('Enter');
    await prep.getByRole('button',{name:'Remove temporary'}).click();
    await term.fill('pilot team'); // Save also commits a pending term.

    await prep.getByRole('button',{name:'Save',exact:true}).click();
    await prep.getByText('Review release',{exact:true}).waitFor();
    await prep.getByRole('button',{name:'Edit',exact:true}).click();
    await prep.getByRole('button',{name:'Remove pilot team'}).waitFor();
    assert.equal(await agenda.inputValue(),'Review release');
    await prep.getByRole('button',{name:'Cancel'}).click();
    for (const tab of ['Context','Summary',/Tasks/]) {
      await page.getByRole('tab',{name:tab,exact:typeof tab==='string'}).click();
    }
    await page.locator('.follow-task-group input[type=checkbox]').first().click();
    await page.locator('.follow-task-group h3').filter({hasText:'Done'}).waitFor();
    await page.locator('.export-toggle').click();
    await page.getByRole('menuitem',{name:/Copy/}).click();
    await page.locator('.copy-success').waitFor();
    await page.locator('.detail-navigation .dots').click();
    assert.equal(await page.getByRole('menuitem',{name:/audio|reprocess/i}).count(),0);
    await page.getByRole('menuitem',{name:/Delete/}).click();
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    assert(!requests.some(p=>p.endsWith('/delete')));
    await page.locator('.detail-navigation .dots').click();
    await page.getByRole('menuitem',{name:/Delete/}).click();
    await page.getByRole('group').getByRole('button',{name:/Delete/}).click();
    await page.locator('.follow-open').filter({hasText:'Workshop'}).waitFor();
    await row.waitFor({state:'detached'});
    console.log('Follow-up meeting selection, filters, details, preparation, task completion, copy and confirmed deletion passed.');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
