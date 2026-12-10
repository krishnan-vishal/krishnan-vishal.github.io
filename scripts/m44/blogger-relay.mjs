import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const BLOG='4732516801175004211', BLOG_URL='https://gpirinsights.blogspot.com/';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const styles={brief:{label:'INTELLIGENCE BRIEF',accent:'#B58A3E'},research:{label:'RESEARCH & ANALYSIS',accent:'#276A78'},perspective:{label:'EDITORIAL PERSPECTIVE',accent:'#9B6742'}};
export function renderPost(p){
 const t=styles[p.template]; if(!t)throw Error('BLOG_TEMPLATE_INVALID');
 const u=new globalThis.URL(p.canonicalUrl);if(u.origin!=='https://fintechoisis.com'||u.username||u.password)throw Error('BLOG_CANONICAL_INVALID');
 if(p.accessClass!=='PUBLIC'||p.status!=='APPROVED_PUBLIC_BLOG'||!p.publicationId||!p.title||!p.summary||!Array.isArray(p.sections)||!p.sections.length)throw Error('BLOG_PUBLIC_APPROVAL_REQUIRED');
 return '<article style="font:16px/1.7 Georgia,serif;color:#142943;max-width:760px;margin:auto"><header style="background:#0B1D3A;color:white;padding:26px;border-top:5px solid '+t.accent+'"><p style="color:#D4AF37;font:700 12px Arial;letter-spacing:2px">GPIR INSIGHTS | '+t.label+'</p><h2 style="font-size:30px;margin:12px 0">'+esc(p.title)+'</h2></header><p style="background:#F8F3E8;padding:20px;border-left:4px solid '+t.accent+'">'+esc(p.summary)+'</p>'+p.sections.map(s=>'<section><h3 style="color:#0B1D3A;border-bottom:1px solid #D4AF37;padding-bottom:8px">'+esc(s.heading)+'</h3><p>'+esc(s.text)+'</p></section>').join('')+'<p><a href="'+esc(u.href)+'" style="background:#0B1D3A;color:#fff;padding:10px 16px;display:inline-block">Explore original GPIR research →</a></p><footer style="border-top:1px solid #D4AF37;font:12px/1.5 Arial;color:#43536A;padding-top:12px">FINTECHOISIS · Global Payments Intelligence Repository</footer></article>';
}
export async function run(env=process.env,fetchImpl=fetch){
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
 const manifest=JSON.parse(await readFile(new globalThis.URL('./blogger-approved-publications.json',import.meta.url),'utf8'));
 if(!Array.isArray(manifest)||manifest.length>20)throw Error('BLOG_MANIFEST_INVALID');
 const receipts=[];
 for(const p of manifest){
  const content=renderPost(p);
  const label='GPIR-ID-'+createHash('sha256').update(String(p.publicationId)).digest('hex').slice(0,24);
  const q=new URLSearchParams({labels:label,fetchBodies:'false',maxResults:'10',status:'live',view:'ADMIN'});
  const list=await checked(base+'/posts?'+q,{headers});
  if(list.nextPageToken||(list.items||[]).length>1)throw Error('BLOG_DUPLICATE_CONFLICT');
  const old=list.items?.[0];
  if(old){receipts.push({publicationId:p.publicationId,status:'ALREADY_PUBLISHED',postId:old.id});continue;}
  const post=await checked(base+'/posts?isDraft=false',{method:'POST',headers,body:JSON.stringify({title:p.title,content,labels:[label,'GPIR Original Research',styles[p.template].label]})});
  if(!post.id)throw Error('BLOG_POST_ID_MISSING');
  const verified=await checked(base+'/posts/'+encodeURIComponent(post.id),{headers});
  if(String(verified.id)!==String(post.id)||verified.title!==p.title)throw Error('BLOG_READBACK_MISMATCH');
  receipts.push({publicationId:p.publicationId,status:'PUBLISHED_READBACK_VERIFIED',postId:post.id});
 }
 const posts=await checked(base+'/posts?fetchBodies=false&maxResults=50',{headers});
 return {status:'BLOGGER_CONNECTIVITY_VERIFIED',blogId:BLOG,publicPostsObserved:posts.items?.length||0,additionalPages:!!posts.nextPageToken,receipts};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(/^BLOG_[A-Z0-9_]+$/.test(e.message)?e.message:'BLOG_RELAY_FAILED');process.exitCode=1;});
