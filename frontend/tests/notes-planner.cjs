const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async()=>{
  const server=await serveDist();
  const browser=await chromium.launch({channel: process.env.NOTES_BROWSER || 'msedge',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:366,height:542}});
    page.setDefaultTimeout(12000);
    const plans=new Map(), starts=[];
    const events=['Product planning', 'Support review', 'Workshop'].map((title,i)=>({
      id:'event-'+i,title,organizer:'Alex Example',invited:3,
      start:'2027-01-1'+i+'T10:00:00',end:'2027-01-1'+i+'T10:30:00'
    }));
    const state={compact:true,health:'ok',enabled:true,active:false,uiView:'history',uiRequest:1,
      storagePath:'C:/Synthetic',options:{managed:true,setupComplete:true,onboardingComplete:true,uiLanguage:'en'},reviews:[]};
    let calendarReads=0, invitationReads=0;
    await page.route('**/api/**',route=>{
      const req=route.request(), path=new URL(req.url()).pathname;
      const send=data=>route.fulfill({json:{ok:true,...data}});
      if(path==='/api/notes')return send({...state,plans:[...plans.values()].map(({event,revision,preparation})=>({
        ...event,revision,project:preparation.project,nearby:!!event.start}))});
      if(path==='/api/notes/plans/calendar'){
        calendarReads++;
        if(req.method()==='GET')return send({accessNeeded:true,events:[]});
        return send({session:'sample',events:events.map(e=>({...e,prepared:plans.has(e.id)}))});
      }
      if(path==='/api/notes/plans/refresh')return send({changed:false});
      if(path==='/api/notes/plans/add'){
        const {session,ids}=req.postDataJSON();
        assert.equal(session,'sample');
        for(const id of ids)plans.set(id,{event:events.find(e=>e.id===id),revision:'a',preparation:{
          project:'',agenda:'',background:'',vocabulary:''}});
        return send({});
      }
      if(path==='/api/notes/plans/new'){
        return send({revision:'new',preparation:{project:'',agenda:'',background:'',vocabulary:''}});
      }
      if(path==='/api/notes/plans/new/save'){
        const {meeting,preparation}=req.postDataJSON();
        plans.set('local',{event:{id:'local',local:true,...meeting},revision:'a',preparation});
        return send({id:'local',revision:'a'});
      }
      if(path.startsWith('/api/notes/plans/')){
        const [id,action]=path.split('/').slice(4), plan=plans.get(id);
        if(!action)return send({...plan,event:{...plan.event,people:plan.event.local?[]:
          ['Alex Example','Taylor Sample','Jordan Test'].map((name,i)=>({name,id:String(i),email:i+'@example.invalid',source:'calendar'}))}});
        const body=req.postDataJSON();
        assert.equal(body.revision,plan.revision);
        if(action==='suggest'){
          invitationReads++;
          assert.deepEqual(body,{revision:plan.revision});
          if(id==='event-1')return send({fields:{}});
          return send({fields:{project:'Project North',agenda:'Budget review\nAPI rollout',
            vocabulary:'API, Graph',background:'Confirm the launch date.'}});
        }
        if(action==='save'){plan.preparation=body.preparation;plan.revision+='b';Object.assign(plan.event,body.meeting);}
        if(action==='start'){starts.push(id);state.choosePreparation=false;plans.delete(id);}
        if(action==='delete')plans.delete(id);
        return send({revision:plan.revision});
      }
      if(path==='/api/start'){
        // Without an explicit answer the server only opens the chooser.
        if(req.postDataJSON()?.unscheduled!==true){state.choosePreparation=state.choiceCanCancel=true;return send({choose:true});}
        starts.push('other');state.choosePreparation=false;
      }
      if(path==='/api/notes/cancel-start')state.choosePreparation=state.choiceCanCancel=false;
      return send({});
    });
    const load=lang=>page.goto('http://127.0.0.1:'+server.address().port+'/?view=notes&lang='+lang);
    const shot=async name=>{
      const bounds=await page.locator('.section-header,.page-scroll').evaluateAll(nodes=>nodes.map(el=>el.scrollWidth-el.clientWidth));
      assert(bounds.every(x=>x<=1),name+' overflow '+bounds);
      if(process.env.PLANNER_SHOTS)await page.screenshot({path:process.env.PLANNER_SHOTS+'/plan-'+name+'.png'});
    };
    await load('en');
    const prepare=page.locator('.follow-list-header button').first();
    const card=page.locator('.planned-row .follow-open');
    const more=page.locator('.planned-row .dots');
    const deleteAction=page.getByRole('menuitem',{name:'Delete preparation'});
    const confirmDeletion=page.getByRole('group',{name:'Delete preparation'});
    await prepare.hover();
    await shot('prepare-hover');
    await prepare.click();
    await shot('prepare-choices');
    await page.getByRole('menuitem',{name:'New meeting'}).click();
    const localTitle=page.locator('.plan-local input[required]');
    const fill=page.getByRole('button',{name:'Fill from Outlook'});
    const save=page.getByRole('button',{name:'Save preparation'});
    const overview=page.locator('.prepared-detail');
    const prepCard=overview.locator('.follow-preparation');
    const editButton=prepCard.getByRole('button',{name:/^(Edit|Add manually)$/});
    const checkOutlookActions=async empty=>{
      assert.equal(await overview.locator('.brief-calendar .outlook-fill').count(),0);
      assert.equal(await fill.count(),1);
      assert.equal(await prepCard.locator('.outlook-fill').count(),1);
      assert.equal(await prepCard.locator('.outlook-fill.primary').count(),Number(empty));
      assert.deepEqual(await prepCard.getByRole('button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label') || n.textContent)),
        empty?['Fill from Outlook','Add manually']:['Fill from Outlook','Edit']);
      // With content, two small icons share the title row and leave the space to the text.
      assert.equal(await prepCard.locator('.prep-heading button[title]').count(),empty?0:2);
      assert.equal(await prepCard.locator('.prep-actions').count(),Number(empty));
      if(!empty)assert((await prepCard.locator('.prep-heading').boundingBox()).height<=34);
      const buttons=await prepCard.getByRole('button').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()));
      assert.equal(buttons[0].top,buttons[1].top);
      assert(Math.abs(buttons[0].width-buttons[1].width)<1);
    };
    const goBack=overview.locator('.detail-back');
    await localTitle.waitFor();
    assert.equal(await fill.count(),0);
    for(const [width,height] of [[460,640],[366,542],[340,480]]){
      await page.setViewportSize({width,height});
      assert(await prepCard.locator('.plan-local').isVisible());
      assert.equal(await overview.getByRole('tab').count(),0);
      assert.equal(await overview.locator('.detail-navigation .primary').count(),0);
      assert.equal(await prepCard.locator('.prep-heading button').count(),2);
      const saveBox=await save.boundingBox();
      assert(saveBox.y+saveBox.height<height);
      await shot('manual-'+width);
    }
    await page.setViewportSize({width:366,height:542});
    await localTitle.fill('  ');
    assert(await save.isDisabled());
    assert.equal(await localTitle.inputValue(),'  ');
    await localTitle.fill('Weekly review');
    await shot('local');
    await save.click();
    await card.filter({hasText:'No date set'}).click();
    await prepCard.waitFor();
    assert.equal(await overview.locator('.brief-calendar').count(),0);
    assert.equal(await fill.count(),0);
    await overview.getByText('No date set').waitFor();
    await shot('no-date');
    await editButton.click();
    assert.equal(await localTitle.inputValue(),'Weekly review');
    const when=page.locator('.plan-local input[type=datetime-local]');
    await when.fill('1888-01-21T11:00');
    assert(await save.isDisabled());
    await page.locator('.plan-local [role=alert]').waitFor();
    await when.fill('2027-01-21T11:00');
    await save.click();
    await overview.locator('.brief-range').getByText('11:00').waitFor();
    await goBack.click();
    await card.filter({hasText:'11:00'}).waitFor();
    await more.click();
    await shot('local-options');
    await deleteAction.click();
    await confirmDeletion.getByText('Weekly review').waitFor();
    assert(!(await confirmDeletion.innerText()).includes('Outlook'));
    await page.keyboard.press('Escape');
    await more.waitFor();
    assert.equal(plans.size,1);
    await more.click();
    await deleteAction.click();
    await confirmDeletion.getByRole('button',{name:'Delete preparation'}).click();
    await confirmDeletion.waitFor({state:'detached'});
    assert.equal(calendarReads,0);
    assert.equal(plans.size,0);
    const empty=page.locator('.empty-preparation-actions');
    await empty.waitFor();
    assert.deepEqual(await empty.getByRole('button').allTextContents(),['New meeting','From Outlook']);
    await shot('prepared-empty');
    await empty.getByRole('button',{name:'New meeting'}).click();
    await localTitle.fill('Draft');
    await goBack.click();
    await page.getByRole('button',{name:'Discard',exact:true}).click();
    await empty.waitFor();
    assert.equal(plans.size,0);
    await page.locator('.history-search').fill('Missing');
    await empty.waitFor({state:'hidden'});
    await page.locator('.history-search').fill('');
    await empty.getByRole('button',{name:'From Outlook'}).click();
    await page.getByRole('button',{name:'Connect calendar'}).click();
    const checks=page.locator('.plan-choice input');
    await checks.first().check();
    await page.locator('.plan-search').fill('Support');
    await checks.first().check();
    await page.locator('.plan-search').fill('');
    await shot('outlook');
    await page.getByRole('button',{name:'Add (2)'}).click();
    await card.nth(1).waitFor();
    await shot('prepared');
    const tabs=page.locator('.follow-filters button');
    assert.equal(await tabs.nth(1).getAttribute('aria-pressed'),'true');
    await tabs.last().click();
    assert.equal(await card.count(),0);
    await tabs.first().click();
    await more.nth(1).click();
    await deleteAction.click();
    await confirmDeletion.getByText(/Outlook event stays/).waitFor();
    await shot('delete');
    await confirmDeletion.getByRole('button',{name:'Cancel'}).click();
    assert.equal(plans.size,2);
    await more.first().click();
    await page.getByRole('menuitem',{name:'Edit preparation'}).click();
    const project=page.locator('.editor-field input[maxlength="200"]');
    await project.fill('Atlas');
    await shot('editor');
    assert.equal(invitationReads,0);
    await fill.click();
    const preview=page.locator('.plan-preview');
    await preview.waitFor();
    assert.equal(invitationReads,1);
    assert.equal(await preview.locator('input:checked').count(),3);
    assert(!(await preview.getByRole('checkbox',{name:'Customer or project'}).isChecked()));
    assert.equal(await preview.locator('input').first().evaluate(el=>getComputedStyle(el).appearance),'auto');
    await shot('preview');
    await preview.getByRole('button',{name:'Cancel'}).click();
    assert.equal(await project.inputValue(),'Atlas');
    assert.equal(await page.locator('.agenda textarea').first().inputValue(),'');
    await fill.click();
    await preview.getByRole('checkbox',{name:'Background'}).uncheck();
    await page.getByRole('button',{name:'Apply selection'}).click();
    assert.equal(await project.inputValue(),'Atlas');
    assert.equal(await page.locator('.agenda textarea').nth(1).inputValue(),'API rollout');
    assert.equal(await page.locator('.editor-tags > span').count(),2);
    assert.equal(plans.get('event-0').preparation.agenda,'');
    await shot('applied');
    await save.click();
    await prepCard.getByText('Atlas',{exact:true}).waitFor();
    await checkOutlookActions(false);
    await shot('detail');
    await overview.locator('.brief-people button').click();
    await page.getByRole('dialog').getByText('Taylor Sample').waitFor();
    await page.getByRole('dialog').getByRole('button',{name:'Done'}).click();
    assert.equal(await overview.locator('.brief-coverage,.brief-recorded').count(),0);
    assert.equal(await overview.getByRole('tab').count(),0);
    await editButton.click();
    await project.fill('Discard me');
    await goBack.click();
    await page.getByRole('button',{name:'Discard',exact:true}).click();
    await prepCard.getByText('Atlas',{exact:true}).waitFor();
    assert.equal(plans.get('event-0').preparation.agenda,'Budget review\nAPI rollout');
    assert.equal(plans.get('event-0').preparation.background,'');
    await goBack.click();
    await card.nth(1).click();
    await overview.locator('.brief-day').waitFor();
    await checkOutlookActions(true);
    await shot('detail-empty');
    const readsBeforeManual=invitationReads;
    await prepCard.getByRole('button',{name:'Add manually'}).click();
    await project.waitFor();
    assert.equal(invitationReads,readsBeforeManual);
    assert(await prepCard.locator('.editor-fields').isVisible());
    assert(await overview.locator('.brief-head').isVisible());
    assert.equal(await overview.locator('.brief-calendar').count(),0);
    await prepCard.getByRole('button',{name:'Cancel'}).click();
    await prepCard.waitFor();
    await overview.locator('.dots').click();
    await page.getByRole('menuitem',{name:'Outlook details'}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Done'}).click();
    await fill.click();
    await preview.getByText('No new details found in this invitation.').waitFor();
    await preview.getByRole('button',{name:'Cancel'}).click();
    await prepCard.waitFor();
    await checkOutlookActions(true);
    state.options.uiLanguage='de';
    await load('de');
    await card.nth(1).click();
    await prepCard.getByRole('button',{name:'Manuell hinzufügen'}).waitFor();
    await page.setViewportSize({width:340,height:480});
    await shot('detail-empty-de');
    await page.setViewportSize({width:366,height:542});
    state.options.uiLanguage='en';
    await load('en');
    await card.nth(1).click();
    await overview.locator('.dots').click();
    await deleteAction.click();
    await page.locator('.plan-confirm button').last().click();
    await card.first().waitFor();
    assert.equal(plans.size,1);
    state.options.uiLanguage='de';
    await load('de');
    await card.first().waitFor();
    assert.equal(await tabs.nth(1).innerText(),'Vorbereitet');
    await shot('prepared-de');
    await prepare.press('ArrowDown');
    await page.getByRole('menuitem',{name:'Neues Meeting'}).waitFor();
    await shot('menu-de');
    await page.keyboard.press('Enter');
    await localTitle.fill('Spontaner Termin');
    await project.fill('Kontrollprojekt');
    assert.equal(await project.inputValue(),'Kontrollprojekt');
    assert.equal(await localTitle.inputValue(),'Spontaner Termin');
    await shot('manual-editor-de');
    await page.getByRole('button',{name:'Vorbereitung speichern'}).click();
    await card.filter({hasText:'Ohne Termin'}).click();
    await prepCard.getByText('Kontrollprojekt').waitFor();
    await shot('manual-de');
    assert.deepEqual(starts,[]);
    await page.getByRole('button',{name:'Meeting starten',exact:true}).click();
    await page.locator('.recorder-hero').waitFor();
    assert.deepEqual(starts.splice(0),['local']);
    assert.deepEqual([...plans.keys()],['event-0']);
    plans.get('event-0').event.title='Product planning and development for the next release '.repeat(3);
    plans.get('event-0').preparation.background='Review scope and milestones. '.repeat(40);
    await load('de');
    await card.first().click();
    await prepCard.getByText('Atlas',{exact:true}).waitFor();
    for(const [width,height] of [[460,640],[366,542],[340,480]]){
      await page.setViewportSize({width,height});
      await shot('detail-de-'+width);
      const positions=await overview.locator('.detail-back, .plan-start, .dots').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect()));
      assert.equal(positions.length,3);
      assert(positions.every(r=>Math.abs(r.top-positions[0].top)<4),'actions wrap');
      const heading=overview.locator('h1');
      assert(await heading.evaluate(n=>n.scrollWidth>n.clientWidth && n.title===n.textContent));
      const y=(await heading.boundingBox()).y;
      await overview.locator('.page-scroll').evaluate(n=>n.scrollTop=n.scrollHeight);
      assert((await heading.boundingBox()).y===y);
      await overview.locator('.page-scroll').evaluate(n=>n.scrollTop=0);
    }
    await page.setViewportSize({width:366,height:542});
    await page.getByRole('button',{name:'Aus Outlook füllen'}).click();
    await preview.waitFor();
    await shot('preview-de');
    await preview.getByRole('button',{name:'Abbrechen'}).click();
    await overview.waitFor();
    await page.getByRole('button',{name:'Aus Outlook füllen'}).click();
    const apply=page.getByRole('button',{name:'Auswahl übernehmen'});
    await preview.waitFor();
    assert(await apply.isDisabled());
    await preview.getByRole('checkbox',{name:'Hintergrund'}).check();
    await apply.click();
    assert.equal(await project.inputValue(),'Atlas');
    assert.equal(await page.locator('.editor-field textarea[maxlength="4000"]').inputValue(),'Confirm the launch date.');
    await shot('editor-de');
    state.choosePreparation=true; state.uiView='meeting';state.uiRequest++;
    const choice=page.locator('.plan-picker button');
    await choice.first().waitFor();
    assert.deepEqual(starts,[]);
    await shot('choice');
    await choice.first().click();
    await page.locator('.recorder-hero').waitFor();
    assert.deepEqual(starts,['event-0']);
    // The Start button never decides on its own.
    plans.set('next',{event:{id:'next',title:'Kunde A',organizer:'',local:true,start:'',end:'',next:true},revision:'n',preparation:{project:'Kunde A'}});
    await page.locator('.recorder-control').click();
    await choice.first().waitFor();
    assert.deepEqual(starts,['event-0']);
    assert.match(await choice.first().innerText(),/Kunde A\s+Nächstes Meeting$/);
    await shot('choice-next');
    await choice.last().click();
    await page.locator('.recorder-hero').waitFor();
    await page.locator('.recorder-control').click();
    await choice.nth(1).click();
    await page.locator('.recorder-hero').waitFor();
    assert.deepEqual(starts,['event-0','other']);
    // Outlook changes are explained and acknowledged; the preparation itself stays.
    plans.set('moved',{event:{id:'moved',title:'Verschobener Termin',organizer:'Host',start:'2027-02-01T10:00:00',end:'2027-02-01T11:00:00',
      change:'moved',previousStart:'2027-01-30T10:00:00',people:[]},revision:'m',preparation:{project:'Kunde B',agenda:'',background:'',vocabulary:''}});
    await page.getByRole('button',{name:'Meetings',exact:true}).first().click();
    const movedRow=page.locator('.planned-row').filter({hasText:'Verschobener Termin'});
    await movedRow.getByText('Verschoben',{exact:true}).waitFor();
    await shot('moved-list');
    await movedRow.locator('.follow-open').click();
    await page.getByText(/Geplant war .*30\. Jan/).waitFor();
    await shot('moved-detail');
    plans.get('moved').event.change='';
    await page.getByRole('button',{name:'Verstanden'}).click();
    await page.getByText(/Geplant war/).waitFor({state:'detached'});
    await page.getByRole('button',{name:'Recorder',exact:true}).click();
    state.plannerDamaged=true;state.choosePreparation=true;
    await page.getByText('Sie können ohne Vorbereitung starten').waitFor();
    console.log('Outlook multi-selection, independent preparation, removal and explicit start passed.');
  }finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
