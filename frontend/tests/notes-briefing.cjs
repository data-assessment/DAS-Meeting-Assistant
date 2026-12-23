// Check the protocol at the compact desktop size. No Graph or recording services are used.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const serveDist = require('./serve-dist.cjs');

(async () => {
  const server = await serveDist();
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.NOTES_BROWSER || 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 366, height: 480 }, timezoneId: 'Europe/Berlin' });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const time = clock => '2026-12-17T' + clock + ':00+01:00';
    const event = { title:'Planning', start:time('14:00'), end:time('15:00'), organizer:'Robin Example', people:[] };
    const draft = { keyPoints:'The team approved a pilot. The date is open.', summary:'Longer discussion. '.repeat(60),
      decisions:'- Test in January.\n- Collect feedback.', openQuestions:'- Which team?', people:[], tasks:[] };
    const review = { id:'sample', title:event.title, editable:true, tasksEditable:true, phase:'complete',
      revision:1, people:[], completedTaskIds:[], draft, calendarSelected:true, calendarEventId:'event',
      calendarContext:event, language:'en' };
    const state = { compact:true, health:'ok', enabled:true, active:false, autoStart:true,
      uiView:'meeting', uiRequest:1, storagePath:'C:/Synthetic',
      options:{ managed:true, setupComplete:true, onboardingComplete:true, uiLanguage:'en' }, reviews:[review] };
    let reads=0, writes=0;
    const preparation={};
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/notes') return route.fulfill({ json:state });
      if (url.pathname.startsWith('/api/notes/preparation/')) return route.fulfill({json:{ok:true,context:preparation}});
      if (url.pathname==='/api/notes/sample/preparation/suggest') {
        assert.deepEqual(route.request().postDataJSON(),{calendarId:'event'});
        reads++;
        return route.fulfill({json:{ok:true,fields:{project:'Demo',agenda:'Budget',background:'Review'}}});
      }
      if (url.pathname==='/api/notes/sample/preparation') {
        const {calendarId,previous,values}=route.request().postDataJSON();
        assert.equal(calendarId,'event');
        assert.deepEqual(previous,{agenda:'',project:''});
        Object.assign(preparation,values);writes++;
        return route.fulfill({json:{ok:true,context:preparation}});
      }
      if (url.pathname.endsWith('/rename')) {
        const {title,expectedTitle}=route.request().postDataJSON();
        assert.equal(expectedTitle,review.title);
        review.title=title;
        return route.fulfill({json:{ok:true,saved:true,title}});
      }
      if (url.pathname.endsWith('/edit')) {
        const { addTask, tasks, text } = route.request().postDataJSON();
        if (text) Object.assign(draft,text);
        if (addTask) draft.tasks.push({ id:'manual', title:addTask, owner:'', due:'', questions:[], included:true });
        if (tasks) Object.assign(draft.tasks[0], tasks.manual);
        return route.fulfill({ json:{ ok:true, draft, revision:++review.revision } });
      }
      return route.fulfill({ json:{ ok:true } });
    });
    const tab = n => page.getByRole('tab').nth(n).click();
    async function open(started, ended) {
      Object.assign(review, { started, ended });
      await page.goto('http://127.0.0.1:' + server.address().port + '/?view=notes');
      await page.getByRole('button', { name:'Meetings', exact:true }).click();
      await page.locator('.follow-open').click();
      await tab(0);
      await page.locator('.brief-recording').waitFor();
      assert.equal(await page.locator('.page-scroll').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    }
    const header = page.locator('.brief-recording');
    const card = page.locator('.brief-calendar');
    const range = page.locator('.brief-range');
    const bar = card.locator('.brief-coverage');
    async function checkBar(start, length, parts) {
      assert.equal(await bar.count(), 1);
      const actual = await bar.evaluate(el => {
        const track = el.getBoundingClientRect(), fill = el.firstElementChild.getBoundingClientRect();
        return [(fill.x - track.x) / track.width, fill.width / track.width,
          ...Array.from(el.firstElementChild.children, part =>
            (part.matches('.outside') ? -1 : 1) * part.getBoundingClientRect().width / track.width)];
      });
      const expected = [start, length, ...parts];
      assert.equal(actual.length, expected.length);
      actual.forEach((value,i)=>assert.ok(Math.abs(value-expected[i]) < .001, actual.join(',')));
    }
    await open(time('13:50'), time('15:10'));
    const typography = selector => page.locator(selector).first().evaluate(el => {
      const style = getComputedStyle(el);
      return [style.fontFamily, style.fontSize, style.lineHeight, el.getBoundingClientRect().height];
    });
    // The title can be read in full without shifting the section controls.
    const originalTitle = review.title;
    review.title = 'Planning and budget discussion for the next year '.repeat(3).trim();
    for (const [width,height] of [[366,545],[366,480],[460,640]]) {
      await page.setViewportSize({width,height});
      const headerSize = () => page.locator('.section-header').evaluate(el =>
        [el.getBoundingClientRect().height,el.lastElementChild.getBoundingClientRect().y]);
      await page.getByRole('button',{name:'Meetings',exact:true}).click();
      await page.locator('.history-head').waitFor();
      const listSize = await headerSize();
      assert.equal((await page.locator('.history-search').boundingBox()).height, 32);
      const heading = await typography('.history-head h1');
      const action = await typography('.history-head .ui-button');
      assert.equal(heading[1], '16px');
      assert.equal(action[1], '12px');
      for (const button of [page.getByRole('button',{name:'Prepare meeting',exact:true}),
                            page.getByRole('button',{name:'Open folder',exact:true})]) {
        await page.mouse.move(0,0);
        const bounds = await button.boundingBox();
        const appearance = () => button.evaluate(async el => {
          await Promise.all(el.getAnimations().map(anim => anim.finished));
          const style = getComputedStyle(el);
          return {background:style.backgroundColor, text:style.color, icon:getComputedStyle(el.querySelector('svg')).color};
        });
        const before = await appearance();
        await button.hover();
        const hover = await appearance();
        assert.notEqual(hover.background, before.background);
        assert.equal(hover.text, before.text, 'Keep the light foreground on dark headers');
        assert.equal(hover.icon, hover.text);
        assert.deepEqual(await button.boundingBox(), bounds);
      }
      await page.getByRole('button',{name:'Settings',exact:true}).click();
      await page.locator('.pref-tabs').waitFor();
      assert.deepEqual(await headerSize(),listSize);
      assert.deepEqual(await typography('.preferences-head h1'), heading);
      assert.deepEqual(await typography('.settings-heading .ui-button.primary'), action);
      await open(time('13:50'),time('15:10'));
      assert.deepEqual(await headerSize(),listSize);
      assert.deepEqual(await typography('.follow-heading h1'), heading);
      assert.deepEqual(await typography('.export-toggle'), action);
      const label = await page.locator('.export-toggle span').boundingBox();
      const arrow = await page.locator('.export-toggle svg').boundingBox();
      assert(arrow.x >= label.x+label.width+4 && Math.abs(arrow.y+arrow.height/2-label.y-label.height/2)<1);
      const title = page.locator('.follow-heading h1');
      assert.equal(await title.getAttribute('title'),review.title);
      assert(await title.evaluate(el=>el.clientWidth<el.scrollWidth && getComputedStyle(el).textOverflow==='ellipsis'));
      await title.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await page.locator('.page-title span').waitFor();
      assert.deepEqual(await headerSize(),listSize);
      await page.keyboard.press('Escape');
      await page.locator('.page-title span').waitFor({state:'hidden'});
    }
    review.title = originalTitle;
    await page.setViewportSize({width:366,height:480});
    await open(time('13:50'), time('15:10'));
    assert.match(await header.textContent(), /17 December 2026.*13:50 – 15:10.*80 min/);
    assert.match(await card.locator('.brief-day').textContent(), /17Dec/);
    assert.equal(await card.locator('.brief-appointment b').textContent(), '14:00 – 15:00');
    assert.equal(await card.locator('.brief-appointment b').evaluate(el=>getComputedStyle(el).fontSize),'15px');
    await card.getByText('Recorded from 13:50 for 80 min').waitFor();
    await checkBar(0, 1, [-10/80,60/80,-10/80]);
    await page.locator('.export-toggle').click();
    const items = page.getByRole('menuitem');
    assert.deepEqual(await items.allTextContents(), ['Copy protocol','Save to OneNote']);
    assert.equal(await items.locator('svg[aria-hidden=true]').count(), 2);
    assert(await items.evaluateAll(nodes => nodes.every(el => {
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })), 'Export menu items must be visible and clickable above the protocol');
    await page.keyboard.press('End');
    assert(await items.last().evaluate(el=>document.activeElement===el));
    await page.keyboard.press('Escape');
    await tab(2);
    const more = page.locator('.detail-navigation .dots');
    async function editMeeting() {
      await more.click();
      await page.getByRole('menuitem',{name:'Edit meeting',exact:true}).click();
    }
    await more.click();
    assert.deepEqual(await items.allTextContents(), ['Edit meeting','Edit preparation','Outlook details','Delete meeting']);
    assert.equal(await items.locator('svg[aria-hidden=true]').count(), 4);
    assert.equal(await items.first().evaluate(el=>getComputedStyle(el).fontSize),'12px');
    await items.getByText('Edit preparation').click();
    await page.locator('.follow-preparation input:focus').waitFor();
    await page.locator('.follow-preparation').getByRole('button',{name:'Cancel'}).click();
    const prepCard=page.locator('.follow-preparation');
    const fill=prepCard.getByRole('button',{name:'Fill from Outlook'});
    assert.equal(await page.getByText('Read the summary').count(),0);
    assert.deepEqual(await prepCard.getByRole('button').allTextContents(),['Fill from Outlook','Add manually']);
    assert.equal(reads,0);
    await prepCard.getByRole('button',{name:'Add manually'}).click();
    const project=prepCard.locator('[data-initial]');
    await project.fill('Preserve draft');
    assert.equal(await page.locator('dialog[open],.brief-calendar').count(),0);
    assert(await page.locator('.brief-head').isVisible());
    await fill.click();
    const preview=prepCard.locator('.plan-preview');
    await preview.getByText('Current · Preserve draft').waitFor();
    assert(!(await preview.getByRole('checkbox',{name:'Customer or project'}).isChecked()));
    await preview.getByRole('checkbox',{name:'Background'}).uncheck();
    await preview.getByRole('button',{name:'Apply selection'}).click();
    assert.equal(await project.inputValue(),'Preserve draft');
    assert.equal(writes,0);
    await prepCard.getByRole('button',{name:'Save',exact:true}).click();
    await prepCard.getByText('Saved',{exact:true}).waitFor();
    assert.deepEqual(preparation,{project:'Preserve draft',agenda:'Budget'});
    assert.deepEqual(await prepCard.getByRole('button').evaluateAll(nodes=>nodes.map(n=>n.title)),['Fill from Outlook','Edit']);
    await fill.click();
    await preview.getByRole('button',{name:'Cancel'}).click();
    assert.equal(writes,1);
    assert.equal(reads,2);
    assert(await page.locator('.brief-calendar').isVisible());
    await editMeeting();
    const editor = page.getByRole('dialog',{name:'Edit meeting'});
    const title = editor.getByRole('textbox',{name:'Meeting title',exact:true});
    assert.equal(await title.inputValue(),event.title);
    await title.fill('Unsaved title');
    await editor.getByRole('textbox',{name:'Key points',exact:true}).fill('Unsaved overview.');
    assert.equal(await editor.getByRole('textbox',{name:'Discussion',exact:true}).inputValue(),draft.summary);
    assert.deepEqual(await editor.locator('.editor-jumps button').allTextContents(),['Key points','Decisions','Questions']);
    await editor.getByRole('button',{name:'Cancel'}).click();
    assert.equal(await page.getByRole('tab',{selected:true}).textContent(),'Context');
    assert.equal(await page.locator('.follow-heading h1').textContent(),event.title);
    assert.equal(draft.keyPoints,'The team approved a pilot. The date is open.');
    await tab(1);
    await more.click();
    await items.getByText('Outlook details').click();
    const details = page.getByRole('dialog',{name:'Outlook details'});
    await details.getByText('Planning').waitFor();
    await details.getByRole('button',{name:'Change Outlook meeting'}).click();
    await page.locator('.notes-calendar').getByRole('button',{name:'Cancel'}).click();
    await card.getByRole('button',{name:'Outlook',exact:true}).click();
    await details.getByRole('button',{name:'Done'}).click();
    const dateBox = await card.locator('.brief-day').boundingBox();
    const eventBox = await card.locator('.brief-appointment').boundingBox();
    assert.ok(dateBox.x + dateBox.width <= eventBox.x);
    assert.equal(await header.evaluate(el => el.lastElementChild.offsetTop === el.firstElementChild.offsetTop), true);
    for (const [start, end, offset, length, parts] of [
      ['13:45','14:45',0,60/75,[-15/75,45/75]],
      ['14:15','15:04',15/64,49/64,[45/64,-4/64]],
      ['14:15','14:45',15/60,30/60,[30/60]],
      ['14:00','15:00',0,1,[1]],
      ['15:15','15:30',75/90,15/90,[-15/90]],
    ]) {
      await open(time(start), time(end));
      assert.ok((await range.textContent()).endsWith(start+' – '+end));
      assert.equal(await card.locator('.brief-appointment b').textContent(), '14:00 – 15:00');
      await checkBar(offset, length, parts);
    }
    await open(time('14:00'), '');
    assert.doesNotMatch(await header.textContent(), /Invalid|NaN|15:00| min| – /);
    assert.equal(await bar.count(), 0);
    state.active = true;
    state.currentId = review.id;
    review.started = new Date(Date.now() - 120000).toISOString();
    await range.filter({ hasText:/now/ }).waitFor();
    await card.getByText(/Recording since/).waitFor();
    assert.doesNotMatch(await header.textContent(), / min/);
    state.active = false;
    state.currentId = null;
    review.calendarContext = null;
    review.calendarSelected = false;
    await open(time('13:50'), time('15:10'));
    assert.match(await header.textContent(), /13:50 – 15:10/);
    assert.equal(await card.locator('.brief-day').count(), 0);
    assert.equal(await bar.count(), 0);
    await more.click();
    assert.equal(await items.getByText('Outlook details').count(), 0);
    await page.keyboard.press('Escape');
    await card.getByRole('button').waitFor();
    review.calendarSelected = true;
    review.calendarContext = event;
    event.start = time('23:55');
    event.end = '2026-12-18T00:05:00+01:00';
    await open(time('23:50'), '2026-12-18T00:10:00+01:00');
    assert.match(await header.textContent(), /23:50.*18 Dec.*00:10.*20 min/);
    assert.equal(await header.evaluate(el => el.lastElementChild.offsetTop === el.querySelector('.brief-range').offsetTop), true);
    assert.match(await card.locator('.brief-appointment b').textContent(), /23:55.*18 Dec.*00:05/);
    await checkBar(0, 1, [-.25,.5,-.25]);
    await tab(1);
    const heading=page.locator('.follow-heading h1');
    assert.equal(await heading.evaluate(el=>getComputedStyle(el).overflowY),'hidden');
    assert.equal(await heading.getAttribute('title'),review.title);
    const summary = page.locator('.protocol-summary');
    const head = await page.locator('.brief-head').boundingBox();
    const body = page.locator('.page-scroll');
    assert((await body.boundingBox()).y >= head.y + head.height);
    const sections = summary.locator(':scope > section.surface');
    assert.deepEqual(await sections.locator('.section-title h2').allTextContents(),['Key points','Discussion','Decisions','Open questions']);
    assert.equal(await sections.count(),4);
    assert.equal(await summary.getByRole('button',{name:'Edit',exact:true}).count(),0);
    assert.deepEqual(await sections.evaluateAll(nodes => nodes.map(el =>
      el.querySelectorAll('.section-title button').length)),[0,0,1,1]);
    assert.ok(await sections.first().evaluate(el => {
      const top = el.getBoundingClientRect().top;
      const heading = el.querySelector('h2').getBoundingClientRect();
      const text = el.querySelector('.brief-key-points').getBoundingClientRect();
      return heading.top - top <= 12 && text.top - heading.bottom <= 8;
    }));
    assert.deepEqual(await summary.locator('.protocol-text p').evaluateAll(nodes=>
      nodes.map(el=>[getComputedStyle(el).fontWeight,getComputedStyle(el).fontSize])),[['600','13px'],['400','13px']]);
    assert.equal(await sections.evaluateAll(nodes => nodes.every((el,i) => {
      const gap = i && el.getBoundingClientRect().top - nodes[i-1].getBoundingClientRect().bottom;
      return el.scrollWidth <= el.clientWidth && (!i || (gap >= 10 && gap <= 12));
    })),true);
    assert.equal(await sections.nth(2).locator('li svg').count(),2);
    assert.equal(await sections.nth(3).locator('li svg').count(),1);
    assert.equal(await page.locator('.brief-key-points p').textContent(), draft.keyPoints);
    const jumps = sections.first().locator('.brief-jumps button');
    assert.deepEqual(await jumps.allTextContents(),['2 decisions','1 question']);
    assert.equal(await jumps.first().evaluate(el=>getComputedStyle(el).fontSize),'11px');
    for (const i of [0,1]) {
      await jumps.nth(i).click();
      assert(await body.evaluate(el=>el.scrollTop>0));
      assert.deepEqual(await page.locator('.brief-head').boundingBox(),head);
      assert(await page.locator('.notes-scroll').evaluate(el=>el.scrollHeight<=el.clientHeight));
      const target = sections.nth(i+2);
      assert.equal(await target.evaluate(el =>
        el === document.activeElement && el.getBoundingClientRect().top >= document.querySelector('.brief-head').getBoundingClientRect().bottom-1), true);
      await target.getByRole('button',{name:'Key points'}).click();
      assert(await sections.first().evaluate(el=>el===document.activeElement));
    }
    await editMeeting();
    const save = editor.getByRole('button',{name:'Save',exact:true});
    const y = (await save.boundingBox()).y;
    const shortcuts = editor.locator('.editor-jumps');
    const links = editor.locator('.editor-links');
    const lead = editor.getByRole('textbox',{name:'Key points',exact:true});
    const discussion = editor.getByRole('textbox',{name:'Discussion',exact:true});
    assert.deepEqual(await shortcuts.locator('button').allTextContents(),['Key points','Decisions','Questions']);
    assert.deepEqual(await links.locator('button').allTextContents(),['Decisions','Questions']);
    assert(await editor.locator('.editor-links button,.editor-jumps button').evaluateAll(nodes=>nodes.every(el=>getComputedStyle(el).fontSize==='11px')));
    assert.equal(await lead.inputValue(),draft.keyPoints);
    assert(await page.locator('.notes-navigation').isVisible());
    assert.equal(await page.locator('.brief-head, .detail-navigation, .local-tabs').count(),0);
    const nav = await page.locator('.notes-navigation').boundingBox();
    assert(Math.abs((await editor.boundingBox()).y - nav.y - nav.height) < 2);
    await lead.fill('An unsaved change.');
    await page.getByRole('button',{name:'Meetings',exact:true}).click();
    await page.locator('.follow-open').click();
    await editor.waitFor();
    assert.equal(await page.locator('.brief-head').count(),0);
    assert.equal(await lead.inputValue(),'An unsaved change.');
    await lead.fill(draft.keyPoints);
    assert.equal(await discussion.inputValue(),'Longer discussion. '.repeat(60));
    assert(await links.evaluate(el=>el.previousElementSibling.dataset.editorSection==='keyPoints' &&
      el.nextElementSibling.querySelector('textarea').value.startsWith('Longer discussion.')));
    for (const button of ['Questions','Decisions','Key points']) {
      await shortcuts.getByRole('button',{name:button,exact:true}).click();
      const box = editor.getByRole('textbox',{name:button,exact:true});
      assert(await box.evaluate(el=>el===document.activeElement &&
        el.getBoundingClientRect().top>=el.closest('form').querySelector('.editor-band').getBoundingClientRect().bottom &&
        el.getBoundingClientRect().top<innerHeight));
      assert.equal((await save.boundingBox()).y,y);
    }
    await editor.getByRole('button',{name:'Add decision'}).click();
    await editor.getByRole('textbox',{name:'Decisions 3'}).fill('Confirm the launch.');
    await editor.getByRole('button',{name:'Remove Decisions 1'}).click();
    await editor.getByRole('button',{name:'Add question'}).click();
    const question = editor.getByRole('textbox',{name:'Questions 2'});
    await question.fill('x'.repeat(8000));
    assert(await save.isDisabled());
    await question.fill('Which month?');
    assert.deepEqual(await shortcuts.locator('button').allTextContents(),['Key points','Decisions','Questions']);
    assert.equal((await save.boundingBox()).y,y);
    assert(await editor.evaluate(el=>el.scrollWidth===el.clientWidth));
    // The optimistic editor can reopen before the edit reaches the mock server.
    await lead.fill('The pilot is confirmed.\n\nTiming is open.');
    await discussion.fill('The team discussed two dates.\n\n- May\n- June');
    const [savedEdit] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/notes/sample/edit') &&
        response.request().method() === 'POST' && !!response.request().postDataJSON().text),
      save.click(),
    ]);
    assert.ok(savedEdit.ok());
    assert.equal(draft.keyPoints,'The pilot is confirmed.\n\nTiming is open.');
    assert.equal(draft.summary,'The team discussed two dates.\n\n- May\n- June');
    await editor.waitFor({state:'hidden'});
    assert(await page.locator('.detail-navigation').isVisible());
    assert.equal(await page.getByRole('tab').count(),3);
    assert.equal(await page.locator('.brief-key-points p').count(),2);
    assert.equal(await summary.locator('.brief-discussion li').count(),2);
    assert.equal(await summary.locator('.brief-discussion li svg').count(),0);
    await editMeeting();
    assert.equal(await lead.inputValue(),draft.keyPoints);
    assert.equal(await discussion.inputValue(),draft.summary);
    assert.equal(await editor.getByRole('textbox',{name:'Decisions 2'}).inputValue(),'Confirm the launch.');
    assert.equal(draft.decisions,'- Collect feedback.\n- Confirm the launch.');
    assert.equal(draft.openQuestions,'- Which team?\n- Which month?');
    await links.getByRole('button',{name:'Questions'}).click();
    const firstQuestion = editor.getByRole('textbox',{name:'Questions',exact:true});
    assert(await firstQuestion.evaluate(el=>el===document.activeElement));
    await firstQuestion.fill('');
    await question.fill('');
    assert.deepEqual(await links.locator('button').allTextContents(),['Decisions']);
    await links.getByRole('button',{name:'Decisions'}).click();
    await editor.getByRole('textbox',{name:'Decisions',exact:true}).fill('');
    await editor.getByRole('textbox',{name:'Decisions 2'}).fill('');
    assert.equal(await links.count(),0);
    assert.deepEqual(await shortcuts.locator('button').allTextContents(),['Key points','Decisions','Questions']);
    await discussion.fill('Discard these changes.');
    await lead.fill('New introduction.\n\nMore detail.');
    await lead.press('Tab');
    assert.equal(await lead.inputValue(),'New introduction.\n\nMore detail.');
    assert.equal(await discussion.inputValue(),'Discard these changes.');
    await page.keyboard.press('Escape');
    await editor.waitFor({state:'hidden'});
    assert(await page.locator('.detail-navigation').isVisible());
    assert.equal(await page.getByRole('tab').count(),3);
    assert.equal(await page.locator('.brief-jumps button').count(),2);
    assert.equal(draft.keyPoints,'The pilot is confirmed.\n\nTiming is open.');
    assert.equal(draft.summary,'The team discussed two dates.\n\n- May\n- June');
    await tab(2);
    await page.locator('.brief-progress button').click();
    await page.locator('.brief-form textarea').fill('Review dates');
    await page.locator('.brief-form button.primary').click();
    await page.locator('.brief-task').getByText('Review dates').waitFor();
    assert.ok((await page.locator('.brief-owner').boundingBox()).height < 30);
    await page.locator('.brief-fields button').first().click();
    await page.locator('.brief-form input[type=date]').fill('2026-12-24');
    await page.locator('.brief-form button.primary').click();
    await page.locator('.brief-fields button').filter({ hasText:'24 Dec' }).waitFor();
    assert.equal(draft.tasks[0].due, '2026-12-24');
    await page.locator('.brief-owner select').selectOption('__edit');
    await page.locator('dialog[open] .new-person').waitFor();
    await page.keyboard.press('Escape');
    await editMeeting();
    await title.fill('Updated meeting');
    await lead.fill('New overview. The dates are set.');
    await save.click();
    await page.getByRole('heading',{name:'Updated meeting',exact:true}).waitFor();
    assert.match(await page.getByRole('tab',{selected:true}).textContent(),/Tasks/);
    await tab(1);
    await page.locator('.brief-key-points').getByText('New overview. The dates are set.').waitFor();
    const completeDraft = {...draft};
    Object.assign(draft,{keyPoints:'  ',decisions:'',openQuestions:'1. Which month?'});
    await open(time('14:00'),time('14:45'));
    await tab(1);
    assert.deepEqual(await sections.locator('h2').allTextContents(),['Discussion','Open questions']);
    assert.deepEqual(await jumps.allTextContents(),['1 question']);
    await jumps.first().click();
    assert(await sections.last().evaluate(el=>el===document.activeElement));
    await sections.last().getByRole('button',{name:'Discussion'}).click();
    assert.equal(await sections.first().locator('.section-title button').count(),0);
    draft.summary='';
    await open(time('14:00'),time('14:45'));
    await tab(1);
    assert.deepEqual(await sections.locator('h2').allTextContents(),['Open questions']);
    assert.equal(await jumps.count(),0);
    assert.deepEqual(await sections.locator('li').allTextContents(),['Which month?']);
    assert.equal(await sections.getByRole('button').count(),0);
    draft.openQuestions='';
    await open(time('14:00'),time('14:45'));
    await tab(1);
    assert.equal(await sections.count(),0);
    await summary.getByText('No summary available.').waitFor();
    assert.equal(await summary.getByRole('button').count(),0);
    await editMeeting();
    await editor.waitFor();
    await page.keyboard.press('Escape');
    await editor.waitFor({state:'hidden'});
    Object.assign(draft,completeDraft);
    review.language='de';
    await open(time('14:00'),time('14:45'));
    await tab(1);
    state.options.uiLanguage = 'de';
    await page.getByRole('tab', {name:'Kontext'}).waitFor();
    assert.deepEqual(await sections.locator('h2').allTextContents(),['Das Wichtigste','Gesprächsverlauf','Entscheidungen','Offene Fragen']);
    const rows = await page.getByRole('tab').evaluateAll(nodes => nodes.map(n => n.offsetTop));
    assert.equal(rows.length, 3);
    assert.equal(new Set(rows).size, 1);
    await more.click();
    await items.getByText('Meeting bearbeiten',{exact:true}).click();
    await page.getByRole('dialog',{name:'Meeting bearbeiten'}).getByRole('button',{name:'Abbrechen'}).click();
    assert.deepEqual(errors, []);
    console.log('Briefing passed: recording header, Outlook date and times, missing end, midnight, summary jumps, task creation and compact German tabs.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
