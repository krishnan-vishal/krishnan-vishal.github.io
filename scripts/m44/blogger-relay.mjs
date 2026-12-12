import '../../assets/js/gpir-visual-contract.js';
import { pathToFileURL } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const BLOG='4732516801175004211', BLOG_URL='https://gpirinsights.blogspot.com/';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const styles={brief:{label:'INTELLIGENCE BRIEF',accent:'#B58A3E'},research:{label:'RESEARCH & ANALYSIS',accent:'#B58A3E'},perspective:{label:'EDITORIAL PERSPECTIVE',accent:'#B58A3E'}};
const categories=Object.freeze({
 regulatory:'brief',market_update:'brief',executive_intelligence:'brief',
 country_research:'research',corridor_research:'research',white_paper:'research',market_analysis:'research',research_report:'research',
 agentic_ai:'perspective',blockchain:'perspective',future_payments:'perspective',thought_leadership:'perspective',founder_editorial:'perspective'
});
export function selectTemplate(p){
 const category=String(p.category||'').trim().toLowerCase().replace(/[ -]+/g,'_');
 if(!Object.hasOwn(categories,category))throw Error('BLOG_CATEGORY_UNCLASSIFIED');
 return categories[category];
}
function renderFramework(v,accent){
 if(!v||typeof v.title!=='string'||typeof v.caption!=='string'||!Array.isArray(v.nodes)||v.nodes.length<2||v.nodes.length>6||v.nodes.some(n=>typeof n.heading!=='string'||typeof n.text!=='string'))throw Error('BLOG_VISUAL_FRAMEWORK_INVALID');
 const nodes=v.nodes.map((n,i)=>'<div style="flex:1 1 180px;min-width:0;background:#fff;border:1px solid #d8c9a6;border-top:3px solid '+accent+';padding:14px;margin:4px"><p style="margin:0;color:#94702D;font:bold 13px Arial">0'+(i+1)+'</p><p style="margin:7px 0;font:bold 19px Georgia;color:#0B1D3A">'+esc(n.heading)+'</p><p style="margin:0;font:15px/1.5 Arial;color:#334155">'+esc(n.text)+'</p></div>').join('');
 return '<figure style="margin:24px 0;padding:16px;background:#0B1D3A;color:#fff"><figcaption style="font:bold 22px/1.3 Georgia;color:#fff;margin-bottom:12px">'+esc(v.title)+'</figcaption><div style="display:flex;flex-wrap:wrap;gap:4px">'+nodes+'</div><p style="font:13px/1.5 Arial;color:#fff;margin:12px 4px 0">'+esc(v.caption)+'</p></figure>';
}
export function sharedEditorialVisual(p){
 if(p.status!=='APPROVED_PUBLIC_BLOG'||p.accessClass!=='PUBLIC'||!p.visualFramework||p.publicationId==='GPIR-BLOG-WELCOME-20261210')return null;
 if(p.contextualVisualVerified===true){
  const key=createHash('sha256').update(JSON.stringify(p.visualFramework)).digest('hex').slice(0,24);
  return {url:'https://fintechoisis.com/assets/images/intelligence/editorial/'+key+'.svg',alt:p.visualFramework.title+' — conceptual editorial framework',version:'M44-VISUAL-2'};
 }
 const v=globalThis.GPIRVisualContract.describe({category:p.category,title:p.title,summary:p.summary});
 return {url:'https://fintechoisis.com'+v.asset,alt:'GPIR conceptual '+v.template+' intelligence illustration',version:v.version};
}
export function renderPost(p){
 if(p.accessClass!=='PUBLIC'||p.status!=='APPROVED_PUBLIC_BLOG'||!p.publicationId||!p.title||!p.summary||!Array.isArray(p.sections)||!p.sections.length)throw Error('BLOG_PUBLIC_APPROVAL_REQUIRED');
 const kind=selectTemplate(p),t=styles[kind];
 const u=new URL(p.canonicalUrl);if(u.origin!=='https://fintechoisis.com'||u.username||u.password)throw Error('BLOG_CANONICAL_INVALID');
 const shared=sharedEditorialVisual(p);
 const hero=p.heroUrl?new URL(p.heroUrl):shared?new URL(shared.url):null;
 if(hero&&(hero.origin!=='https://fintechoisis.com'||!hero.pathname.startsWith('/assets/')||hero.username||hero.password))throw Error('BLOG_HERO_INVALID');
 const image=hero?'<img src="'+esc(hero.href)+'" alt="'+esc(p.heroAlt||(p.heroUrl?p.title:shared?.alt)||p.title)+'" style="display:block;width:100%;height:auto" loading="lazy">':'';
 const mast='<p style="margin:0 0 5px;font:700 12px Arial;letter-spacing:1px;color:'+ (kind==='research'?'#826024':'#D4AF37')+'"><span role="img" aria-label="FINTECHOISIS — Global Payments Intelligence Repository" style="display:inline-block;vertical-align:middle;width:165px;max-width:100%;height:40px;background: #fff url(https://fintechoisis.com/assets/branding/logos/fo-logo-horizontal.svg) center/contain no-repeat;border-radius:4px;margin-right:10px"></span>GPIR INSIGHTS | '+t.label+'</p>';
 const title='<h2 style="font-size:clamp(24px,4vw,34px);line-height:1.2;margin:12px 0">'+esc(p.title)+'</h2>';
 const summary='<p style="background:#F8F3E8;color:#142943;padding:12px;border-left:4px solid '+t.accent+'">'+esc(p.summary)+'</p>';
 const sections=p.sections.map((v,i)=>'<section style="margin:14px 0"><h3 style="color:#0B1D3A;border-bottom:1px solid #D4AF37;padding-bottom:8px">'+(kind==='perspective'?'<span style="color:#94702D">0'+(i+1)+' · </span>':'')+esc(v.heading)+'</h3><p>'+esc(v.text)+'</p></section>').join('');
 const visual=p.visualFramework?renderFramework(p.visualFramework,t.accent):'';
 const header=kind==='research'?'<header style="background:#FCF9F1;color:#102442;padding:14px 20px;border-top:5px solid #B58A3E">'+mast+title+'</header>':kind==='perspective'?'<header style="background:#0B1D3A;padding:18px">'+mast+'</header>'+'<div style="background:#102442;color:white;padding:14px 20px">'+title+'</div>':'<header style="background:#0B1D3A;color:white;padding:14px 20px;border-top:5px solid '+t.accent+'">'+mast+title+'</header>';
 const sources=Array.isArray(p.sources)?p.sources.map(v=>{const link=new URL(v.url);if(link.protocol!=='https:'||link.username||link.password)throw Error('BLOG_SOURCE_URL_INVALID');return '<li><a href="'+esc(link.href)+'">'+esc(v.title)+'</a></li>';}).join(''):'';
 return '<article style="font:17px/1.55 Georgia,serif;color:#142943;max-width:1000px;margin:0">'+image+header+'<div style="padding:16px">'+summary+visual+sections+(sources?'<h3>Source references</h3><ul>'+sources+'</ul>':'')+'<p><a href="'+esc(u.href)+'" style="background:#0B1D3A;color:#fff;padding:10px 16px;display:inline-block">Explore original GPIR research →</a></p><footer style="border-top:1px solid #D4AF37;font:12px/1.5 Arial;color:#43536A;padding-top:12px">FINTECHOISIS · Global Payments Intelligence Repository</footer></div></article>';
}
export async function run(env=process.env,fetchImpl=fetch,fixtureManifest){
 if(env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_ACTIONS!=='true')throw Error('BLOG_MAIN_RUNNER_REQUIRED');
 if(env.GPIR_BLOGGER_BLOG_ID!==BLOG)throw Error('BLOG_ID_MISMATCH');
 for(const k of ['GPIR_BLOGGER_CLIENT_ID','GPIR_BLOGGER_CLIENT_SECRET','GPIR_BLOGGER_REFRESH_TOKEN'])if(!env[k])throw Error('BLOG_CONFIGURATION_MISSING');
 async function checked(url,opts){const r=await fetchImpl(url,{...opts,redirect:'error',signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('BLOG_API_HTTP_'+r.status);return r.json();}
 const token=await checked('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:env.GPIR_BLOGGER_CLIENT_ID,client_secret:env.GPIR_BLOGGER_CLIENT_SECRET,refresh_token:env.GPIR_BLOGGER_REFRESH_TOKEN,grant_type:'refresh_token'})});
 if(!token.access_token)throw Error('BLOG_TOKEN_MISSING');
 const headers={authorization:'Bearer '+token.access_token,'content-type':'application/json'};
 const base='https://www.googleapis.com/blogger/v3/blogs/'+BLOG;
 const blog=await checked(base,{headers});
 if(String(blog.id)!==BLOG||String(blog.url).replace(/\/$/,'')!==BLOG_URL.replace(/\/$/,''))throw Error('BLOG_IDENTITY_MISMATCH');
 const manifest=fixtureManifest ?? JSON.parse(await readFile(new globalThis.URL('./blogger-approved-publications.json',import.meta.url),'utf8'));
 if(!Array.isArray(manifest)||manifest.length>20)throw Error('BLOG_MANIFEST_INVALID');
 const receipts=[],publications=[];
 async function collect(p,id){
  if(!env.GPIR_BLOG_INDEX_OUTPUT)return;
  const post=await checked(base+'/posts/'+encodeURIComponent(id)+'?view=READER',{headers});
  const u=new URL(post.url);
  if(String(post.id)!==String(id)||post.title!==p.title||u.origin!==BLOG_URL.slice(0,-1)||u.username||u.password||!/^\/\d{4}\/\d{2}\/[^/]+\.html$/.test(u.pathname)||!/^\d{4}-\d{2}-\d{2}T/.test(post.published||''))throw Error('BLOG_INDEX_READBACK_INVALID');
  publications.push({publicationId:p.publicationId,title:p.title,url:u.origin+u.pathname,date:post.published.slice(0,10),category:styles[selectTemplate(p)].label,summary:p.summary,...(sharedEditorialVisual(p)&&post.content?.includes(sharedEditorialVisual(p).url)?{visual:sharedEditorialVisual(p)}:{})});
 }
 for(const original of manifest){
  let p={...original,contextualVisualVerified:false};
  if(p.status==='APPROVED_PUBLIC_BLOG'&&p.accessClass==='PUBLIC'&&p.visualFramework&&env.GPIR_BLOG_CONTEXTUAL_VISUALS==='true'){
   const candidate=sharedEditorialVisual({...p,contextualVisualVerified:true});
   if(candidate){
    try{
     const res=await fetchImpl(candidate.url,{redirect:'error',signal:AbortSignal.timeout(8000)});
     if(res.ok&&res.headers?.get('content-type')?.includes('image/svg+xml')){
      const svg=await res.text();
      const local=await readFile(new URL('../../'+new URL(candidate.url).pathname.slice(1),import.meta.url),'utf8');
      if(svg===local)p.contextualVisualVerified=true;
     }
    }catch{ /* Retain previously published visual until the new artifact is public. */ }
    if(!p.contextualVisualVerified){
     receipts.push({publicationId:p.publicationId,status:'WITHHELD',reason:'CONTEXTUAL_VISUAL_NOT_PUBLIC_VERIFIED'});
     continue;
    }
   }
  }
  const content=renderPost(p);
  const label='GPIR-ID-'+createHash('sha256').update(String(p.publicationId)).digest('hex').slice(0,24);
  const q=new URLSearchParams({labels:label,fetchBodies:'false',maxResults:'10',status:'live',view:'ADMIN'});
  const list=await checked(base+'/posts?'+q,{headers});
  if(list.nextPageToken||(list.items||[]).length>1)throw Error('BLOG_DUPLICATE_CONFLICT');
  const old=list.items?.[0];
  if(old){
   if(p.publicationId==='GPIR-BLOG-WELCOME-20261210'&&p.brandingRevision==='GPIR-WORDMARK-1'){
    if(String(old.id)!=='2351216533312453994')throw Error('BLOG_REBRAND_ID_MISMATCH');
    const endpoint=base+'/posts/'+encodeURIComponent(old.id);
    const current=await checked(endpoint,{headers});
    if(current.title!==p.title||String(current.id)!==String(old.id))throw Error('BLOG_REBRAND_ID_MISMATCH');
    if(!current.content?.includes('fo-logo-horizontal.svg')){
     if(!current.content?.includes('fo-mark.svg'))throw Error('BLOG_REBRAND_UNEXPECTED_CONTENT');
     const updated=current.content.replace(/<img\b[^>]*src=["']https:\/\/fintechoisis\.com\/assets\/branding\/logos\/fo-mark\.svg["'][^>]*>/i,"<span role=\"img\" aria-label=\"FINTECHOISIS — Global Payments Intelligence Repository\" style=\"display:inline-block;vertical-align:middle;width:165px;max-width:100%;height:40px;background: #fff url(https://fintechoisis.com/assets/branding/logos/fo-logo-horizontal.svg) center/contain no-repeat;border-radius:4px;margin-right:10px\"></span>");
     if(updated===current.content)throw Error('BLOG_REBRAND_UNEXPECTED_CONTENT');
     await checked(endpoint,{method:'PATCH',headers,body:JSON.stringify({content:updated})});
     const verified=await checked(endpoint,{headers});
     if(String(verified.id)!==String(old.id)||verified.title!==current.title||verified.url!==current.url||!verified.content?.includes('fo-logo-horizontal.svg'))throw Error('BLOG_REBRAND_READBACK_MISMATCH');
     await collect(p,old.id);receipts.push({publicationId:p.publicationId,status:'BRANDING_UPDATED_READBACK_VERIFIED',postId:old.id});continue;
    }
   }
   if(p.editorialRevision && p.publicationId!=='GPIR-BLOG-WELCOME-20261210'){
    const endpoint=base+'/posts/'+encodeURIComponent(old.id);
    const current=await checked(endpoint,{headers});
    const u=new URL(current.url);
    if(String(current.id)!==String(old.id)||current.title!==p.title||u.origin!==BLOG_URL.slice(0,-1)||u.username||u.password||!/^\/\d{4}\/\d{2}\/[^/]+\.html$/.test(u.pathname)||!current.labels?.includes(label))throw Error('BLOG_REVISION_ID_MISMATCH');
    const revision=createHash('sha256').update(content).digest('hex').slice(0,24);
    const marker='GPIR-REVISION-'+revision;
    const revised=content.replace('</article>','<span style="display:none" aria-hidden="true">'+marker+'</span></article>');
    if(!current.content?.includes(marker)){
     await checked(endpoint,{method:'PATCH',headers,body:JSON.stringify({content:revised})});
     const verified=await checked(endpoint+'?view=READER',{headers});
     if(String(verified.id)!==String(old.id)||verified.title!==current.title||verified.url!==current.url||!verified.content?.includes(marker)||!verified.content?.includes('GPIR INSIGHTS'))throw Error('BLOG_REVISION_READBACK_MISMATCH');
     await collect(p,old.id);receipts.push({publicationId:p.publicationId,status:'EDITORIAL_UPDATED_READBACK_VERIFIED',postId:old.id,revision});continue;
    }
   }
   await collect(p,old.id);receipts.push({publicationId:p.publicationId,status:'ALREADY_PUBLISHED',postId:old.id});continue;
  }
  const post=await checked(base+'/posts?isDraft=false',{method:'POST',headers,body:JSON.stringify({title:p.title,content,labels:[label,'GPIR Original Research',styles[selectTemplate(p)].label]})});
  if(!post.id)throw Error('BLOG_POST_ID_MISSING');
  const verified=await checked(base+'/posts/'+encodeURIComponent(post.id),{headers});
  if(String(verified.id)!==String(post.id)||verified.title!==p.title)throw Error('BLOG_READBACK_MISMATCH');
  await collect(p,post.id);
  receipts.push({publicationId:p.publicationId,status:'PUBLISHED_READBACK_VERIFIED',postId:post.id});
 }
 const posts=await checked(base+'/posts?fetchBodies=false&maxResults=50',{headers});
 if(env.GPIR_BLOG_INDEX_OUTPUT){
  const previous=JSON.parse(await readFile(env.GPIR_BLOG_INDEX_OUTPUT,'utf8'));
  const merged=new Map(previous.publications.map(p=>[p.publicationId,p]));
  for(const p of publications)merged.set(p.publicationId,p);
  const next=[...merged.values()].sort((a,b)=>b.date.localeCompare(a.date)||a.publicationId.localeCompare(b.publicationId));
  if(JSON.stringify(next)!==JSON.stringify(previous.publications))await writeFile(env.GPIR_BLOG_INDEX_OUTPUT,JSON.stringify({verifiedAt:new Date().toISOString(),publications:next},null,2)+'\n');
 }
 return {status:'BLOGGER_CONNECTIVITY_VERIFIED',blogId:BLOG,publicPostsObserved:posts.items?.length||0,additionalPages:!!posts.nextPageToken,receipts};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(/^BLOG_[A-Z0-9_]+$/.test(e.message)?e.message:'BLOG_RELAY_FAILED');process.exitCode=1;});
