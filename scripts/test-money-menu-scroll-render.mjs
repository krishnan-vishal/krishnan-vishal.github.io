import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { findChromiumExecutable } from './find-chromium.mjs'

const root = resolve(import.meta.dirname, '..')
const source = readFileSync(join(root, 'index.html'), 'utf8')
const controller = readFileSync(join(root, 'assets/js/script.js'), 'utf8')
const stylesheet = readFileSync(join(root, 'assets/css/header.css'), 'utf8')
const openStart = controller.indexOf('const open = () =>')
const openEnd = controller.indexOf('const close = () =>', openStart)
assert.ok(openStart >= 0 && openEnd > openStart, 'existing navigation open controller')
const openHandler = controller.slice(openStart, openEnd)
assert.ok(openHandler.includes('[menu, menuScrollRegion, ...menu.querySelectorAll('),
  'all menu scroll surfaces include the outer panel and inner scroll region')
assert.ok(openHandler.includes('":scope > .mega-menu-inner > .mega-col--headed"'),
  'all independent Markets columns must reset alongside other menus')
assert.match(openHandler, /region\.scrollTop = 0;\s*region\.scrollLeft = 0;/,
  'reopening resets both scroll axes before showing menu')
assert.match(stylesheet, /#main-nav \.mega-menu,\s*#main-nav \.mega-menu-inner,\s*#main-nav \.mega-menu-inner--headed\s*\{\s*scroll-behavior: auto;/,
  'scrollable Regulatory outer menu and inner region reset immediately')
const start = source.indexOf('<div class="mega-menu mega-menu--headed mega-menu--wide gpir-money-markets-menu">')
const end = source.indexOf('<li class="nav-item-mega">', start)
assert.ok(start > 0 && end > start, 'Money Movement Markets fragment exists')
const fragment = source.slice(start, end)
const temp = mkdtempSync(join(tmpdir(), 'gpir-scroll-gate-'))
const script = String.raw`(() => {
 const menu = document.querySelector('.gpir-money-markets-menu')
 const inner = menu.querySelector('.mega-menu-inner--headed')
 const cols = [...inner.children].filter(el => el.classList.contains('mega-col--headed'))
 const css = el => getComputedStyle(el)
 const before = cols.map(el => ({top:el.getBoundingClientRect().top,scrollTop:el.scrollTop,
   scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,overflow:css(el).overflowY}))
 cols[0].scrollTop=350
 const after = cols.map(el => ({top:el.getBoundingClientRect().top,scrollTop:el.scrollTop}))
 const report = {columns:cols.length,containerOverflow:css(inner).overflowY,before,after}
 const output=document.createElement('pre');output.id='gpir-scroll-report'
 output.textContent=btoa(JSON.stringify(report));document.body.appendChild(output)
})()`
const fixture = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pathToFileURL(join(root,'assets/css/header.css')).href}">
<style>
body{margin:0}
#main-nav .mega-menu{display:block!important;position:static!important;visibility:visible!important;
opacity:1!important;transform:none!important;width:1120px!important;max-width:none!important}
</style></head><body><nav id="main-nav" class="main-nav"><ul><li class="nav-item-mega is-open">
${fragment}</ul></nav><script>${script}</script></body></html>`
const file = join(temp,'scroll.html')
writeFileSync(file, fixture)
try {
 const browser = findChromiumExecutable()
 const dom = execFileSync(browser,['--headless','--no-sandbox','--disable-gpu',
   '--disable-dev-shm-usage','--allow-file-access-from-files',
   '--window-size=1440,900','--virtual-time-budget=1500','--dump-dom',
   pathToFileURL(file).href], {encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','ignore']})
 const m = dom.match(/<pre id="gpir-scroll-report">([A-Za-z0-9+/=]+)<\/pre>/)
 assert.ok(m,'Chromium scroll measurement missing')
 const d = JSON.parse(Buffer.from(m[1],'base64').toString('utf8'))
 assert.equal(d.columns,3)
 assert.equal(d.containerOverflow,'hidden','shared scrollbar must not displace short columns')
 assert.equal(d.before[0].overflow,'auto','long column has its own scroll region')
 assert.ok(d.before[0].scrollHeight > d.before[0].clientHeight + 100,'first column has real overflow')
 assert.equal(d.after[0].scrollTop,350,'long first column scrolls independently')
 for(let i=1;i<3;i++){
  assert.equal(d.before[i].overflow,'auto','other column remains its own accessible scroll region')
  assert.equal(d.after[i].scrollTop,0,'other column must not scroll with first')
  assert.equal(d.after[i].top,d.before[i].top,'other column must stay visibly anchored')
 }
 console.log('GPIR_MARKETS_INDEPENDENT_COLUMN_SCROLL_VERIFIED')
} finally { rmSync(temp,{recursive:true,force:true}) }
