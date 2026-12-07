import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { findChromiumExecutable } from './find-chromium.mjs'
const root=resolve(import.meta.dirname,'..')
const html=readFileSync(join(root,'index.html'),'utf8')
const names=['Money Movement','Payment Infra Library','Payment Intelligence']
const menus=names.map(name=>{const at=html.indexOf('<span>'+name+'</span>');assert.ok(at>0,name);const start=html.indexOf('<div class="mega-menu mega-menu--headed mega-menu--wide',at);const end=html.indexOf('<li class="nav-item-mega">',start);assert.ok(start>0&&end>start,name);return html.slice(start,end)})
const menuCss=readFileSync(join(root,'assets/css/header.css'),'utf8')
assert.match(menuCss, /#main-nav \.mega-menu-inner,\s*#main-nav \.mega-menu-inner--headed\s*\{\s*scroll-behavior: auto;/, 'all navigation panels reset their shared scroll positions without smooth animation')
const browser=findChromiumExecutable()
const temp=mkdtempSync(join(tmpdir(),'gpir-font-gate-'))
const measurement=String.raw`(() => {
 const cases=[
 ['market header','.gpir-money-markets-menu .mega-col-heading strong'],
 ['market regular','.gpir-money-markets-menu a[href="/global-and-cross-border-payments-market-intelligence-report/"] strong'],
 ['market placeholder','.gpir-money-markets-menu .mega-item-soon strong'],
 ['infra header','.gpir-payment-infra-menu .mega-col-heading strong'],
 ['infra placeholder','.gpir-payment-infra-menu .mega-item-soon strong'],
 ['library header','.gpir-payment-library-menu .mega-col-heading strong'],
 ['library placeholder','.gpir-payment-library-menu .mega-item-soon strong']
 ];
 const out=cases.map(([name,selector])=>{const el=document.querySelector(selector);if(!el)throw Error(name+' missing');const c=getComputedStyle(el);return {name,font:parseFloat(c.fontSize),weight:c.fontWeight,line:parseFloat(c.lineHeight),align:c.textAlign}});
 const pobo=[...document.querySelectorAll('.gpir-payment-library-menu .mega-item-soon strong')].find(x=>x.textContent.trim()==='POBO');
 if(!pobo)throw Error('Library POBO missing');const cs=getComputedStyle(pobo);out.push({name:'library POBO',font:parseFloat(cs.fontSize),weight:cs.fontWeight,line:parseFloat(cs.lineHeight),align:cs.textAlign});
 const descriptions=['.gpir-money-markets-menu .mega-item-soon small','.gpir-payment-infra-menu .mega-item-soon small','.gpir-payment-library-menu .mega-item-soon small'].map(selector=>{const e=document.querySelector(selector);if(!e)throw Error(selector);const c=getComputedStyle(e);return {font:parseFloat(c.fontSize),weight:c.fontWeight,line:parseFloat(c.lineHeight)}});
 const p=document.createElement('pre');p.id='font-gate-result';p.textContent=btoa(JSON.stringify({out,descriptions}));document.body.appendChild(p);
})()`
const fixture='<!DOCTYPE html><html><head><meta charset="utf-8"><link rel="stylesheet" href="'+pathToFileURL(join(root,'assets/css/header.css')).href+'"><style>#main-nav .mega-menu {display:block!important;position:static!important;visibility:visible!important;opacity:1!important;transform:none!important;width:1150px!important;height:auto!important;}#main-nav .mega-menu-inner {display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr))!important;max-height:none!important;overflow:visible!important;}</style></head><body><nav id="main-nav" class="main-nav"><ul>'+menus.map(m=>'<li class="nav-item-mega">'+m).join('')+'</ul></nav><script>'+measurement+'</script></body></html>'
const file=join(temp,'typography.html');writeFileSync(file,fixture)
try{
 const dom=execFileSync(browser,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--allow-file-access-from-files','--window-size=1440,950','--virtual-time-budget=1500','--dump-dom',pathToFileURL(file).href],{encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','ignore']})
 const m=dom.match(new RegExp('<pre id="font-gate-result">([A-Za-z0-9+/=]+)</pre>'))
 assert.ok(m,'Chromium returned no font measurements')
 const report=JSON.parse(Buffer.from(m[1],'base64').toString('utf8'))
 for(const x of report.out){const header=x.name.includes('header');const expected=header?15:13;assert.equal(x.weight,header?'700':'600',x.name+' weight');assert.equal(x.line,header?22:20,x.name+' line height');assert.ok(Math.abs(x.font-expected)<0.51,x.name+' '+x.font+' not '+expected);assert.equal(x.align,'left',x.name+' alignment')}
 for(const x of report.descriptions){assert.equal(x.font,12,'description font');assert.equal(x.weight,'400','description weight');assert.equal(x.line,18,'description line height')}
 console.log('GPIR consolidated menu rendered typography PASS: '+JSON.stringify(report))
}finally{rmSync(temp,{recursive:true,force:true})}
