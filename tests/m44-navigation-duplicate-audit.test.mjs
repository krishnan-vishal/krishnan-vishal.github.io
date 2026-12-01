import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { detectNavigationDuplicates } from '../scripts/m44/navigation-duplicate-audit.mjs'

const dash='/global-b2b-cross-border-money-movement-dashboard-10-07-2026/'
const chapter='/pages/chapters/trade-payments.html'
test('M44 flags competing B2B topic links but never edits or auto-approves',()=>{
 const html='<section class="gpir-approved-taxonomy-section" aria-label="Global B2B Payments (SME &amp; Trade)"><ul>'+
 '<li><a href="'+chapter+'"><strong>Trade Payments (B2B)</strong></a></li>'+
 '<li><a href="'+dash+'"><strong>Global B2B Cross-Border Payments</strong></a></li></ul></section>'
 const r=detectNavigationDuplicates(html,[dash])
 assert.equal(r.length,1)
 assert.equal(r[0].reason,'B2B_TRADE_RESEARCH_DASHBOARD_OVERLAP')
 assert.equal(r[0].approvalRequired,true)
 assert.equal(r[0].decision,'OWNER_REVIEW')
 assert.equal(r[0].mutationsApplied,0)
 assert.equal(r[0].research.href,chapter)
 assert.equal(r[0].dashboard.href,dash)
 assert.ok(html.includes(chapter),'original content not mutated')
})
test('unrelated research is preserved and is not flagged as a duplicate',()=>{
 const html='<section class="gpir-approved-taxonomy-section" aria-label="Global B2B Payments (SME &amp; Trade)"><ul>'+
 '<li><a href="/pages/chapters/education-payments.html"><strong>Education Payments</strong></a></li>'+
 '<li><a href="'+dash+'"><strong>Global B2B Cross-Border Payments</strong></a></li></ul></section>'
 assert.deepEqual(detectNavigationDuplicates(html,[dash]),[])
})
test('approved B2B consolidation: one primary nav link and independent related-research link remain',async()=>{
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8')
 const start=html.indexOf('aria-label="Global B2B Payments (SME &amp; Trade)"')
 const section=html.slice(start,html.indexOf('</section>',start))
 assert.ok(start>=0)
 assert.equal(section.split('href="'+dash+'"').length-1,1)
 assert.ok(section.includes('<strong>Global B2B Cross-Border Payments</strong>'))
 assert.ok(!section.includes('<strong>Trade Payments (B2B)</strong>'))
 assert.ok(!section.includes('gpir-approved-domain-label">B2B'))
 assert.ok(section.includes('Education Payments'))
 const page=await readFile(new URL('../global-b2b-cross-border-money-movement-dashboard-10-07-2026/index.html',import.meta.url),'utf8')
 const renderer=await readFile(new URL('../scripts/m35/contentful-publication-renderer.js',import.meta.url),'utf8')
 const titleMap=JSON.parse(await readFile(new URL('../scripts/m35/approved-reader-title-map.json',import.meta.url),'utf8'))
 assert.equal(titleMap.titles[dash],'Global B2B Cross-Border Payments')
 assert.ok(page.includes('href="/global-trade-payments-industry-b2b-gpir-research-fintechoisis/"'))
 assert.ok(page.includes('aria-label="Related research"'))
 assert.ok(renderer.includes('relatedTradeResearch'))
 assert.ok(renderer.includes('global-trade-payments-industry-b2b-gpir-research-fintechoisis/'))
 const chapterPage=await readFile(new URL('../global-trade-payments-industry-b2b-gpir-research-fintechoisis/index.html',import.meta.url),'utf8')
 assert.ok(chapterPage.includes('<link rel="canonical" href="https://fintechoisis.com/global-trade-payments-industry-b2b-gpir-research-fintechoisis/"'))
 const protectedIdentity=page.match(/data-gpir-publication-id="([^"]+)"/)?.[1]
 assert.equal(protectedIdentity,'VK-GPIR-P-000000000089-3')
 assert.ok(page.includes('data-gpir-entitlement="gpir-publication"'))
 assert.ok(page.includes('data-gpir-edge-endpoint='))
 assert.deepEqual(detectNavigationDuplicates(section,[dash]),[])
})
