const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  const browser = await chromium.launch({channel:'msedge'});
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
      if(p.includes('/preparation/')||p.includes('/insights/'))return route.fulfill({json:{ok:true,context}});
      if(p.endsWith('/preparation')){
        const {values,previous}=req.postDataJSON();
        assert.deepEqual(previous,{agenda:''});assert.deepEqual(values,{agenda:'Review release'});
        Object.assign(context,values);return route.fulfill({json:{ok:true,context}});
      }
      if(p.endsWith('/task-status')){assert.deepEqual(req.postDataJSON(),{id:'one',completed:true});reviews[0].completedTaskIds=['one'];}
      if(p.endsWith('/delete')){assert.deepEqual(req.postDataJSON(),{expectedTitle:'Atlas',expectedRevision:1});reviews.shift();}
      return route.fulfill({json:{ok:true}});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=en`);
    const row=page.locator('[data-meeting-id="sample-0"]');
    await row.waitFor();
    await page.locator('.follow-filters button').nth(1).click();
    assert.equal(await page.locator('.follow-row').count(),21);
    await page.locator('.history-search').fill('Atlas');
    const last=page.locator('[data-meeting-id="extra-19"]');
    await last.scrollIntoViewIfNeeded();
    const scroll=await last.evaluate(el=>el.closest('.notes-scroll').scrollTop);
    assert(scroll>0);
    await last.click();
    await page.locator('.follow-toolbar').getByRole('button',{name:/Meetings/}).click();
    assert.equal(await page.locator('.history-search').inputValue(),'Atlas');
    assert.equal(await page.locator('.follow-filters button').nth(1).getAttribute('aria-pressed'),'true');
    assert(await last.evaluate((el,top)=>el===document.activeElement && Math.abs(el.closest('.notes-scroll').scrollTop-top)<=1,scroll));
    await page.locator('.history-search').fill('');
    await page.locator('.follow-filters button').first().click();
    await row.click();
    assert.equal(await page.getByRole('tab',{name:'Context',exact:true}).getAttribute('aria-selected'),'true');
    const prep=page.locator('.follow-preparation');
    await prep.getByRole('button',{name:'Add',exact:true}).click();
    await prep.getByLabel('Agenda').fill('Review release');
    await prep.getByRole('button',{name:'Save',exact:true}).click();
    await prep.getByText('Review release',{exact:true}).waitFor();
    for (const tab of ['Context','Summary',/Tasks/]) {
      await page.getByRole('tab',{name:tab,exact:typeof tab==='string'}).click();
    }
    await page.locator('.follow-task-group input[type=checkbox]').first().click();
    await page.locator('.follow-task-group h3').filter({hasText:'Done'}).waitFor();
    await page.locator('.export-toggle').click();
    await page.getByRole('menuitem',{name:/Copy/}).click();
    await page.locator('.copy-success').waitFor();
    await page.locator('.follow-toolbar .dots').click();
    assert.equal(await page.getByRole('menuitem',{name:/audio|reprocess/i}).count(),0);
    await page.getByRole('menuitem',{name:/Delete/}).click();
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    assert(!requests.some(p=>p.endsWith('/delete')));
    await page.locator('.follow-toolbar .dots').click();
    await page.getByRole('menuitem',{name:/Delete/}).click();
    await page.getByRole('group').getByRole('button',{name:/Delete/}).click();
    await page.locator('.follow-open').filter({hasText:'Workshop'}).waitFor();
    assert.equal(await row.count(),0);
    console.log('Follow-up meeting selection, filters, details, preparation, task completion, copy and confirmed deletion passed.');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
