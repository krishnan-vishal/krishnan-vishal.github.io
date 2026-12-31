import { filterVacancies, sortVacancies, vacancyAggregates, vacancyExpiryReason } from './open-positions-model.mjs';
import { activeEmployers, countryFlagPath, currencyMiniature, employerKey, regionGroup } from './open-positions-identity.mjs';

const atlas = document.querySelector('#op-atlas');
const form = document.querySelector('#op-filters');
const status = document.querySelector('#op-status');
const countryFilter = form.elements.countryCode;
const employerFilter = form.elements.employer;
const labels = {
    REMOTE: 'Remote', HYBRID: 'Hybrid', ONSITE: 'On-site', OFFSITE: 'Off-site', NOT_STATED: 'Not stated',
    FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACT: 'Contract', FREELANCE: 'Freelancer',
    INTERNSHIP: 'Internship', TEMPORARY: 'Temporary', BUSINESS_LEADERSHIP: 'Business / leadership',
    IT_FRONTEND: 'IT · frontend', IT_BACKEND: 'IT · backend', IT_FULL_STACK: 'IT · full-stack',
    IT_OTHER: 'IT · other', BANKING_PAYMENTS: 'Banking / payments', PRODUCT_OPERATIONS: 'Product / operations',
    AML_RISK_COMPLIANCE: 'AML / risk / compliance', FINANCE_TREASURY: 'Finance / treasury',
    CYBER_AI_DATA: 'Cyber / AI / data', OTHER: 'Other'
};
const workIcons = { REMOTE: '⌂', HYBRID: '◫', ONSITE: '⌖', OFFSITE: '↗', NOT_STATED: '?' };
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
        const el=form.elements[name],value=name==='region'?groupForSaved(filters.region,filters.countryCode):filters[name];
        if(query.has(name)||typeof value!=='string')continue;
        if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===value))continue;
        el.value=value;
    }
    selectedGroup=form.elements.region.value;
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
        const filters=new FormData(form);
        filters.delete('employer');
        const body=action==='save'?{action,filters:Object.fromEntries(filters)}:{action};
        const response=await fetch(url,{method:'POST',headers,body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(8000)});
        if(!response.ok||preferenceOwner!==owner)throw Error('PREFERENCE_NOT_SAVED');
        preferenceMessage.textContent=action==='save'?'Your requirements are saved to your GPIR account.':'Saved requirements cleared.';
        if(action==='reset'){form.reset();selectedGroup='';functionShortcut=null;populateCountries();updateRoute();renderAtlas();}
    }catch{preferenceMessage.textContent='Requirements were not saved. Verify your GPIR session and try again.';}
}
savePreferences.addEventListener('click',()=>writePreferences('save'));
resetPreferences.addEventListener('click',()=>writePreferences('reset'));

