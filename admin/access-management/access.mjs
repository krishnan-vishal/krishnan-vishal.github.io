const el=id=>document.getElementById(id), form=el('commands'), fields=form.elements;
let pending, intent;
function reset(){pending=intent=null;el('review').hidden=el('approved').hidden=true;el('ticket').textContent=''}
function configure(){
 reset();
 const schedule=fields.operation.value==='resume_publisher';
 for(const field of form.querySelectorAll('input,select')){
  if(!['approval','operation'].includes(field.name))field.disabled=schedule;
 }
 const native=fields.operation.value==='bind_native_owner_client'||fields.operation.value==='suspend_native_owner_client';
 const work=['bind_native_work_client','suspend_native_work_client'].includes(fields.operation.value);
 const profiles=['pm','developer','pm_developer'];
 for(const option of fields.profile.options)option.disabled=work&&!profiles.includes(option.value);
 if(work&&!profiles.includes(fields.profile.value))fields.profile.value='pm_developer';
 if(native||work){fields.vacancies.disabled=true;fields.vacancies.checked=false;}
 if(native)fields.profile.disabled=true;
 fields.expires.required=['bind_native_owner_client','bind_native_work_client'].includes(fields.operation.value)||(fields.profile.value==='external_reader'&&fields.operation.value==='assign');
}
async function request(action,data={}){
 const session=(await window.GPIR_SUPABASE_CLIENT?.auth.getSession())?.data?.session;
 if(!session)throw Error('Sign in with your confirmed administrator account.');
 const response=await fetch(window.GPIR_SUPABASE_PUBLIC_CONFIG.url+'/functions/v1/gpir-mcp-parallel/operators',{
  method:'POST',cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({action,data})});
 if(!response.ok)throw Error(response.status===403?'Administrator access required.':'No confirmed receipt. Review your session, approval and grant details.');
 const result=await response.json();
 if(!result.allowed)throw Error('Access withheld.');
 return result;
}
function table(id,rows){
 const box=el(id);box.replaceChildren();
 if(!rows.length){box.textContent='No entries.';return}
 const t=document.createElement('table');box.append(t);
 const keys=Object.keys(rows[0]);
 for(const row of [null,...rows]){
  const tr=t.insertRow();
  for(const key of keys){
   const td=document.createElement(row?'td':'th');td.textContent=row?(row[key]??'—'):key;tr.append(td);
  }
 }
}
async function load(){
 reset();el('workspace').hidden=true;
 const r=await request('summary');
 table('bindings',r.grants);table('history',r.recent);
 el('summary').textContent='Managed onboarding '+(r.rollout?'enabled':'disabled')+' · Native role rollout '+(r.native_rollout?'enabled':'disabled')+' · G1 publisher schedule '+(r.publisher===null?'unavailable':r.publisher?'active':'paused');
 el('workspace').hidden=false;
}
async function run(fn,message){
 const buttons=document.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);
 try{await fn();el('notice').textContent=message}
 catch(e){el('notice').textContent=e.message;el('notice').scrollIntoView()}
 finally{buttons.forEach(b=>b.disabled=false)}
}
form.oninput=configure;configure();
form.onsubmit=e=>{
 e.preventDefault();reset();pending=Object.fromEntries(new FormData(form));
 // Exact dedicated owner/client/callback binding is enforced by the guarded server;
 // never publish private principal bindings in this browser asset.
 if(pending.expires)pending.expires=new Date(pending.expires).toISOString();
 pending.vacancies=!fields.vacancies.disabled&&fields.vacancies.checked;
 el('details').textContent=JSON.stringify(pending,null,2);el('review').hidden=false;
};
el('approve').onclick=()=>run(async()=>{
 const command=pending;if(!command)return;
 const r=await request('prepare',command);if(command!==pending)return;
 intent=r.intent;el('ticket').textContent=intent;el('approved').hidden=false;el('review').hidden=true;
},'Approval created. No change applied yet.');
el('apply').onclick=()=>run(async()=>{await request('apply',{intent});await load()},'Operation applied.');
el('refresh').onclick=()=>run(load,'View updated.');
window.addEventListener('pagehide',()=>{reset();el('workspace').hidden=true});
run(load,'Confirmed administrator session.');
