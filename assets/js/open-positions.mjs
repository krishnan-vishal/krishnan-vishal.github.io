import { filterVacancies, sortVacancies, vacancyAggregates, vacancyExpiryReason } from './open-positions-model.mjs';

const atlas = document.querySelector('#op-atlas');
const form = document.querySelector('#op-filters');
const status = document.querySelector('#op-status');
const countryFilter = form.elements.countryCode;
const labels = {
    REMOTE: 'Remote', HYBRID: 'Hybrid', ONSITE: 'On-site', NOT_STATED: 'Not stated',
    FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACT: 'Contract', FREELANCE: 'Freelancer',
    INTERNSHIP: 'Internship', TEMPORARY: 'Temporary', BUSINESS_LEADERSHIP: 'Business / leadership',
    IT_FRONTEND: 'IT · frontend', IT_BACKEND: 'IT · backend', IT_FULL_STACK: 'IT · full-stack',
    IT_OTHER: 'IT · other', BANKING_PAYMENTS: 'Banking / payments', PRODUCT_OPERATIONS: 'Product / operations',
    AML_RISK_COMPLIANCE: 'AML / risk / compliance', FINANCE_TREASURY: 'Finance / treasury',
    CYBER_AI_DATA: 'Cyber / AI / data', OTHER: 'Other'
};
const workIcons = { REMOTE: '⌂', HYBRID: '◫', ONSITE: '⌖', NOT_STATED: '?' };
let countries = [];
let records = [];
let configured = false;
let verified = false;
let gateState = 'loading';
let preferenceOwner = null;
let preferenceLoaded = false;
let preferenceAvailable = false;
let loadSequence=0;
const preferenceMessage=document.querySelector('#op-preference-status');
const savePreferences=document.querySelector('#op-save-preferences');
const resetPreferences=document.querySelector('#op-reset-preferences');
function preferenceState(available){
    preferenceAvailable=available;
    savePreferences.disabled=!available;resetPreferences.disabled=!available;
}
function restorePreferences(filters){
    const query=new URLSearchParams(location.search);
    if(query.has('atlasRegion')||query.has('region')||query.has('countryCode'))return;
    for(const name of ['q','region','roleFamily','workMode','employmentType','experience','sort']){
        const el=form.elements[name],value=filters[name];
        if(query.has(name)||typeof value!=='string')continue;
        if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===value))continue;
        el.value=value;
    }
    populateCountries(query.get('countryCode')||(!query.has('region')?filters.countryCode:'')||'');
}
async function writePreferences(action){
    if(!verified||!preferenceAvailable)return;
    const owner=preferenceOwner;
    preferenceMessage.textContent='Saving…';
    try{
        const config=window.GPIR_SUPABASE_PUBLIC_CONFIG,session=await window.GPIRReaderAuth?.getSession?.();
        if(!config?.url||!session?.access_token||!session?.user?.id||session.user.id!==owner)throw Error('SESSION_CHANGED');
        const url=new URL('/functions/v1/gpir-source-directory?catalog=open-positions&preferences=1',config.url);
        if(url.protocol!=='https:'||! /^[a-z0-9]{20}\.supabase\.co$/.test(url.hostname))throw Error('PREFERENCE_UNAVAILABLE');
        const headers=new Headers({'content-type':'application/json'});headers.set('apikey',config.publishableKey);headers.set('Authorization','Bearer '+session.access_token);
        const body=action==='save'?{action,filters:Object.fromEntries(new FormData(form).entries())}:{action};
        const response=await fetch(url,{method:'POST',headers,body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(8000)});
        if(!response.ok||preferenceOwner!==owner)throw Error('PREFERENCE_NOT_SAVED');
        preferenceMessage.textContent=action==='save'?'Your requirements are saved to your GPIR account.':'Saved requirements cleared.';
        if(action==='reset'){form.reset();selectedGroup='';populateCountries();renderAtlas();}
    }catch{preferenceMessage.textContent='Requirements were not saved. Verify your GPIR session and try again.';}
}
savePreferences.addEventListener('click',()=>writePreferences('save'));
resetPreferences.addEventListener('click',()=>writePreferences('reset'));