let asOf = '';
let selectedGroup = '';
let functionShortcut=null;
let initialScroll = false;
const atlasPath='/pages/repository/open-positions.html';
const signaturePoints=[[-71,-53.4],[-73,-50.8],[-74.7,-48.2],[-70.8,-48.2],[-66.9,-48.2],[-72.2,-45.6],[-68.5,-45.6],[169.3,-45.6],[-69.8,-43],[-66.2,-43],[147.1,-43],[172,-43],[-70.7,-40.4],[-67.3,-40.4],[-63.9,-40.4],[-71.4,-37.8],[-68.1,-37.8],[-64.8,-37.8],[-61.5,-37.8],[-58.3,-37.8],[142.5,-37.8],[145.8,-37.8],[175.4,-37.8],[-71.8,-35.2],[-68.6,-35.2],[-65.5,-35.2],[-62.3,-35.2],[-59.1,-35.2],[141.4,-35.2],[144.5,-35.2],[147.7,-35.2],[173.2,-35.2],[-68.9,-32.6],[-65.8,-32.6],[-62.7,-32.6],[-59.6,-32.6],[-56.6,-32.6],[-53.5,-32.6],[20.6,-32.6],[23.7,-32.6],[26.8,-32.6],[116.3,-32.6],[119.4,-32.6],[122.5,-32.6],[134.8,-32.6],[137.9,-32.6],[141,-32.6],[144.1,-32.6],[147.1,-32.6],[150.2,-32.6],[-68.9,-30],[-65.9,-30],[-62.9,-30],[-59.9,-30],[-56.9,-30],[-53.9,-30],[-50.9,-30],[18.1,-30],[21.1,-30],[24.2,-30],[27.2,-30],[30.2,-30],[117.2,-30],[120.2,-30],[123.2,-30],[126.2,-30],[129.2,-30],[132.2,-30],[135.2,-30],[138.2,-30],[141.2,-30],[144.2,-30],[147.2,-30],[150.2,-30],[-68.7,-27.4],[-65.8,-27.4],[-62.9,-27.4],[-59.9,-27.4],[-57,-27.4],[-54.1,-27.4],[-51.1,-27.4],[16.2,-27.4],[19.1,-27.4],[22.1,-27.4],[25,-27.4],[27.9,-27.4],[30.9,-27.4],[115.8,-27.4],[118.7,-27.4],[121.6,-27.4],[124.6,-27.4],[127.5,-27.4],[130.4,-27.4],[133.4,-27.4],[136.3,-27.4],[139.2,-27.4],[142.1,-27.4],[145.1,-27.4],[148,-27.4],[150.9,-27.4],[-68.3,-24.8],[-65.4,-24.8],[-62.6,-24.8],[-59.7,-24.8],[-56.8,-24.8],[-54,-24.8],[-51.1,-24.8],[-48.2,-24.8],[14.8,-24.8],[17.6,-24.8],[20.5,-24.8],[23.4,-24.8],[26.2,-24.8],[29.1,-24.8],[31.9,-24.8],[46.3,-24.8],[115,-24.8],[117.9,-24.8],[120.7,-24.8],[123.6,-24.8],[126.5,-24.8],[129.3,-24.8],[132.2,-24.8],[135.1,-24.8],[137.9,-24.8],[140.8,-24.8],[143.6,-24.8],[146.5,-24.8],[149.4,-24.8],[152.2,-24.8],[-67.7,-22.2],[-64.9,-22.2],[-62.1,-22.2],[-59.2,-22.2],[-56.4,-22.2],[-53.6,-22.2],[-50.8,-22.2],[-48,-22.2],[-45.2,-22.2],[-42.4,-22.2],[16.6,-22.2],[19.4,-22.2],[22.2,-22.2],[25,-22.2],[27.8,-22.2],[30.6,-22.2],[33.4,-22.2],[44.7,-22.2],[47.5,-22.2],[114.9,-22.2],[117.7,-22.2],[120.5,-22.2],[123.3,-22.2],[126.1,-22.2],[128.9,-22.2],[131.7,-22.2],[134.5,-22.2],[137.3,-22.2],[140.1,-22.2],[142.9,-22.2],[145.7,-22.2],[148.6,-22.2],[-69.6,-19.6],[-66.8,-19.6],[-64.1,-19.6],[-61.3,-19.6],[-58.6,-19.6],[-55.8,-19.6],[-53,-19.6],[-50.3,-19.6],[-47.5,-19.6],[-44.8,-19.6],[-42,-19.6],[13.2,-19.6],[16,-19.6],[18.7,-19.6],[21.5,-19.6],[24.2,-19.6],[27,-19.6],[29.8,-19.6],[32.5,-19.6],[46.3,-19.6],[123.6,-19.6],[126.4,-19.6],[129.1,-19.6],[131.9,-19.6],[134.6,-19.6],[137.4,-19.6],[140.2,-19.6],[142.9,-19.6],[145.7,-19.6],[-71.2,-17],[-68.5,-17],[-65.8,-17],[-63.1,-17],[-60.4,-17],[-57.7,-17],[-54.9,-17],[-52.2,-17],[-49.5,-17],[-46.8,-17],[-44.1,-17],[-41.3,-17],[13,-17],[15.8,-17],[18.5,-17],[21.2,-17],[23.9,-17],[26.6,-17],[29.3,-17],[32.1,-17],[34.8,-17],[37.5,-17],[45.7,-17],[48.4,-17],[124.5,-17],[127.2,-17],[129.9,-17],[132.7,-17],[135.4,-17],[138.1,-17],[143.5,-17],[-75.3,-14.4],[-72.6,-14.4],[-69.9,-14.4],[-67.3,-14.4],[-64.6,-14.4],[-61.9,-14.4],[-59.2,-14.4],[-56.5,-14.4],[-53.8,-14.4],[-51.2,-14.4],[-48.5,-14.4],[-45.8,-14.4],[-43.1,-14.4],[-40.4,-14.4],[13.3,-14.4],[16,-14.4],[18.6,-14.4],[21.3,-14.4],[24,-14.4],[26.7,-14.4],[29.4,-14.4],[32.1,-14.4],[34.7,-14.4],[37.4,-14.4],[40.1,-14.4],[48.2,-14.4],[126,-14.4],[131.4,-14.4],[134.1,-14.4],[142.1,-14.4],[-76.4,-11.8],[-73.8,-11.8],[-71.1,-11.8],[-68.4,-11.8],[-65.8,-11.8],[-63.1,-11.8],[-60.5,-11.8],[-57.8,-11.8],[-55.2,-11.8],[-52.5,-11.8],[-49.8,-11.8],[-47.2,-11.8],[-44.5,-11.8],[-41.9,-11.8],[-39.2,-11.8],[13.9,-11.8],[16.6,-11.8],[19.2,-11.8],[21.9,-11.8],[24.5,-11.8],[27.2,-11.8],[29.8,-11.8],[32.5,-11.8],[35.1,-11.8],[37.8,-11.8],[133.4,-11.8],[-77.3,-9.2],[-74.6,-9.2],[-72,-9.2],[-69.4,-9.2],[-66.7,-9.2],[-64.1,-9.2],[-61.5,-9.2],[-58.8,-9.2],[-56.2,-9.2],[-53.6,-9.2],[-50.9,-9.2],[-48.3,-9.2],[-45.7,-9.2],[-43,-9.2],[-40.4,-9.2],[-37.8,-9.2],[14.9,-9.2],[17.5,-9.2],[20.2,-9.2],[22.8,-9.2],[25.4,-9.2],[28.1,-9.2],[30.7,-9.2],[33.3,-9.2],[36,-9.2],[38.6,-9.2],[125.5,-9.2],[149.2,-9.2],[-77.9,-6.6],[-75.3,-6.6],[-72.7,-6.6],[-70.1,-6.6],[-67.5,-6.6],[-64.8,-6.6],[-62.2,-6.6],[-59.6,-6.6],[-57,-6.6],[-54.4,-6.6],[-51.8,-6.6],[-49.1,-6.6],[-46.5,-6.6],[-43.9,-6.6],[-41.3,-6.6],[-38.7,-6.6],[-36,-6.6],[13.7,-6.6],[16.3,-6.6],[18.9,-6.6],[21.5,-6.6],[24.2,-6.6],[26.8,-6.6],[29.4,-6.6],[32,-6.6],[34.6,-6.6],[37.2,-6.6],[107.9,-6.6],[139.3,-6.6],[141.9,-6.6],[144.6,-6.6],[147.2,-6.6],[-81,-4],[-78.4,-4],[-75.7,-4],[-73.1,-4],[-70.5,-4],[-67.9,-4],[-65.3,-4],[-62.7,-4],[-60.1,-4],[-57.5,-4],[-54.9,-4],[-52.3,-4],[-49.7,-4],[-47.1,-4],[-44.5,-4],[-41.9,-4],[-39.3,-4],[12.9,-4],[15.5,-4],[18.1,-4],[20.7,-4],[23.3,-4],[25.9,-4],[28.5,-4],[31.1,-4],[33.7,-4],[36.3,-4],[38.9,-4],[104.1,-4],[119.7,-4],[122.3,-4],[135.4,-4],[138,-4],[140.6,-4],[143.2,-4],[-78.6,-1.4],[-76,-1.4],[-73.4,-1.4],[-70.8,-1.4],[-68.2,-1.4],[-65.6,-1.4],[-63,-1.4],[-60.4,-1.4],[-57.8,-1.4],[-55.2,-1.4],[-52.6,-1.4],[-50,-1.4],[-47.4,-1.4],[9.9,-1.4],[12.5,-1.4],[15.1,-1.4],[17.7,-1.4],[20.3,-1.4],[22.9,-1.4],[25.5,-1.4],[28.1,-1.4],[30.7,-1.4],[33.3,-1.4],[35.9,-1.4],[38.5,-1.4],[41.1,-1.4],[100.9,-1.4],[103.5,-1.4],[111.3,-1.4],[113.9,-1.4],[116.5,-1.4],[121.7,-1.4],[132.1,-1.4],[-78.6,1.2],[-76,1.2],[-73.4,1.2],[-70.8,1.2],[-68.2,1.2],[-65.6,1.2],[-63,1.2],[-60.4,1.2],[-57.8,1.2],[-55.2,1.2],[-52.6,1.2],[-50,1.2],[9.8,1.2],[12.4,1.2],[15,1.2],[17.6,1.2],[20.2,1.2],[22.8,1.2],[25.4,1.2],[28,1.2],[30.6,1.2],[33.2,1.2],[35.8,1.2],[38.4,1.2],[41,1.2],[43.6,1.2],[100.9,1.2],[111.3,1.2],[113.9,1.2],[116.5,1.2],[-75.8,3.8],[-73.2,3.8],[-70.6,3.8],[-68,3.8],[-65.3,3.8],[-62.7,3.8],[-60.1,3.8],[-57.5,3.8],[-54.9,3.8],[-52.3,3.8],[10.2,3.8],[12.8,3.8],[15.4,3.8],[18,3.8],[20.6,3.8],[23.2,3.8],[25.9,3.8],[28.5,3.8],[31.1,3.8],[33.7,3.8],[36.3,3.8],[38.9,3.8],[41.5,3.8],[44.1,3.8],[46.7,3.8],[98.8,3.8],[101.4,3.8],[114.4,3.8],[117.1,3.8],[-75.3,6.4],[-72.7,6.4],[-70.1,6.4],[-67.5,6.4],[-64.9,6.4],[-62.3,6.4],[-59.6,6.4],[-9.9,6.4],[-7.3,6.4],[-4.7,6.4],[-2.1,6.4],[0.5,6.4],[3.1,6.4],[5.8,6.4],[8.4,6.4],[11,6.4],[13.6,6.4],[16.2,6.4],[18.8,6.4],[21.5,6.4],[24.1,6.4],[26.7,6.4],[29.3,6.4],[31.9,6.4],[34.5,6.4],[37.2,6.4],[39.8,6.4],[42.4,6.4],[45,6.4],[47.6,6.4],[-82.6,9],[-80,9],[-74.7,9],[-72.1,9],[-69.4,9],[-66.8,9],[-64.2,9],[-61.5,9],[-11.5,9],[-8.9,9],[-6.3,9],[-3.6,9],[-1,9],[1.6,9],[4.3,9],[6.9,9],[9.5,9],[12.2,9],[14.8,9],[17.4,9],[20.1,9],[22.7,9],[25.3,9],[28,9],[30.6,9],[33.2,9],[35.9,9],[38.5,9],[41.1,9],[43.8,9],[46.4,9],[49,9],[78,9],[80.6,9],[99,9],[-84.4,11.6],[-15.4,11.6],[-12.8,11.6],[-10.1,11.6],[-7.5,11.6],[-4.8,11.6],[-2.2,11.6],[0.5,11.6],[3.1,11.6],[5.8,11.6],[8.4,11.6],[11.1,11.6],[13.8,11.6],[16.4,11.6],[19.1,11.6],[21.7,11.6],[24.4,11.6],[27,11.6],[29.7,11.6],[32.3,11.6],[35,11.6],[37.6,11.6],[40.3,11.6],[50.9,11.6],[77.5,11.6],[98.7,11.6],[104,11.6],[106.7,11.6],[125.2,11.6],[-91.5,14.2],[-88.8,14.2],[-86.1,14.2],[-83.4,14.2],[-16.4,14.2],[-13.7,14.2],[-11,14.2],[-8.4,14.2],[-5.7,14.2],[-3,14.2],[-0.3,14.2],[2.4,14.2],[5.1,14.2],[7.7,14.2],[10.4,14.2],[13.1,14.2],[15.8,14.2],[18.5,14.2],[21.1,14.2],[23.8,14.2],[26.5,14.2],[29.2,14.2],[31.9,14.2],[34.6,14.2],[37.2,14.2],[39.9,14.2],[45.3,14.2],[48,14.2],[74.8,14.2],[77.5,14.2],[80.1,14.2],[98.9,14.2],[101.6,14.2],[104.3,14.2],[107,14.2],[-98.5,16.8],[-95.8,16.8],[-93.1,16.8],[-90.4,16.8],[-14.3,16.8],[-11.6,16.8],[-8.9,16.8],[-6.2,16.8],[-3.5,16.8],[-0.7,16.8],[2,16.8],[4.7,16.8],[7.4,16.8],[10.1,16.8],[12.8,16.8],[15.5,16.8],[18.3,16.8],[21,16.8],[23.7,16.8],[26.4,16.8],[29.1,16.8],[31.8,16.8],[34.6,16.8],[37.3,16.8],[42.7,16.8],[45.4,16.8],[48.1,16.8],[50.9,16.8],[53.6,16.8],[75.3,16.8],[78,16.8],[80.7,16.8],[99.7,16.8],[102.5,16.8],[105.2,16.8],[121.5,16.8],[-155.2,19.4],[-102.8,19.4],[-100.1,19.4],[-97.3,19.4],[-89,19.4],[-72.5,19.4],[-14.6,19.4],[-11.9,19.4],[-9.1,19.4],[-6.3,19.4],[-3.6,19.4],[-0.8,19.4],[1.9,19.4],[4.7,19.4],[7.4,19.4],[10.2,19.4],[13,19.4],[15.7,19.4],[18.5,19.4],[21.2,19.4],[24,19.4],[26.7,19.4],[29.5,19.4],[32.3,19.4],[35,19.4],[43.3,19.4],[46,19.4],[48.8,19.4],[51.5,19.4],[54.3,19.4],[57.1,19.4],[73.6,19.4],[76.4,19.4],[79.1,19.4],[81.9,19.4],[84.6,19.4],[95.7,19.4],[98.4,19.4],[101.2,19.4],[103.9,19.4],[109.4,19.4],[-104.3,22],[-101.5,22],[-98.7,22],[-84.7,22],[-79,22],[-14.6,22],[-11.7,22],[-8.9,22],[-6.1,22],[-3.3,22],[-0.5,22],[2.3,22],[5.1,22],[7.9,22],[10.7,22],[13.5,22],[16.3,22],[19.1,22],[21.9,22],[24.7,22],[27.5,22],[30.3,22],[33.1,22],[35.9,22],[41.5,22],[44.3,22],[47.1,22],[49.9,22],[52.7,22],[55.6,22],[58.4,22],[69.6,22],[72.4,22],[75.2,22],[78,22],[80.8,22],[83.6,22],[86.4,22],[92,22],[94.8,22],[97.6,22],[100.4,22],[103.2,22],[106,22],[108.8,22],[111.6,22],[-111.4,24.6],[-105.7,24.6],[-102.8,24.6],[-99.9,24.6],[-14.1,24.6],[-11.3,24.6],[-8.4,24.6],[-5.6,24.6],[-2.7,24.6],[0.2,24.6],[3,24.6],[5.9,24.6],[8.7,24.6],[11.6,24.6],[14.4,24.6],[17.3,24.6],[20.2,24.6],[23,24.6],[25.9,24.6],[28.7,24.6],[31.6,24.6],[34.5,24.6],[37.3,24.6],[40.2,24.6],[43,24.6],[45.9,24.6],[48.8,24.6],[68.8,24.6],[71.6,24.6],[74.5,24.6],[77.4,24.6],[80.2,24.6],[83.1,24.6],[85.9,24.6],[88.8,24.6],[91.7,24.6],[94.5,24.6],[97.4,24.6],[100.2,24.6],[103.1,24.6],[106,24.6],[108.8,24.6],[111.7,24.6],[114.5,24.6],[117.4,24.6],[-112.8,27.2],[-109.8,27.2],[-106.9,27.2],[-104,27.2],[-101.1,27.2],[-98.1,27.2],[-80.6,27.2],[-13.4,27.2],[-10.5,27.2],[-7.5,27.2],[-4.6,27.2],[-1.7,27.2],[1.2,27.2],[4.2,27.2],[7.1,27.2],[10,27.2],[12.9,27.2],[15.9,27.2],[18.8,27.2],[21.7,27.2],[24.6,27.2],[27.6,27.2],[30.5,27.2],[33.4,27.2],[36.3,27.2],[39.2,27.2],[42.2,27.2],[45.1,27.2],[48,27.2],[53.9,27.2],[56.8,27.2],[59.7,27.2],[62.6,27.2],[65.6,27.2],[68.5,27.2],[71.4,27.2],[74.3,27.2],[77.2,27.2],[80.2,27.2],[83.1,27.2],[86,27.2],[88.9,27.2],[91.9,27.2],[94.8,27.2],[97.7,27.2],[100.6,27.2],[103.6,27.2],[106.5,27.2],[109.4,27.2],[112.3,27.2],[115.2,27.2],[118.2,27.2],[-111.1,29.8],[-108.1,29.8],[-105.1,29.8],[-102.1,29.8],[-99.1,29.8],[-96.1,29.8],[-93.1,29.8],[-90.1,29.8],[-9.2,29.8],[-6.2,29.8],[-3.2,29.8],[-0.2,29.8],[2.8,29.8],[5.8,29.8],[8.8,29.8],[11.8,29.8],[14.8,29.8],[17.7,29.8],[20.7,29.8],[23.7,29.8],[26.7,29.8],[29.7,29.8],[32.7,29.8],[35.7,29.8],[38.7,29.8],[41.7,29.8],[44.7,29.8],[47.7,29.8],[50.7,29.8],[53.7,29.8],[56.7,29.8],[59.7,29.8],[62.7,29.8],[65.7,29.8],[68.7,29.8],[71.7,29.8],[74.7,29.8],[77.7,29.8],[80.7,29.8],[83.7,29.8],[86.7,29.8],[89.7,29.8],[92.7,29.8],[95.7,29.8],[98.6,29.8],[101.6,29.8],[104.6,29.8],[107.6,29.8],[110.6,29.8],[113.6,29.8],[116.6,29.8],[119.6,29.8],[-115.3,32.4],[-112.3,32.4],[-109.2,32.4],[-106.1,32.4],[-103,32.4],[-99.9,32.4],[-96.9,32.4],[-93.8,32.4],[-90.7,32.4],[-87.6,32.4],[-84.5,32.4],[-81.5,32.4],[-7.6,32.4],[-4.5,32.4],[-1.4,32.4],[1.7,32.4],[4.8,32.4],[7.8,32.4],[10.9,32.4],[14,32.4],[35.6,32.4],[38.6,32.4],[41.7,32.4],[44.8,32.4],[47.9,32.4],[51,32.4],[54,32.4],[57.1,32.4],[60.2,32.4],[63.3,32.4],[66.3,32.4],[69.4,32.4],[72.5,32.4],[75.6,32.4],[78.7,32.4],[81.7,32.4],[84.8,32.4],[87.9,32.4],[91,32.4],[94.1,32.4],[97.1,32.4],[100.2,32.4],[103.3,32.4],[106.4,32.4],[109.5,32.4],[112.5,32.4],[115.6,32.4],[118.7,32.4],[131,32.4],[-119.7,35],[-116.5,35],[-113.3,35],[-110.2,35],[-107,35],[-103.8,35],[-100.6,35],[-97.5,35],[-94.3,35],[-91.1,35],[-88,35],[-84.8,35],[-81.6,35],[-78.4,35],[-5.4,35],[-2.3,35],[0.9,35],[4.1,35],[7.3,35],[10.4,35],[32.7,35],[39,35],[42.2,35],[45.4,35],[48.5,35],[51.7,35],[54.9,35],[58.1,35],[61.2,35],[64.4,35],[67.6,35],[70.7,35],[73.9,35],[77.1,35],[80.3,35],[83.4,35],[86.6,35],[89.8,35],[93,35],[96.1,35],[99.3,35],[102.5,35],[105.7,35],[108.8,35],[112,35],[115.2,35],[118.4,35],[127.9,35],[134.2,35],[137.4,35],[-120.9,37.6],[-117.6,37.6],[-114.4,37.6],[-111.1,37.6],[-107.8,37.6],[-104.5,37.6],[-101.2,37.6],[-98,37.6],[-94.7,37.6],[-91.4,37.6],[-88.1,37.6],[-84.8,37.6],[-81.6,37.6],[-78.3,37.6],[-6.1,37.6],[-2.8,37.6],[13.6,37.6],[30,37.6],[33.3,37.6],[36.6,37.6],[39.9,37.6],[43.2,37.6],[46.4,37.6],[56.3,37.6],[59.6,37.6],[62.8,37.6],[66.1,37.6],[69.4,37.6],[72.7,37.6],[76,37.6],[79.2,37.6],[82.5,37.6],[85.8,37.6],[89.1,37.6],[92.4,37.6],[95.7,37.6],[98.9,37.6],[102.2,37.6],[105.5,37.6],[108.8,37.6],[112.1,37.6],[115.3,37.6],[118.6,37.6],[128.5,37.6],[-122.1,40.2],[-118.7,40.2],[-115.3,40.2],[-111.9,40.2],[-108.5,40.2],[-105.1,40.2],[-101.7,40.2],[-98.3,40.2],[-94.9,40.2],[-91.5,40.2],[-88.1,40.2],[-84.7,40.2],[-81.3,40.2],[-77.9,40.2],[-74.5,40.2],[-6.4,40.2],[-3,40.2],[20.8,40.2],[24.2,40.2],[27.6,40.2],[31.1,40.2],[34.5,40.2],[37.9,40.2],[41.3,40.2],[44.7,40.2],[48.1,40.2],[54.9,40.2],[58.3,40.2],[61.7,40.2],[65.1,40.2],[68.5,40.2],[71.9,40.2],[75.3,40.2],[78.7,40.2],[82.1,40.2],[85.5,40.2],[88.9,40.2],[92.3,40.2],[95.7,40.2],[99.1,40.2],[102.5,40.2],[105.9,40.2],[109.3,40.2],[112.7,40.2],[116.2,40.2],[119.6,40.2],[123,40.2],[126.4,40.2],[140,40.2],[-123.3,42.8],[-119.8,42.8],[-116.2,42.8],[-112.7,42.8],[-109.1,42.8],[-105.6,42.8],[-102,42.8],[-98.5,42.8],[-95,42.8],[-91.4,42.8],[-87.9,42.8],[-84.3,42.8],[-80.8,42.8],[-77.2,42.8],[-73.7,42.8],[-6.4,42.8],[-2.8,42.8],[0.7,42.8],[11.4,42.8],[18.4,42.8],[22,42.8],[25.5,42.8],[43.2,42.8],[46.8,42.8],[53.9,42.8],[57.4,42.8],[61,42.8],[64.5,42.8],[68,42.8],[71.6,42.8],[75.1,42.8],[78.7,42.8],[82.2,42.8],[85.8,42.8],[89.3,42.8],[92.9,42.8],[96.4,42.8],[99.9,42.8],[103.5,42.8],[107,42.8],[110.6,42.8],[114.1,42.8],[117.7,42.8],[121.2,42.8],[124.7,42.8],[128.3,42.8],[142.5,42.8],[-120.8,45.4],[-117.1,45.4],[-113.3,45.4],[-109.6,45.4],[-105.9,45.4],[-102.2,45.4],[-98.5,45.4],[-94.8,45.4],[-91.1,45.4],[-87.4,45.4],[-83.7,45.4],[-80,45.4],[-76.3,45.4],[-72.6,45.4],[-68.9,45.4],[-65.2,45.4],[-61.5,45.4],[1.4,45.4],[5.1,45.4],[8.8,45.4],[16.3,45.4],[20,45.4],[23.7,45.4],[27.4,45.4],[34.8,45.4],[38.5,45.4],[42.2,45.4],[45.9,45.4],[53.3,45.4],[57,45.4],[60.7,45.4],[64.4,45.4],[68.1,45.4],[71.8,45.4],[75.5,45.4],[79.2,45.4],[82.9,45.4],[86.6,45.4],[90.3,45.4],[94,45.4],[97.7,45.4],[101.4,45.4],[105.1,45.4],[108.8,45.4],[112.5,45.4],[116.2,45.4],[119.9,45.4],[123.6,45.4],[127.3,45.4],[131,45.4],[134.7,45.4],[-121.7,48],[-117.8,48],[-113.9,48],[-110.1,48],[-106.2,48],[-102.3,48],[-98.4,48],[-94.5,48],[-90.6,48],[-86.7,48],[-82.9,48],[-79,48],[-75.1,48],[-71.2,48],[-67.3,48],[-55.7,48],[-1.3,48],[2.6,48],[6.5,48],[10.4,48],[14.3,48],[18.2,48],[22.1,48],[25.9,48],[29.8,48],[33.7,48],[37.6,48],[41.5,48],[45.4,48],[49.3,48],[53.1,48],[57,48],[60.9,48],[64.8,48],[68.7,48],[72.6,48],[76.5,48],[80.3,48],[84.2,48],[88.1,48],[92,48],[95.9,48],[99.8,48],[103.7,48],[107.5,48],[111.4,48],[115.3,48],[119.2,48],[123.1,48],[127,48],[130.9,48],[134.7,48],[138.6,48],[142.5,48],[-122.7,50.6],[-118.6,50.6],[-114.5,50.6],[-110.4,50.6],[-106.3,50.6],[-102.2,50.6],[-98.1,50.6],[-94,50.6],[-89.9,50.6],[-85.8,50.6],[-81.7,50.6],[-77.6,50.6],[-73.5,50.6],[-69.4,50.6],[-65.3,50.6],[-61.2,50.6],[-57.1,50.6],[-3.9,50.6],[4.3,50.6],[8.4,50.6],[12.5,50.6],[16.6,50.6],[20.7,50.6],[24.8,50.6],[28.9,50.6],[33,50.6],[37.1,50.6],[41.2,50.6],[45.3,50.6],[49.4,50.6],[53.5,50.6],[57.6,50.6],[61.7,50.6],[65.8,50.6],[69.9,50.6],[74,50.6],[78.1,50.6],[82.2,50.6],[86.3,50.6],[90.4,50.6],[94.4,50.6],[98.5,50.6],[102.6,50.6],[106.7,50.6],[110.8,50.6],[114.9,50.6],[119,50.6],[123.1,50.6],[127.2,50.6],[131.3,50.6],[135.4,50.6],[139.5,50.6],[143.6,50.6],[-132.3,53.2],[-127.9,53.2],[-123.6,53.2],[-119.2,53.2],[-114.9,53.2],[-110.6,53.2],[-106.2,53.2],[-101.9,53.2],[-97.5,53.2],[-93.2,53.2],[-88.9,53.2],[-84.5,53.2],[-75.8,53.2],[-71.5,53.2],[-67.1,53.2],[-62.8,53.2],[-58.5,53.2],[-6.4,53.2],[-2,53.2],[6.6,53.2],[11,53.2],[15.3,53.2],[19.7,53.2],[24,53.2],[28.3,53.2],[32.7,53.2],[37,53.2],[41.4,53.2],[45.7,53.2],[50,53.2],[54.4,53.2],[58.7,53.2],[63.1,53.2],[67.4,53.2],[71.7,53.2],[76.1,53.2],[80.4,53.2],[84.8,53.2],[89.1,53.2],[93.4,53.2],[97.8,53.2],[102.1,53.2],[106.5,53.2],[110.8,53.2],[115.1,53.2],[119.5,53.2],[123.8,53.2],[128.2,53.2],[132.5,53.2],[136.8,53.2],[141.2,53.2],[158.6,53.2],[-161.5,55.8],[-129.1,55.8],[-124.5,55.8],[-119.9,55.8],[-115.2,55.8],[-110.6,55.8],[-106,55.8],[-101.4,55.8],[-96.7,55.8],[-92.1,55.8],[-87.5,55.8],[-73.6,55.8],[-69,55.8],[-64.4,55.8],[-4.2,55.8],[9.7,55.8],[14.3,55.8],[23.5,55.8],[28.2,55.8],[32.8,55.8],[37.4,55.8],[42,55.8],[46.7,55.8],[51.3,55.8],[55.9,55.8],[60.5,55.8],[65.2,55.8],[69.8,55.8],[74.4,55.8],[79,55.8],[83.7,55.8],[88.3,55.8],[92.9,55.8],[97.5,55.8],[102.2,55.8],[106.8,55.8],[111.4,55.8],[116,55.8],[120.7,55.8],[125.3,55.8],[129.9,55.8],[134.5,55.8],[157.7,55.8],[-155.2,58.4],[-135.3,58.4],[-130.4,58.4],[-125.4,58.4],[-120.5,58.4],[-115.5,58.4],[-110.5,58.4],[-105.6,58.4],[-100.6,58.4],[-95.6,58.4],[-75.8,58.4],[-70.8,58.4],[-65.9,58.4],[13.5,58.4],[28.4,58.4],[33.4,58.4],[38.3,58.4],[43.3,58.4],[48.3,58.4],[53.2,58.4],[58.2,58.4],[63.1,58.4],[68.1,58.4],[73.1,58.4],[78,58.4],[83,58.4],[87.9,58.4],[92.9,58.4],[97.9,58.4],[102.8,58.4],[107.8,58.4],[112.8,58.4],[117.7,58.4],[122.7,58.4],[127.6,58.4],[132.6,58.4],[137.6,58.4],[-163.9,61],[-158.5,61],[-153.2,61],[-147.8,61],[-142.5,61],[-137.1,61],[-131.7,61],[-126.4,61],[-121,61],[-115.6,61],[-110.3,61],[-104.9,61],[-99.6,61],[-94.2,61],[-72.7,61],[-45.9,61],[7.7,61],[13.1,61],[23.8,61],[29.2,61],[34.5,61],[39.9,61],[45.2,61],[50.6,61],[56,61],[61.3,61],[66.7,61],[72.1,61],[77.4,61],[82.8,61],[88.1,61],[93.5,61],[98.9,61],[104.2,61],[109.6,61],[115,61],[120.3,61],[125.7,61],[131,61],[136.4,61],[141.8,61],[147.1,61],[152.5,61],[168.6,61],[-156.6,63.6],[-150.8,63.6],[-144.9,63.6],[-139.1,63.6],[-133.2,63.6],[-127.4,63.6],[-121.5,63.6],[-115.7,63.6],[-109.8,63.6],[-104,63.6],[-98.1,63.6],[-92.3,63.6],[-86.4,63.6],[-80.6,63.6],[-68.9,63.6],[-51.4,63.6],[-45.5,63.6],[13,63.6],[18.8,63.6],[24.7,63.6],[30.5,63.6],[36.4,63.6],[42.2,63.6],[48.1,63.6],[53.9,63.6],[59.7,63.6],[65.6,63.6],[71.4,63.6],[77.3,63.6],[83.1,63.6],[89,63.6],[94.8,63.6],[100.7,63.6],[106.5,63.6],[112.4,63.6],[118.2,63.6],[124.1,63.6],[129.9,63.6],[135.8,63.6],[141.6,63.6],[147.5,63.6],[153.3,63.6],[159.2,63.6],[165,63.6],[170.8,63.6],[176.7,63.6],[-180,66.2],[-173.6,66.2],[-160.7,66.2],[-154.2,66.2],[-147.8,66.2],[-141.3,66.2],[-134.9,66.2],[-128.5,66.2],[-122,66.2],[-115.6,66.2],[-109.1,66.2],[-102.7,66.2],[-96.2,66.2],[-89.8,66.2],[-70.5,66.2],[-64,66.2],[-51.1,66.2],[-44.7,66.2],[-38.3,66.2],[-18.9,66.2],[13.3,66.2],[19.7,66.2],[26.2,66.2],[32.6,66.2],[39.1,66.2],[45.5,66.2],[51.9,66.2],[58.4,66.2],[64.8,66.2],[71.3,66.2],[77.7,66.2],[84.2,66.2],[90.6,66.2],[97,66.2],[103.5,66.2],[109.9,66.2],[116.4,66.2],[122.8,66.2],[129.3,66.2],[135.7,66.2],[142.1,66.2],[148.6,66.2],[155,66.2],[161.5,66.2],[167.9,66.2],[174.4,66.2],[-180,68.8],[-165.6,68.8],[-158.4,68.8],[-151.2,68.8],[-144.1,68.8],[-136.9,68.8],[-129.7,68.8],[-122.5,68.8],[-115.3,68.8],[-93.7,68.8],[-72.2,68.8],[-50.6,68.8],[-43.4,68.8],[-36.2,68.8],[-29,68.8],[21.3,68.8],[28.5,68.8],[35.7,68.8],[64.5,68.8],[71.6,68.8],[78.8,68.8],[86,68.8],[93.2,68.8],[100.4,68.8],[107.6,68.8],[114.8,68.8],[122,68.8],[129.2,68.8],[136.4,68.8],[143.5,68.8],[150.7,68.8],[157.9,68.8],[165.1,68.8],[172.3,68.8],[179.5,68.8],[-122.9,71.4],[-114.8,71.4],[-106.6,71.4],[-98.5,71.4],[-82.2,71.4],[-49.6,71.4],[-41.4,71.4],[-33.3,71.4],[-25.1,71.4],[80.8,71.4],[89,71.4],[97.2,71.4],[105.3,71.4],[113.5,71.4],[121.6,71.4],[137.9,71.4],[146.1,71.4],[-123.4,74],[-47.9,74],[-38.5,74],[-29.1,74],[55.8,74],[93.5,74],[103,74],[-79,76.6],[-67.8,76.6],[-56.6,76.6],[-45.4,76.6],[-34.2,76.6],[-22.9,76.6],[66.8,76.6],[-89,79.2],[-76,79.2],[-63,79.2],[-50,79.2],[-37,79.2],[-24,79.2],[15,79.2]];
const priorityCountries={APAC:['IN','SG','JP','PH','AU'],GCC:['AE','SA','QA'],CIS:['KZ','UZ','AM'],AF:['ZA','NG','KE'],LATAM:['BR','MX','CO'],SEPA:['DE','FR','NL'],UK:['GB'],NA:['US','CA']};
const featureArtwork={AE:'/assets/branding/career-atlas/ae-heritage.webp',IN:'/assets/branding/career-atlas/in-heritage.png'};
const regionLabel=country=>groupName(regionGroup(country))||country.region;
const countryArtwork=country=>featureArtwork[country?.countryCode]||'';
function countryHref(country){return atlasPath+'?'+new URLSearchParams({region:country.region,countryCode:country.countryCode})+'#op-atlas';}
function regionHref(group){return atlasPath+'?'+new URLSearchParams({atlasRegion:group})+'#op-atlas';}
function routeToStream(){if(initialScroll)return;initialScroll=true;if(location.hash==='#op-atlas')requestAnimationFrame(showStream);}
const routeFilters=['q','roleFamily','workMode','employmentType','experience','sort'];
function routeURL(){
    const country=countries.find(c=>c.countryCode===countryFilter.value&&matchesGroup(c,selectedGroup));
    const params=new URLSearchParams(country?{region:country.region,countryCode:country.countryCode}:selectedGroup?{atlasRegion:selectedGroup}:{});
    for(const name of routeFilters){const value=form.elements[name].value;if(value&&(name!=='sort'||value!=='NEWEST'))params.set(name,value);}
    if(functionShortcut)params.set('function',functionShortcut.label);
    return atlasPath+(params.size?'?'+params:'')+(country||selectedGroup||form.elements.roleFamily.value||functionShortcut?'#op-atlas':'');
}
function updateRoute(mode='push'){
    const url=routeURL();
    if(url===location.pathname+location.search+location.hash)return;
    if(mode==='replace')history.replaceState(null,'',url);else history.pushState(null,'',url);
}
function showStream(){const nav=document.querySelector('#op-scope-nav');(nav&&!nav.hidden?nav:atlas).scrollIntoView({block:'start'});atlas.focus({preventScroll:true});}
// Keep the non-geographic filters when changing cards. The selected country
// and selected role are never carried into an incompatible region.
function selectWorld(){
    selectedGroup='';form.elements.region.value='';form.elements.roleFamily.value='';functionShortcut=null;populateCountries();
    updateRoute();renderAtlas();
    document.querySelector('#op-world')?.scrollIntoView({block:'start'});
}
function renderScopeNav(chosen,group,functionName=''){
    const nav=document.querySelector('#op-scope-nav');if(!nav)return;
    nav.replaceChildren();nav.hidden=!group&&!functionName;
    if(!group&&!functionName)return;
    const world=node('a','op-signature-back','World');world.href=atlasPath;
    world.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();selectWorld();}});
    nav.append(world);
    if(chosen){
        const region=node('a','op-signature-back',groupName(group));region.href=regionHref(group);
        region.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();selectRegion(group);}});
        nav.append(node('span','','›'),region,node('span','','›'));
    }else nav.append(node('span','','›'));
    const current=node('span','op-scope-current',chosen?chosen.country:group?groupName(group):'Function: '+functionName);current.setAttribute('aria-current','page');nav.append(current);
}
function selectRegion(group){
    selectedGroup=group;functionShortcut=null;form.elements.region.value=group;populateCountries();updateRoute();renderAtlas();showStream();
}
const regionDesign = [
    ['APAC','APAC','Asia Pacific, including Oceania','#f8d47c','#17314e'],
    ['GCC','GCC & Middle East','Gulf and Middle Eastern markets','#68e5db','#123e42'],
    ['CIS','CIS','Central Asia and regional markets','#c3b0ff','#332854'],
    ['AF','Africa','African payments and financial technology','#ffaf76','#4d2920'],
    ['LATAM','LATAM','Latin American and Caribbean markets','#8ce3b0','#164536'],
    ['SEPA','SEPA','Single Euro Payments Area, excluding UK','#94c6ff','#1b385f'],
    ['UK','United Kingdom','UK payments and financial technology','#ff9eb8','#4b2944'],
    ['NA','North America','United States and Canada','#b5e9f8','#244452']
];
const southeastCodes=new Set(['BN','KH','ID','LA','MY','MM','PH','SG','TH','TL','VN']);
function matchesGroup(c,key){
    if(key==='SA')return c.region==='SOUTH ASIA';
    if(key==='SEA')return c.region==='APAC'&&southeastCodes.has(c.countryCode);
    if(key==='EAP')return c.region==='OCEANIA'||c.region==='APAC'&&!southeastCodes.has(c.countryCode);
    if(key==='MEA')return ['AFRICA','GCC / MIDDLE EAST'].includes(c.region);
    if(key==='OC')return c.region==='OCEANIA';
    if(key==='EU')return regionGroup(c)==='SEPA';
    if(key==='AM')return ['NA','LATAM'].includes(regionGroup(c));
    return regionGroup(c)===key;
}
const recognizedGroup=key=>regionDesign.some(([code])=>code===key)||['SA','SEA','EAP','MEA','OC','EU','AM'].includes(key);
const legacyGroups={SA:['South Asia','APAC'],SEA:['Southeast Asia','APAC'],EAP:['East Asia & Pacific','APAC'],MEA:['Middle East & Africa','GCC'],OC:['Oceania','APAC'],EU:['Europe','SEPA'],AM:['Americas','NA']};
const groupName=key=>regionDesign.find(r=>r[0]===key)?.[1]||legacyGroups[key]?.[0]||key;
const themeFor=key=>regionDesign.find(r=>r[0]===(legacyGroups[key]?.[1]||key))||regionDesign[0];
function applyRegionTheme(card,key){
    const [,,,color,base]=themeFor(key);
    card.style.setProperty('--region-color',color);card.style.setProperty('--region-base',base);card.setAttribute('data-atlas-region',key);
}
function eligibleGeo(record){return countries.some(c=>c.countryCode===record.countryCode&&c.region===record.region&&regionGroup(c));}
function signatureMap(group,globe=false){
    // Original approved signature point mesh. A schematic, not political boundaries.
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 720 390');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','op-signature-map');
    if(globe){
        const shape=(tag,attrs)=>{const e=document.createElementNS(svg.namespaceURI,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));svg.append(e);return e;};
        shape('circle',{cx:360,cy:195,r:175,fill:'#12113a',stroke:'#8ff0e4','stroke-opacity':'.5'});
        for(const [rx,ry,angle,color] of [[260,94,-16,'#ffe3a1'],[243,133,32,'#ff7eb6'],[224,181,0,'#8ff0e4']])shape('ellipse',{cx:360,cy:195,rx,ry,transform:'rotate('+angle+' 360 195)',fill:'none',stroke:color,'stroke-opacity':'.65','stroke-width':1.5});
    }
    const ranges={APAC:[65,180,-55,55],GCC:[30,65,10,43],CIS:[28,180,36,80],AF:[-20,52,-36,36],LATAM:[-120,-33,-57,32],SEPA:[-12,40,33,72],UK:[-9,3,49,60],NA:[-170,-50,23,84],SA:[60,100,5,38],SEA:[95,142,-12,29],EAP:[100,180,-55,55],MEA:[-20,65,-36,43],OC:[110,180,-55,5],EU:[-12,40,33,72],AM:[-170,-33,-57,84]};
    for(const [lon,lat] of signaturePoints){
        let x,y,opacity=.55;
        if(globe){const a=lat*Math.PI/180,d=(lon-72)*Math.PI/180,z=Math.sin(.314)*Math.sin(a)+Math.cos(.314)*Math.cos(a)*Math.cos(d);if(z<.03)continue;x=360+175*Math.cos(a)*Math.sin(d);y=195-175*(Math.cos(.314)*Math.sin(a)-Math.sin(.314)*Math.cos(a)*Math.cos(d));opacity=.25+.7*z;}
        else{x=(lon+180)*2;y=(90-lat)*2.15;}
        const rect=ranges[group];const active=rect&&lon>=rect[0]&&lon<=rect[1]&&lat>=rect[2]&&lat<=rect[3];
        const dot=document.createElementNS(svg.namespaceURI,'circle');dot.setAttribute('cx',x.toFixed(1));dot.setAttribute('cy',y.toFixed(1));dot.setAttribute('r',globe?'2.2':'2');dot.setAttribute('fill',globe?'#8ff0e4':active?themeFor(group)[3]:'#4c6380');dot.setAttribute('opacity',String(globe?opacity:active?1:.7));svg.append(dot);
    }
    return svg;
}
function metric(value,label) {
    const metric=node('div','op-metric');
    metric.append(node('strong','',verified?String(value):'—'),node('span','',label));
    return metric;
}
function selectCountry(country) {
    selectedGroup=regionGroup(country);
    form.elements.region.value=selectedGroup;
    populateCountries(country.countryCode);
    updateRoute();renderAtlas();showStream();
}
// This seal is a display of the existing entitled, active, signed catalogue.
// It never grants access, overrides original-date evidence, or endorses employers.
function endorsementSeal() {
    const seal=node('span','op-ask-seal');
    seal.title='ASK ENDORSED: GPIR-validated vacancy intelligence, not an endorsement of the employer.';
    seal.setAttribute('aria-label','ASK ENDORSED · GPIR');
    const mark=node('span','op-ask-seal-mark','✓');mark.setAttribute('aria-hidden','true');
    const words=node('span','op-ask-seal-words');
    words.append(node('strong','','ASK'),node('small','','ENDORSED'),node('span','op-ask-seal-gpir','GPIR'));
    seal.append(mark,words);
    return seal;
}
const globeFunctions=[['Partnerships','partnership','',27,8],['Data & security','','CYBER_AI_DATA',76,3],['Real-time rails','real-time','',84,36],['Product','','PRODUCT_OPERATIONS',91,54],['Treasury','','FINANCE_TREASURY',78,92],['Open APIs','API','',27,92],['Compliance','','AML_RISK_COMPLIANCE',14,55],['Digital currencies','digital currency','',13,40]];
function renderHeroActions(){
    const host=document.querySelector('#op-signature-actions');if(!host)return;host.replaceChildren();
    for(const [code,x,y] of [['IN',18,26],['GB',48,9],['US',82,20],['SG',90,68],['AE',18,74],['PH',54,91]]){
        const country=countries.find(c=>c.countryCode===code);if(!country)continue;
        const link=node('a','op-orbit-flag');link.href=regionHref(regionGroup(country));link.setAttribute('aria-label','Explore '+groupName(regionGroup(country))+' region');link.style.setProperty('--x',x+'%');link.style.setProperty('--y',y+'%');addFlag(link,country);link.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();selectRegion(regionGroup(country));}});host.append(link);
    }
    for(const [label,query,role,x,y] of globeFunctions){
        const b=node('button','op-orbit-pill',label);b.type='button';b.style.setProperty('--x',x+'%');b.style.setProperty('--y',y+'%');b.addEventListener('click',()=>{form.elements.q.value=query;form.elements.roleFamily.value=role;functionShortcut=role?null:{label,query};updateRoute();renderAtlas();document.querySelector('#op-filters').scrollIntoView({block:'start'});form.elements.q.focus();});host.append(b);
    }
}
function renderMaster(current) {
    const master=document.querySelector('#op-master');
    master.replaceChildren();
    renderHeroActions();
    for(const [key,name,description] of regionDesign){
        const priority=priorityCountries[key]||[];
        const rank=c=>priority.includes(c.countryCode)?priority.indexOf(c.countryCode):priority.length;
        const list=countries.filter(c=>c.countryCode&&regionGroup(c)===key).sort((a,b)=>rank(a)-rank(b)||a.country.localeCompare(b.country));
        const codes=new Set(list.map(c=>c.countryCode));
        const totals=vacancyAggregates(current.filter(r=>codes.has(r.countryCode)&&matchesGroup(r,key)));
        const card=node('article','op-master-region');
        applyRegionTheme(card,key);
        const heading=node('div','op-master-region-head');
        const identity=node('div','op-region-identity');
        identity.append(node('span','op-eyebrow','REGION · '+key));
        if(list.length){
            const country=list[0];
            const miniature=node('span','op-region-miniature');
            miniature.title=country.country;
            addFlag(miniature,country);
            miniature.append(node('span','',currencyMiniature(country.currencyCode)));
            identity.append(miniature);
        }
        heading.append(identity,verified&&totals.active?endorsementSeal():node('span','op-master-state',verified?'No active roles':'Awaiting verification'));
        const title=node('h3');const regionLink=node('a','op-region-title',name);regionLink.href=regionHref(key);
        regionLink.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();selectRegion(key);}});
        title.append(regionLink);card.append(heading,title,node('p','op-muted',description));
        const metrics=node('div','op-region-metrics');
        metrics.append(metric(totals.active,'Matching roles'),metric(totals.newThisWeek,'New'),metric(totals.employers,'Employers'));
        const coverage=node('div','op-metric');
        coverage.append(node('strong','',String(list.length)),node('span','','Countries'));
        metrics.append(coverage);card.append(metrics);master.append(card);
    }

}
function unavailableCounts() {
    verified=false;preferenceState(false);preferenceOwner=null;preferenceLoaded=false;
    for(const id of ['op-total','op-new','op-employers'])setCount(id,'—');
    renderMaster([]);document.querySelector('#op-master-seal')?.replaceChildren();
}

