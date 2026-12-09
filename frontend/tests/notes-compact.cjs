const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const serveDist=require('./serve-dist.cjs');
(async()=>{const server=await serveDist();let browser;
try{
browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:400,height:412}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const state={compact:true,health:'ok',enabled:true,active:false,currentId:null,autoStart:false,error:'',storagePath:'C:/Synthetic',uiView:'meeting',uiRequest:1,options:{managed:true,setupComplete:true,onboardingComplete:true,uiLanguage:'en'},reviews:[]};
const actions=[],fits=[];let failLayout=false;
await page.route('**/api/**',async route=>{const p=new URL(route.request().url()).pathname;
 if(p==='/api/notes')return route.fulfill({json:state});
 if(p==='/api/notes/layout'){if(failLayout)return route.fulfill({json:{ok:false,error:'Synthetic layout failure'}});state.compact=route.request().postDataJSON().compact;}
 if(p==='/api/notes/fit')fits.push(route.request().postDataJSON());
 if(p==='/api/start'){actions.push(p);state.active=true;state.currentId='demo';state.reviews=[{id:'demo',title:'Synthetic active meeting',started:new Date().toISOString(),ended:'',status:'Recording',phase:'live',error:'',warning:'',storeError:'',people:[],peopleNote:'',draft:null,revision:0,editable:true}];}
 if(p.endsWith('/stop-processing')){actions.push(p);state.active=false;state.currentId=null;state.reviews=[];}
 if(p==='/api/settings')return route.fulfill({json:{schema:[],values:{STT_DICTIONARY:[],COMPANY_CONTEXT:''},envInfo:{}}});
 return route.fulfill({json:{ok:true}});
});
await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=en`);
await page.locator('.recorder-empty').waitFor();
assert.equal(await page.locator('.recorder-navigation .das-logo').count(),0);
assert(await page.locator('.language-flag').isVisible());
await page.getByRole('heading',{name:'Start your first meeting',exact:true}).waitFor();
assert.equal(await page.getByRole('button',{name:'Select meeting',exact:true}).count(),0);
await page.locator('.recorder-navigation').getByRole('button',{name:'Meetings',exact:true}).click();
await page.getByRole('heading',{name:'No meeting protocols yet',exact:true}).waitFor();
await page.locator('.recorder-navigation').getByRole('button',{name:'Recorder',exact:true}).click();
assert.equal(actions.length,0);
await page.getByRole('button',{name:'Prepare meeting',exact:true}).click();
await page.locator('.preparation-page').waitFor();
await page.getByRole('button',{name:'Back',exact:true}).click();
await page.getByRole('button',{name:'Start meeting',exact:true}).click();
await page.getByText('Synthetic active meeting',{exact:true}).waitFor();
assert.deepEqual(actions,['/api/start']);
await page.getByRole('button',{name:'Stop processing & delete source',exact:true}).click();
await page.getByRole('button',{name:'Cancel',exact:true}).click();
assert.equal(actions.length,1);
await page.locator('.mini-privacy-stop').click();
await page.locator('.stop-source-page .danger').click();
await page.locator('.recorder-empty').waitFor();
assert.equal(await page.getByRole('button',{name:'Select meeting',exact:true}).count(),0);
assert.equal(actions[1],'/api/notes/insights/demo/stop-processing');
for(const name of ['Meetings','Recorder'])await page.locator('.recorder-navigation').getByRole('button',{name,exact:true}).click();
assert.equal(fits.length,0,'Navigation must not resize the native window');
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
assert.deepEqual(errors,[]);
console.log('Compact recorder: empty state, preparation, explicit start, privacy stop, flag and stable window passed');
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;});