let asOf = '';
let selectedGroup = '';
let initialScroll = false;
const atlasPath='/pages/repository/open-positions.html';
const priorityCountries={APAC:['IN','SG','JP','PH','HK','ID'],AM:['US','CA','BR','MX'],AF:['ZA','NG','KE','EG'],CIS:['KZ','UZ','AM'],EU:['DE','FR','NL'],UK:['GB'],GCC:['AE','SA','QA'],OC:['AU','NZ']};
const featureArtwork={AE:'/assets/branding/career-atlas/ae-heritage.webp',IN:'/assets/branding/career-atlas/in-heritage.png'};
const regionLabel=country=>country.region==='GCC / MIDDLE EAST'&&country.countryCode==='AE'?'GCC':country.region;
const countryArtwork=country=>featureArtwork[country?.countryCode]||'';
function countryHref(country){return atlasPath+'?'+new URLSearchParams({region:country.region,countryCode:country.countryCode})+'#op-atlas';}
function regionHref(group){return atlasPath+'?'+new URLSearchParams({atlasRegion:group})+'#op-atlas';}
function routeToStream(){if(initialScroll)return;initialScroll=true;if(location.hash==='#op-atlas')requestAnimationFrame(()=>{atlas.scrollIntoView({block:'start'});atlas.focus({preventScroll:true});});}
function updateRoute(params){history.replaceState(null,'',atlasPath+'?'+new URLSearchParams(params)+'#op-atlas');}
function showStream(){atlas.scrollIntoView({block:'start'});atlas.focus({preventScroll:true});}
function clearScope(){for(const field of ['q','roleFamily','experience','workMode','employmentType'])form.elements[field].value='';}
function selectRegion(group){
    selectedGroup=group;clearScope();form.elements.region.value='';populateCountries();updateRoute({atlasRegion:group});renderAtlas();showStream();
}
const regionDesign = [
    ['APAC','Asia Pacific (APAC)','South Asia, Southeast Asia & East Asia','#ef8729'],
    ['AM','Americas','North America, Latin America & Caribbean','#1ba0b0'],
    ['AF','Africa','African payments and financial technology','#189a73'],
    ['CIS','CIS','Central Asia & regional markets','#9671d6'],
    ['EU','Continental Europe','European payments and financial infrastructure','#3465d8'],
    ['UK','United Kingdom','UK payments and financial technology','#ac8641'],
    ['GCC','GCC & Middle East','Gulf and Middle Eastern markets','#d64054'],
    ['OC','Oceania','Australia, New Zealand & Pacific markets','#397d98'],
    ['GL','Global / location not confirmed','Worldwide or unspecified vacancy location','#657386']
];
// A disjoint world projection, with old deep links retained for existing readers.
const regionGroup = c => ['SOUTH ASIA','APAC'].includes(c.region) ? 'APAC' :
    c.region==='EUROPE' ? (c.countryCode==='GB'?'UK':'EU') :
    c.region==='AFRICA'?'AF':c.region==='CIS'?'CIS':
    c.region==='GCC / MIDDLE EAST'?'GCC':c.region==='OCEANIA'?'OC':
    ['LATAM','NORTH AMERICA'].includes(c.region)?'AM':'GL';
