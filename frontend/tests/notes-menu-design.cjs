const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const serveDist = require('./serve-dist.cjs')

async function measure(nav) {
  return nav.evaluate(el => {
    const metrics = node => {
      const css = getComputedStyle(node)
      const rect = node.getBoundingClientRect()
      return Object.fromEntries(['fontFamily','fontSize','fontWeight','lineHeight','padding','margin','gap','borderRadius'].map(k => [k, css[k]])
        .concat([['width',rect.width], ['height',rect.height], ['x',rect.x], ['y',rect.y]]))
    }
    const root = getComputedStyle(el)
    return { padding:root.padding, gap:root.gap, tabs:[...el.querySelectorAll(':scope > button')].map(metrics) }
  })
}

;(async () => {
  const server = await serveDist()
  const browser = await chromium.launch({channel:'msedge'})
  try {
    const page = await browser.newPage()
    const reference = await browser.newPage()
    const state = {storagePath:"C:/Synthetic", autoStart:false, enabled:true, compact:true, active:false, reviews:[], health:'ok', uiView:'meeting', uiRequest:1,
      options:{managed:true, setupComplete:true, onboardingComplete:true, uiLanguage:'en'}}
    await page.route('**/api/**', route => route.fulfill({json:new URL(route.request().url()).pathname === '/api/notes' ? state : {ok:true}}))
    fs.mkdirSync('reports',{recursive:true})
    for (const width of [400,469,905]) for (const lang of ['de','en']) {
      state.options.uiLanguage = lang
      await page.setViewportSize({width,height:750})
      // The desktop mockup shows a compact horizontal menu even when its preview
      // occupies only one column of the wider comparison page.
      await reference.setViewportSize({width:905,height:750})
      await page.goto(`http://127.0.0.1:${server.address().port}/?view=notes&lang=${lang}`)
      const nav = page.locator('.recorder-navigation:visible')
      await nav.locator('.language-flag').waitFor()
      await reference.goto(pathToFileURL(path.resolve(__dirname,'fixtures/approved-mockup/menu.html')).href)
      await reference.locator('body').evaluate((body, width) => { body.style.width = width + 'px' }, width)
      await page.locator('.language-toggle:visible[aria-label*="'+(lang==='en'?'English':'Deutsch')+'"]').waitFor()
      if (lang==='de') await reference.locator('.sidebar button').evaluateAll(tabs => tabs.forEach((tab,i)=>tab.textContent=['Recorder','Meetings','Einstellungen','Hilfe','Nutzung'][i]))
      const actual=await measure(nav), expected=await measure(reference.locator('.sidebar'))
      await nav.screenshot({path:`reports/menu-${lang}-${width}-app.png`})
      await reference.locator('.sidebar').screenshot({path:`reports/menu-${lang}-${width}-mockup.png`})
      assert.deepEqual(actual, expected, 'Tab metrics at '+width+' CSS pixels')
    }
    console.log('All five menu tabs match mockup typography, spacing and bounds at 400, 469 and 905 CSS pixels.')
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)) }
})().catch(err=>{console.error(err);process.exitCode=1})
