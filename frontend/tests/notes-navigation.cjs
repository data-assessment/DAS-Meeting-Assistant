const {chromium}=require('playwright');const assert=require('node:assert/strict');const serveDist=require('./serve-dist.cjs');
(async()=>{const server=await serveDist();let browser;try{
browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:520,height:640}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
const review={id:'synthetic',title:'Project Atlas',started:'2026-12-09T10:00:00Z',ended:'2026-12-09T10:20:00Z',phase:'complete',revision:1,editable:true,busy:false,storeError:'',error:'Processing stopped; transcript and quotations erased. The existing protocol remains.',warning:'',people:[],peopleNote:'',savedPath:'synthetic.md',onenote:{mode:'local',status:'ready'},draft:{summary:'Synthetic minutes',decisions:'',openQuestions:'',people:[],tasks:[]}};
const state={compact:true,health:'ok',enabled:true,active:false,currentId:null,autoStart:false,error:'',storagePath:'C:/Synthetic',uiView:'meeting',uiRequest:1,usageEnabled:true,options:{managed:true,setupComplete:true,onboardingComplete:true,uiLanguage:'en'},reviews:[review]};const requests=[];
await page.route('**/api/**',async route=>{const req=route.request(),p=new URL(req.url()).pathname;const body=req.postDataJSON();requests.push({p,body});
if(p==='/api/notes')return route.fulfill({json:state});
if(p==='/api/notes/insights/next')return route.fulfill({json:{ok:true,editable:true,context:{title:'',customer:'',project:'',agenda:'',template:'standard',outputLanguage:'de',retainTranscript:false,retainEvidence:false,includeTranscriptInOneNote:false}}});
if(p.endsWith('/rename')){assert.equal(body.expectedTitle,review.title);review.title=body.title;return route.fulfill({json:{ok:true,saved:true,title:review.title}})}
if(p==='/api/notes/ui-language')state.options.uiLanguage=body.language;
if(p==='/api/docs')return route.fulfill({json:{ok:true,docs:[{id:'start',title:'Getting started',summary:'Record and review'},{id:'privacy',title:'Privacy',summary:'Storage and retention'}]}});
if(p.startsWith('/api/docs/'))return route.fulfill({json:{ok:true,content:p.endsWith('privacy')?'# Privacy\nMinutes and tasks are saved.\n- Full transcript retention is off by default.':'# Getting started\nInform participants before recording.\n- Start recording\n- Review minutes and tasks\n- Choose an export destination'}});
if(p==='/api/usage/summary'){const group={requests:12,inputTokens:12000,outputTokens:3200,totalTokens:15200,audioSeconds:1800,sessionSeconds:3600};return route.fulfill({json:{ok:true,period:'2026-12',operations:{chat:group,batch_stt:group,realtime_stt:group}}})}
return route.fulfill({json:{ok:true,devices:[]}})});
await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=en`);const card=page.locator('.compact-meeting-actions');await card.waitFor();
assert.equal(await page.getByText(review.error,{exact:true}).count(),0,'An old meeting stop notice must not appear on the idle Recorder');
assert.equal(await page.locator('.participant-notice').count(),0);
const editButton = card.getByRole('button',{name:'Rename meeting',exact:true})
const titleInput = card.getByRole('textbox',{name:'Meeting title'})
const geometry = () => card.evaluate(el => [
  el, el.querySelector('.compact-meeting-title'), el.querySelector('.compact-meeting-date'), el.querySelector('.compact-action-row'),
  document.querySelector('.mini-privacy'),
].map(node => node.getBoundingClientRect().toJSON()))
for (const width of [400,469,800]) {
  await page.setViewportSize({width,height:480})
  await page.mouse.move(0,0)
  await card.locator('.compact-action-row button').first().focus()
  const before = await geometry()
  const titleBox=await card.locator('.meeting-title-display strong').boundingBox()
  const penBox=await editButton.boundingBox()
  const opacity=()=>editButton.evaluate(el=>getComputedStyle(el).opacity)
  await page.mouse.move(titleBox.x+4,titleBox.y+titleBox.height/2)
  assert.equal(await opacity(),'1')
  await page.mouse.move(penBox.x+penBox.width-2,penBox.y+penBox.height/2)
  assert.equal(await opacity(),'1')
  await page.mouse.move(penBox.x+penBox.width+10,penBox.y+penBox.height/2)
  assert.equal(await opacity(),'0')
  await card.locator('.compact-meeting-date').hover()
  assert.equal(await opacity(),'0')
  await card.locator('.meeting-title-display').hover()
  assert.deepEqual(await geometry(),before,'Hover must not move the recorder card or the content below')
  await editButton.click()
  await titleInput.fill('New project name')
  assert.deepEqual(await geometry(),before,'Rename must fit the existing title row')
  assert(await card.getByRole('button',{name:'Save',exact:true}).isVisible())
  await page.keyboard.press('Escape')
  assert.deepEqual(await geometry(),before)
  assert.equal(await editButton.evaluate(el=>el===document.activeElement),true)
}
assert.equal(requests.filter(r=>r.p.endsWith('/rename')).length,0)
await editButton.click()
await titleInput.fill('Atlas review')
const beforeSave=await geometry()
await page.keyboard.press('Enter')
await card.getByText('Atlas review',{exact:true}).waitFor()
assert.deepEqual(await geometry(),beforeSave)
await page.screenshot({path:'reports/compact-recorder-updated.png'});
await page.getByRole('button',{name:'Prepare next meeting',exact:true}).click();
await page.locator('.preparation-page').waitFor();
assert(requests.some(r=>r.p==='/api/notes/insights/next'));
await page.getByRole('button',{name:'Back to Recorder',exact:true}).click();
const nav=page.locator('.recorder-navigation');await nav.getByRole('button',{name:'Meetings',exact:true}).click();await page.locator('.history-row').getByText('Atlas review',{exact:true}).waitFor();await page.screenshot({path:'reports/compact-meetings-updated.png'});
for(const width of [400,830]){await page.setViewportSize({width,height:420});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert(await page.locator('.meeting-date-tile').isVisible());await page.screenshot({path:`reports/mockup-meetings-${width}.png`})}

// A saved protocol must open in the document view even when the recorder preference is compact.
state.reviews.push({...review,id:'earlier',title:'Earlier meeting',draft:{...review.draft,summary:'Earlier protocol content'}});
const earlier=page.locator('.history-row').filter({hasText:'Earlier meeting'});await earlier.waitFor();
await earlier.getByRole('button',{name:'Open protocol',exact:true}).click();
await page.locator('.protocol-context-title').filter({hasText:'Earlier meeting'}).waitFor();
assert(await page.getByText(review.error,{exact:true}).isVisible(),'Keep the stop notice on the affected protocol');
assert.equal(await page.locator('.participant-notice').count(),0);
assert(await page.getByText('Earlier protocol content',{exact:true}).isVisible());assert.equal(await page.locator('.recorder-hero:visible').count(),0);
await page.waitForTimeout(1200);assert.equal(await page.locator('.recorder-hero:visible').count(),0,'A compact server preference must not replace the selected protocol on polling');
assert(!requests.some(r=>r.p==='/api/start'||r.p.endsWith('/create')));
await nav.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Back',exact:true}).click();await page.locator('.protocol-context-title').filter({hasText:'Earlier meeting'}).waitFor();
await nav.getByRole('button',{name:'Help',exact:true}).click();await page.locator('.docs-panel h1').waitFor();assert.equal(await page.locator('.docs-dialog .settings-foot').count(),0);await page.locator('.docs-nav').getByRole('button',{name:/Privacy/}).click();await page.locator('.docs-panel').getByRole('heading',{name:'Privacy'}).waitFor();
for(const width of [400,830]){await page.setViewportSize({width,height:640});const left=await page.locator('.docs-nav').boundingBox(),right=await page.locator('.docs-panel').boundingBox();assert(left.x+left.width<=right.x);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:`reports/compact-help-${width}.png`})}
await nav.getByRole('button',{name:'Usage',exact:true}).click();await page.locator('.usage-card').first().waitFor();assert.equal(await page.locator('.usage-card').count(),3);await page.screenshot({path:'reports/compact-usage-updated.png'});
await nav.getByRole('button',{name:'Settings',exact:true}).click();await page.screenshot({path:'reports/compact-settings-updated.png'});
assert.equal(requests.filter(r=>r.p==='/api/notes/fit').length,0,'Navigation must not resize the native window');assert.deepEqual(errors,[]);console.log('Rename, cancel/Enter, history, sidebar Help at 400/830px, Usage and stable window navigation passed');
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}})().catch(e=>{console.error(e);process.exitCode=1});
