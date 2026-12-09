const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist(); let browser, page;
  try {
    browser = await chromium.launch({channel:'msedge',headless:true});
    page = await browser.newPage({viewport:{width:720,height:960}});
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    const review={id:'synthetic',title:'Synthetic meeting',started:'2026-12-08T10:00:00',ended:'2026-12-08T10:30:00',status:'Finished',
      error:'',warning:'',busy:false,canSummarize:false,sourceCharacters:0,savedPath:'test.md',savedAt:'now',storeError:'',revision:1,phase:'complete',editable:true,
      autoRetry:false,people:[],peopleNote:'',draft:{summary:'Synthetic summary',decisions:'',openQuestions:'',people:[],tasks:[]}};
    const state={health:'ok',storagePath:'C:/Synthetic',enabled:true,active:false,currentId:null,autoStart:false,error:'',uiView:'meeting',uiRequest:1,
      options:{managed:false,hasSpeechKey:true,hasChatKey:true,language:'de-DE',uiLanguage:'en'},reviews:[review]};
    let creates=[],crmCreates=[];
    await page.route('**/api/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/api/notes') return route.fulfill({json:state});
      if(path==='/api/jira/context') return route.fulfill({json:{ok:true,projectKey:'TEST',title:'Synthetic issue',description:'Original description',selectedTranscriptId:'notes:synthetic',
        spaces:[{id:'1',key:'TEST',name:'Synthetic'}],organizations:[],issueTypes:[{id:'1',name:'Task'}],defaultIssueType:'Task',transcripts:[]}});
      if(path==='/api/jira/topics') return route.fulfill({json:{ok:true,topics:[{title:'Synthetic topic'}]}});
      if(path==='/api/jira/drafts') return route.fulfill({json:{ok:true,tickets:[{title:'Synthetic topic',description:'Unreviewed model draft',evidence:'Synthetic evidence'}]}});
      if(path==='/api/jira/create') {creates.push(route.request().postDataJSON());return route.fulfill({json:{ok:true,key:'TEST-1',url:'https://synthetic.atlassian.net/browse/TEST-1'}});}
      if(path==='/api/crm/context') return route.fulfill({json:{ok:true,crmUrl:'https://synthetic.crm4.dynamics.com',targets:{account:[{id:'a',name:'Synthetic customer'}],contact:[],opportunity:[]},
        selectedTargetType:'account',selectedTargetId:'a',selectedTranscriptId:'notes:synthetic',subject:'Synthetic call',description:'Reviewed summary',sourceText:'SYNTHETIC NOTES',sourceHash:'synthetic-hash',sourceKind:'notes',durationMinutes:30,defaultDirection:'outgoing',transcripts:[]}});
      if(path==='/api/crm/create') {crmCreates.push(route.request().postDataJSON());return route.fulfill({json:{ok:true,id:'call',url:'https://synthetic.crm4.dynamics.com',targetName:'Synthetic customer'}});}
      return route.fulfill({json:{ok:true}});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=en`);
    await page.getByRole('button',{name:'Jira',exact:true}).click();
    await page.getByRole('button',{name:'Detect topics',exact:true}).click();
    await page.getByRole('button',{name:'Prepare editable drafts',exact:true}).click();
    await page.getByRole('heading',{name:'Ticket 1',exact:true}).waitFor();
    assert.equal(creates.length,0,'Draft generation must not create external tickets');
    await page.getByRole('checkbox',{name:'Create this ticket',exact:true}).uncheck();
    assert(await page.getByRole('button',{name:'Create 0 tickets in Jira',exact:true}).isDisabled());
    await page.getByRole('checkbox',{name:'Create this ticket',exact:true}).check();
    await page.setViewportSize({width:360,height:720});
    await page.getByRole('button',{name:'Create 1 ticket in Jira',exact:true}).scrollIntoViewIfNeeded();
    const createBox = await page.getByRole('button',{name:'Create 1 ticket in Jira',exact:true}).boundingBox();
    assert(createBox && createBox.y >= 0 && createBox.y + createBox.height <= 720, 'Create action must remain visible on a narrow screen');
    await page.setViewportSize({width:720,height:960});
    await page.getByLabel('Description',{exact:true}).last().fill('Human-reviewed details');
    await page.screenshot({path:'reports/jira-draft-review.png',fullPage:true});
    await page.getByRole('button',{name:'Create 1 ticket in Jira',exact:true}).click();
    await page.getByRole('link',{name:'TEST-1'}).waitFor();
    assert.equal(creates.length,1);assert.equal(creates[0].description,'Human-reviewed details');
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await page.getByRole('button',{name:'Save to Dynamics',exact:true}).click();
    await page.getByRole('button',{name:'Create phone call record',exact:true}).waitFor();
    assert.equal(await page.getByRole('checkbox',{name:'Attach reviewed meeting notes as a file'}).isChecked(),false);
    await page.getByRole('checkbox',{name:'Attach reviewed meeting notes as a file'}).check();
    await page.getByText('Attachment preview',{exact:true}).waitFor();
    await page.getByText('SYNTHETIC NOTES',{exact:true}).waitFor();
    assert.equal(crmCreates.length,0);
    await page.screenshot({path:'reports/crm-export-review.png',fullPage:true});
    await page.getByRole('button',{name:'Create phone call record',exact:true}).click();
    await page.getByText('CRM phone call created',{exact:true}).waitFor();
    assert.equal(crmCreates.length,1);assert.equal(crmCreates[0].attachSource,true);assert.equal(crmCreates[0].sourceHash,'synthetic-hash');
    assert.deepEqual(errors,[]);
    console.log('Integration browser checks passed');
  } catch(e) {if(page) await page.screenshot({path:'reports/integrations-failure.png',fullPage:true});throw e;}
  finally {if(browser) await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
