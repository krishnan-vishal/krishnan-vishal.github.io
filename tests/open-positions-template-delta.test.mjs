import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {vacancyAggregates, vacancyExpiryReason, filterVacancies, sortVacancies} from '../assets/js/open-positions-model.mjs';

// Minimal offline DOM model. The synthetic data is never published or fetched
// from GPIR. Real browser/hosted CI is still required before production release.
class Element {
  constructor(tagName='div') {this.tagName=tagName.toUpperCase();this.children=[];this.textContent='';this.className='';this.style={setProperty:(k,v)=>{this.style[k]=v}};this.classList={add:c=>{this.className+=(this.className?' ':'')+c}};this.attributes={};this.listeners={};this.dataset={};this.value='';}
  append(...items){this.children.push(...items)}
  prepend(...items){this.children.unshift(...items)}
  replaceChildren(...items){this.children=items;if(this.tagName==='SELECT')this.value=items[0]?.value||'';}
  addEventListener(name,fn){this.listeners[name]=fn}
  setAttribute(k,v){this.attributes[k]=v}
  getAttribute(k){return this.attributes[k]??this[k]??null}
  querySelector(selector){return selector.startsWith('.')?cls(this,selector.slice(1))[0]:undefined}
  focus(){this.focused=true}
  scrollIntoView(){this.scrolled=true}
}
const walk=(el,pred)=>[...(el instanceof Element&&pred(el)?[el]:[]),...(el instanceof Element?el.children.flatMap(c=>walk(c,pred)):[])];
const cls=(el,name)=>walk(el,e=>e.className.split(' ').includes(name));
const text=el=>typeof el==='string'?el:el.textContent+el.children.map(text).join('');
const now=new Date();const timestamp=now.toISOString();
const india={country:'India',countryCode:'IN',region:'SOUTH ASIA',currencyCode:'INR'};
const uae={country:'United Arab Emirates',countryCode:'AE',region:'GCC / MIDDLE EAST'};
const fixture={id:'test-role',dedupeKey:'test-role',title:'Synthetic vacancy',employer:'Synthetic employer',location:'Mumbai',region:'SOUTH ASIA',countryCode:'IN',hiringCountryCode:'IN',
  experienceYears:3,roleFamily:'BANKING_PAYMENTS',workMode:'HYBRID',employmentType:'FULL_TIME',summary:'Synthetic QA only',skills:['Payments'],source:{sourceId:'fixture',url:'https://example.test/source',publisher:'Official portal',evidence:'Synthetic',validatedAt:timestamp.slice(0,10),postedAt:timestamp.slice(0,10)},firmCountryEvidence:{url:'https://example.test/employer',checkedAt:timestamp.slice(0,10)},applicationUrl:'https://example.test/apply',status:'ACTIVE',accessClass:'ENTITLED',firstPublishedAt:timestamp,lastVerifiedAt:timestamp,expiresAt:new Date(+now+86400000).toISOString()};