let expiryTimer;

function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function addFlag(parent, country) {
    const path = countryFlagPath(country.countryCode);
    if (!path) return;
    const image = node('img', 'op-flag-art');
    image.src = path;
    image.alt = '';
    image.width = 24;
    image.height = 16;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => {
        image.replaceWith(node('span', 'op-flag-fallback', country.countryCode));
    }, { once: true });
    parent.append(image);
}

function currencySuffix(country) {
    const miniature = currencyMiniature(country.currencyCode);
    return miniature ? ' · ' + miniature : '';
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

function groupForSaved(value,countryCode){
    const country=countries.find(c=>c.countryCode===countryCode);
    if(country)return regionGroup(country);
    if(regionDesign.some(r=>r[0]===value))return value;
    return ({'SOUTH ASIA':'APAC',OCEANIA:'APAC','GCC / MIDDLE EAST':'GCC',AFRICA:'AF',EUROPE:'SEPA','NORTH AMERICA':'NA'})[value]||'';
}
function configureFilters() {
    for(const [key,name] of regionDesign)option(form.elements.region,key,name);
    applyRoute();
}
function applyRoute(){
    const requested=new URLSearchParams(location.search);
    const group=requested.get('atlasRegion');
    selectedGroup=recognizedGroup(group)?group:groupForSaved(requested.get('region'),requested.get('countryCode'));
    if(legacyGroups[selectedGroup]&&![...form.elements.region.options].some(o=>o.value===selectedGroup))option(form.elements.region,selectedGroup,groupName(selectedGroup));
    form.elements.region.value=selectedGroup;populateCountries(requested.get('countryCode')||'');
    for(const name of routeFilters){
        const field=form.elements[name],value=requested.get(name)||'';
        if(name==='q')field.value=value.slice(0,120);
        else field.value=[...field.options].some(o=>o.value===value)?value:name==='sort'?'NEWEST':'';
    }
    const shortcut=globeFunctions.find(([label,query,role])=>!role&&label===requested.get('function')&&query===form.elements.q.value);
    functionShortcut=!selectedGroup&&shortcut?{label:shortcut[0],query:shortcut[1]}:null;
}
function populateCountries(selected='') {
    const group=selectedGroup||form.elements.region.value;
    const available=group?countries.filter(country=>regionGroup(country)&&matchesGroup(country,group)):[];
    countryFilter.replaceChildren(new Option(group?'Choose country':'Choose region first',''));
    for(const country of available)option(countryFilter,country.countryCode,country.country);
    countryFilter.disabled=available.length===0;
    if(available.some(country=>country.countryCode===selected))countryFilter.value=selected;
}
function populateEmployers(available, now) {
    const chosen = employerFilter.value;
    const employers = activeEmployers(available, now);
    if (employerFilter.options.length !== employers.length + 1 ||
        employers.some(([key, name], index) => employerFilter.options[index + 1]?.value !== key ||
            employerFilter.options[index + 1]?.text !== name)) {
        employerFilter.replaceChildren(new Option('All hiring organizations', ''));
        for (const [key, name] of employers) option(employerFilter, key, name);
    }
    employerFilter.value = employers.some(([key]) => key === chosen) ? chosen : '';
    employerFilter.disabled = employers.length === 0;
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

function miniBrand(){
    const brand=node('span','op-mini-brand');const mark=node('img');mark.src='/assets/branding/logos/fo-mark.svg';mark.alt='';mark.width=22;mark.height=22;brand.append(mark,node('strong','','GPIR'));return brand;
}
function compactModes(aggregate){
    const modes=node('span','op-compact-modes');
    if(verified)for(const mode of ['ONSITE','OFFSITE','REMOTE','HYBRID','NOT_STATED']){
        const count=aggregate.workModes[mode];if(!count)continue;
        const pill=node('span','op-compact-mode',workIcons[mode]+' '+labels[mode]+' '+count);
        modes.append(pill);
    }
    return modes;
}
function vacancyMetadata(record){
    // Only the governed record can supply a hiring consultant or organization
    // classification. A role's vertical is not evidence of employer category.
    const safeText=value=>typeof value==='string'&&value.trim()?value.trim().slice(0,160):'';
    const classification=safeText(record.organizationCategory||record.employerCategory);
    const categoryEvidence=record.organizationCategoryEvidence||record.employerCategoryEvidence;
    const verifiedCategory=classification&&categoryEvidence?.url&&/^https:\/\//i.test(categoryEvidence.url)&&/^\d{4}-\d{2}-\d{2}$/.test(categoryEvidence.checkedAt||'');
    return {published:record.source?.postedAt||'Not disclosed',consultant:safeText(record.hiringConsultant)||'Not disclosed',classification:verifiedCategory?classification:'Not classified',source:safeText(record.source?.publisher)||'Not disclosed'};
}
function renderJobTile(record){
    const card=node('article','op-job op-passport op-signature-job');
    const identity=node('div','op-compact-identity');
    const prefix=node('p','op-eyebrow');prefix.append(node('span','','ENTITLED'),document.createTextNode(' · '+(labels[record.roleFamily]||'Career opportunity')));const lockup=node('div','op-compact-lockup');lockup.append(miniBrand(),prefix);identity.append(lockup);
    const title=node('h4');const button=node('button','op-title-link',record.title);button.type='button';button.setAttribute('aria-haspopup','dialog');title.append(button);identity.append(title,node('p','op-job-employer',record.employer+' · '+record.location));
    const country=countries.find(c=>c.countryCode===record.countryCode&&c.region===record.region);
    if(country){const location=node('span','op-compact-location');addFlag(location,country);location.append(document.createTextNode('Vacancy location · '+country.country+currencySuffix(country)));identity.append(location);}
    const firm=employerFlag(record);if(firm){const label=node('span','op-firm-country');addFlag(label,firm);label.append(document.createTextNode('Hiring organization · '+firm.country));identity.append(label);}
    card.append(identity);
    const detail=node('div','op-compact-detail');
    const tags=node('div','op-signature-tags');for(const t of [(workIcons[record.workMode]||'?')+' '+(labels[record.workMode]||'Not stated'),record.experienceYears===null?'Experience not stated':record.experienceYears===0?'Fresher':record.experienceYears+'+ years',labels[record.employmentType]||'Not stated'])tags.append(node('span','',t));detail.append(tags);
    const metadata=vacancyMetadata(record);
    const facts=node('div','op-job-facts');
    for(const [name,value] of [['Published',metadata.published],['Organization type',metadata.classification],['Hiring consultant',metadata.consultant],['Source',metadata.source]]){
        const fact=node('span','op-job-fact');fact.append(node('strong','',name+' · '),node('span','',value));facts.append(fact);
    }
    detail.append(facts);
    const skills=node('div','op-job-compact-skills');skills.append(node('strong','','Skills · '));
    const required=Array.isArray(record.skills)?record.skills.filter(x=>typeof x==='string'&&x.trim()):[];
    skills.append(node('span','',required.length?required.slice(0,4).join(' · ')+(required.length>4?' +' +(required.length-4):''):'Not stated by employer'));detail.append(skills);
    if(record.summary)detail.append(node('p','op-compact-summary',record.summary));
    card.append(detail);
    const actions=node('div','op-signature-actions');actions.append(endorsementSeal());
    const apply=node('a','op-job-apply','Apply ↗');apply.href=record.applicationUrl;apply.target='_blank';apply.rel='noopener noreferrer';apply.setAttribute('aria-label','Apply at original listing: '+record.title);actions.append(apply);card.append(actions);
    button.addEventListener('click',()=>{
        if(!verified||vacancyExpiryReason(record,new Date()))return;
        document.querySelector('#op-selected-job')?.remove();
        const dialog=node('dialog','op-signature-dialog');dialog.id='op-selected-job';dialog.setAttribute('aria-label',record.title);
        const close=node('button','op-signature-close','Close role');close.type='button';close.addEventListener('click',()=>dialog.close());dialog.append(close);
        const detail=renderJob(record);for(const panel of detail.querySelectorAll('details.op-job-detail-panel'))panel.open=true;dialog.append(detail);
        dialog.addEventListener('close',()=>{dialog.remove();if(button.isConnected)button.focus();});
        document.body.append(dialog);dialog.showModal();
    });
    return card;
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
        const locationLabel=node('div','op-job-country');addFlag(locationLabel,country);locationLabel.append(document.createTextNode(country.country.toUpperCase()+' · '+regionLabel(country)+currencySuffix(country)));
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
    panel.append(node('h5','op-eyebrow','Professional mandate'),node('p','',record.summary||'Not stated by the employer.'),node('p','op-muted','Job description summary. See the original listing for the complete description and requirements.'));
    if(record.skills?.length){
        panel.append(node('h5','op-eyebrow','Requirements / core expertise'));
        const skills=node('ul','op-job-skills');for(const skill of record.skills)skills.append(node('li','',skill));panel.append(skills);
    }
    else panel.append(node('h5','op-eyebrow','Requirements / core expertise'),node('p','op-muted','Not stated by the employer.'));
    const details=node('dl','op-passport-details');
    const metadata=vacancyMetadata(record);
    for(const [label,value] of [['Function',labels[record.roleFamily]||'Not classified'],['Sub-function',record.vertical||'Not stated'],['Organization type',metadata.classification],['Hiring consultant',metadata.consultant],['Original published date',record.source?.postedAt],['GPIR last verified',record.source?.validatedAt],['Compensation',record.compensation||'Not disclosed'],['Visa sponsorship',record.visa||'Not specified'],['Relocation',record.relocation],['Source',record.source?.publisher]]){
        if(value){details.append(node('dt','',label),node('dd','',value));}
    }
    panel.append(details);
    const remaining=Math.max(0,Math.ceil((Date.parse(record.expiresAt)-Date.now())/86400000));
    const evidence=node('div','op-passport-evidence');
    evidence.append(endorsementSeal(),node('span','',remaining+' day'+(remaining===1?'':'s')+' remaining on GPIR'));
    body.append(evidence);
    const detailsDisclosure=node('details','op-job-evidence');detailsDisclosure.append(node('summary','','Source evidence'),node('p','',record.source?.evidence),node('p','op-muted','Original source evidence'));
    if(record.source?.url){const original=node('a','op-original-listing','View original source listing ↗');original.href=record.source.url;original.target='_blank';original.rel='noopener noreferrer';detailsDisclosure.append(original);}
    panel.append(detailsDisclosure);body.append(panel);
    const link=node('a','op-job-apply','Explore & apply ↗');link.setAttribute('aria-label','Apply at original listing: '+record.title);link.href=record.applicationUrl;link.target='_blank';link.rel='noopener noreferrer';
    body.append(link,node('p','op-muted','GPIR does not recruit or collect fees, CVs or payments.'),node('p','op-muted','Apply only through the original listing.'));article.append(body);return article;
}

function renderCountry(country,countryRecords) {
    if(!verified)countryRecords=[];
    const section=node('details','op-country');applyRegionTheme(section,regionGroup(country));
    section.style.setProperty('--country-hue',countryHue(country.countryCode));
    const artwork=countryArtwork(country);if(artwork){section.classList.add('op-country-photo');section.style.setProperty('--op-country-photo','url('+artwork+')');}
    const summary=node('summary','op-country-hero');summary.setAttribute('aria-label','Country details: '+country.country);
    const label=node('span','op-country-hero-label');
    if(country.countryCode)addFlag(label,country);
    label.append(node('span','op-country-name',country.countryCode==='AE'?'UAE':country.country));
    label.append(node('span','op-country-subtitle',regionLabel(country)+' · COUNTRY CAREER INTELLIGENCE'+currencySuffix(country)));
    const aggregate=vacancyAggregates(countryRecords);
    const summaryMeta=node('div','op-country-summary-meta');
    summaryMeta.append(metric(aggregate.active,'Matching roles'),compactModes(aggregate));
    if(verified&&countryRecords.length)summaryMeta.append(endorsementSeal());
    summary.append(miniBrand(),label,summaryMeta,node('span','op-country-expand','Country details'));section.append(summary);
    const body=node('div','op-country-body');
    const totals=node('div','op-country-metrics');
    totals.append(metric(aggregate.active,'Active positions'),metric(aggregate.newThisWeek,'New this week'),metric(aggregate.employers,'Employers'));body.append(totals);
    const distribution=node('details','op-signature-distribution');distribution.append(node('summary','','Opportunity distribution'));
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
        const meter=node('div','op-role-meter');const fill=node('div','op-role-fill');const peak=Math.max(1,...buckets.map(([,n])=>n));fill.style.width=(100*count/peak)+'%';meter.append(fill);row.append(text,meter);distribution.append(row);
    }
    const modes=node('div','op-country-metrics op-mode-metrics');
    for(const mode of ['ONSITE','OFFSITE','REMOTE','HYBRID','NOT_STATED']){
        if((mode==='NOT_STATED'||mode==='OFFSITE')&&!aggregate.workModes[mode])continue;
        const item=metric(aggregate.workModes[mode],labels[mode]);item.prepend(node('span','op-mode-icon',workIcons[mode]));modes.append(item);
    }
    distribution.append(modes);body.append(distribution);
    const streamId='op-jobs-'+(country.countryCode||'global').toLowerCase();
    const scopedLink=node('a','op-job-apply','Explore '+(country.countryCode==='AE'?'UAE':country.country)+' opportunities →');
    scopedLink.href='#'+streamId;
    scopedLink.addEventListener('click',event=>{
        event.preventDefault();const stream=document.getElementById(streamId);
        if(stream){stream.scrollIntoView({block:'start'});stream.focus({preventScroll:true});}
    });
    body.append(scopedLink,node('p','op-muted',verified?'Dynamically calculated from verified live opportunities.':'Vacancy metrics are available only to entitled readers.'));
    if(country.countryCode==='IN')body.append(node('p','op-artwork-credit','Country illustration · India'));
    const stream=renderJobStream(streamId,country.country,countryRecords);
    section.append(body);
    const shell=node('div','op-country-shell op-country-workspace');applyRegionTheme(shell,regionGroup(country));shell.append(section,stream);return shell;
}

function renderJobStream(id,scope,matching){
    const stream=node('section','op-passport-stream');stream.id=id;stream.tabIndex=-1;
    const heading=node('div','op-stream-heading');heading.append(node('h4','op-jobs-heading','ENTITLED · '+scope+' open positions'));
    if(verified&&matching.length)heading.append(endorsementSeal());stream.append(heading);
    if(!verified)stream.append(gateNotice());
    else if(!matching.length)stream.append(node('p','op-empty','No verified active opportunities match this selection.'));
    else {const grid=node('div','op-signature-vacancies');for(const record of matching)grid.append(renderJobTile(record));stream.append(grid);}
    return stream;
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
    const geographic=records.filter(eligibleGeo);
    populateEmployers(verified?geographic:[], now);
    const filters = Object.fromEntries(new FormData(form).entries());
    const scope=selectedGroup?new Set(countries.filter(c=>matchesGroup(c,selectedGroup)).map(c=>c.countryCode)):null;
    const filtered = sortVacancies(filterVacancies(verified?geographic:[], {...filters,region:''}, now).filter(record =>
        (!scope||scope.has(record.countryCode||'')) &&
        (!filters.employer||employerKey(record.employer)===filters.employer)), filters.sort);
    const overall = vacancyAggregates(filtered, now);
    renderMaster(filtered);
    const world=vacancyAggregates(geographic,now);
    setCount('op-total', verified?world.active:'—');
    setCount('op-new', verified?world.newThisWeek:'—');
    setCount('op-employers', verified?world.employers:'—');
    document.querySelector('#op-selected-job')?.remove();
    atlas.replaceChildren();
    const chosen=countries.find(c=>c.countryCode===countryFilter.value&&regionGroup(c));
    const displayGroup=chosen?regionGroup(chosen):selectedGroup||form.elements.region.value;
    const functionName=!displayGroup&&(labels[filters.roleFamily]||(functionShortcut?.query===filters.q?functionShortcut.label:''));
    const scoped=Boolean(displayGroup||functionName);
    const worldCard=document.querySelector('#op-world');if(worldCard)worldCard.hidden=scoped;
    document.querySelector('#op-master').hidden=scoped;
    document.querySelector('#op-master-seal')?.replaceChildren(...(verified&&world.active?[endorsementSeal()]:[]));
    renderScopeNav(chosen,displayGroup,functionName);
    if(chosen){
        const shell=renderCountry(chosen,filtered.filter(r=>r.countryCode===chosen.countryCode&&r.region===chosen.region));const card=shell.querySelector('.op-country');card.dataset.country=chosen.countryCode;atlas.append(shell);
    }else if(displayGroup){
        const region=node('section','op-signature-region');applyRegionTheme(region,displayGroup);
        const overview=node('div','op-signature-region-overview');const copy=node('div');const title=node('h3');const titleLink=node('a','op-region-title',groupName(displayGroup));titleLink.href='#op-region-countries';title.append(titleLink);const brand=node('div','op-region-brand');brand.append(miniBrand());
        copy.append(node('p','op-eyebrow','Region card'),title,node('p','op-muted',regionDesign.find(r=>r[0]===displayGroup)?.[2]||'Choose a country.'));
        const subset=countries.filter(c=>c.countryCode&&matchesGroup(c,displayGroup));const data=filtered.filter(r=>matchesGroup(r,displayGroup));const totals=vacancyAggregates(data,now);
        const metrics=node('div','op-region-metrics');metrics.append(metric(totals.active,'Open roles'),metric(totals.employers,'Employers'));const coverage=node('div','op-metric');coverage.append(node('strong','',String(subset.length)),node('span','','Countries'));metrics.append(coverage);copy.append(metrics);if(verified&&totals.active)brand.append(endorsementSeal());overview.append(copy,signatureMap(displayGroup));region.append(brand,overview);
        region.append(node('h4','op-eyebrow','Select a country'));const grid=node('div','op-signature-countries');grid.id='op-region-countries';
        for(const country of subset){const tile=node('a','op-signature-country');tile.href=countryHref(country);tile.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();selectCountry(country);}});const top=node('div','op-signature-country-top');addFlag(top,country);const aggregate=vacancyAggregates(data.filter(r=>r.countryCode===country.countryCode),now);const total=aggregate.active;top.append(node('span','op-signature-count',verified?(total?total+' role'+(total===1?'':'s'):'No matching roles'):'Entitled'));tile.append(top,node('strong','',country.country),node('small','',currencyMiniature(country.currencyCode)),compactModes(aggregate));if(verified&&total)tile.append(endorsementSeal());grid.append(tile);}
        region.append(grid,node('p','op-muted','Map is schematic and shows no national boundaries.'));atlas.append(region);if(!verified)atlas.append(gateNotice());
    }else if(functionName){atlas.append(renderJobStream('op-jobs-function',functionName,filtered));}
    else if(!verified){atlas.append(gateNotice());}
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
      .map(({country,countryCode,region,subregion,currencyCode})=>({country,countryCode,region,subregion,currencyCode}));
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