const southeastCodes=new Set(['BN','KH','ID','LA','MY','MM','PH','SG','TH','TL','VN']);
function matchesGroup(c,key){
    if(key==='SA')return c.region==='SOUTH ASIA';
    if(key==='SEA')return c.region==='APAC'&&southeastCodes.has(c.countryCode);
    if(key==='EAP')return c.region==='OCEANIA'||c.region==='APAC'&&!southeastCodes.has(c.countryCode);
    if(key==='MEA')return ['AFRICA','GCC / MIDDLE EAST'].includes(c.region);
    return regionGroup(c)===key;
}
const recognizedGroup=key=>regionDesign.some(([code])=>code===key)||['SA','SEA','EAP','MEA'].includes(key);
function metric(value,label) {
    const metric=node('div','op-metric');
    metric.append(node('strong','',verified?String(value):'—'),node('span','',label));
    return metric;
}
function selectCountry(country) {
    selectedGroup='';clearScope();
    form.elements.region.value=country.region;
    populateCountries(country.countryCode);
    updateRoute({region:country.region,countryCode:country.countryCode});renderAtlas();showStream();
}
// This seal is a display of the existing entitled, active, signed catalogue.
// It never grants access, overrides original-date evidence, or endorses employers.
function endorsementSeal() {
    const seal=node('span','op-ask-seal');
    seal.title='ASK ENDORSED: GPIR-validated vacancy intelligence, not an endorsement of the employer.';
    const mark=node('span','op-ask-seal-mark','✓');
    mark.setAttribute('aria-hidden','true');
    const words=node('span','op-ask-seal-words');
    words.append(node('strong','','ASK'),node('small','','ENDORSED'));
    seal.append(mark,words);
    return seal;
}
function renderMaster(current) {
    const master=document.querySelector('#op-master');
    master.replaceChildren();
    for(const [key,name,description,color] of regionDesign){
        const priority=priorityCountries[key]||[];
        const rank=c=>priority.includes(c.countryCode)?priority.indexOf(c.countryCode):priority.length;
        const list=countries.filter(c=>c.countryCode&&regionGroup(c)===key).sort((a,b)=>rank(a)-rank(b)||a.country.localeCompare(b.country));
        const codes=new Set(list.map(c=>c.countryCode));
        if(key==='GL')codes.add('');
        const totals=vacancyAggregates(current.filter(r=>key==='GL'?!r.countryCode:codes.has(r.countryCode)&&matchesGroup(r,key)));
        const card=node('article','op-master-region');
        card.style.setProperty('--region-color',color);card.setAttribute('data-atlas-region',key);
        const heading=node('div','op-master-region-head');
        heading.append(node('span','op-eyebrow','REGION · '+key),verified&&totals.active?endorsementSeal():node('span','op-master-state',verified?'No active roles':'Awaiting verification'));
        const title=node('h3');const regionLink=node('a','op-region-title',name);regionLink.href=regionHref(key);
        regionLink.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();selectRegion(key);}});
        title.append(regionLink);const banner=node('div','op-region-art');banner.setAttribute('aria-hidden','true');card.append(banner,heading,title,node('p','op-muted',description));
        const chips=node('div','op-country-chips');
        const linkFor=c=>{
            const link=node('a','op-chip');link.append(node('strong','op-chip-code',c.countryCode),document.createTextNode(' '+(c.countryCode==='AE'?'UAE':c.country)));link.href=countryHref(c);
            link.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();selectCountry(c);}});
            return link;
        };
        const visibleCount=key==='APAC'?4:3;
        for(const c of list.slice(0,visibleCount))chips.append(linkFor(c));
        if(list.length>visibleCount){
            const more=node('details','op-more-countries');
            more.append(node('summary','op-chip','+'+(list.length-visibleCount)));
            for(const c of list.slice(visibleCount))more.append(linkFor(c));
            chips.append(more);
        }
        card.append(chips);
        const metrics=node('div','op-region-metrics');
        metrics.append(metric(totals.active,'Roles'),metric(totals.newThisWeek,'New'),metric(totals.employers,'Employers'));
        const coverage=node('div','op-metric');
        coverage.append(node('strong','',String(list.length)),node('span','','Countries'));
        metrics.append(coverage);card.append(metrics);master.append(card);
    }
    document.querySelector('#op-asof').textContent='Data as of: '+(verified&&asOf?asOf:'—');
}
function unavailableCounts() {
    verified=false;preferenceState(false);preferenceOwner=null;preferenceLoaded=false;
    for(const id of ['op-total','op-new','op-employers'])setCount(id,'—');
    renderMaster([]);
}

let expiryTimer;

function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function flag(code) {
    if (!/^[A-Z]{2}$/.test(code || '')) return '';
    return String.fromCodePoint(...[...code].map(char => char.charCodeAt(0) + 127397));
}

function addFlag(parent, country) {
    const image = node('img', 'op-flag-art');
    image.src = `/assets/icons/flags/${country.countryCode.toLowerCase()}.svg`;
    image.alt = '';
    image.width = 24;
    image.height = 16;
    image.loading = 'lazy';
    image.addEventListener('error', () => {
        image.replaceWith(node('span', 'op-flag-fallback', flag(country.countryCode)));
    }, { once: true });
    parent.append(image);
}

function countryHue(code) {
    let value = 0;
    for (const char of code) value = (value * 31 + char.charCodeAt(0)) % 360;
    return String(value);
}

function setCount(id, count) {
    document.getElementById(id).textContent = String(count);
}

function option(select, value, text) {
    const item = node('option', '', text);
    item.value = value;
    select.append(item);
}