function harness(verifiedState=true,registry=[india,uae]){
  const master=new Element(),asof=new Element(),atlas=new Element(),world=new Element(),nav=new Element(),sealHost=new Element(),form=new Element('form');
  const inputs={};for(const name of ['q','region','countryCode','roleFamily','experience','workMode','employmentType','sort'])inputs[name]=new Element(name==='countryCode'||name==='region'?'select':'input');
  form.elements=inputs;
  const ids=new Map([['#op-master',master],['#op-asof',asof],['#op-atlas',atlas],['#op-filters',form],['#op-world',world],['#op-scope-nav',nav],['#op-master-seal',sealHost]]);
  const doc={querySelector:k=>k==='#op-selected-job'?null:(ids.get(k)||new Element()),createElement:t=>new Element(t),createElementNS:(ns,t)=>Object.assign(new Element(t),{namespaceURI:ns}),createTextNode:s=>s,getElementById:id=>walk(atlas,e=>e.id===id)[0]||new Element()};
  const source=readFileSync(new URL('../assets/js/open-positions.mjs',import.meta.url),'utf8');
  // Execute the actual renderer and event creation code with no network startup.
  const renderer=source.slice(source.indexOf('\n\n')+2,source.indexOf("form.elements.region.addEventListener('change'"));
  const factory=new Function('document','window','location','history','filterVacancies','sortVacancies','vacancyAggregates','vacancyExpiryReason',
    renderer+"\ncountries=[...arguments[8]];verified=arguments[9];const FormData=class{constructor(f){this.f=f;}entries(){return Object.entries(this.f.elements).map(([k,v])=>[k,v.value]);}};const Option=class{constructor(text,value){this.textContent=text;this.value=value;}};const setTimeout=()=>0;const clearTimeout=()=>{};return {renderMaster,renderCountry,renderJob,renderAtlas,selectWorld,selectRegion,selectCountry,populateCountries,setRecords:items=>{records=items;}};");
  const location={pathname:'/pages/repository/open-positions.html',search:'',hash:''};
  const routes=[];const setRoute=(mode,url)=>{routes.push([mode,url]);const u=new URL(url,'https://example.test');Object.assign(location,{pathname:u.pathname,search:u.search,hash:u.hash});};
  const api=factory(doc,{},location,{replaceState:(_s,_t,url)=>setRoute('replace',url),pushState:(_s,_t,url)=>setRoute('push',url)},filterVacancies,sortVacancies,vacancyAggregates,vacancyExpiryReason,registry,verifiedState);
  return {api,master,atlas,doc,form,world,nav,sealHost,routes,location};
}
test('Signature Master exposes separate region routes; country links only appear after region selection',()=>{
  const {api,master}=harness(false);api.renderMaster([]);
  assert.equal(cls(master,'op-master-region').length,8);
  const regional=cls(master,'op-region-title').find(e=>text(e)==='APAC');
  assert.equal(regional.href,'/pages/repository/open-positions.html?atlasRegion=APAC#op-atlas');
  assert.deepEqual(cls(master,'op-region-title').map(text),['APAC','GCC & Middle East','CIS','Africa','LATAM','SEPA','United Kingdom','North America']);
  assert.equal(cls(master,'op-chip').length,0);
  assert.equal(new Set(cls(master,'op-master-region').map(e=>e.style['--region-color'])).size,8);
  assert.equal(new Set(cls(master,'op-master-region').map(e=>e.style['--region-base'])).size,8);
  assert.ok(cls(master,'op-metric').some(e=>text(e).startsWith('—')));
});
test('Country and Option A card stream use separate containers, a country-specific image, live metrics and real application link',()=>{
  const {api,atlas}=harness();
  const shell=api.renderCountry(india,[fixture]);atlas.append(shell);
  assert.equal(shell.children[0].className,'op-country op-country-photo');
  assert.equal(shell.children[1].className,'op-passport-stream');
  assert.equal(shell.children[0].style['--op-country-photo'],'url(/assets/branding/career-atlas/in-heritage.png)');
  const countryCTA=cls(shell.children[0],'op-job-apply')[0];
  assert.equal(countryCTA.href,'#op-jobs-in');
  assert.ok(!shell.children[0].open, 'country details must not be automatically opened');
  shell.children[0].open=true; // simulates an explicit title/summary activation
  countryCTA.listeners.click({preventDefault(){}});
  assert.equal(shell.children[0].open,true);
  assert.equal(shell.children[1].focused,true);
  assert.equal(cls(shell,'op-country-metrics')[0].children[0].children[0].textContent,'1');
  const job=cls(shell,'op-passport')[0];
  assert.ok(text(cls(job,'op-eyebrow')[0]).includes('ENTITLED'));
  assert.equal(cls(job,'op-title-link')[0].tagName,'BUTTON');
  assert.equal(cls(job,'op-title-link')[0].attributes['aria-haspopup'],'dialog');
  assert.equal(cls(job,'op-job-detail-panel').length,0);
  assert.equal(cls(job,'op-job-apply')[0].href,fixture.applicationUrl);
  assert.equal(cls(job,'op-job-apply')[0].rel,'noopener noreferrer');
  assert.ok(text(cls(job,'op-compact-location')[0]).includes('Vacancy location · India · INR'));
  assert.ok(text(cls(job,'op-job-facts')[0]).includes(fixture.source.postedAt));
  assert.ok(text(cls(job,'op-job-facts')[0]).includes('Not classified'));
  assert.ok(text(cls(job,'op-job-facts')[0]).includes('Not disclosed'));
  assert.ok(text(cls(job,'op-job-compact-skills')[0]).includes('Payments'));
  assert.ok(text(cls(job,'op-firm-country')[0]).includes('Hiring organization · India'));
  assert.ok(text(cls(job,'op-signature-tags')[0]).includes('◫ Hybrid'));
  assert.ok(text(cls(job,'op-compact-summary')[0]).includes(fixture.summary));
  assert.equal(cls(job,'op-ask-seal').length,1);
  assert.equal(cls(shell.children[0],'op-ask-seal').length,1);
  const other=api.renderCountry(uae,[]);
  assert.equal(other.children[0].style['--op-country-photo'],'url(/assets/branding/career-atlas/ae-heritage.webp)');
  assert.equal(cls(other,'op-passport').length,0);
});