form.elements.region.addEventListener('change',()=>{selectedGroup=form.elements.region.value;functionShortcut=null;populateCountries();updateRoute();renderAtlas();});
countryFilter.addEventListener('change',()=>{const country=countries.find(c=>c.countryCode===countryFilter.value);if(country){selectedGroup=regionGroup(country);form.elements.region.value=selectedGroup;}updateRoute();renderAtlas();});
form.addEventListener('input',event=>{
    if(event.target===form.elements.region||event.target===countryFilter)return;
    if(event.target===form.elements.q||event.target===form.elements.roleFamily)functionShortcut=null;
    updateRoute(event.target===form.elements.roleFamily?'push':'replace');renderAtlas();
});
form.addEventListener('reset',()=>setTimeout(()=>{selectedGroup='';functionShortcut=null;populateCountries();updateRoute();renderAtlas();},0));
document.querySelector('#op-home-link')?.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();selectWorld();}});
window.addEventListener('popstate',()=>{if(configured){applyRoute();renderAtlas();}});
function refresh() { return loadData().catch(() => {
    clearTimeout(expiryTimer);
    records=[];gateState='unavailable';unavailableCounts();renderAtlas();routeToStream();
}); }
const art=document.querySelector('#op-signature-globe');if(art)art.append(signatureMap('',true));
renderMaster([]);
refresh();
window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
window.GPIR_SUPABASE_CLIENT?.auth?.onAuthStateChange?.(event=>{
    if(event==='SIGNED_OUT'||event==='SIGNED_IN'){++loadSequence;records=[];gateState='loading';unavailableCounts();renderAtlas();setTimeout(refresh,0);}
});
setInterval(refresh,120000);



