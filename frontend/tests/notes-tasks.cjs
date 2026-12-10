const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');
const clone = value => JSON.parse(JSON.stringify(value));
(async () => {
 const server = await serveDist();
 let browser;
 try {
 browser = await chromium.launch({ channel: 'msedge', headless: true });
 const page = await browser.newPage({ viewport: { width: 680, height: 750 } });
 const errors = []; page.on('pageerror', error => errors.push(error.message));
 const task = (id, title, owner='') => ({ included:true,suggested:true,id,title,owner,ownerId:'',recipient:'',due:'',uncertainty:'',questions:[] });
 const a = task('one','Migration prüfen'), b = task('two','Review und Merge','Robin');
 b.questions=[{id:'order',label:'Export für welches Zielsystem?',field:'context',options:['CSV','OneNote'],answer:''}];
 const review={id:'meeting',title:'Deployment-Abstimmung',started:'2026-09-14T10:00:00',ended:'2026-09-14T10:30:00',status:'Gespräch beendet',error:'',warning:'',busy:false,canSummarize:false,sourceCharacters:0,savedPath:'test.json',savedAt:'2026-09-14T10:30:00',storeError:'',revision:1,phase:'complete',editable:true,autoRetry:false,peopleAccessNeeded:true,peopleNote:'',people:[{id:'robin',name:'Robin',email:'robin@example.org',source:'calendar'},{id:'moritz',name:'Moritz',email:'moritz@example.org',source:'call'}],draft:{summary:'Migration vorbereiten.\n\nTechnik:\n- Bestandsdaten prüfen.\n- Rollback vorsehen.\n\nEin weiterer Termin dient der Abstimmung.',decisions:'',openQuestions:'',people:[],tasks:[a,b,task('three','Angebot prüfen'),task('four','Weiteren Termin vorbereiten')]}};
 const state={health:'ok',autoStartSuppressed:false,storagePath:'C:/Test/Meeting-Notizen',enabled:true,active:false,currentId:null,autoStart:true,error:'',uiView:'meeting',uiRequest:1,options:{hasSpeechKey:true,hasChatKey:true},reviews:[review]};
 let delay=0,fail=false,copyFail=false,copied='';
 const fits=[],closes=[];
 await page.route('**/api/**',async route=>{
   const url=new URL(route.request().url());
   if(url.pathname==='/api/notes/fit'){const data=route.request().postDataJSON();fits.push(data);await page.setViewportSize(data.expanded?{width:980,height:1000}:{width:680,height:750});return route.fulfill({json:{ok:true}});}
   if(url.pathname==='/api/notes/close'){closes.push(true);return route.fulfill({json:{ok:true}});}
   if(url.pathname==='/api/notes')return route.fulfill({json:clone(state)});
   if(url.pathname.endsWith('/copy')){if(copyFail)return route.fulfill({json:{ok:false,error:'Zwischenablage nicht verfügbar'}});copied='# '+review.title+'\n'+review.draft.summary+'\n'+review.draft.tasks.filter(t=>t.included!==false).map(t=>t.title).join('\n');return route.fulfill({json:{ok:true}});}
   if(url.pathname.endsWith('/calendar-select')){review.calendarSelected=true;review.title='Erkannter Kundentermin';review.people.push({id:'invitee',name:'Eva Einladung',email:'eva@example.org',source:'calendar'});return route.fulfill({json:{ok:true}});}
   if(url.pathname.endsWith('/people-refresh')){review.people.push({id:'contact',name:'Klara Kontakt',email:'contact@example.org',source:'contact'});return route.fulfill({json:{ok:true}});}
   if(url.pathname.endsWith('/people-connect')){review.peopleAccessNeeded=false;return route.fulfill({json:{ok:true}});}
   if(url.pathname.endsWith('/edit')){
     const data=route.request().postDataJSON();if(delay)await new Promise(r=>setTimeout(r,delay));
     if(fail)return route.fulfill({json:{ok:false,error:'Speichern fehlgeschlagen'}});
     Object.assign(review.draft,data.text||{});
     review.draft.tasks=review.draft.tasks.map(t=>({...t,...data.tasks?.[t.id]}));
     if(data.people)review.draft.people.push(...clone(data.people));
     review.revision++;
     return route.fulfill({json:{ok:true,draft:clone(review.draft),revision:review.revision,savedAt:'2026-09-14T10:31:00',storeError:''}});
   }
   return route.fulfill({json:{ok:true}});
 });

 await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=de`);
 await page.locator('.protocol-page').waitFor();
 await page.locator('.follow-toolbar .dots').click();await page.getByRole('menuitem',{name:'Bearbeiten',exact:true}).click();
 const editor=page.getByRole('textbox',{name:'Zusammenfassung',exact:true});
 delay=300;await editor.fill('Erste Korrektur');await editor.fill('Letzte Korrektur');await page.locator('.follow-edit button.primary').click();
 await page.waitForTimeout(1000);assert.equal(review.draft.summary,'Letzte Korrektur');delay=0;
 await page.getByRole('tab',{name:/Aufgaben/}).click();
 await page.locator('.protocol-task-title').first().click();const inclusion=page.getByRole('dialog').getByRole('checkbox').first();
 await inclusion.uncheck();await page.waitForTimeout(150);assert.equal(review.draft.tasks[0].included,false);await inclusion.check();await page.getByRole('dialog').getByRole('button',{name:'Fertig',exact:true}).click();
 await page.getByRole('combobox',{name:'Verantwortlich für Aufgabe 1',exact:true}).selectOption('moritz');await page.waitForTimeout(150);assert.equal(review.draft.tasks[0].owner,'Moritz');
 const modal=page.getByRole('dialog');
 async function openTask(index){await page.locator('.protocol-tasks .protocol-task-title').nth(index).click();await modal.waitFor();}
 async function closeTask(){await modal.getByRole('button',{name:'Fertig',exact:true}).click();await modal.waitFor({state:'hidden'});}
 await openTask(1);await modal.getByRole('button',{name:'CSV',exact:true}).click();await page.waitForTimeout(150);assert.equal(review.draft.tasks[1].questions[0].answer,'CSV');await closeTask();
 await openTask(0);await modal.getByRole('button',{name:/Aufgabe 1 bearbeiten:/}).click();
 const title=modal.getByRole('textbox',{name:'Aufgabe 1 bearbeiten',exact:true});await title.fill('Migration gemeinsam prüfen');await title.press('Enter');await page.waitForTimeout(150);assert.equal(review.draft.tasks[0].title,'Migration gemeinsam prüfen');
 await modal.getByRole('combobox',{name:'Verantwortlich für Aufgabe 1',exact:true}).selectOption('__add');await modal.getByLabel('Name der weiteren Person').fill('Klara Beispiel');await modal.getByRole('button',{name:'Person hinzufügen',exact:true}).click();await page.waitForTimeout(150);assert.equal(review.draft.people[0].name,'Klara Beispiel');assert.equal(review.draft.tasks[0].ownerId,review.draft.people[0].id);await closeTask();
 // The selected task editor remains focused while finalization updates the protocol.
 review.phase='live';review.ended='';review.editable=false;review.tasksEditable=true;state.active=true;state.currentId=review.id;
 await openTask(3);await modal.getByRole('button',{name:/Aufgabe 1 bearbeiten:/}).click();const liveTitle=modal.getByRole('textbox',{name:'Aufgabe 1 bearbeiten',exact:true});await liveTitle.fill('Während Abschluss korrigiert');
 review.phase='complete';review.ended='2026-09-14T10:30:00';review.editable=true;state.active=false;review.draft.summary='Finaler Stand';review.revision++;
 await page.waitForTimeout(1200);assert.equal(await liveTitle.inputValue(),'Während Abschluss korrigiert');assert(await liveTitle.evaluate(e=>e===document.activeElement));await liveTitle.press('Enter');await closeTask();
 // Failed patches retain the local edit and can be retried without losing other tasks.
 fail=true;await openTask(1);await modal.getByRole('button',{name:'OneNote',exact:true}).click();await closeTask();await page.getByRole('button',{name:'Erneut versuchen',exact:true}).waitFor();fail=false;await page.getByRole('button',{name:'Erneut versuchen',exact:true}).click();await page.waitForTimeout(150);assert.equal(review.draft.tasks[1].questions[0].answer,'OneNote');assert.equal(review.draft.tasks.length,4);
 await page.reload();await page.getByRole('tab',{name:/Aufgaben/}).click();assert.equal(await page.getByRole('combobox',{name:'Verantwortlich für Aufgabe 1',exact:true}).inputValue(),review.draft.people[0].id);
 await page.getByRole('tab',{name:'Zusammenfassung',exact:true}).click();await page.locator('.follow-toolbar .dots').click();await page.getByRole('menuitem',{name:'Bearbeiten',exact:true}).click();await editor.fill('Gespeicherte Zusammenfassung');await page.locator('.follow-edit button.primary').click();await page.waitForTimeout(150);assert.equal(review.draft.summary,'Gespeicherte Zusammenfassung');
 await page.locator('.export-toggle').click();await page.getByRole('menuitem',{name:'Protokoll kopieren',exact:true}).click();await page.getByText('Kopiert · Notizen und ausgewählte Aufgaben sind in der Zwischenablage.',{exact:true}).waitFor();assert(copied.includes('Gespeicherte Zusammenfassung'));
 copyFail=true;await page.locator('.export-toggle').click();await page.getByRole('menuitem',{name:'Protokoll kopieren',exact:true}).click();await page.getByText('Zwischenablage nicht verfügbar',{exact:true}).waitFor();
 await page.setViewportSize({width:360,height:640});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(fits.length,0);assert.deepEqual(errors,[]);
 console.log('Protocol/tasks: queued text edits, owner/add person, inclusion, clarification, finalization focus, patch retry, reload, copy failure, stable narrow window passed');
 await browser.close();
 } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error=>{console.error(error);process.exit(1)});