test('A denied reader can see the country design but cannot see protected vacancy values or any individual job card',()=>{
  const {api}=harness(false);
  const shell=api.renderCountry(india,[fixture]);
  assert.equal(cls(shell,'op-country').length,1);
  assert.equal(cls(shell,'op-passport').length,0);
  assert.equal(cls(shell,'op-title-link').length,0);
  assert.ok(!text(shell).includes(fixture.title));
  assert.ok(!text(shell).includes(fixture.employer));
  assert.ok(cls(shell,'op-role-label').every(row=>text(row).endsWith('—')));
  assert.equal(cls(shell,'op-entitlement-notice').length,1);
});

test('world groups are disjoint, UK/CIS/Africa are independent and only matching live groups earn endorsement',()=>{
  const registry=[india,uae,{country:'United Kingdom',countryCode:'GB',region:'EUROPE'},{country:'Germany',countryCode:'DE',region:'EUROPE'},
    {country:'Kazakhstan',countryCode:'KZ',region:'CIS'},{country:'Nigeria',countryCode:'NG',region:'AFRICA'},
    {country:'United States',countryCode:'US',region:'NORTH AMERICA'},{country:'Australia',countryCode:'AU',region:'OCEANIA'},{country:'Brazil',countryCode:'BR',region:'LATAM'}];
  const {api,master}=harness(true,registry);
  const positions=registry.map((c,i)=>({...fixture,id:'test-'+i,dedupeKey:'test-'+i,countryCode:c.countryCode,region:c.region}));
  positions.push({...fixture,id:'global',dedupeKey:'global',countryCode:null,region:'GLOBAL / UNSPECIFIED'});
  api.renderMaster(positions);
  const cards=cls(master,'op-master-region');
  assert.equal(cards.length,8);
  assert.equal(cls(master,'op-ask-seal').length,8);
  const active=cards.map(c=>Number(cls(c,'op-metric')[0].children[0].textContent));
  assert.deepEqual(active,[2,1,1,1,1,1,1,1]);
  const uk=cards.find(c=>c.attributes['data-atlas-region']==='UK');
  assert.equal(cls(uk,'op-metric').at(-1).children[0].textContent,'1');
  api.renderMaster([positions[0]]);
  assert.equal(cls(master,'op-ask-seal').length,1);
});

