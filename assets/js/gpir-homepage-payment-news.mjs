import {classifyTopicIds} from './gpir-topic-intelligence.mjs';

const root=typeof document==='undefined'?null:document.querySelector('.gpir-payment-news');
const topicGroups={
  payments:['payments','cross-border','real-time','infrastructure','remittances','wallets','money-movements'],
  regulation:['regulatory','licences','aml','payments-licensing','fintech-licensing'],
  deals:['deals'],
  innovation:['cbdc','stablecoins','fintech','super-apps','bnpl','apm'],
};
export function matchesNewsCategory(record,key){
  const category=String(record.category||'').toLowerCase();
  const context=[record.category,record.subCategory,record.subcategory,record.eventType,record.recordType,record.gpirSection,record.gpirSubsection,...(Array.isArray(record.topics)?record.topics:[])].filter(Boolean).join(' ');
  if(key==='research')return /\b(research|white paper|study|research report|working paper)\b/i.test(context);
  if(key==='markets')return /\b(markets?|market data|market intelligence|forecast|statistics|market trends)\b/i.test(context);
  const exact={payments:['payments','cross-border payments','payment infrastructure','payment suspension'],regulation:['regulatory','licensing','aml / cft'],deals:['m&a'],innovation:['innovation','digital currency','open banking']};
  if(exact[key]?.includes(category))return true;
  const ids=classifyTopicIds({category:record.category,title:record.title||record.headline,summary:record.summary,topics:[record.subCategory,record.subcategory,...(Array.isArray(record.topics)?record.topics:[])].filter(Boolean),keywords:Array.isArray(record.keywords)?record.keywords:[]});
  return Boolean(topicGroups[key]?.some(id=>ids.includes(id)));
}
let serverArchive=[];
let historyState='loading';
async function loadArchive(){
  try{
    const response=await fetch('https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-public-intelligence?scope=history&limit=1000',{cache:'no-store',headers:{accept:'application/json'}});
    if(!response.ok)throw new Error('archive unavailable');
    const data=await response.json();
    if(data.status!=='OK'||!Array.isArray(data.records))throw new Error('invalid archive');
    serverArchive=data.records.flatMap(item=>{
      if(!item?.id||item.dataClass||item.publicationStatus&&item.publicationStatus!=='approved'||item.contentStatus==='CONTENT_UNDER_REVIEW'||!item.source?.name)return [];
      const headline=String(item.headline||item.title||'').trim();
      const date=String(item.publicationDate||item.publishedAt||'');
      let url;try{url=new URL(item.canonicalUrl||item.source?.url);if(url.protocol!=='https:'||url.username||url.password)return [];}catch{return [];}
      if(!headline||!Number.isFinite(Date.parse(date))||Date.parse(date)>Date.now())return [];
      return [{...item,headline,publishedDate:date.slice(0,10),sourcePublicationTimestamp:date,serverArchive:true}];
    });
    historyState='ready';
  }catch{historyState='unavailable';}
  render();
}
export function selectNewsRecords(live,archive,keys){
  const used=new Set(),result=new Map();
  const rank=(r,key)=>{
    const c=String(r.category||'').toLowerCase();
    const exact={payments:['payments','cross-border payments','payment infrastructure'],regulation:['regulatory','licensing','aml / cft'],deals:['m&a','mergers & acquisitions'],research:['research','research report'],innovation:['innovation','digital currency','open banking'],markets:['markets','market intelligence','market data']};
    return exact[key]?.includes(c)?2:1;
  };
  const identities=r=>[r.id,r.eventId,r.canonicalUrl||r.source?.url,String(r.headline||r.title||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()].filter(Boolean);
  // Allocate specific categories before broad payments, with one development per homepage row.
  for(const pool of [live,archive]){
    for(const key of ['regulation','deals','research','innovation','markets','payments'].filter(k=>keys.includes(k))){
      if(result.has(key))continue;
      const record=pool.filter(r=>matchesNewsCategory(r,key)&&!identities(r).some(id=>used.has(id))).sort((a,b)=>rank(b,key)-rank(a,key)||String(b.sourcePublicationTimestamp||b.publishedDate||'').localeCompare(String(a.sourcePublicationTimestamp||a.publishedDate||'')))[0];
      if(record){identities(record).forEach(id=>used.add(id));result.set(key,{record,current:pool===live});}
    }
  }
  return result;
}
function render(){
  const api=window.GPIRAnnouncements;
  if(!root||!api)return;
  const live=api.getLiveRecords().filter(r=>r.gpirPublicFeed);
  const archive=api.getRecords().filter(r=>!r.gpirPublicFeed&&r.contentStatus==='CONTENT_VERIFIED'&&api.evaluateTrust(r).sourceStatus==='SOURCE_VERIFIED');
  const selected=selectNewsRecords(live,[...serverArchive,...archive],Array.from(root.querySelectorAll('[data-news-category]'),c=>c.dataset.newsCategory));
  for(const card of root.querySelectorAll('[data-news-category]')){
    const key=card.dataset.newsCategory;
    const {record,current}=selected.get(key)||{};
    const slot=card.querySelector('.gpir-news-evidence');
    slot.replaceChildren();
    const lifecycle=window.GPIRAnnouncementLifecycle;
    const tier=current ? lifecycle?.tickerFreshness(record.sourcePublicationTimestamp) : null;
    const state=document.createElement('span');state.className='gpir-news-state';state.textContent=current?(lifecycle?.TICKER_LABELS[tier]||'Verified alert'):record?'Archive':historyState==='loading'?'Checking archive':historyState==='unavailable'?'Archive unavailable':'No matching evidence in recent archive';slot.append(state);
    if(!record){const p=document.createElement('p');p.textContent='Explore the existing intelligence destination for this topic.';slot.append(p);continue;}
    const link=document.createElement('a');
    link.href=(current||record.serverArchive)?'/pages/intelligence/smart.html?alert='+encodeURIComponent(record.id):'/pages/intelligence/'+encodeURIComponent(record.id)+'.html';
    link.textContent=record.headline||record.title||record.tickerHeadline;
    if(!record.serverArchive)link.addEventListener('click',e=>{if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();api.openDetail(record.id);});
    slot.append(link);
    const source=document.createElement('small');source.textContent=[record.source?.name,record.publishedDate].filter(Boolean).join(' · ');slot.append(source);
  }
}
if(root){
  document.addEventListener('gpir:announcementsready',render);
  const track=document.getElementById('announcementTicker');
  if(track)new MutationObserver(render).observe(track,{childList:true});
  render();
  loadArchive();
}
