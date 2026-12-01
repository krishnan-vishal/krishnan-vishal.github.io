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
const navGroup = title => {
  const entry = navIndex.find(item => normalize(item.label) === normalize(title))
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
    const until = area.indexOf('</ul></details></li>', from)
    assert.ok(until > from, name + ' closes the nested regional list')
    const block = area.slice(from, until + '</ul></details></li>'.length)
    assert.ok(block.includes('<strong>' + name + '</strong>'), name + ' existing directory title')
    assert.ok(block.includes('class="gpir-region-dashboard-disclosure"'))
    const regionPaths = routes.filter(p => normalize(p.categoryPath?.[0]) === 'moneymovementmarkets' &&
      normalize(p.categoryPath?.[1]) === normalize(key))
    assert.equal(regionPaths.length,count,name + ' approved route count')
    for(const p of regionPaths) assert.ok(block.includes('href="' + p.route + '"'),p.route)
    assert.equal((block.match(/Approved GPIR dashboard/g) || []).length,count,name + ' dashboard count')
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
  '/vk-gpir-bloom-stbl-2026-001/',
  '/global-stable-coin-on-ram-off-ramp-dashboard-cy2025-vs-cy-2026-ytd-09-07-2026/',
  '/uae-p2p-remittances-overview-with-digital-asset-in-out-08-07-2026/',
  '/stable-coin-global-chain-09-07-2026/'
]
test('C2C money movements dashboard belongs beneath Global Cross Border Payments',()=>{
  const globalStart=money.indexOf('<strong>Global Cross Border Payments</strong>')
  const marketSection=money.slice(globalStart,money.indexOf('href="/global-cross-border-corridor-factbook-',globalStart))
  assert.ok(globalStart>=0)
  assert.ok(marketSection.includes('class="gpir-approved-editions"'))
  assert.ok(marketSection.includes('href="/vk-gpir-stbl-c2c-2026-001/"'))
  assert.equal(nav.split('href="/vk-gpir-stbl-c2c-2026-001/"').length-1,1)
})
test('five remaining stablecoin dashboards stay in one Ecosystem Stable Coin & CBDC section',()=>{
  const ecosystem=navGroup('Money Movement Ecosystem')
  const sectionStart=ecosystem.indexOf('aria-label="Stable Coin &amp; CBDC"')
  const sectionEnd=ecosystem.indexOf('</section>',sectionStart)
  assert.ok(sectionStart>=0 && sectionEnd>sectionStart)
  const section=ecosystem.slice(sectionStart,sectionEnd)
  for(const route of stablecoinRoutes.filter(x=>x!=='/vk-gpir-stbl-c2c-2026-001/')){
    assert.ok(section.includes('href="'+route+'"'),route+' in canonical stablecoin section')
    assert.equal(nav.split('href="'+route+'"').length-1,1)
    assert.ok(!money.includes('href="'+route+'"'))
    assert.ok(!navGroup('Payments Intelligence Library').includes('href="'+route+'"'))
  }
  assert.ok(!section.includes('href="/vk-gpir-stbl-c2c-2026-001/"'))
  assert.equal(nav.split('<strong>Stable Coin &amp; CBDC</strong>').length-1,1)
  for(const category of ['Trade &amp; Non-C2C','Digital Finance','Global Stable Coins','Stable Coin adoption'])
    assert.ok(section.includes('gpir-approved-domain-label">'+category),category)
  assert.ok(!section.includes('gpir-approved-domain-label">C2C Money Movements'))
})
test('dashboard labels and descriptions retain consistent left-aligned menu typography',async()=>{
  const css=await readFile(new URL('../../assets/css/header.css',import.meta.url),'utf8')
  assert.match(css,/GPIR reader-menu typography:/)
  assert.ok(css.includes('#main-nav .mega-col ul.gpir-approved-editions > li > a > strong,'))
  assert.match(css,/align-items: flex-start;/)
  assert.match(css,/text-align: left;/)
  assert.match(css,/font-size: 13px;/)
  assert.ok(css.includes('font-size: 11.5px;'))
})

test('existing digital finance and other categories remain, without redundant stablecoin navigation',()=>{
  assert.ok(navGroup('Money Movement Ecosystem').includes('aria-label="Digital Finance"'))
  assert.ok(money.includes('aria-label="Digital Currency"'))
  assert.ok(!money.includes('gpir-approved-domain-label">Global Stable Coins'))
  assert.ok(!money.includes('Stable Coin &amp; Crypto\'s flows'))
  const library=navGroup('Payments Intelligence Library')
  assert.ok(!library.includes('aria-label="Payment &amp; acceptance"'))
  assert.ok(!library.includes('<strong>StableCoin Adoption</strong>'))
  assert.ok(!library.includes('<strong>CBDC Landscape</strong>'))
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
  for(const p of routes.filter(p=>!stablecoinRoutes.includes(p.route))){
    const expected=topAliases.get(normalize(p.categoryPath?.[0]))
    assert.ok(expected,'known approved top menu '+p.route)
    assert.ok(navGroup(expected).includes('href="'+p.route+'"'),p.route)
  }
})

test('all six original region rows share the same parent-child contract',()=>{
  const countryStart=money.indexOf('<strong>Country-Dashboards</strong>')
  const nextColumn=money.indexOf('<div class="mega-col mega-col--headed">',countryStart)
  const area=money.slice(countryStart,nextColumn<0?undefined:nextColumn)
  const names=["America's","Europe/SEPA","Middle East/GCC","Africa","APAC","LATAM"]
  const matches=[...area.matchAll(/<li class="(?:gpir-existing-region )?gpir-region-entry"[^>]*><a[^>]*><strong>([^<]+)/g)]
  assert.deepEqual(matches.map(m=>m[1]),names)
  assert.equal((area.match(/class="gpir-region-dashboard-disclosure"/g)||[]).length,3)
  for(const region of ['SEPA/Europe','Middle East','APAC']){
    const pos=area.indexOf('data-gpir-region="'+region+'"')
    assert.ok(pos>=0)
    const subsection=area.slice(pos,area.indexOf('</ul></details></li>',pos))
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
  assert.ok(html.includes('assets/css/header.css?v=20261201-menu-dedup-typography'),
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
 assert.ok(html.includes('header.css?v=20261201-menu-dedup-typography'))
 const styles=css.slice(css.indexOf('Shared typography for Markets, Infrastructure'))
 assert.ok(styles.includes('font-size: 14px'))
 assert.ok(styles.includes('font-size: 13px'))
 assert.ok(styles.includes('font-size: 11.5px'))
 assert.ok(styles.includes('.mega-col-desc-list > li > :is(a, span) > strong'))
 assert.ok(styles.includes('.mega-col-desc-list > li > :is(a, span) > small'))
})
