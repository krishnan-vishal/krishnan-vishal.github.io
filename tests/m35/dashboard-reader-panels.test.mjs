import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { hasSubstantiveExecutiveSummary, showReaderProvenance, isImportOnlyEditorialBody, publishedDashboardSources, displayReaderPublicationTitle, shouldRehydrateOnAuthChange, installPublicationLibraryNavigation }
  from '../../assets/js/gpir-protected-publication.mjs';

const dashboard = { role: 'PRIMARY_PUBLICATION_DASHBOARD', src: 'blob:https://fintechoisis.com/test' };
test('generic research import metadata does not create empty executive/provenance panels', () => {
  const publication = {
    summary: 'Approved GPIR research dashboard covering C2C.',
    primaryDashboard: dashboard,
    provenance: { validationSummary: 'PASS: SHA-256 verified', legacySourceUrl: '/legacy/' }
  };
  assert.equal(hasSubstantiveExecutiveSummary(publication), false);
  assert.equal(showReaderProvenance(publication), false);
});
test('real executive intelligence remains visible and governed records remain untouched', () => {
  const publication = {
    summary: 'Payment settlement architecture spans multiple networks and rails.',
    primaryDashboard: dashboard,
    provenance: { validationSummary: 'PASS: SHA-256 verified' }
  };
  assert.equal(hasSubstantiveExecutiveSummary(publication), true);
  assert.equal(showReaderProvenance(publication), false);
  assert.equal(publication.provenance.validationSummary, 'PASS: SHA-256 verified');
});
test('legacy research without dashboard retains useful provenance and substantive summary', () => {
  const publication = {
    summary: 'A research chapter on trade settlement infrastructure.',
    provenance: { legacySourceUrl: 'https://example.org/source' }
  };
  assert.equal(hasSubstantiveExecutiveSummary(publication), true);
  assert.equal(showReaderProvenance(publication), true);
});

test('verified per-publication bibliography displays only authorized source links', () => {
  const eligible = {
    identity:'VK-GPIR-P-000000000078-6',
    hasProtectedDashboard:true,
    researchSources:[
      {name:'Verified Central Bank',url:'https://centralbank.example/research'},
      {name:'Verified Industry Source',url:'https://industry.example/notice'},
      {name:'Untrusted',url:'http://unsafe.example/'}
    ]
  };
  const sources=publishedDashboardSources(eligible);
  assert.equal(sources.length,2);
  assert.deepEqual(sources.map(source=>source.name),
    ['Verified Central Bank','Verified Industry Source']);
  assert.ok(sources.every(source=>source.url.startsWith('https://')));
  assert.deepEqual(publishedDashboardSources({...eligible,identity:'VK-GPIR-P-000000000099-2'}).map(x=>x.name),
    sources.map(x=>x.name));
  assert.deepEqual(publishedDashboardSources({...eligible,researchSources:[]}),[]);
  assert.deepEqual(publishedDashboardSources({identity:eligible.identity,researchSources:eligible.researchSources}),[]);
});

test('all generic imported dashboard descriptions stay out of executive intelligence',()=>{
  for (const category of ['Stable Coins','CBDCs','C2C','Cross Border Payments']) {
    assert.equal(hasSubstantiveExecutiveSummary({
      summary:'Approved GPIR research dashboard covering '+category+'.',
      primaryDashboard:dashboard
    }),false);
  }
  assert.equal(hasSubstantiveExecutiveSummary({
    summary:'Independent evidence indicates distinct payment rails and settlement risks.',
    primaryDashboard:dashboard
  }),true);
});

test('generic import metadata and placeholder summary stay off published dashboard reader', () => {
  const paragraph = value => ({nodeType:'paragraph',content:[{nodeType:'text',value}]});
  const edition = {
    identity:'VK-GPIR-P-000000000099-2',
    hasProtectedDashboard:true,
    summary:'Approved GPIR research dashboard covering C2C.',
    body:{nodeType:'document',content:[
      paragraph('Repository reference: VK-GPIR-STBL-C2C-2026-001'),
      paragraph('Approved placement: Money Movement Ecosystem / Stable Coin & CBDC')
    ]},
    provenance:{validationSummary:'PASS SHA-256 release'}
  };
  assert.equal(hasSubstantiveExecutiveSummary(edition), false);
  assert.equal(isImportOnlyEditorialBody(edition), true);
  assert.equal(showReaderProvenance(edition), false);
});

test('approved visual shell explicitly opts into independently authorized parallel media', () => {
  const shell = fs.readFileSync(new URL('../../vk-gpir-stbl-c2c-2026-001/index.html', import.meta.url), 'utf8');
  assert.match(shell, /data-gpir-dashboard-edition="true"/);
  assert.match(shell, /data-gpir-entitlement="gpir-publication"/);
  assert.doesNotMatch(shell, /src="https:\/\/[^"]*api\/media\/file\//);
});

