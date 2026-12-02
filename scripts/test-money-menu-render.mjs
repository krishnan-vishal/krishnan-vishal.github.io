import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { findChromiumExecutable } from './find-chromium.mjs'

const root = resolve(import.meta.dirname, '..')
const source = readFileSync(join(root, 'index.html'), 'utf8')
const token = '<div class="mega-menu mega-menu--headed mega-menu--wide gpir-money-markets-menu">'
const start = source.indexOf(token)
assert.ok(start > 0, 'Money Movement Markets menu must exist')
const end = source.indexOf('<li class="nav-item-mega">', start)
assert.ok(end > start, 'next main menu must exist')
const fragment = source.slice(start, end)
const browser = findChromiumExecutable()
const tmp = mkdtempSync(join(tmpdir(), 'gpir-markets-'))
const measurement = `
try { (function() {
  const menu = document.querySelector('.gpir-money-markets-menu')
  const cols = [...menu.querySelectorAll('.mega-menu-inner--headed > .mega-col--headed')]
  const root = menu.getBoundingClientRect()
  const get = selector => {
    const el = menu.querySelector(selector)
    if (!el) throw Error('Cannot find '+selector)
    const b = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return {left:b.left, right:b.right, fontSize:parseFloat(style.fontSize),
      textAlign:style.textAlign, width:b.width, height:b.height}
  }
  const pairs = [
    ['Global Market header/link',
      '.mega-col--headed:nth-child(1) > .mega-col-header .mega-col-heading strong',
      'a[href="/global-and-cross-border-payments-market-intelligence-report/"] strong'],
    ['Country-Dashboards header/region',
      '.mega-col--headed:nth-child(2) > .mega-col-header .mega-col-heading strong',
      '.mega-col--headed:nth-child(2) .gpir-region-entry > a strong'],
    ['Digital Currency header/first item',
      '.mega-col--headed:nth-child(3) .mega-col-header .mega-col-heading strong',
      '.mega-col--headed:nth-child(3) .mega-item-soon strong'],
    ['Stable Coin subtitle/C2C dashboard',
      '.gpir-currency-topic-label',
      'a[href="/vk-gpir-stbl-c2c-2026-001/"] strong'],
    ['Corporate Flows subtitle/dashboard',
      '.gpir-approved-domain-label',
      'a[href="/corporate-chains-powering-global-money-transfers-c2a-v1-140-7-2026/"] strong'],
    ['Europe region/disclosure',
      '.gpir-existing-region[data-gpir-region="SEPA/Europe"] > a strong',
      '.gpir-existing-region[data-gpir-region="SEPA/Europe"] > details > summary']
  ]
  const measures = pairs.map(([name,parent,child]) => {
    const a = get(parent), b = get(child)
    return {name, parentLeft:Math.round(a.left*10)/10, childLeft:Math.round(b.left*10)/10,
      dx:Math.round((b.left-a.left)*10)/10}
  })
  const dashboard = get('a[href="/vk-gpir-stbl-c2c-2026-001/"] strong')
  const caption = get('a[href="/vk-gpir-stbl-c2c-2026-001/"] small')
  const columnRects = cols.map(x=>{const b=x.getBoundingClientRect();return {left:b.left,right:b.right,width:b.width}})
  const region = menu.querySelector('.gpir-region-entry > a > strong')
  const regionLink = menu.querySelector('.gpir-region-entry > a')
  const country = menu.querySelector('.gpir-country-disclosure > summary.gpir-approved-domain-label')
  if (!region || !regionLink || !country) throw Error('REGIONAL_MARKER_TARGET_MISSING')
  const regionMarker = getComputedStyle(region,'::before')
  const anchorMarker = getComputedStyle(regionLink,'::before')
  const countryMarker = getComputedStyle(country,'::before')
  const markers = {
    regionPosition:regionMarker.position,
    regionDisplay:regionMarker.display,
    regionWidth:parseFloat(regionMarker.width),
    anchorContent:anchorMarker.content,
    countryPosition:countryMarker.position,
    countryDisplay:countryMarker.display,
    countryWidth:parseFloat(countryMarker.width),
  }
  const report = {columns:cols.length, width:root.width, measures, dashboard,
    caption, columnRects, markers}
  const pre=document.createElement('pre'); pre.id='gpir-layout-report'
  pre.textContent=btoa(JSON.stringify(report));document.body.appendChild(pre)
}()) } catch (error) { const p=document.createElement('pre'); p.id='gpir-layout-report'; p.textContent=btoa(JSON.stringify({error:String(error)})); document.body.appendChild(p); }
`
const fixture = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${pathToFileURL(join(root, 'assets/css/header.css'))}">
<style>
html, body {margin:0; padding:0; background:white; width:1440px;}
#main-nav {display:block;position:static;width:1200px;margin:0 auto;}
#main-nav > ul {display:block;list-style:none;padding:0;margin:0;}
#main-nav .mega-menu {display:block!important;position:static!important;
visibility:visible!important;opacity:1!important;transform:none!important;
width:1160px!important;min-width:1160px!important;max-width:none!important;
height:auto!important;margin:0!important;z-index:1!important;}
#main-nav .mega-menu-inner {display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr))!important;
width:100%!important;max-height:none!important;overflow:visible!important;padding:18px!important;}
</style></head><body><nav class="main-nav" id="main-nav"><ul><li class="nav-item-mega is-open">
${fragment}</ul></nav><script>${measurement}</script></body></html>`
const filename=join(tmp,'market-menu.html')
writeFileSync(filename, fixture)
try {
  // The CI runner can stall before Chrome starts, independently of any
  // rendered layout. Use a fresh profile and allow exactly one bounded retry
  // for process-startup timeouts. Real layout/assertion errors still fail.
  let output
  for (let attempt=0; attempt<2; attempt++) {
    try {
      output=execFileSync(browser,[
        '--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
        '--no-first-run','--no-default-browser-check','--disable-background-networking',
        '--disable-extensions','--allow-file-access-from-files','--hide-scrollbars',
        '--user-data-dir='+join(tmp,'chrome-profile-'+attempt),
        '--window-size=1440,950','--virtual-time-budget=2000',
        '--dump-dom',pathToFileURL(filename).href
      ],{encoding:'utf8',timeout:45000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','ignore']})
      break
    } catch (error) {
      if (error?.code !== 'ETIMEDOUT' || attempt !== 0) throw error
      process.stderr.write('Chrome startup timed out; retrying once with isolated profile.\\n')
    }
  }
  const found=output.match(new RegExp('<pre id="gpir-layout-report">([A-Za-z0-9+/=]+)</pre>'))
  assert.ok(found,'Chrome did not return computed layout measurements')
  const result=JSON.parse(Buffer.from(found[1],'base64').toString('utf8'))
  assert.ok(!result.error,'Rendered menu measurement error: '+result.error)
  assert.equal(result.markers.regionPosition,'static','region bullet must stay in text flow')
  assert.equal(result.markers.countryPosition,'static','country bullet must stay in text flow')
  assert.equal(result.markers.regionDisplay,'inline-block')
  assert.equal(result.markers.countryDisplay,'inline-block')
  assert.ok(result.markers.regionWidth>=6 && result.markers.regionWidth<=8)
  assert.ok(result.markers.countryWidth>=6 && result.markers.countryWidth<=8)
    assert.equal(result.columns,3,'the menu retains three columns')
  for(const measure of result.measures) {
    const nested = measure.name === 'Stable Coin subtitle/C2C dashboard'
    assert.ok(nested ? (measure.dx >= 0 && measure.dx <= 48) : Math.abs(measure.dx)<=3,
      measure.name+' has unexpected parent-child horizontal offset '+measure.dx+'px')
  }
  assert.ok(Math.abs(result.dashboard.fontSize-13)<=0.5,'dashboard font must be 13px')
  assert.ok(Math.abs(result.caption.fontSize-11.5)<=0.5,'description font must be 11.5px')
  assert.equal(result.dashboard.textAlign,'left')
  assert.equal(result.caption.textAlign,'left')
  for(const col of result.columnRects)assert.ok(col.width>240,'every column must be readable')
  process.stdout.write('Rendered GPIR Money Movement layout PASS: '+JSON.stringify(result.measures)+'\\n')
} finally {
  rmSync(tmp,{recursive:true,force:true})
}