test('explicit geographic navigation replaces the previous card; filters do not reopen country details',()=>{
  const {api,atlas,world,form,nav,master,sealHost,routes}=harness();
  api.setRecords([fixture]);api.populateCountries();api.renderAtlas();
  assert.equal(form.elements.countryCode.disabled,true);assert.equal(master.hidden,false);
  assert.equal(cls(sealHost,'op-ask-seal').length,1);assert.equal(cls(atlas,'op-signature-job').length,0);
  assert.equal(world.hidden,false);assert.equal(nav.hidden,true);
  api.selectRegion('APAC');
  assert.equal(world.hidden,true);assert.equal(nav.hidden,false);assert.equal(master.hidden,true);
  assert.equal(form.elements.countryCode.disabled,false);assert.equal(cls(atlas,'op-signature-job').length,0);
  assert.equal(cls(atlas,'op-signature-region').length,1);
  assert.equal(cls(atlas,'op-country').length,0);
  assert.equal(cls(atlas,'op-signature-country').flatMap(tile=>cls(tile,'op-ask-seal')).length,1);
  api.selectCountry(india);
  assert.ok(routes.some(([method,url])=>method==='push'&&url.includes('atlasRegion=APAC')));
  assert.ok(routes.some(([method,url])=>method==='push'&&url.includes('countryCode=IN')));
  assert.equal(cls(atlas,'op-signature-region').length,0);
  assert.ok(!cls(atlas,'op-country')[0].open);
  assert.equal(cls(atlas,'op-signature-job').length,1);
  cls(atlas,'op-country')[0].open=true;
  form.elements.q.value='unmatched';
  api.renderAtlas();
  assert.ok(!cls(atlas,'op-country')[0].open);
  assert.equal(cls(atlas,'op-signature-job').length,0);
  assert.equal(cls(atlas,'op-ask-seal').length,0);
  api.selectRegion('APAC');
  assert.equal(cls(atlas,'op-country').length,0);
  api.selectWorld();
  assert.equal(world.hidden,false);
  assert.equal(nav.hidden,true);
  assert.equal(cls(atlas,'op-signature-region').length,0);
  assert.equal(form.elements.q.value,'unmatched');
});

test('function selection alone opens a scoped job stream; keywords alone do not bypass navigation',()=>{
  const {api,atlas,form,master,world,nav}=harness();
  api.setRecords([fixture]);api.populateCountries();
  form.elements.q.value='Synthetic';api.renderAtlas();
  assert.equal(world.hidden,false);assert.equal(cls(atlas,'op-signature-job').length,0);
  form.elements.roleFamily.value='BANKING_PAYMENTS';api.renderAtlas();
  assert.equal(world.hidden,true);assert.equal(master.hidden,true);
  assert.equal(cls(atlas,'op-signature-job').length,1);
  assert.equal(text(nav).includes('Function: Banking / payments'),true);
  api.selectRegion('APAC');
  assert.equal(cls(atlas,'op-signature-job').length,0);
  api.selectCountry(india);
  assert.equal(cls(atlas,'op-signature-job').length,1);
  api.selectWorld();
  assert.equal(form.elements.roleFamily.value,'');assert.equal(world.hidden,false);
  assert.equal(cls(atlas,'op-signature-job').length,0);
});

test('compact job summary exposes only evidenced optional organization classification and source-supplied consultant',()=>{
  const {api}=harness();
  const evidence={url:'https://example.test/employer-category',checkedAt:timestamp.slice(0,10)};
  const verifiedRole={...fixture,organizationCategory:'PSP',organizationCategoryEvidence:evidence,hiringConsultant:'Synthetic recruiter'};
  const card=cls(api.renderCountry(india,[verifiedRole]),'op-passport')[0];
  assert.ok(text(cls(card,'op-job-facts')[0]).includes('PSP'));
  assert.ok(text(cls(card,'op-job-facts')[0]).includes('Synthetic recruiter'));
  const unknown=cls(api.renderCountry(india,[{...fixture,organizationCategory:'PSP'}]),'op-passport')[0];
  assert.ok(text(cls(unknown,'op-job-facts')[0]).includes('Not classified'));
  assert.ok(!text(cls(unknown,'op-job-facts')[0]).includes('PSP'));
});
