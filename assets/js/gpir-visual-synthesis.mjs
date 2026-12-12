// Pure deterministic interpretation of governed public evidence. No inferred numbers,
// guessed counterparties, transaction directions or invented claims.
const tidy=v=>typeof v==='string'?v.replace(/&(?:ndash|mdash);/g,' – ').replace(/&amp;/g,'&').replace(/\s+/g,' ').replace(/ +([,;])/g,'$1').trim():'';
const clutter=/\b(?:copy link|share linkedin|facebook twitter|newsletter|subscribe now|sign up for|cookie policy|get the (?:hottest|latest)|all rights reserved)\b/i;
const safe=v=>{const s=tidy(v);return s&&!clutter.test(s)&&!/<[^>]+>/.test(s)?s:'';};
const fragment=/^(?:[”’(),;:]+|(?:this|these|those|each of (?:these|those)|however|therefore|it|they)\b)|\b(?:raises questions?|raises a (?:bigger )?question|listen to article|highlights)\b/i;
// A connector in a sentence is insufficient when its left side is only
// introductory prose or ends inside a relative clause or noun phrase.
const danglingContext=/\b(?:the|a|an|of|to|which|that|with|for|and|or|in)\s*[,"]?$/i;
const introductoryContext=/^(?:by contrast|in contrast|on the other hand)\s*[,.:]?$/i;
const incompleteContext=text=>danglingContext.test(text)||introductoryContext.test(text);
const titleOf=r=>safe(r.title||r.headline).replace(/\s*[|–-]\s*(?:PYMNTS(?:\.com)?|Fintech Singapore|Media Releases)\s*$/i,'');
export function selectComposition(r){
 if(!r||r.status!=='GPIR_CLASSIFIED'||r.dataClass||!['CONTENT_VERIFIED','SOURCE_VERIFIED'].includes(r.contentStatus)||(r.publicationStatus!=null&&r.publicationStatus!=='approved'))return null;
 const title=titleOf(r),source=safe(r.source?.name);
 const summary=safe(r.summary).replace(/^.{1,70}? reports:\s*/i,'');
 if(!title||!summary||summary.length<40||!source)return null;
 const dated=r.contentStatus==='CONTENT_VERIFIED'&&Array.isArray(r.developments)?r.developments.filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d.date||'')&&safe(d.summary).length>=120).sort((a,b)=>a.date.localeCompare(b.date)): [];
 if(new Set(dated.map(d=>d.date)).size>=2)return {kind:'chronology',title,source,items:dated.slice(-3).map(d=>({label:d.date,text:safe(d.summary)}))};
 // Keep the action and its qualifiers. A collaboration is not a payment route.
 const partnership=/^(.{2,65}?)\s+and\s+(.{2,65}?)\s+((?:eye|partner(?:s|ed)?|collaborate|announce|launch|join|expand|team up)\b\s*.{5,130})$/i.exec(title);
 if(partnership&&[partnership[1],partnership[2]].every(x=>summary.toLowerCase().includes(x.toLowerCase())))
  return {kind:'relationship',title,source,items:[{label:partnership[1]},{label:partnership[2]}],caption:partnership[3],
   evidence:'Reported joint initiative. The graphic does not specify a transaction route.'};
 // Dots inside names and domains are not sentence breaks.
 const sentences=[...new Intl.Segmenter('en',{granularity:'sentence'}).segment(summary)]
  .map(({segment})=>segment.trim()).filter(sentence=>!fragment.test(sentence)&&/[.!?]["”’]?$/.test(sentence));
 for(const sentence of sentences){
  const match=/^(.{12,165}?)\s*,?\s+(whereas|rather than|as opposed to)\s+(.{12,150})$/i.exec(sentence);
  if(!match||incompleteContext(match[1])||[match[1],match[3]].some(text=>fragment.test(text)||/\b(\w+ \w+) \1\b/i.test(text)))continue;
  return {kind:'comparison',title,source,items:[{label:'Reported position',text:match[1]},{label:'Source comparison',text:match[3]}],
   caption:match[2],evidence:'Source wording in reading order. This is a qualitative distinction.'};
 }
 // Use only an explicit source predicate with specific clauses.
 for(const sentence of sentences){
  const match=/^(.{12,145}?)\s+(could lead to|may lead to|results in|leads to|increases|reduces)\s+(.{12,150})$/i.exec(sentence);
  if(!match||incompleteContext(match[1])||[match[1],match[3]].some(text=>fragment.test(text))||/\b(?:this|these|those|the issue)\s*$/i.test(match[1]))continue;
  return {kind:'implication',title,source,items:[{label:'Reported context',text:match[1]},{label:'Reported outcome',text:match[3]}],
   caption:match[2],evidence:'Relationship as reported by the source. No estimated magnitude or forecast.'};
 }
 return null;
}
