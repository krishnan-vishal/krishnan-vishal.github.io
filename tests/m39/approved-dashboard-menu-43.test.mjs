import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'

const [html, manifest, approval] = await Promise.all([
  readFile(new URL('../../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../../routes.json', import.meta.url), 'utf8').then(JSON.parse),
  readFile(new URL('../../assets/data/approved-dashboard-catalog.json', import.meta.url), 'utf8').then(JSON.parse),
])
const normalize = value => String(value || '').replace(/&amp;/g, '&').toLowerCase().replace(/[^a-z0-9]+/g, '')
const approved = new Set(approval.identities)
const routes = manifest.routes.filter(item => approved.has(item.identity))
const nav = html.slice(html.indexOf('id="main-nav"'), html.indexOf('</nav>', html.indexOf('id="main-nav"')))
const navIndex = [...nav.matchAll(/<li class="nav-item-mega"><a[^>]*class="nav-mega-trigger"[^>]*><span>([^<]+)/g)]
  .map(m => ({index:m.index,label:m[1]}))
// Approved display labels are distinct from immutable catalog category paths.
const displayLabels = new Map([
  ['Home GPIR', 'GPIR'],
  ['Money Movement Markets', 'Money Movement'],
  ['Payment Infrastructure & Library', 'Payment Infra Library'],
  ['Money Movement Ecosystem', 'Global Flow'],
  ['Regulation, Risk & Licensing', 'Regulation and AML'],
  ['Payments Intelligence Library', 'Payment Intelligence']
].map(([key, label]) => [normalize(key), label]))
test('eight approved compact header labels retain their exact order', () => {
  assert.deepEqual(navIndex.map(item => item.label), [
    'GPIR', 'Money Movement', 'Payment Infra Library', 'Global Flow',
    'Cards', 'Regulation and AML', 'Payment Intelligence', 'Repository'
  ])
})
const navGroup = title => {
  const expected = displayLabels.get(normalize(title)) || title
  const entry = navIndex.find(item => normalize(item.label) === normalize(expected))
  assert.ok(entry, 'top menu ' + title)
  const next = navIndex.find(item => item.index > entry.index)
  return nav.slice(entry.index, next?.index ?? nav.length)
}
const money = navGroup('Money Movement Markets')

test('43 approved dashboards retain precisely one canonical homepage link', () => {
  assert.equal(approval.recordCount, 43)
  assert.equal(approved.size, 43)
  assert.equal(routes.length, 43)
  for (const p of routes) {
    assert.match(p.route, /^\/[a-z0-9-]+\/$/)
    assert.equal(nav.split('href="' + p.route + '"').length - 1, 1, p.route)
  }
})

