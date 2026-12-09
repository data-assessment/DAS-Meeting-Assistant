const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')
const serveDist = require('./serve-dist.cjs')

async function run() {
  const server = await serveDist()
  const browser = await chromium.launch({channel:'msedge', headless:true})
  const base = 'http://127.0.0.1:' + server.address().port
  try {
    for (const [lang, width, managed] of [['de',400,true], ['en',469,false]]) {
      const page = await browser.newPage({viewport:{width,height:520}})
      page.setDefaultTimeout(12000)
      const state = {compact:true,health:'ok',enabled:true,active:false,reviews:[],uiView:'meeting',uiRequest:1,
        currentId:null,autoStart:false,error:'',storagePath:'C:/Synthetic',usageEnabled:true,
        options:{managed,hasChatKey:true,hasSpeechKey:true,setupComplete:true,onboardingComplete:true,uiLanguage:lang}}
      const schema = [{group:'Jira', fields:[{key:'JIRA_ENABLED', type:'bool', label:'Enable Jira'},
        {key:'JIRA_SERVICE_DESK_KEY',type:'text',label:'Project key',visibleWhenEquals:{key:'JIRA_ENABLED',value:'true'}}]},
        {group:'Local storage and recording',fields:[{key:'AUDIO_DIR',type:'text',label:'Recording folder'}]}]
      if (!managed) schema.push({group:'Azure OpenAI — primary connection',fields:[{key:'AOAI_API_KEY',type:'secret',label:'API key'}]})
      const values = {JIRA_ENABLED:false,JIRA_SERVICE_DESK_KEY:'DEMO',AUDIO_DIR:'recordings'}
      const posts = []
      const errors = []
      page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
      function articles(language) {
        const dir=path.resolve(__dirname,'../../docs/app',language === 'de' ? 'de' : '')
        return JSON.parse(fs.readFileSync(path.join(dir,'index.json'),'utf8')).map(doc=>({
          ...doc,content:fs.readFileSync(path.join(dir,doc.id+'.md'),'utf8')
        }))
      }
      await page.route('**/api/**', route=>{
        const req=route.request(), url=new URL(req.url())
        let json={ok:true}
        if (url.pathname==='/api/notes') json=state
        if (url.pathname==='/api/notes/ui-language') state.options.uiLanguage=req.postDataJSON().language
        if (url.pathname==='/api/docs') json={ok:true,docs:articles(url.searchParams.get('lang'))}
        if (url.pathname==='/api/settings') {
          if (req.method()==='POST') {
            posts.push(req.postDataJSON().values)
            Object.assign(values,posts.at(-1))
          } else json={schema,values,secretsSet:{AOAI_API_KEY:true},envInfo:{managedBuild:managed}}
        }
        if (url.pathname==='/api/notes/insights/next') json={ok:true,editable:true,context:{}}
        if (url.pathname==='/api/devices') json={devices:[]}
        return route.fulfill({json})
      })
      const de=lang==='de'
      const nav=page.locator('.recorder-navigation:visible')
      await page.goto(base+'/?view=notes&lang='+lang)
      await nav.getByRole('button',{name:de?'Einstellungen':'Settings',exact:true}).click()
      await page.locator('[data-settings-detail=advanced]').click()
      const ui=page.locator('.advanced-page')
      const search=ui.getByRole('searchbox')
      await ui.getByRole('button',{name:'Jira',exact:true}).click()
      const checkbox=ui.getByRole('checkbox')
      assert.equal(await ui.getByLabel(de?'Projektschlüssel':'Project key',{exact:true}).count(),0)
      await checkbox.check()
      const key=ui.getByLabel(de?'Projektschlüssel':'Project key',{exact:true})
      await key.fill('OPS')
      await search.fill('JIRA_SERVICE_DESK_KEY')
      assert.equal(await key.inputValue(),'OPS')
      assert.equal(await ui.getByRole('checkbox').count(),0)
      await search.fill('xyz_no_match')
      await ui.getByRole('status').waitFor()
      await search.fill('')
      if (!managed) {
        await search.fill('AOAI_API_KEY')
        assert.equal(await ui.locator('input[type=password]').inputValue(),'')
      } else {
        assert.equal(await ui.getByRole('button',{name:/Azure OpenAI/}).count(),0)
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      await ui.getByRole('button',{name:de?'Speichern':'Save',exact:true}).click()
      await page.locator('[data-settings-detail=advanced]').waitFor()
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('.reference-settings input')).some(input=>input.value==='OPS'))
      assert.deepEqual(posts,[{JIRA_ENABLED:true,JIRA_SERVICE_DESK_KEY:'OPS'}])
      await nav.getByRole('button',{name:de?'Hilfe':'Help',exact:true}).click()
      const help=page.locator('.docs-dialog'), sidebar=help.locator('.docs-nav'), reader=help.locator('.docs-panel')
      for (const doc of articles(lang)) {
        await sidebar.getByRole('button').filter({hasText:doc.title}).click()
        await reader.getByRole('heading',{name:doc.title,exact:true}).waitFor()
      }
      assert.equal(await help.getByRole('button',{name:de?'Schließen':'Close',exact:true}).count(),0)
      const left=await sidebar.boundingBox(), right=await reader.boundingBox()
      assert(left.x + left.width <= right.x)
      await help.getByRole('searchbox').fill('Dataverse')
      assert(await sidebar.getByRole('button').count()>0)
      assert(await sidebar.getByRole('button').count()<articles(lang).length)
      await help.getByRole('searchbox').fill('xyz_no_match')
      assert.equal(await sidebar.getByRole('button').count(),0)
      await help.getByRole('status').waitFor()
      await help.getByRole('searchbox').fill('')
      const privacy=articles(lang).find(doc=>doc.id==='privacy')
      await sidebar.getByRole('button').filter({hasText:privacy.title}).click()
      await page.locator('.language-switch:visible .language-toggle').click()
      await page.getByRole('menuitemradio',{name:de?'English':'Deutsch',exact:true}).click()
      await reader.getByRole('heading',{name:articles(de?'en':'de').find(doc=>doc.id==='privacy').title,exact:true}).waitFor()
      await nav.getByRole('button',{name:'Recorder',exact:true}).click()
      await page.goto(base+'/?view=docs&lang='+lang)
      await page.locator('.docs-panel h1').waitFor()
      assert(await page.locator('.docs-dialog .settings-foot button').isVisible())
      assert.deepEqual(errors,[])
      await page.close()
    }
    console.log('Advanced settings field search, conditional inputs, changed-only saves, Help topics, language switch and both Help entry points passed.')
  } finally {
    await browser.close()
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
