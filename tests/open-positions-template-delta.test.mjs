import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {vacancyAggregates, vacancyExpiryReason, filterVacancies, sortVacancies} from '../assets/js/open-positions-model.mjs';

// Minimal offline DOM model. The synthetic data is never published or fetched
// from GPIR. Real browser/hosted CI is still required before production release.
class Element {
  constructor(tagName='div') {this.tagName=tagName.toUpperCase();this.children=[];this.textContent='';this.className='';this.style={setProperty:(k,v)=>{this.style[k]=v}};this.classList={add:c=>{this.className+=(this.className?' ':'')+c}};this.attributes={};this.listeners={};}
  append(...items){this.children.push(...items)}
  prepend(...items){this.children.unshift(...items)}
  replaceChildren(...items){this.children=items}
  addEventListener(name,fn){this.listeners[name]=fn}
  setAttribute(k,v){this.attributes[k]=v}
  getAttribute(k){return this.attributes[k]??this[k]??null}
  focus(){this.focused=true}
  scrollIntoView(){this.scrolled=true}
}
const walk=(el,pred)=>[...(el instanceof Element&&pred(el)?[el]:[]),...(el instanceof Element?el.children.flatMap(c=>walk(c,pred)):[])];
const cls=(el,name)=>walk(el,e=>e.className.split(' ').includes(name));
const text=el=>typeof el==='string'?el:el.textContent+el.children.map(text).join('');
const now=new Date();const timestamp=now.toISOString();
const india={country:'India',countryCode:'IN',region:'SOUTH ASIA'};
const uae={country:'United Arab Emirates',countryCode:'AE',region:'GCC / MIDDLE EAST'};
const fixture={id:'test-role',dedupeKey:'test-role',title:'Synthetic vacancy',employer:'Synthetic employer',location:'Mumbai',region:'SOUTH ASIA',countryCode:'IN',hiringCountryCode:'IN',
  experienceYears:3,roleFamily:'BANKING_PAYMENTS',workMode:'HYBRID',employmentType:'FULL_TIME',summary:'Synthetic QA only',skills:['Payments'],source:{sourceId:'fixture',url:'https://example.test/source',publisher:'Official portal',evidence:'Synthetic',validatedAt:timestamp.slice(0,10),postedAt:timestamp.slice(0,10)},firmCountryEvidence:{url:'https://example.test/employer',checkedAt:timestamp.slice(0,10)},applicationUrl:'https://example.test/apply',status:'ACTIVE',accessClass:'ENTITLED',firstPublishedAt:timestamp,lastVerifiedAt:timestamp,expiresAt:new Date(+now+86400000).toISOString()};
function harness(verifiedState=true){
  const master=new Element(),asof=new Element(),atlas=new Element(),form=new Element('form');
  const inputs={};for(const name of ['q','region','countryCode','roleFamily','experience','workMode','employmentType','sort'])inputs[name]={value:'',addEventListener(){}};
  form.elements=inputs;
  const ids=new Map([['#op-master',master],['#op-asof',asof],['#op-atlas',atlas],['#op-filters',form]]);
  const doc={querySelector:k=>ids.get(k)||new Element(),createElement:t=>new Element(t),createTextNode:s=>s,getElementById:id=>walk(atlas,e=>e.id===id)[0]};
  const source=readFileSync(new URL('../assets/js/open-positions.mjs',import.meta.url),'utf8');
  // Execute the actual renderer and event creation code with no network startup.
  const renderer=source.slice(source.indexOf('\n\n')+2,source.indexOf("form.elements.region.addEventListener('change'"));
  const factory=new Function('document','window','location','history','filterVacancies','sortVacancies','vacancyAggregates','vacancyExpiryReason',
    renderer+"\ncountries=[...arguments[8]];verified=arguments[9];return {renderMaster,renderCountry,renderJob};");
  const api=factory(doc,{}, {search:'',hash:''},{},filterVacancies,sortVacancies,vacancyAggregates,vacancyExpiryReason,[india,uae],verifiedState);
  return {api,master,atlas,doc};
}
test('Master Ivory region and country anchors have stable scoped routes, even without a subscription',()=>{
  const {api,master}=harness(false);api.renderMaster([]);
  assert.equal(cls(master,'op-master-region').length,6);
  const regional=cls(master,'op-region-title').find(e=>text(e)==='South Asia');
  assert.equal(regional.href,'/pages/repository/open-positions.html?atlasRegion=SA#op-atlas');
  const country=cls(master,'op-chip').find(e=>text(e)==='IN India');
  assert.equal(country.tagName,'A');
  assert.equal(country.href,'/pages/repository/open-positions.html?region=SOUTH+ASIA&countryCode=IN#op-atlas');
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
  countryCTA.listeners.click({preventDefault(){}});
  assert.equal(shell.children[0].open,true);
  assert.equal(shell.children[1].focused,true);
  assert.equal(cls(shell,'op-country-metrics')[0].children[0].children[0].textContent,'1');
  const job=cls(shell,'op-passport')[0];
  assert.ok(text(cls(job,'op-passport-prefix')[0]).includes('ENTITLED'));
  assert.equal(cls(job,'op-title-link')[0].href,fixture.applicationUrl);
  assert.equal(cls(job,'op-job-apply')[0].href,fixture.applicationUrl);
  assert.equal(cls(job,'op-job-apply')[0].rel,'noopener noreferrer');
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