test('country dashboards are inside original Country-Dashboards regional entries', () => {
  const regions = [
    {key:'SEPA/Europe',name:'Europe/SEPA',count:1},
    {key:'Middle East',name:'Middle East/GCC',count:5},
    {key:'APAC',name:'APAC',count:17}
  ]
  const countryHeader = money.indexOf('<strong>Country-Dashboards</strong>')
  assert.ok(countryHeader >= 0)
  const nextColumn = money.indexOf('<div class="mega-col mega-col--headed">', countryHeader)
  const area = money.slice(countryHeader, nextColumn < 0 ? undefined : nextColumn)
  for (const {key,name,count} of regions) {
    const startTag = '<li class="gpir-existing-region gpir-region-entry" data-gpir-region="' + key + '">'
    const from = area.indexOf(startTag)
    assert.ok(from >= 0, name + ' existing regional entry')
    const next = area.slice(from + startTag.length).search(/<li class="(?:gpir-existing-region )?gpir-region-entry"[^>]*>/)
    const until = next < 0 ? area.length : from + startTag.length + next
    assert.ok(until > from, name + ' closes the nested regional list')
    const block = area.slice(from, until)
    assert.ok(block.includes('<summary>' + name + '</summary>'), name + ' existing directory title')
    assert.ok(block.includes('class="gpir-region-dashboard-disclosure"'))
    const regionPaths = routes.filter(p => normalize(p.categoryPath?.[0]) === 'moneymovementmarkets' &&
      normalize(p.categoryPath?.[1]) === normalize(key))
    assert.equal(regionPaths.length,count,name + ' approved route count')
    for(const p of regionPaths) assert.ok(block.includes('href="' + p.route + '"'),p.route)
    assert.equal(regionPaths.filter(p=>block.includes('href="'+p.route+'"')).length,count,name+' dashboard count')
  }
  for (const obsolete of ['aria-label="Middle East"','aria-label="APAC"','aria-label="SEPA/Europe"']) {
    assert.ok(!money.includes(obsolete),'no alternative region section '+obsolete)
  }
  assert.equal((money.match(/data-gpir-country="/g) || []).length,19)
})

test('existing Real Time Payments entry owns global RTP dashboard', () => {
  const flowStart = money.indexOf('aria-label="Payment Flows"')
  const end = money.indexOf('</section>',flowStart)
  const flow = money.slice(flowStart,end)
  const rtp = flow.indexOf('<strong>RTGS &amp; Instant Payments</strong>')
  const rtpDash = flow.indexOf('href="/global-cross-border-rtp-corrdiors-dashboard-10-07-2026/"')
  assert.ok(rtp >= 0 && rtpDash > rtp)
  assert.ok(flow.slice(rtp,rtpDash).includes('class="gpir-approved-editions"'))
  assert.ok(!money.includes('gpir-approved-domain-label">Domestic'))
})

const stablecoinRoutes = [
  '/vk-gpir-stbl-c2c-2026-001/',
  '/vk-gpir-stbl-nonc2c-2026-001/',
  '/global-stable-coin-on-ram-off-ramp-dashboard-cy2025-vs-cy-2026-ytd-09-07-2026/',
  '/uae-p2p-remittances-overview-with-digital-asset-in-out-08-07-2026/',
  '/stable-coin-global-chain-09-07-2026/'
]
test('Digital Currency is the sole navigation home for five market stablecoin dashboards',()=>{
 const ecosystem=navGroup('Money Movement Ecosystem')
 const start=money.indexOf('aria-label="Digital Currency"')
 const end=money.indexOf('</section>',start)
 assert.ok(start>=0&&end>start)
 const block=money.slice(start,end)
 assert.ok(block.includes('gpir-currency-topic-label">Digital Finance'))
 assert.ok(block.includes('gpir-currency-topic-label">Stable Coin &amp; CBDC'))
 for(const route of stablecoinRoutes){
   assert.ok(block.includes('href="'+route+'"'),route+' inside Digital Currency')
   assert.equal(nav.split('href="'+route+'"').length-1,1)
   assert.ok(!ecosystem.includes('href="'+route+'"'),route+' not in Ecosystem')
 }
 for(const sub of ['C2C Money Movements','Trade &amp; Non-C2C','Global Stable Coins','Stable Coin adoption'])
   assert.ok(block.includes('gpir-approved-domain-label">'+sub),sub)
 assert.ok(block.includes('href="/stablecoins-cbdcs-tokenized-money-digital-asset-payments-gpir-research-fintechoisis/"'))
 assert.ok(!ecosystem.includes('aria-label="Digital Finance"'))
 assert.ok(!ecosystem.includes('aria-label="Stable Coin &amp; CBDC"'))
 assert.ok(!money.includes('gpir-existing-use-case"><a href="/global-and-cross-border-payments-market-intelligence-report/"'))
})
test('BLOOM is exclusively under Cards → BLOOM, not Digital Finance', () => {
 const route='/vk-gpir-bloom-stbl-2026-001/'
 const cards=navGroup('Cards')
 const markets=navGroup('Money Movement Markets')
 assert.equal(nav.split('href="'+route+'"').length-1,1,'exactly one homepage menu destination')
 assert.ok(!markets.includes('href="'+route+'"'),'BLOOM absent from Money Movement Markets')
 assert.ok(cards.includes('gpir-approved-domain-label">BLOOM'))
 const from=cards.indexOf('gpir-approved-domain-label">BLOOM')
 const end=cards.indexOf('</ul></li>',from)
 assert.ok(from>=0 && end>from,'BLOOM section boundary')
 assert.ok(cards.slice(from,end).includes('href="'+route+'"'),'approved dashboard nested under BLOOM')
 assert.ok(cards.slice(from,end).includes('<strong>Fiat</strong>'))
 assert.ok(cards.slice(from,end).includes('<strong>Stable coin</strong>'))
 assert.ok(!cards.includes('<strong>BLOOM Initiative</strong><small>Dedicated page pending'))
});
test('Global Banking Structure is retired from the navigation title under Correspondent Banking',()=>{
 const eco=navGroup('Money Movement Ecosystem')
 const path='/vk-gpi-glb-bnk-2026-001-global-banking-structure-cross-border-p2p-highres/'
 const from=eco.indexOf('aria-label="Correspondent Banking"')
 const end=eco.indexOf('</section>',from)
 assert.ok(from>=0&&end>from)
 const block=eco.slice(from,end)
 assert.ok(!eco.includes('<strong>Global Banking Structure — Cross-Border P2P</strong>'))
 assert.ok(block.includes('href="'+path+'"><strong>Inwards -C2C</strong>'))
 assert.ok(block.includes('<strong>Inwards B2B</strong>'))
 assert.ok(block.includes('href="/global-payment-infrastructure-networks-interoperability-gpir-research-fintechoisis/"'))
 assert.equal(nav.split('href="'+path+'"').length-1,1)
 assert.equal(eco.split('href="/global-payment-infrastructure-networks-interoperability-gpir-research-fintechoisis/"').length-1,1)
});
test('Global Regulatory Landscape is one approved menu group with GCC dashboard and no pending duplicate',()=>{
 const regulatory=navGroup('Regulation, Risk & Licensing')
 const route='/gcc-regulatory-license-aml-landscape-09-07-2026/'
 assert.equal((regulatory.match(/Global Regulatory Landscape/g)||[]).length,1,'one reader-facing subtitle')
 assert.ok(!regulatory.includes('<strong>Global Regulatory Landscape</strong><small>Dedicated page pending'),'obsolete pending placeholder removed')
 assert.ok(regulatory.includes('href="'+route+'"><strong>Global Regulatory Landscape</strong>'),'existing GCC dashboard has one direct menu label')
 assert.ok(!regulatory.includes('gpir-approved-domain-label">Global Regulatory Landscape'),'no redundant group')
 assert.ok(!regulatory.includes('<strong>Global Payments Frauds Intelligence</strong>'),'no duplicate fraud placeholder')
 assert.equal(nav.split('href="'+route+'"').length-1,1,'canonical dashboard link appears once')
});
test('Regulatory panel has exactly one scroll surface and retains all categories',async()=>{
 const reg=navGroup('Regulation, Risk & Licensing')
 const css=await readFile(new URL('../../assets/css/header.css',import.meta.url),'utf8')
 assert.ok(reg.includes('mega-menu--wide gpir-regulatory-menu'), 'specificity-scoped regulatory panel')
 assert.equal((reg.match(/class="gpir-regulatory-menu"/g)||[]).length,0, 'no nested regulatory panels')
 for(const label of ['Regulatory','Licensing','Compliance','Emerging Tech adoption','RISK'])
   assert.ok(reg.includes('<strong>'+label+'</strong>'),label+' remains in approved menu')
 const start=css.indexOf('/* Regulation menu: one scroll surface only.')
 assert.ok(start>=0,'scoped single-scroll contract exists')
 const block=css.slice(start)
 assert.ok(block.includes('.gpir-regulatory-menu:has(.gpir-approved-editions) {\\n    max-height: none;\\n    overflow: visible;'.replaceAll('\\n','\n')),'outer regulatory scrolling disabled')
 assert.ok(block.includes('.gpir-regulatory-menu > .mega-menu-inner--headed {\\n    overflow-y: auto;'.replaceAll('\\n','\n')),'inner regulatory scrolling retained')
});
test('dashboard labels and descriptions retain consistent left-aligned menu typography',async()=>{
  const css=await readFile(new URL('../../assets/css/header.css',import.meta.url),'utf8')
  assert.match(css,/GPIR reader-menu typography:/)
  assert.ok(css.includes('#main-nav .mega-col ul.gpir-approved-editions > li > a > strong,'))
  assert.match(css,/align-items: flex-start;/)
  assert.match(css,/text-align: left;/)
  assert.match(css,/font-size: 13px;/)
  assert.ok(css.includes('font-size: 11.5px;'))
})

test('Digital Currency preserves unrelated market topics and published routes',()=>{
 assert.ok(money.includes('<strong>Global Crypto Volumes</strong>'))
 assert.ok(money.includes('<strong>Global Fiat to Fiat Currency Vol</strong>'))
 assert.ok(money.includes('<strong>The Payment Narratives</strong>'))
 assert.ok(navGroup('Money Movement Ecosystem').includes('<strong>Global Settlements</strong>'))
 assert.ok(navGroup('Money Movement Ecosystem').includes('<strong>Global Banking</strong>'))
 const library=navGroup('Payments Intelligence Library')
 assert.ok(!library.includes('aria-label="Payment &amp; acceptance"'))
})
test('non-stablecoin dashboard links retain their original top-level menus',()=>{
  const topAliases=new Map([
    ['moneymovementmarkets','Money Movement Markets'],
    ['moneymovementecosystem','Money Movement Ecosystem'],
    ['paymenstintelligencelibrary','Payments Intelligence Library'],
    ['paymentsintelligencelibrary','Payments Intelligence Library'],
    ['globalriskregulationrisklicensing','Regulation, Risk & Licensing'],
    ['strategicintelligence','Payments Intelligence Library']
  ])
  for(const p of routes.filter(p=>!stablecoinRoutes.includes(p.route) && p.route!=='/vk-gpir-bloom-stbl-2026-001/')){
    const expected=topAliases.get(normalize(p.categoryPath?.[0]))
    assert.ok(expected,'known approved top menu '+p.route)
    assert.ok(navGroup(expected).includes('href="'+p.route+'"'),p.route)
  }
})

test('all six original region rows share the same parent-child contract',()=>{
  const countryStart=money.indexOf('<strong>Country-Dashboards</strong>')
  const nextColumn=money.indexOf('<div class="mega-col mega-col--headed">',countryStart)
  const area=money.slice(countryStart,nextColumn<0?undefined:nextColumn)
  const names=['Americas','Europe/SEPA','Middle East/GCC','Africa','APAC','LATAM']
  const matches=[...area.matchAll(/<li class="(?:gpir-existing-region )?gpir-region-entry"[^>]*><details class="gpir-region-dashboard-disclosure"><summary>([^<]+)/g)]
  assert.deepEqual(matches.map(m=>m[1]),names)
  assert.equal((area.match(/class="gpir-region-dashboard-disclosure"/g)||[]).length,6)
  for(const region of ['SEPA/Europe','Middle East','APAC']){
    const pos=area.indexOf('data-gpir-region="'+region+'"')
    assert.ok(pos>=0)
    const next=area.slice(pos).search(/<li class="(?:gpir-existing-region )?gpir-region-entry"[^>]*>/)
    const subsection=area.slice(pos,next<0?undefined:pos+next)
    assert.ok(subsection.includes('gpir-approved-matrix-list'))
    assert.ok(subsection.includes('gpir-approved-editions'))
  }
})
test('every approved dashboard belongs to exactly one existing main menu with a readable title and description',()=>{
  for(const entry of routes){
    const href='href="'+entry.route+'"'
    const location=nav.indexOf(href)
    assert.ok(location>=0,entry.route)
    assert.equal(nav.indexOf(href,location+1),-1,entry.route)
    const anchor=nav.slice(location,nav.indexOf('</a>',location))
    assert.ok(anchor.includes('<strong>') && anchor.includes('</strong>'),entry.route+' title')
    assert.ok(anchor.includes('<small>') && anchor.includes('</small>'),entry.route+' description')
  }
})
test('regional headings, subtitles and dashboard labels use one left-aligned typographic contract',async()=>{
  const css=await readFile(new URL('../../assets/css/header.css',import.meta.url),'utf8')
  const marker='GPIR menu alignment acceptance: one left edge'
  const start=css.indexOf(marker)
  assert.ok(start>=0)
  const rules=css.slice(start)
  for(const required of ['.mega-col-desc-list > li','gpir-region-entry > a',
    'gpir-region-dashboard-disclosure > summary','gpir-approved-domain-label',
    'gpir-approved-editions > li > a','align-items: flex-start',
    'text-align: left','font-size: 13px','font-size: 11.5px']){
    assert.ok(rules.includes(required),required)
  }
})

test('Money Movement Markets uses one scoped CSS contract without touching Ecosystem',async()=>{
  const html=await readFile(new URL('../../index.html',import.meta.url),'utf8')
  const css=await readFile(new URL('../../assets/css/header.css',import.meta.url),'utf8')
  assert.equal(html.split('gpir-money-markets-menu').length-1,1)
  assert.ok(navGroup('Money Movement Markets').includes('gpir-money-markets-menu'))
  assert.ok(!navGroup('Money Movement Ecosystem').includes('gpir-money-markets-menu'))
  assert.ok(html.includes('assets/css/header.css?v=20261201-region-inline-markers'),
    'changed stylesheet requires an updated cache version')
  const start=css.indexOf('GPIR Markets: single scoped visual contract')
  assert.ok(start>=0)
  const scope=css.slice(start)
  for(const selector of [
    '.gpir-money-markets-menu .mega-col--headed > ul.mega-col-desc-list',
    '.gpir-money-markets-menu .mega-col--headed ul.gpir-approved-editions > li > a',
    '.gpir-money-markets-menu .mega-col--headed li.gpir-existing-use-case > ul.gpir-approved-editions',
    '.gpir-money-markets-menu .mega-col--headed .gpir-approved-domain-label',
    '.gpir-money-markets-menu .mega-col--headed .gpir-region-dashboard-disclosure > summary'
  ])assert.ok(scope.includes(selector),selector)
  for(const value of ['padding: 0 0 0 44px;','font-size: 13px;','font-size: 11.5px;',
    'text-align: left;','padding: 7px 0;'])assert.ok(scope.includes(value),value)
  assert.ok(!scope.includes('#main-nav .mega-col--headed >'),
    'Markets rules must not alter other menu headers')
})

test('POBO and COBO occur only once, inside Payments Intelligence Library',()=>{
 const lib=navGroup('Payments Intelligence Library')
 const markets=navGroup('Money Movement Markets')
 const infra=navGroup('Payment Infrastructure &amp; Library')
 for(const item of ['POBO','COBO']){
   assert.equal((nav.match(new RegExp('<strong>'+item+'</strong>','g'))||[]).length,1,item+' single menu home')
   assert.ok(lib.includes('<strong>'+item+'</strong>'),item+' under Library')
   assert.ok(!markets.includes('<strong>'+item+' flows</strong>'))
   assert.ok(!markets.includes('<strong>'+item+' Flows</strong>'))
   assert.ok(!infra.includes('<strong>'+item+'</strong>'))
 }
})
test('G2G, G2C, C2C and B2B payment topics are not stranded under SWIFT Messaging Network',()=>{
 const lib=navGroup('Payments Intelligence Library')
 const infra=navGroup('Payment Infrastructure &amp; Library')
 const topics=[
  'Government-to-Government (G2G) Money Movement',
  'Government-to-Consumer (G2C) Money Movement',
  'Consumer-to-Consumer (C2C) Money Movements',
  'Business-to-Business (B2B) Money Movements'
 ]
 const payments=lib.indexOf('<strong>Payments &amp; Acceptance</strong>')
 const next=lib.indexOf('</ul>',payments)
 assert.ok(payments>=0&&next>payments)
 const block=lib.slice(payments,next)
 for(const name of topics){
   assert.ok(block.includes('<strong>'+name+'</strong>'),name)
   assert.equal(nav.split('<strong>'+name+'</strong>').length-1,1,name+' single home')
 }
 for(const old of ['G2G Product - Money Movement','G2C -Money Movement',
  'C2C Money Movements','B2B -Money Movements']){
   assert.ok(!infra.includes('<strong>'+old+'</strong>'),old)
 }
})
test('three affected menu fonts and placeholder typography share one style contract',async()=>{
 const html=await readFile(new URL('../../index.html',import.meta.url),'utf8')
 const css=await readFile(new URL('../../assets/css/header.css',import.meta.url),'utf8')
 for(const cls of ['gpir-money-markets-menu','gpir-payment-infra-menu','gpir-payment-library-menu'])
  assert.equal(html.split(' '+cls+'"').length-1,1,cls)
 assert.ok(html.includes('header.css?v=20261201-region-inline-markers'))
 const styles=css.slice(css.indexOf('Shared typography for Markets, Infrastructure'))
 assert.ok(styles.includes('font-size: 14px'))
 assert.ok(styles.includes('font-size: 13px'))
 assert.ok(styles.includes('font-size: 11.5px'))
 assert.ok(styles.includes('.mega-col-desc-list > li > :is(a, span) > strong'))
 assert.ok(styles.includes('.mega-col-desc-list > li > :is(a, span) > small'))
})

test('subheader 1 and subheader 2 have distinct shaded markers without changing nav destinations',async()=>{
 const css=await readFile(new URL('../../assets/css/header.css',import.meta.url),'utf8')
 assert.ok(css.includes('Approved GPIR navigation hierarchy: parent section diamond'))
 assert.ok(css.includes('.gpir-currency-topic-label::before'))
 assert.ok(css.includes('.gpir-approved-domain-label::before'))
 assert.ok(css.includes('.gpir-approved-direction-label::before'))
 assert.ok(css.includes('summary.gpir-approved-domain-label::before'))
 assert.equal(nav.split('href="/vk-gpir-bloom-stbl-2026-001/"').length-1,1)
})

test('all six regions and country entries have no prefixed bullets',async()=>{
 const css=await readFile(new URL('../../assets/css/header.css',import.meta.url),'utf8')
 for(const name of ['Americas','Europe/SEPA','Middle East/GCC','Africa','APAC','LATAM'])assert.ok(money.includes('<summary>'+name+'</summary>'),name)
 assert.equal((money.match(/class="gpir-country-disclosure"/g)||[]).length,19)
 const rules=css.slice(css.indexOf('Owner final visual acceptance: no prefixed bullets'))
 assert.ok(rules.includes('content:none;'))
 assert.ok(rules.includes('summary::after'))
 assert.ok(rules.includes('summary::marker {content:"";}'))
 assert.ok(!money.includes('Country and regional dashboards'))
})
test('all 43 reader-facing menu labels and published dashboard headings omit versions, dates and reference codes', async () => {
  const map = await readFile(new URL('../../scripts/m35/approved-reader-title-map.json', import.meta.url), 'utf8').then(JSON.parse)
  assert.equal(map.approvedCount, 43)
  assert.equal(Object.keys(map.titles).length, 43)
  const forbidden = [
    /\b(?:v|ver|version)\s*\.?\s*\d+(?:\.\d+)?\b/i,
    /\b(?:FY|CY)\s*(?:20)?\d{2}(?:\s*[-–]\s*\d{2})?\b/i,
    /\b(?:VK-GPI|VK-GPIR)-/i,
    /\b\d{1,3}[\s./-]+\d{1,2}[\s./-]+20\d{2}\b/
  ]
  // Navigation taxonomy may use one owner-approved label distinct from the
  // immutable publication title. All publication headings and canonical
  // identities must continue to match the original 43-title registry.
  const approvedMenuAliases = new Map([
    ['/vk-gpi-glb-bnk-2026-001-global-banking-structure-cross-border-p2p-highres/',
      'Inwards -C2C'],
    ['/corporate-chains-powering-global-money-transfers-c2a-v1-140-7-2026/', 'Corporate Chains'],
    ['/global-c2c-cross-border-remittances-iban-va-wallet-v2/', 'IBAN vs Wallet C2C'],
    ['/vk-gpir-bloom-stbl-2026-001/', 'Stable coin'],
    ['/gcc-regulatory-license-aml-landscape-09-07-2026/', 'Global Regulatory Landscape'],
    ['/ai-regulation-poweing-the-future-of-global-money-movement-v1-14-07-2026/', 'AI & emerging role']
  ])
  for(const route of ["/lebanon-diaspora-remittance-intelligent-dashboard-v4-14-07-2026/","/vk-gpi-mea-qat-2026-004/","/vk-gpi-mea-ksa-2026-001/","/vk-gpi-mea-uae-2026-002/","/australia-p2p-c2c-remittances-overview-fy2025-in-out-flows/","/cambodia-p2p-inflows-and-outflows-fy24-25-08-07-2025/","/vk-gpir-hkg-inb-c2c-2026-002/","/vk-gpi-apac-ind-2026-005-v1/","/indonesia-peer-to-peer-c2c-remittances-overview-fy2025/","/vk-gpir-jpn-inb-c2c-2026-001/","/vk-gpir-mac-inb-c2c-2026-001/","/vk-gpir-mng-inb-c2c-2026-001/","/vk-gpir-prk-inb-c2c-rmi-2026-001/","/phillipines-peer-to-peer-c2c-remittances-overview-fy2025-ver1/","/vk-gpir-kor-inb-c2c-2026-001/","/vk-gpir-twn-inb-c2c-2026-001/","/thailand-cross-border-money-movement-ver1-10-07-2026/","/vk-gpi-apac-tls-2026-007/"]) approvedMenuAliases.set(route,'C2C Inwards')
  assert.equal(approvedMenuAliases.size, 24, 'only owner-approved menu-title exceptions')
  for (const item of routes) {
    const expected = map.titles[item.route]
    assert.ok(expected, 'missing public title mapping for ' + item.route)
    for (const pattern of forbidden) assert.doesNotMatch(expected, pattern, item.route)
    const i = nav.indexOf('href="' + item.route + '"')
    assert.ok(i >= 0, item.route)
    const label = nav.slice(i).match(/<strong>([^<]+)<\/strong>/)?.[1]
    assert.equal(label?.replace(/&amp;/g, '&'), approvedMenuAliases.get(item.route) || expected, 'menu title: '+item.route)
    const source = await readFile(new URL('../../'+item.route.slice(1)+'index.html', import.meta.url), 'utf8')
    const hero = source.match(/<section class="gpir-publication-hero"[\s\S]*?<h1>([^<]+)<\/h1>/)?.[1]
    const doc = source.match(/<title>([^<]+)<\/title>/)?.[1]
    const htmlTitle = expected.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    assert.equal(hero, htmlTitle, 'dashboard heading: '+item.route)
    assert.equal(doc, htmlTitle+' | GPIR | FINTECHOISIS', 'browser title: '+item.route)
    const og = source.match(/<meta property="og:title" content="([^"]+)"/)?.[1]
    assert.equal(og, htmlTitle, 'social title: '+item.route)
  }
  const renderer = await readFile(new URL('../../scripts/m35/contentful-publication-renderer.js', import.meta.url), 'utf8')
  assert.match(renderer, /approved-reader-title-map\.json/)
  assert.match(renderer, /const displayTitle = readerFacingTitle\(publication\)/)
  assert.ok(renderer.includes('<h1>'+String.fromCharCode(36)+'{escapeHtml(displayTitle)}</h1>'))
  const { createRequire } = await import('node:module')
  const { readerFacingTitle } = createRequire(import.meta.url)('../../scripts/m35/contentful-publication-renderer.js')
  assert.equal(readerFacingTitle({
    canonicalUrl:'https://fintechoisis.com/corporate-chains-powering-global-money-transfers-c2a-v1-140-7-2026/',
    title:'Corporate Chains Powering Global Money Transfers C2A V1 140 7 2026'
  }), 'Corporate Chains Powering Global Money Transfers C2A')
  assert.equal(readerFacingTitle({
    canonicalUrl:'https://fintechoisis.com/vk-gpi-apac-ind-2026-005-v1/',
    title:'VK-GPI-APAC-IND-2026-005-v1'
  }), 'India — C2C Inward Remittances')

});

test('Fraud intelligence correction stays synchronized across menu, rendered breadcrumb, ASK GPIR and preview', async () => {
  const label = 'Global Payment Fraud Intelligence'
  const encoded = 'Global%20Payment%20Fraud'
  assert.ok(nav.includes(label), 'approved menu label must contain corrected fraud category')
  const paths = [
    'stay-safe-send-safe-protect-your-money-v1-14-07-2027/index.html',
    'global-cross-border-money-movement-frauds-scams-intelligence-dashboard-v12-14-07-2026/index.html',
  ]
  for (const filename of paths) {
    const published = await readFile(new URL('../../' + filename, import.meta.url), 'utf8')
    assert.match(published, /Global Payment Fraud\s+Intelligence/, filename + ': corrected breadcrumb and preview')
    assert.ok(published.includes(encoded), filename + ': corrected ASK GPIR search query')
    assert.doesNotMatch(published, /Global(?:%20| )Paymenst(?:%20| )Fraud/i,
      filename + ': stale category is not allowed in published reader assets')
  }
  for (const item of routes.filter(item => paths.some(p => item.route === '/' + p.replace(/index\.html$/, '')))) {
    assert.ok(item.categoryPath.includes('Global Payment Fraud   Intelligence'),
      item.route + ': stable approved taxonomy path')
  }
})

 test('owner-approved country dashboard slots preserve existing C2C destinations and mark missing B2B coverage',()=>{
 const countries=[...money.matchAll(/<li class="gpir-approved-domain gpir-approved-country"[^>]*>[\s\S]*?<\/details><\/li>/g)];
 assert.equal(countries.length,19);
 for(const [block] of countries){assert.ok(block.includes('C2C Inwards'));assert.ok(block.includes('B2B Inwards'));assert.ok(block.includes('Dedicated dashboard pending'));}
 });
