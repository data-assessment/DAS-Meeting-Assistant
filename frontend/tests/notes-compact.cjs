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
await page.locator('.notes-mini').waitFor();
assert.equal(await page.locator('.recorder-navigation .das-logo').count(),0,'no duplicate logo in navigation');
assert(await page.locator('.language-toggle svg').first().isVisible(),'flag remains visible');
for(const name of ['Start now','Open notes']){const box=await page.getByRole('button',{name,exact:true}).boundingBox();assert(box&&box.y+box.height<=412,'primary actions visible in compact window');}
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
await page.getByRole('button',{name:'Start now',exact:true}).click();await page.getByText('Synthetic active meeting',{exact:true}).waitFor();
assert.deepEqual(actions,['/api/start']);
await page.getByRole('button',{name:'Stop and erase transcript',exact:true}).click();
await page.getByRole('button',{name:'Start now',exact:true}).waitFor();
assert.equal(actions[1],'/api/notes/insights/demo/stop-processing');
failLayout=true;await page.getByRole('button',{name:'Open notes',exact:true}).click();await page.getByText('Synthetic layout failure',{exact:true}).waitFor();assert(await page.locator('.notes-mini').isVisible());
failLayout=false;await page.setViewportSize({width:680,height:750});await page.getByRole('button',{name:'Open notes',exact:true}).click();await page.locator('.notes-full').waitFor();
await page.getByRole('button',{name:'Compact view',exact:true}).click();await page.locator('.notes-mini').waitFor();
assert.equal(fits.length,1,'Only the explicit Compact view control may resize');assert.equal(fits[0].compact,true);assert.equal(state.autoStart,false);assert.deepEqual(errors,[]);
console.log('Compact UI: no duplicate menu logo, flag, fixed actions, privacy stop, layout save failure and view restoration passed');
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;});
