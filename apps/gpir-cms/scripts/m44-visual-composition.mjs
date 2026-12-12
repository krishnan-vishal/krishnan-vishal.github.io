// Pure deterministic interpretation of governed public evidence. No inferred numbers,
// guessed counterparties, transaction directions or invented claims.
const tidy=v=>typeof v==='string'?v.replace(/&(?:ndash|mdash);/g,' – ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim():'';
const clutter=/\b(?:copy link|share linkedin|facebook twitter|newsletter|subscribe now|sign up for|cookie policy|get the (?:hottest|latest)|all rights reserved)\b/i;
const safe=v=>{const s=tidy(v);return s&&!clutter.test(s)&&!/<[^>]+>/.test(s)?s:'';};
const titleOf=r=>safe(r.title||r.headline).replace(/\s*[|–-]\s*(?:PYMNTS(?:\.com)?|Fintech Singapore|Media Releases)\s*$/i,'');
export function selectComposition(r){
 if(!r||r.status!=='GPIR_CLASSIFIED'||r.dataClass||!['CONTENT_VERIFIED','SOURCE_VERIFIED'].includes(r.contentStatus)||(r.publicationStatus!=null&&r.publicationStatus!=='approved'))return null;
 const title=titleOf(r),summary=safe(r.summary),source=safe(r.source?.name);
 if(!title||!summary||summary.length<40||!source)return null;
 const dated=r.contentStatus==='CONTENT_VERIFIED'&&Array.isArray(r.developments)?r.developments.filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d.date||'')&&safe(d.summary).length>=120).sort((a,b)=>a.date.localeCompare(b.date)): [];
 if(new Set(dated.map(d=>d.date)).size>=2)return {kind:'chronology',title,source,items:dated.slice(-3).map(d=>({label:d.date,text:safe(d.summary)}))};
 // Only explicit relationships from the title, corroborated by the approved summary.
 const partnership=/^(.{2,65}?)\s+and\s+(.{2,65}?)\s+(?:eye|partner(?:s|ed)?|collaborate|announce|launch|join|expand|team up)\b\s*(.{5,130})$/i.exec(title);
 if(partnership&&[partnership[1],partnership[2]].every(x=>summary.toLowerCase().includes(x.toLowerCase())))return {kind:'relationship',title,source,items:[{label:partnership[1]},{label:partnership[2]}],caption:partnership[3],evidence:'Reported collaboration or initiative; not a transaction route'};
 // Explicit comparative language; quote only complete source sentences.
 const sentences=summary.match(/[^.!?]+[.!?](?=\s|$)/g)||[];
 const contrast=sentences.find(s=>/\b(?:whereas|in contrast|unlike|rather than|as opposed to)\b/i.test(s)&&s.length<=300);
 if(contrast){const parts=contrast.split(/\b(?:whereas|in contrast|unlike|rather than|as opposed to)\b/i).map(s=>s.trim().replace(/^[,:; ]+|[,:; ]+$/g,'')).filter(Boolean);if(parts.length===2&&parts.every(s=>s.length>=12&&s.length<=150))return {kind:'comparison',title,source,items:parts.map((text,i)=>({label:i===0?'Reported distinction A':'Reported distinction B',text})),evidence:'Source-stated distinction; not a quantitative comparison'};}
 // Explicit cause/effect statement; preserve source wording and modality.
 const causal=sentences.find(s=>/\b(?:could lead to|may lead to|results in|leads to|raises|increases|reduces)\b/i.test(s)&&s.length<=250);
 if(causal){const m=/^(.{12,110}?)\s+(could lead to|may lead to|results in|leads to|raises|increases|reduces)\s+(.{12,125})$/i.exec(causal.trim());if(m)return {kind:'implication',title,source,items:[{label:'Reported driver',text:m[1]},{label:'Reported effect',text:m[3]}],caption:m[2],evidence:'Reported relationship; no quantified magnitude or forecast'};}
 return null;
}
