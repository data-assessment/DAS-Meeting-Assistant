const {chromium}=require('playwright');const assert=require('node:assert/strict');const serveDist=require('./serve-dist.cjs');
(async()=>{const server=await serveDist();let browser;try{
browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:400,height:440},timezoneId:'Europe/Berlin'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
const review=id=>({id,title:`Synthetic ${id}`,started:'2026-12-09T10:00:00Z',ended:'2026-12-09T10:20:00Z',phase:'complete',revision:1,editable:true,busy:false,storeError:'',error:'',warning:'',people:[],peopleNote:'',savedPath:'synthetic.md',onenote:{mode:'local',status:'ready'},draft:{summary:'Synthetic minutes',decisions:'',openQuestions:'',people:[],tasks:[]}});
const state={compact:true,health:'ok',enabled:true,active:false,currentId:null,autoStart:false,error:'',storagePath:'C:/Synthetic',uiView:'meeting',uiRequest:1,usageEnabled:true,options:{managed:true,setupComplete:true,onboardingComplete:true,uiLanguage:'en'},reviews:[review('new'),review('older')]};
const requests=[]; let disabled=false;
await page.route('**/api/**',async route=>{const req=route.request(),p=new URL(req.url()).pathname;const body=req.postDataJSON();const transcriptId=new URL(req.url()).searchParams.get('transcript');requests.push({p,body,transcriptId});
if(p==='/api/notes')return route.fulfill({json:state});
if(p==='/api/notes/layout')state.compact=body.compact;
if(p==='/api/notes/ui-language')state.options.uiLanguage=body.language;
if(disabled && ['/api/jira/context','/api/crm/context'].includes(p))return route.fulfill({json:{ok:false,disabled:true,error:'Synthetic raw backend error'}});
if(p==='/api/jira/context')return route.fulfill({json:{ok:true,projectKey:'TEST',selectedTranscriptId:transcriptId,title:'Synthetic issue',description:'Synthetic',spaces:[],organizations:[],issueTypes:[{id:'1',name:'Task'}],defaultIssueType:'Task',transcripts:[]}});
if(p==='/api/crm/context')return route.fulfill({json:{ok:true,crmUrl:'https://synthetic.crm4.dynamics.com',targets:{account:[],contact:[],opportunity:[]},selectedTranscriptId:transcriptId,subject:'Synthetic call',description:'Synthetic',sourceText:'Synthetic notes',sourceHash:'test',sourceKind:'notes',durationMinutes:20,defaultDirection:'outgoing',transcripts:[]}});
if(p.includes('/api/notes/insights/'))return route.fulfill({json:{ok:true,context:{retainTranscript:false,includeTranscriptInOneNote:false}}});
if(p.endsWith('/targets'))return route.fulfill({json:{ok:true,account:'synthetic',notebooks:[],reason:'',domain:''}});
return route.fulfill({json:{ok:true}});});
await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=en`);const card=page.locator('.compact-meeting-actions');await card.waitFor();assert.match(await card.locator('time').innerText(),/11:00/);
for(const name of ['Recorder','Meetings','Settings','Help','Usage'])assert(await page.locator('.recorder-navigation').getByRole('button',{name,exact:true}).isVisible());
await page.getByRole('button',{name:'App language: English',exact:true}).click();await page.getByRole('menuitemradio',{name:'Deutsch'}).click();await card.getByRole('button',{name:'+ Jira-Ticket',exact:true}).waitFor();await page.getByRole('button',{name:'Meeting wechseln',exact:true}).click();await page.locator('.history-row').filter({hasText:'Synthetic older'}).getByRole('button',{name:'Protokoll \u00f6ffnen',exact:true}).click();await page.locator('.protocol-context-title').filter({hasText:'Synthetic older'}).waitFor();assert.equal(await page.locator('.recorder-navigation:visible [aria-current=page]').innerText(),'Meetings');await page.locator('.recorder-navigation').getByRole('button',{name:'Recorder',exact:true}).click();await card.getByText('Synthetic older',{exact:true}).waitFor();
await card.getByRole('button',{name:'+ Jira-Ticket',exact:true}).click();await page.getByText('Jira-Ticket erstellen',{exact:true}).waitFor();assert.equal(requests.findLast(x=>x.p==='/api/jira/context').transcriptId,'notes:older');await page.getByRole('button',{name:'Abbrechen',exact:true}).click();
await card.getByRole('button',{name:'+ CRM-Eintrag',exact:true}).click();await page.getByRole('checkbox',{name:'Geprüfte Meeting-Notizen als Datei anhängen'}).waitFor();assert(!await page.getByRole('checkbox',{name:'Geprüfte Meeting-Notizen als Datei anhängen'}).isChecked());assert.equal(requests.findLast(x=>x.p==='/api/crm/context').transcriptId,'notes:older');await page.getByRole('button',{name:'Abbrechen',exact:true}).click();
await card.getByRole('button',{name:'+ OneNote-Seite',exact:true}).click();await page.locator('.onenote-page').waitFor();assert(requests.some(x=>x.p==='/api/notes/older/onenote/targets'));assert(!requests.some(x=>/\/(create|publish|select)$/.test(x.p)),'Opening exports must not send content');
await page.getByRole('button',{name:'Zurück',exact:true}).click();
disabled=true;
for (const label of ['+ Jira-Ticket','+ CRM-Eintrag']) {
  await card.getByRole('button',{name:label,exact:true}).click();
  const unavailable=page.locator('.integration-availability');
  await unavailable.getByRole('heading',{name:/ausgeschaltet/}).waitFor();
  assert.equal(await unavailable.getByRole('status').count(),0);
  assert(!((await unavailable.innerText()).includes('Synthetic raw backend error')));
  assert.equal(await unavailable.getByRole('button').count(),2);
  if(label.includes('CRM')) {
    await unavailable.getByRole('button',{name:'Einstellungen öffnen'}).click();
    await page.locator('.reference-settings').waitFor();
    await page.locator('.recorder-navigation:visible').getByRole('button',{name:'Recorder',exact:true}).click();
  } else await unavailable.getByRole('button',{name:'Zurück',exact:true}).click();
}
disabled=false;
state.reviews[1].onenote={mode:'onenote',status:'saved'};await card.getByRole('button',{name:'OneNote öffnen',exact:true}).click();assert(requests.some(x=>x.p==='/api/notes/older/onenote/open'));
state.reviews[1].storeError='Synthetic storage failure';await page.getByText('Synthetic storage failure',{exact:true}).waitFor();assert(await card.getByRole('button',{name:'+ Jira-Ticket',exact:true}).isDisabled());
assert.equal(state.autoStart,false);assert(!requests.some(x=>/privacy|retention|\/api\/start/.test(x.p)));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);
console.log('Compact actions: selected meeting, DE/EN, retained selection, reviewed exports, no attachments by default, error gating passed');
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;});
