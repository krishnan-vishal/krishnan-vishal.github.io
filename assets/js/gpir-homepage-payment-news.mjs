import {classifyTopicIds} from './gpir-topic-intelligence.mjs';

const root=document.querySelector('.gpir-payment-news');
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
function render(){
  const api=window.GPIRAnnouncements;
  if(!root||!api)return;
  const live=api.getLiveRecords().filter(r=>r.gpirPublicFeed);
  const archive=api.getRecords().filter(r=>!r.gpirPublicFeed&&r.contentStatus==='CONTENT_VERIFIED'&&api.evaluateTrust(r).sourceStatus==='SOURCE_VERIFIED');
  const recent=(records,key)=>records.filter(r=>matchesNewsCategory(r,key)).sort((a,b)=>String(b.sourcePublicationTimestamp||b.publishedDate||'').localeCompare(String(a.sourcePublicationTimestamp||a.publishedDate||'')))[0];
  for(const card of root.querySelectorAll('[data-news-category]')){
    const key=card.dataset.newsCategory;
    const current=recent(live,key);
    const record=current||recent(archive,key);
    const slot=card.querySelector('.gpir-news-evidence');
    slot.replaceChildren();
    const state=document.createElement('span');state.className='gpir-news-state';state.textContent=current?'Current alert':record?'Archive':'No matching evidence available';slot.append(state);
    if(!record){const p=document.createElement('p');p.textContent='Explore the existing intelligence destination for this topic.';slot.append(p);continue;}
    const link=document.createElement('a');
    link.href=current?'/pages/intelligence/smart.html?alert='+encodeURIComponent(record.id):'/pages/intelligence/'+encodeURIComponent(record.id)+'.html';
    link.textContent=record.headline||record.title||record.tickerHeadline;
    link.addEventListener('click',e=>{if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();api.openDetail(record.id);});
    slot.append(link);
    const source=document.createElement('small');source.textContent=[record.source?.name,record.publishedDate].filter(Boolean).join(' · ');slot.append(source);
  }
}
if(root){
  document.addEventListener('gpir:announcementsready',render);
  const track=document.getElementById('announcementTicker');
  if(track)new MutationObserver(render).observe(track,{childList:true});
  render();
}
