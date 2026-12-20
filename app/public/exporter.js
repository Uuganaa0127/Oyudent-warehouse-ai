import { api, busy, esc, modal, notice, openFolder, popup } from './common.js';

const groupName=s=>String(s||'').trim().normalize('NFC').replace(/\s+/g,' ');
const key=s=>groupName(s).toLowerCase();
const count=(n,what)=>n+' '+what+(n===1?'':'s');
const icon='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V4h7l2 3h9v13H3V7Zm0 3h18"/></svg>';

// Reveal only the latest folder authorized by this server session. No path
// from the page or previous app launches can be passed to Explorer.
let latest=null,openAfter=true;
function displayLatest(focus=false){
 const out=modal.querySelector('[data-ex-output]');
 if(!out||!modal.open||!latest)return;
 const r=latest;
 out.innerHTML=`<b>${focus?'Export complete':'Last export'} · ${count(r.products,'product')} · ${count(r.brands,'brand')} · ${count(r.photos,'photo')}</b>
   <small>${esc(r.path)}</small>
   ${r.missing?'<p>'+count(r.missing,'stored photo')+' unavailable. Check the product folders.</p>':''}
   <button type="button" class="primary" data-ex-open ${r.opening?'disabled':''}>${icon}${r.opening?'Opening…':'Open folder'}</button>
   ${r.warning?'<p role="alert">'+esc(r.warning)+'</p>':''}`;
 const open=out.querySelector('button');
 open.onclick=()=>reveal(r);
 out.hidden=false;
 if(focus)open.focus();
}
async function reveal(r){
 if(r!==latest||r.opening)return;
 r.opening=true;
 r.warning='';
 displayLatest();
 try{await api('openExport',{token:r.token})}
 catch{
   r.warning='Export saved. Windows could not open the folder. Check the path above or try again.';
   if(!modal.open||!modal.querySelector('[data-ex-output]'))notice(r.warning);
 }finally{
   r.opening=false;
   if(latest===r)displayLatest(true);
 }
}

export function showExport(data){
 const records=data.records||[];
 const known=new Map();
 for(const r of records)known.set(key(r.brand),groupName(r.brand));
 const brands=[...known.values()].sort((a,b)=>a.localeCompare(b));
 const labels=brands.map((s,i)=>`<option value="${i}">${esc(s?key(s)==='unbranded'?s+' (brand)':s:'Unbranded')}</option>`).join('');
 popup('Export product folders',`
 <div class="ex-panel">
   <p>Save a new folder with one section per brand. Each product gets its photos, English and Mongolian text files, and metadata.</p>
   <label>Brand<select data-ex-brand><option value="all">All brands</option>${labels}</select></label>
   <label class="check"><input type="checkbox" data-ex-drafts>Include unapproved drafts</label>
   <div class="ex-count" role="status"><strong></strong><small></small></div>
   <div class="ex-location">
    <div>${icon}<span><b>Destination</b><small data-ex-path>Choose where to save the new folder.</small></span></div>
    <button type="button" data-ex-pick>Choose folder</button>
   </div>
   <label class="check"><input type="checkbox" data-ex-auto>Open folder after export</label>
   <button type="button" class="primary" data-ex-run disabled>Export product folders</button>
   <div data-ex-output role="status" hidden></div>
   <details>
    <summary>Existing CSV and JSON exports</summary>
    <p>Refresh the approved catalogue and training files in the original data folder. The filters above apply only to the new product folders.</p>
    <div class="row"><button type="button" data-ex-refresh>Refresh files</button><button type="button" data-ex-data>Open data folder</button></div>
    <small role="status" data-ex-note></small>
   </details>
 </div>`);
 const root=modal.querySelector('.ex-panel');
 const field=name=>root.querySelector('[data-ex-'+name+']');
 const brand=field('brand'),drafts=field('drafts'),pick=field('pick'),run=field('run'),auto=field('auto');
 auto.checked=openAfter;
 auto.onchange=()=>{openAfter=auto.checked};
 const active=()=>root.isConnected&&modal.open;
 let choice=null,locked=false;
 const filter=()=>brand.value==='all'?null:brands[Number(brand.value)];
 function update(){
   const selected=filter();
   const eligible=records.filter(r=>(selected===null||key(r.brand)===key(selected))&&(r.approved||drafts.checked));
   const images=eligible.reduce((n,r)=>n+(r.photos?.length||0),0);
   const pending=eligible.filter(r=>!r.approved).length;
   root.querySelector('.ex-count strong').textContent=count(eligible.length,'product')+' · '+count(images,'photo');
   root.querySelector('.ex-count small').textContent=eligible.length?
     (pending?count(pending,'draft')+' included. Check these before sharing.':'Approved products only. Existing files stay unchanged.'):
     (drafts.checked?'No saved products match this brand.':'No approved products match. Choose another brand or include drafts.');
   root.querySelector('.ex-count').classList.toggle('ex-pending',!!pending);
   run.disabled=locked||!choice||!eligible.length;
   pick.disabled=locked;brand.disabled=locked;drafts.disabled=locked;auto.disabled=locked;
 }
 brand.onchange=drafts.onchange=()=>{displayLatest();update()};
 pick.onclick=async()=>{
   if(locked||!active())return;
   locked=true;update();
   await busy(pick,'Choosing…',async()=>{
     const result=await api('pickFolder');
     if(!active()||result.cancelled)return;
     choice=result;field('path').textContent=result.path;displayLatest();
   });
   locked=false;update();
   if(choice)pick.textContent='Change folder';
 };
 run.onclick=async()=>{
   if(locked||!active()||!choice||run.disabled)return;
   const openOnSuccess=auto.checked;
   locked=true;update();displayLatest();
   await busy(run,'Saving product folders…',async()=>{
     const r=await api('exportFolder',{token:choice.token,includeDrafts:drafts.checked,brand:filter()});
     latest=r;
     if(!active())notice('Saved '+count(r.products,'product')+' in '+r.path);
     if(openOnSuccess)await reveal(r);
     else displayLatest(true);
   });
   locked=false;update();
 };
 field('data').onclick=openFolder;
 field('refresh').onclick=e=>busy(e.currentTarget,'Refreshing…',async()=>{
   await api('export');
   field('note').textContent='Approved CSV, JSON and training files refreshed.';
 });
 update();displayLatest();
}