function configureFilters() {
    const regionNames = [...new Set(countries.map(country => country.region))].sort();
    const requested = new URLSearchParams(location.search);
    for (const region of regionNames) option(form.elements.region, region, region.replaceAll('_', ' '));
    if(recognizedGroup(requested.get('atlasRegion')))selectedGroup=requested.get('atlasRegion');
    if (regionNames.includes(requested.get('region'))) {form.elements.region.value = requested.get('region');selectedGroup='';}
    populateCountries(requested.get('countryCode') || '');
    if (requested.has('q')) form.elements.q.value = requested.get('q').slice(0, 120);
}

function populateCountries(selected = '') {
    const region = form.elements.region.value;
    const available = countries.filter(country => (!region || country.region === region)&&(!selectedGroup||matchesGroup(country,selectedGroup)));
    countryFilter.replaceChildren(new Option('All countries', ''));
    for (const country of available) option(countryFilter, country.countryCode, country.country);
    countryFilter.disabled = available.length === 0;
    if (available.some(country => country.countryCode === selected)) countryFilter.value = selected;
}

function addCount(parent, value, label) {
    const item = node('span', 'op-country-count', `${value} ${label}`);
    parent.append(item);
}

function employerFlag(record) {
    if (!record.firmCountryEvidence?.url || !/^https:\/\//i.test(record.firmCountryEvidence.url) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(record.firmCountryEvidence.checkedAt || '')) return '';
    const country = countries.find(item => item.countryCode === record.hiringCountryCode);
    if (!country) return '';
    return country;
}

function renderJob(record) {
    const article=node('article','op-job op-passport');
    const header=node('div','op-passport-head');
    const prefix=node('div','op-passport-prefix');
    prefix.append(node('span','op-eyebrow','ENTITLED'),node('span','',labels[record.roleFamily]||'CAREER OPPORTUNITY'));
    const brand=node('img','op-passport-logo');brand.src='/assets/branding/logos/fo-mark.svg';brand.alt='GPIR';brand.width=38;brand.height=38;
    const brandLockup=node('div','op-passport-brand');
    const brandText=node('span');brandText.append(node('strong','','GPIR'),node('small','','FINTECHOISIS'));brandLockup.append(brand,brandText);
    header.append(prefix,brandLockup);article.append(header);
    const body=node('div','op-passport-body');
    const country=countries.find(item=>item.countryCode===record.countryCode&&item.region===record.region);
    const identity=node('div','op-passport-identity');
    const copy=node('div','op-passport-identity-copy');
    if(country?.countryCode){
        const locationLabel=node('div','op-job-country');addFlag(locationLabel,country);locationLabel.append(document.createTextNode(country.country.toUpperCase()+' · '+regionLabel(country)));
        copy.append(locationLabel);
    }
    const title=node('h4');const titleLink=node('a','op-title-link',record.title);
    titleLink.href=record.applicationUrl;titleLink.target='_blank';titleLink.rel='noopener noreferrer';
    title.append(titleLink);copy.append(title,node('p','op-job-employer',record.employer+' · '+record.location));
    const firm=employerFlag(record);
    if(firm){
        const firmLabel=node('span','op-firm-country');addFlag(firmLabel,firm);
        firmLabel.append(document.createTextNode('Hiring organization · '+firm.country));copy.append(firmLabel);
    }
    identity.append(copy);
    if(countryArtwork(country)){
        const thumb=node('div','op-job-landmark');const photo=node('img');photo.src=countryArtwork(country);photo.alt='';photo.loading='lazy';thumb.append(photo);
        const cap=node('span','op-job-landmark-label');addFlag(cap,country);cap.append(document.createTextNode(country.countryCode));thumb.append(cap);identity.append(thumb);
    }
    body.append(identity);
    const metrics=node('div','op-passport-metrics');
    metrics.append(metric(record.experienceYears===null?'Not stated':record.experienceYears===0?'Fresher':record.experienceYears+'+ years','Experience'),
        metric((workIcons[record.workMode]||'?')+' '+(labels[record.workMode]||'Not stated'),'Workplace'),
        metric(labels[record.employmentType]||'Not stated','Employment'));
    body.append(metrics);
    const panel=node('details','op-job-detail-panel');panel.append(node('summary','','Role details & source evidence'));
    panel.append(node('h5','op-eyebrow','Professional mandate'),node('p','',record.summary||'Not stated by the employer.'));
    if(record.skills?.length){
        panel.append(node('h5','op-eyebrow','Core expertise'));
        const skills=node('ul','op-job-skills');for(const skill of record.skills)skills.append(node('li','',skill));panel.append(skills);
    }
    else panel.append(node('h5','op-eyebrow','Core expertise'),node('p','op-muted','Not stated by the employer.'));
    const details=node('dl','op-passport-details');
    for(const [label,value] of [['Compensation',record.compensation||'Not disclosed'],['Visa sponsorship',record.visa||'Not specified'],['Relocation',record.relocation],['Source',record.source?.publisher]]){
        if(value){details.append(node('dt','',label),node('dd','',value));}
    }
    panel.append(details);
    const remaining=Math.max(0,Math.ceil((Date.parse(record.expiresAt)-Date.now())/86400000));
    const evidence=node('div','op-passport-evidence');
    evidence.append(endorsementSeal(),node('span','',remaining+' day'+(remaining===1?'':'s')+' remaining on GPIR'));
    body.append(evidence);
    const detailsDisclosure=node('details','op-job-evidence');detailsDisclosure.append(node('summary','','Source evidence'),node('p','',record.source?.evidence),node('p','op-muted','Validated '+record.source?.validatedAt));
    if(record.source?.url){const original=node('a','op-original-listing','View original source listing ↗');original.href=record.source.url;original.target='_blank';original.rel='noopener noreferrer';detailsDisclosure.append(original);}
    panel.append(detailsDisclosure);body.append(panel);
    const link=node('a','op-job-apply','Explore & apply ↗');link.setAttribute('aria-label','Apply at original listing: '+record.title);link.href=record.applicationUrl;link.target='_blank';link.rel='noopener noreferrer';
    body.append(link,node('p','op-muted','Career Passport · active while the position remains live'));article.append(body);return article;
}

function renderCountry(country,countryRecords) {
    if(!verified)countryRecords=[];
    const section=node('details','op-country');
    section.style.setProperty('--country-hue',countryHue(country.countryCode));
    const artwork=countryArtwork(country);if(artwork){section.classList.add('op-country-photo');section.style.setProperty('--op-country-photo','url('+artwork+')');}
    const summary=node('summary','op-country-hero');
    const label=node('span','op-country-hero-label');
    if(country.countryCode)addFlag(label,country);
    label.append(node('span','op-country-name',country.countryCode==='AE'?'UAE':country.country));
    label.append(node('span','op-country-subtitle',regionLabel(country)+' · COUNTRY CAREER INTELLIGENCE'));
    if(verified&&countryRecords.length)summary.append(endorsementSeal());
    summary.append(label,node('span','op-country-expand','View country intelligence ↕'));section.append(summary);
    const body=node('div','op-country-body');
    const aggregate=vacancyAggregates(countryRecords);
    const totals=node('div','op-country-metrics');
    totals.append(metric(aggregate.active,'Active positions'),metric(aggregate.newThisWeek,'New this week'),metric(aggregate.employers,'Employers'));body.append(totals);
    body.append(node('h4','','Opportunity distribution'));
    const buckets=[
        ['Business & leadership',r=>r.roleFamily==='BUSINESS_LEADERSHIP'],
        ['Technology & development',r=>String(r.roleFamily||'').startsWith('IT_')||r.roleFamily==='CYBER_AI_DATA'],
        ['Banking & payments',r=>r.roleFamily==='BANKING_PAYMENTS'],
        ['AML, risk & compliance',r=>r.roleFamily==='AML_RISK_COMPLIANCE'],
        ['Operations & treasury',r=>['PRODUCT_OPERATIONS','FINANCE_TREASURY'].includes(r.roleFamily)],
        ['Graduate opportunities',r=>r.experienceYears===0],
        ['Other',r=>r.roleFamily==='OTHER']
    ].map(([label,test])=>[label,countryRecords.filter(r=>r.experienceYears===0?label==='Graduate opportunities':label!=='Graduate opportunities'&&test(r)).length]);
    for(const [label,count] of buckets){
        if(label==='Other'&&!count)continue;
        const row=node('div','op-role-row');const text=node('div','op-role-label');text.append(node('span','',label),node('strong','',verified?String(count):'—'));
        const meter=node('div','op-role-meter');const fill=node('div','op-role-fill');const peak=Math.max(1,...buckets.map(([,n])=>n));fill.style.width=(100*count/peak)+'%';meter.append(fill);row.append(text,meter);body.append(row);
    }
    const modes=node('div','op-country-metrics op-mode-metrics');
    for(const mode of ['ONSITE','REMOTE','HYBRID','NOT_STATED']){
        if(mode==='NOT_STATED'&&!aggregate.workModes[mode])continue;
        const item=metric(aggregate.workModes[mode],labels[mode]);item.prepend(node('span','op-mode-icon',workIcons[mode]));modes.append(item);
    }
    body.append(modes);
    const streamId='op-jobs-'+(country.countryCode||'global').toLowerCase();
    const scopedLink=node('a','op-job-apply','Explore '+(country.countryCode==='AE'?'UAE':country.country)+' opportunities →');
    scopedLink.href='#'+streamId;
    scopedLink.addEventListener('click',event=>{
        event.preventDefault();section.open=true;const stream=document.getElementById(streamId);
        if(stream){stream.scrollIntoView({block:'start'});stream.focus({preventScroll:true});}
    });
    body.append(scopedLink,node('p','op-muted',verified?'Dynamically calculated from verified live opportunities.':'Vacancy metrics are available only to entitled readers.'));
    if(country.countryCode==='IN')body.append(node('p','op-artwork-credit','Country illustration · India'));
    const stream=node('section','op-passport-stream');stream.id=streamId;stream.tabIndex=-1;
    stream.append(node('h4','op-jobs-heading','ENTITLED · '+country.country+' open positions'));
    if(!verified)stream.append(gateNotice());
    else if(!countryRecords.length)stream.append(node('p','op-empty','No verified active opportunities currently published for this country.'));
    else for(const record of countryRecords)stream.append(renderJob(record));
    section.append(body);
    const shell=node('div','op-country-shell');shell.append(section,stream);return shell;
}

function renderAtlas() {
    clearTimeout(expiryTimer);
    const now = new Date();
    records = records.filter(record => !vacancyExpiryReason(record, now));
    let nextExpiry = Infinity;
    for (const record of records) {
        const deadline = record.deadline ? Date.parse(record.deadline + 'T00:00:00Z') + 86400000 : Infinity;
        nextExpiry = Math.min(nextExpiry, Date.parse(record.expiresAt),
            Date.parse(record.lastVerifiedAt) + 86400001, Number.isFinite(deadline) ? deadline : Infinity);
    }
    if (Number.isFinite(nextExpiry)) expiryTimer = setTimeout(renderAtlas, Math.max(0, nextExpiry - Date.now()));
    renderMaster(verified?records:[]);
    const filters = Object.fromEntries(new FormData(form).entries());
    const scope=selectedGroup?new Set(countries.filter(c=>matchesGroup(c,selectedGroup)).map(c=>c.countryCode)):null;
    const filtered = sortVacancies(filterVacancies(verified?records:[], filters, now).filter(r=>!scope||scope.has(r.countryCode||'')), filters.sort);
    const overall = vacancyAggregates(filtered, now);
    const world=vacancyAggregates(records,now);
    setCount('op-total', verified?world.active:'—');
    setCount('op-new', verified?world.newThisWeek:'—');
    setCount('op-employers', verified?world.employers:'—');
    const openRegions=new Set([...atlas.querySelectorAll('.op-region[open]')].map(e=>e.dataset.region));
    const openCountries=new Set([...atlas.querySelectorAll('.op-country[open]')].map(e=>e.dataset.country));
    atlas.replaceChildren();
    if(!verified&&!selectedGroup&&!form.elements.region.value&&!countryFilter.value){atlas.append(gateNotice());status.textContent=gateMessage();return;}
    const regionChoices = [...new Set(countries.map(country => country.region))].sort();
    for (const region of regionChoices) {
        if (form.elements.region.value && form.elements.region.value !== region) continue;
        const regionCountries = countries.filter(country => country.region === region && (!scope||scope.has(country.countryCode)) &&
            (!countryFilter.value || country.countryCode === countryFilter.value));
        if (!regionCountries.length) continue;
        const regionRecords = filtered.filter(record => record.region === region);
        const regionAggregate = vacancyAggregates(regionRecords);
        if(verified&&!selectedGroup&&!form.elements.region.value&&!countryFilter.value&&!regionAggregate.active)continue;
        const disclosure = node('details', 'op-region');
        disclosure.dataset.region=region;
        if (openRegions.has(region)||selectedGroup||countryFilter.value||region === form.elements.region.value || location.hash === `#${region.toLowerCase()}`) disclosure.open = true;
        const heading = document.createElement('summary');
        heading.append(node('h3', '', region.replaceAll('_', ' ')));
        heading.append(node('span', 'op-muted', verified?`${regionAggregate.active} active · ${regionAggregate.newThisWeek} new this week · ${regionAggregate.employers} employers`:'ENTITLED · Vacancy metrics restricted'));
        disclosure.append(heading);
        const body = node('div', 'op-region-body');
        const regionLink = document.createElement('a');
        regionLink.href = countryFilter.value?countryHref(countries.find(c=>c.countryCode===countryFilter.value)):selectedGroup?regionHref(selectedGroup):atlasPath+'?'+new URLSearchParams({region})+'#op-atlas';
        regionLink.textContent = `View ${region.replaceAll('_', ' ')} opportunity stream`;
        body.append(regionLink);
        const grid = node('div', 'op-country-grid');
        for (const country of regionCountries) {
            const countryRecords = filtered.filter(record => record.region === country.region && (record.countryCode || '') === country.countryCode);
            if(verified&&!countryFilter.value&&!selectedGroup&&!form.elements.region.value&&!countryRecords.length)continue;
            const shell=renderCountry(country,countryRecords);
            const countryCard=shell.querySelector('.op-country');countryCard.dataset.country=country.countryCode;
            if(openCountries.has(country.countryCode)||countryRecords.length||(countryFilter.value===country.countryCode&&countryFilter.value))countryCard.open=true;
            grid.append(shell);
        }
        body.append(grid);
        disclosure.append(body);
        atlas.append(disclosure);
    }
    status.textContent = !verified?gateMessage():overall.active
        ? `${overall.active} verified active opportunit${overall.active === 1 ? 'y' : 'ies'} match these filters.`
        : 'No verified active opportunities match these filters. Country and employer counts are based only on published active listings.';
}

function gateMessage(){
    if(gateState==='guest'||gateState==='subscription')return 'ENTITLED · A GPIR subscription is required to view opportunities.';
    return gateState==='loading'?'Checking access to verified opportunities…':'Verified opportunity data is temporarily unavailable; no estimated listings are shown.';
}
function gateNotice(){
    const panel=node('div','op-empty op-entitlement-notice');
    panel.append(node('p','',gateState==='guest'||gateState==='subscription'?'Sign in with an active GPIR entitlement to view verified individual vacancies.':gateState==='loading'?'Checking vacancy access…':'The verified vacancy stream is temporarily unavailable.'));
    if(gateState==='guest'||gateState==='subscription'){
        const action=node('a','op-job-apply',gateState==='subscription'?'Manage subscription in My GPIR':'Sign in to GPIR');
        action.href=gateState==='subscription'?'/reader/my-gpir/':'/reader/sign-in/?returnTo='+encodeURIComponent(location.pathname+location.search+location.hash);
        panel.append(action);
    }
    return panel;
}
function showEntitledGate(signedIn) {
    records=[];gateState=signedIn?'subscription':'guest';unavailableCounts();
    renderAtlas();routeToStream();
}

async function loadData() {
    const sequence=++loadSequence;
    const countriesResponse=await fetch('/assets/data/fx/country-currency-registry.json',{cache:'force-cache'});
    if(!countriesResponse.ok)throw Error('Atlas configuration unavailable');
    const countryRegistry=await countriesResponse.json();
    if(sequence!==loadSequence)return;
    if(!Array.isArray(countryRegistry.countries))throw Error('Atlas configuration invalid');
    countries=countryRegistry.countries.filter(country=>/^[A-Z]{2}$/.test(country.countryCode||'')&&country.country&&country.region)
      .map(({country,countryCode,region,subregion})=>({country,countryCode,region,subregion}));
    countries.push({country:'Worldwide / location not confirmed',countryCode:'',region:'GLOBAL / UNSPECIFIED'});
    if(!configured){configureFilters();configured=true;}
    const config = window.GPIR_SUPABASE_PUBLIC_CONFIG;
    if (!config?.url || !config.publishableKey) throw Error('Vacancy relay unavailable');
    const endpoint = new URL('/functions/v1/gpir-source-directory?catalog=open-positions',config.url);
    if (endpoint.protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(endpoint.hostname)) throw Error('Vacancy relay unavailable');
    const session = await window.GPIRReaderAuth?.getSession?.();
    if(sequence!==loadSequence)return;
    if (!session?.access_token) { showEntitledGate(false); return; }
    if(preferenceOwner!==session.user?.id){preferenceOwner=session.user?.id||null;preferenceLoaded=false;preferenceState(false);}
    const headers = new Headers(); headers.set('apikey',config.publishableKey);
    headers.set('Authorization', 'Bearer '+session.access_token);
    const positionsResponse=await fetch(endpoint,{headers,cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(sequence!==loadSequence)return;
    if(positionsResponse.status===401||positionsResponse.status===403){showEntitledGate(positionsResponse.status===403);return;}
    if(!positionsResponse.ok)throw Error('Atlas data unavailable');
    const positions=await positionsResponse.json();
    if(sequence!==loadSequence)return;
    if(positions.schemaVersion!=='1.0'||positions.access!=='ALLOW'||!Array.isArray(positions.records))throw Error('Atlas data invalid');
    const safeHttps = value => {
        try {
            const url = new URL(value);
            return url.protocol === 'https:' && !url.username && !url.password;
        } catch { return false; }
    };
    const now = Date.now();
    records = positions.records.filter(record => record?.accessClass === 'ENTITLED' && record?.status === 'ACTIVE' && record.id === record.dedupeKey &&
        record.source?.sourceId && record.source?.publisher && record.source?.evidence &&
        /^\d{4}-\d{2}-\d{2}$/.test(record.source?.validatedAt || '') &&
        safeHttps(record.source?.url) && safeHttps(record.applicationUrl) &&
        /^\d{4}-\d{2}-\d{2}$/.test(record.source?.postedAt||'') &&
        Number.isFinite(Date.parse(record.source.postedAt)) && Date.parse(record.source.postedAt)<=now &&
        Date.parse(record.source.postedAt)+14*86400000>now &&
        Date.parse(record.expiresAt)<=Date.parse(record.source.postedAt)+14*86400000 &&
        Number.isFinite(Date.parse(record.firstPublishedAt)) && Date.parse(record.firstPublishedAt) <= now &&
        Number.isFinite(Date.parse(record.expiresAt)) && Date.parse(record.expiresAt) > now &&
        Date.parse(record.expiresAt) <= Date.parse(record.firstPublishedAt) + 14 * 86400000 &&
        Number.isFinite(Date.parse(record.lastVerifiedAt)) && Date.parse(record.lastVerifiedAt) <= now && Date.parse(record.lastVerifiedAt) >= now - 86400000 && Array.isArray(record.skills));
    const prefs=positions.preferences;
    preferenceState(Boolean(preferenceOwner&&prefs&&typeof prefs==='object'&&!Array.isArray(prefs)));
    if(!preferenceLoaded&&preferenceAvailable){restorePreferences(prefs);preferenceLoaded=true;}
    verified=true;gateState='allowed';asOf=new Date().toISOString();
    renderAtlas();routeToStream();
}

form.elements.region.addEventListener('change', () => { selectedGroup='';populateCountries();renderAtlas(); });
countryFilter.addEventListener('change', renderAtlas);
form.addEventListener('input', renderAtlas);
form.addEventListener('reset', event => setTimeout(() => { selectedGroup='';populateCountries();history.replaceState(null,'',atlasPath);renderAtlas(); }, 0));
function refresh() { return loadData().catch(() => {
    clearTimeout(expiryTimer);
    records=[];gateState='unavailable';unavailableCounts();renderAtlas();routeToStream();
}); }
renderMaster([]);
refresh();
window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
window.GPIR_SUPABASE_CLIENT?.auth?.onAuthStateChange?.(event=>{
    if(event==='SIGNED_OUT'||event==='SIGNED_IN'){++loadSequence;records=[];gateState='loading';unavailableCounts();renderAtlas();setTimeout(refresh,0);}
});
setInterval(refresh,120000);