test('rendered 43-edition template only marks an existing visual media relationship', () => {
  const require = createRequire(import.meta.url);
  const { renderPublicationPage } = require('../../scripts/m35/contentful-publication-renderer.js');
  assert.equal(typeof renderPublicationPage, 'function');
  const template = fs.readFileSync(new URL('../../scripts/m35/contentful-publication-renderer.js', import.meta.url), 'utf8');
  assert.match(template, /data-gpir-dashboard-edition/);
  assert.match(template, /publication\.primaryDashboard/);
  assert.match(template, /internal\?\.asset\?\.state === 'RESOLVED'/);
});

test('compact approved dashboard typography and responsive intelligence rail are scoped to protected reader', () => {
  const css = fs.readFileSync(new URL('../../assets/css/contentful-publication.css', import.meta.url), 'utf8');
  assert.match(css, /gpir-dashboard-intelligence-rail/);
  assert.match(css, /gpir-dashboard-workspace--with-summary/);
  assert.match(css, /#gpir-protected-content\[data-gpir-auth-state="allowed"\]/);
  assert.match(css, /font-size:\s*clamp\(1\.45rem,\s*2\.05vw,\s*2\.12rem\)/);
});

test('source chips move to intelligence rail only when a published summary exists', () => {
  const renderer = fs.readFileSync(new URL('../../assets/js/gpir-protected-publication.mjs', import.meta.url), 'utf8');
  assert.match(renderer, /if \(summarySection\) \{/);
  assert.match(renderer, /rail\.append\(summarySection\)/);
  assert.match(renderer, /if \(sources\) rail\.append\(sources\)/);
  assert.match(renderer, /workspace\.append\(rail\)/);
});

test('publication footer remains readable, left aligned and preserves legal navigation', () => {
  const css = fs.readFileSync(new URL('../../assets/css/contentful-publication.css', import.meta.url), 'utf8');
  const source = fs.readFileSync(new URL('../../scripts/m35/contentful-publication-renderer.js', import.meta.url), 'utf8');
  assert.match(css, /footer#footer\.gpir-publication-footer/);
  assert.match(css, /color: #101010/);
  assert.match(css, /text-align: left/);
  assert.match(source, /FINTECHOISIS \| GPIR/);
  assert.match(source, /pages\/legal\/privacy-policy\.html/);
});

test('GPIR chapter headings omit only trailing calendar dates, preserving immutable IDs',()=>{
  assert.equal(displayReaderPublicationTitle('Stable Coin Global Chain 09 07 2026'),'Stable Coin Global Chain');
  assert.equal(displayReaderPublicationTitle('Stable Coin Global Chain - 09-07-2026'),'Stable Coin Global Chain');
  assert.equal(displayReaderPublicationTitle('Stablecoin policy 2025 vs 2026 outlook'),'Stablecoin policy 2025 vs 2026 outlook');
  assert.equal(displayReaderPublicationTitle('VK-GPIR-STBL-C2C-2026-001'),'VK-GPIR-STBL-C2C-2026-001');
})
test('authenticated TOKEN_REFRESHED does not rerender an already ALLOWed dashboard',()=>{
  const current={allowed:true,authorizedReaderId:'reader-a',nextReaderId:'reader-a'};
  assert.equal(shouldRehydrateOnAuthChange({...current,event:'TOKEN_REFRESHED'}),false);
  assert.equal(shouldRehydrateOnAuthChange({...current,event:'SIGNED_IN'}),false);
  assert.equal(shouldRehydrateOnAuthChange({...current,event:'SIGNED_IN',nextReaderId:'reader-b'}),true);
  assert.equal(shouldRehydrateOnAuthChange({...current,event:'TOKEN_REFRESHED',allowed:false}),true);
  assert.equal(shouldRehydrateOnAuthChange({...current,event:'SIGNED_OUT'}),false);
})
test('color-coded M44 research chips are styled and previous types stay intact',()=>{
  const css=fs.readFileSync(new URL('../../assets/css/contentful-publication.css',import.meta.url),'utf8');
  for(const category of ['market','payments','regulatory','research'])
    assert.ok(css.includes('.gpir-source-chip--'+category),category);
})

test('every protected edition header exposes both discovery paths, without duplicates',()=>{
  const links=[]
  const nav={
    querySelector: selector=>links.some(item=>selector.includes(item.href))?{}:null,
    append: li=>links.push(li.child)
  }
  const document={
    querySelector: selector=>selector==='nav.main-nav ul'?nav:null,
    createElement: tag=>tag==='li'?{append(child){this.child=child}}:{}
  }
  assert.equal(installPublicationLibraryNavigation(document),true)
  assert.equal(installPublicationLibraryNavigation(document),true)
  assert.deepEqual(links.map(link=>link.href),[
    '/pages/research/approved-dashboards.html','/reader/my-gpir/#library'
  ])
  assert.deepEqual(links.map(link=>link.textContent),[
    'Published dashboards','My GPIR Library'
  ])
  assert.equal(installPublicationLibraryNavigation({querySelector:()=>null}),false)
});
