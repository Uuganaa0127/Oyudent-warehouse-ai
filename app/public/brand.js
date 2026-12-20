import {googleURL,insideBrowser,pickSource,safeURL} from './source.js';
import { $, api, esc, modal, notice, popup, resultLink } from './common.js';

// One import can outlive the editor it was started from. Keep its timer outside render().
let context, bar, batch, view, timer, request = 0, starting = false, refreshed = true;
let agentText='';
let search = {brand:'', catalogURL:'', pages:[], index:0}, includePhotos = true, translate = true;
// Per-brand, in-memory catalogue snapshots keep page selections and filters on reopen.
const catalogues=new Map(), photoFile=/^[a-f0-9]{64}\.(?:jpg|png|webp)$/;
function lookup(brand,catalogURL,capture){
 const key=JSON.stringify([brand.toLowerCase(),catalogURL]);
 search=(!capture&&catalogues.get(key))||{brand,catalogURL,pages:[],index:0};
 catalogues.set(key,search);
 setControls();
 if(search.pages.length)showPage(search.index);
 else findPage(0,catalogURL,capture);
}
const owns = node => node && node.isConnected && modal.open && modal.contains(node);
const icon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><path d="m16 16 5 5"/></svg>';
const heading = job => job.cancelled ? (job.running?'Stopping import':'Import stopped') :
  job.agent ? (job.running?'Searching the web':'Research complete') :
  job.running?'Importing drafts':'Import complete';
const summary = job => {
 const rows=job.rows || [];
 const count=s=>rows.filter(r=>r.status===s).length;
 const pictures=rows.filter(r=>r.status==='imported'&&photoFile.test(r.photo||'')).length;
 return [count('imported')+' imported',pictures+' with photos',count('skipped')+' skipped',count('error')+' failed'].join(' · ');
};
function openPanel(title, html){
 popup(title,'<div class="bc-panel">'+html+'</div>');
 modal.scrollTop=0;
 return modal.querySelector('.bc-panel');
}
function panelError(node,message){
 if(owns(node))modal.querySelector('#modalError').textContent=message;
}
function supplierLink(input){
 try{return safeURL(input.value.trim())}
 catch(err){input.focus();throw err}
}
const retryTerm=row=>row.term||row.query||row.url||row.title||'';
function rowRetry(row,index){
 const term=retryTerm(row);
 const supplier=/^https:\/\//i.test(term);
 const action=supplier?'Open supplier':'Search Google';
 return `<form class="bc-recovery" data-bc-retry="${index}" novalidate>
   <button type="button" class="primary" data-bc-find="${index}" disabled>${action}</button>
   ${context.useLink?`<span>or</span>
   <input type="url" data-bc-link="${index}" autocomplete="off" maxlength="2048" aria-label="Supplier product URL for result ${index+1}" placeholder="Paste supplier link" disabled>
   <button data-bc-use="${index}" type="submit" disabled>Use link</button>`:''}
   <small role="status" data-bc-feedback></small>
 </form>`;
}
async function recoverRow(form,action){
 if(!owns(form)||batch?.running||form.getAttribute('aria-busy')==='true')return;
 const row=batch?.rows[Number(form.dataset.bcRetry)];
 if(!row)return;
 const input=form.querySelector('[data-bc-link]'),feedback=form.querySelector('[data-bc-feedback]');
 const term=retryTerm(row);
 const buttons=form.querySelectorAll('button');
 form.setAttribute('aria-busy','true');
 buttons.forEach(btn=>btn.disabled=true);
 feedback.textContent='';
 try{
   if(action==='link'){
     await context.useLink(supplierLink(input));
   }else if(context.recover){
     feedback.textContent=insideBrowser()?'Select the supplier product page and choose Use this page.':'Paste the product link here when you return.';
     await context.recover(term);
     if(owns(form)){
       if(insideBrowser())feedback.textContent='';
       else input?.focus();
     }
   }else if(context.find){
     modal.close();
     await context.find(term);
   }
 }catch(err){
   if(owns(form))feedback.textContent=err.message;
   else notice(err.message);
 }finally{
   form.removeAttribute('aria-busy');
   buttons.forEach(btn=>btn.disabled=!!batch?.running);
 }
}
function setControls(){
 const locked=!!batch?.running||starting;
 bar.querySelector('button[type=submit]').disabled=locked;
 const agent=bar.querySelector('#runAgent');
 if(agent){
   agent.disabled=locked;
   bar.querySelector('#agentTerms').readOnly=locked;
   bar.querySelector('[data-bc-settings]').disabled=locked;
   bar.querySelector('[data-bc-agent-google]').disabled=locked;
 }
 bar.querySelectorAll('[data-bc-example]').forEach(el=>el.disabled=locked);
 bar.querySelector('.bc-status button').disabled=starting;
 bar.querySelector('[data-bc-last]').hidden=locked||!search.pages.length;
}
function setStatus(message=''){
 setControls();
 const status=bar.querySelector('.bc-status');
 status.hidden=!batch?.total;
 if(status.hidden)return;
 status.querySelector('strong').textContent=heading(batch)+' · '+batch.done+' / '+batch.total;
 status.querySelector('span').textContent=message||(batch.running?batch.current||'Getting ready…':summary(batch));
 status.querySelector('progress').max=batch.total;
 status.querySelector('progress').value=batch.done;
 status.querySelector('button').textContent=batch.running?'View progress':'Review results';
}
function showProgress(){
 view=openPanel(batch.agent?'Internet agent':'Brand import',`<div class="bc-progress"><div class="row between"><b></b><span></span></div>
 <progress aria-label="Import progress"></progress><p role="status"></p></div>
 <div class="bc-warning" data-bc-guidance hidden></div>
 <div class="bc-items bc-finished"></div><div class="bc-actions row between">
 <button type="button" data-bc-stop class="danger">Stop import</button>
 <button type="button" data-bc-return>Back to catalogue</button>
 <button type="button" data-bc-done>Close</button></div>`);
 view.querySelector('[data-bc-done]').onclick=()=>modal.close();
 view.querySelector('[data-bc-return]').onclick=()=>showPage(search.index);
 view.querySelector('[data-bc-stop]').onclick=stop;
 view.querySelector('.bc-finished').onsubmit=e=>{
   e.preventDefault();
   const form=e.target.closest('[data-bc-retry]');
   if(form)recoverRow(form,'link');
 };
 view.querySelector('.bc-finished').onclick=async e=>{
   const button=e.target.closest('button[data-bc-row],button[data-bc-find]');
   if(!button||batch.running)return;
   if(button.hasAttribute('data-bc-find')){
     recoverRow(button.closest('[data-bc-retry]'),'google');
     return;
   }
   const row=batch.rows[Number(button.dataset.bcRow)];
   if(!row?.id)return;
   const node=view;
   try{
     if(!refreshed)await ensureRefresh();
     if(!owns(node))return;
     modal.close();
     context.openProduct(row.id);
   }catch(err){panelError(node,err.message)}
 };
 updateProgress();
}
function updateProgress(message=''){
 if(!owns(view))return;
 const b=batch;
 view.querySelector('b').textContent=heading(b);
 view.querySelector('.bc-progress span').textContent=b.done+' / '+b.total;
 const meter=view.querySelector('progress');
 meter.max=Math.max(1,b.total);meter.value=b.done;
 view.querySelector('p').textContent=message||(b.running?b.current||'Getting ready…':summary(b));
 const stopButton=view.querySelector('[data-bc-stop]');
 stopButton.hidden=!b.running;
 stopButton.disabled=!!b.cancelled;
 view.querySelector('[data-bc-return]').hidden=b.agent||b.running||!search.pages.length;
 const list=view.querySelector('.bc-finished');
 list.hidden=!b.rows?.length;
 const guide=view.querySelector('[data-bc-guidance]');
 guide.hidden=!b.rows?.some(r=>r.status==='error'||r.ambiguous);
 if(!guide.hidden)guide.textContent=b.running?'After the run, open a supplier page or paste a link for any unresolved products.':
   insideBrowser()?'Choose a supplier result, then click Use this page. You can also paste a product link.':
   'Copy the product URL from your browser, paste it into the matching row and click Use link.';
 if(!list.hidden){
   // Append only new rows, preserving scroll position and already loaded thumbnails.
   for(let i=list.childElementCount;i<b.rows.length;i++){
     const r=b.rows[i];
     const picture=photoFile.test(r.photo||'')?`<img loading="lazy" alt="Stored product photo" src="/photos/${r.photo}">`:'';
     const tag=r.status==='imported'?'Imported':r.status==='skipped'?'Skipped':b.agent?'Needs review':'Failed';
     const source=resultLink(r.url,'Source');
     const retry=(context.find||context.recover)&&(r.status==='error'||r.ambiguous);
     const note=/html\.duckduckgo\.com.*HTTP 202/i.test(r.note||'')?'Automatic search did not return a result.':r.note;
     list.insertAdjacentHTML('beforeend',`<div class="bc-row">${picture}<div><b>${esc(r.title||r.term||r.query||r.url||'Product '+(i+1))}</b>
       <div class="bc-note"><strong>${tag}</strong>${picture?' · Photo available':''}${source?' · '+source:''}</div>
       ${note?'<small>'+esc(note)+'</small>':''}
       ${retry?rowRetry(r,i):''}</div>
       ${r.id?' <button type="button" data-bc-row="'+i+'" disabled>Open</button>':''}</div>`);
   }
   if(!b.running)list.querySelectorAll('button,input').forEach(btn=>btn.disabled=false);
 }
}
let refreshPromise;
async function ensureRefresh(){
 if(refreshed)return;
 if(!refreshPromise)refreshPromise=Promise.resolve().then(()=>context.refresh()).then(()=>{refreshed=true}).finally(()=>{refreshPromise=null});
 return refreshPromise;
}
async function display(job){
 batch=job;
 window.chrome?.webview?.postMessage(job.running?'batch-running':'batch-complete');
 clearTimeout(timer);
 setStatus();updateProgress();
 if(job.running){
   refreshed=false;
   timer=setTimeout(poll,1400);
 }else{
   try{await ensureRefresh()}
   catch{setStatus('Reopen a product to retry loading the library.');updateProgress('Saved results are ready. Open a product to reload the library.')}
 }
}
async function poll(){
 const version=++request;
 try{
   const next=await api('batchStatus');
   if(version===request)await display(next);
 }catch(err){
   if(version!==request)return;
   const msg='Status unavailable. Retrying… '+err.message;
   setStatus(msg);updateProgress(msg);
   timer=setTimeout(poll,5000);
 }
}
async function stop(){
 clearTimeout(timer);
 const version=++request, node=view;
 node.querySelector('[data-bc-stop]').disabled=true;
 try{
   const next=await api('cancelImport');
   if(version===request)await display(next);
 }catch(err){
   if(version!==request)return;
   panelError(node,err.message);
   timer=setTimeout(poll,1500);
 }
}
async function begin(page,node,button){
 if(starting||batch?.running)return;
 const items=page.items.filter(i=>page.selected.has(i.url));
 if(!items.length)return;
 starting=true;setControls();button.disabled=true;button.textContent='Starting…';
 panelError(node,'');
 try{
   const next=await api('beginImport',{brand:search.brand,items,photos:includePhotos,translate});
   ++request;
   refreshed=false;
   const showing=owns(node);
   batch=next;
   if(showing)showProgress();
   await display(next);
 }catch(err){
   if(owns(node)){
     panelError(node,err.message);
     button.disabled=false;button.textContent='Import '+items.length+' as drafts';
   }else notice(err.message);
 }finally{starting=false;setControls()}
}
function brandRecovery(node,brand){
 const section=node.querySelector('[data-bc-assist]');
 section.innerHTML=`<p>Use a manufacturer’s catalogue to find product links.</p>
  <form class="bc-recovery" novalidate>
   <button type="button" class="primary" data-try-google>Search Google</button>
   <span>or</span>
   <input type="url" data-bc-catalogue maxlength="2048" aria-label="Supplier catalogue URL" autocomplete="off" placeholder="Paste catalogue link">
   <button type="submit">Use link</button>
   <small data-bc-feedback role="status"></small>
  </form>`;
 const google=section.querySelector('[data-try-google]'),input=section.querySelector('input');
 const feedback=section.querySelector('[data-bc-feedback]');
 const ready=()=>owns(node)&&!batch?.running&&!starting;
 function use(url,capture){
   if(!ready())return;
   const catalogue=bar.querySelector('#bc-expand input');
   catalogue.value=url;
   bar.querySelector('.bc-searchline input').value=brand;
   if(catalogue.disabled)bar.querySelector('[data-bc-url]').click();
   modal.close();
   lookup(brand,url,capture);
 }
 google.onclick=async()=>{
   if(google.disabled||!ready())return;
   google.disabled=true;
   feedback.textContent=insideBrowser()?'Choose a catalogue, then select Use this page.':'Paste the catalogue link here when you return.';
   try{
     const result=await pickSource(googleURL(brand+' dental product catalogue'),'catalog');
     if(!ready())return;
     if(result)use(result.url,result);
     else if(insideBrowser())feedback.textContent='';
     else input.focus();
   }catch(e){feedback.textContent=e.message}
   finally{google.disabled=false}
 };
 section.querySelector('form').onsubmit=e=>{
   e.preventDefault();
   if(!ready())return;
   try{use(supplierLink(input))}catch(err){feedback.textContent=err.message}
 };
}
function showPage(index){
 const page=search.pages[index];
 if(!page||batch?.running||starting)return;
 search.index=index;
 const {items,selected,warning,source,nextURL}=page;
 const node=openPanel(search.brand+' products',`
 <div class="row between bc-meta"><span>Page ${index+1} &nbsp;·&nbsp; ${items.length} found &nbsp;·&nbsp; ${resultLink(source)||esc(source||'Web search')}</span>
 <button type="button" data-bc-reload>Refresh page</button></div>
 ${warning?'<p class="bc-warning">'+esc(warning)+'</p>':''}
 ${items.length?'':'<div data-bc-assist></div>'}
 <div class="bc-filter">${icon}<input type="search" data-bc-filter aria-label="Filter products on this page" placeholder="Filter this page by product or reference" value="${esc(page.filter)}"></div>
 <div class="row between bc-tools">
   <label class="check"><input type="checkbox" data-bc-all><span data-bc-visible></span></label>
   <button type="button" data-bc-only hidden>Only matches</button>
   <button type="button" data-bc-clear>Clear all</button>
   <span class="badge" data-bc-count aria-live="polite"></span>
 </div>
 <div class="bc-items">${items.map((item,i)=>`<div class="bc-row">
   <label class="check"><input type="checkbox" data-bc-item="${i}" ${selected.has(item.url)?'checked':''}>${esc(item.title||item.url)}</label>
   ${resultLink(item.url,'Source')}</div>`).join('')}</div>
 <p hidden data-bc-empty>No matching products on this page. Try a shorter name.</p>
 <div class="row between bc-pages" ${!index&&!nextURL?'hidden':''}>
   <button type="button" data-bc-prev ${index===0?'disabled':''}>← Previous page</button>
   <button type="button" data-bc-next ${!nextURL?'disabled':''}>Next page →</button>
 </div>
 <div class="bc-options row">
   <label class="check"><input type="checkbox" data-bc-photos ${includePhotos?'checked':''}>Save available photos</label>
   <label class="check"><input type="checkbox" data-bc-translate ${translate?'checked':''}>Translate to English and Mongolian</label>
 </div>
 <div class="bc-actions row between"><small>Up to 100 per page. Existing links are skipped.</small>
 <button type="button" class="primary" data-bc-start></button></div>`);
 if(!items.length){
   node.querySelectorAll('.bc-filter,.bc-tools,.bc-items,.bc-options,.bc-actions').forEach(el=>el.hidden=true);
   brandRecovery(node,search.brand);
 }
 const all=node.querySelector('[data-bc-all]'),button=node.querySelector('[data-bc-start]');
 const checks=node.querySelectorAll('[data-bc-item]');
 const filter=node.querySelector('[data-bc-filter]');
 const keywords=items.map(item=>(item.title+' '+item.url).normalize('NFKC').toLowerCase());
 const matching=new Set();
 function sync(){
   const shown=[...matching].filter(url=>selected.has(url)).length;
   const hidden=selected.size-shown;
   all.checked=shown===matching.size&&!!shown;
   all.indeterminate=!!shown&&shown<matching.size;
   all.disabled=!matching.size;
   node.querySelector('[data-bc-clear]').disabled=!selected.size;
   node.querySelector('[data-bc-count]').textContent=selected.size+' selected'+(hidden?' · '+hidden+' hidden':'');
   button.textContent=selected.size===1?'Import 1 draft':'Import '+selected.size+' drafts';
   button.disabled=!selected.size;
 }
 function applyFilter(){
   page.filter=filter.value;
   const words=filter.value.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean);
   matching.clear();
   checks.forEach((check,i)=>{
     const visible=words.every(word=>keywords[i].includes(word));
     check.closest('.bc-row').hidden=!visible;
     if(visible)matching.add(items[i].url);
   });
   node.querySelector('[data-bc-visible]').textContent=words.length?'All '+matching.size+' matches':'Select page';
   node.querySelector('[data-bc-only]').hidden=!words.length||!matching.size;
   node.querySelector('[data-bc-empty]').hidden=!!matching.size||!items.length;
   sync();
 }
 function chooseItems(mode){
   checks.forEach((check,i)=>{
     const url=items[i].url;
     if(mode==='visible'&&!matching.has(url))return;
     check.checked=mode==='visible'?all.checked:mode==='only'&&matching.has(url);
     if(check.checked)selected.add(url);else selected.delete(url);
   });
   sync();
 }
 filter.oninput=applyFilter;
 all.onchange=()=>chooseItems('visible');
 node.querySelector('[data-bc-clear]').onclick=()=>chooseItems('clear');
 node.querySelector('[data-bc-only]').onclick=()=>chooseItems('only');
 node.querySelector('[data-bc-reload]').onclick=()=>findPage(index,page.catalogURL);
 checks.forEach((check,i)=>check.onchange=()=>{
   if(check.checked)selected.add(items[i].url);else selected.delete(items[i].url);
   sync();
 });
 node.querySelector('[data-bc-photos]').onchange=e=>includePhotos=e.target.checked;
 node.querySelector('[data-bc-translate]').onchange=e=>translate=e.target.checked;
 node.querySelector('[data-bc-prev]').onclick=()=>showPage(index-1);
 node.querySelector('[data-bc-next]').onclick=()=>search.pages[index+1]?showPage(index+1):findPage(index+1,nextURL);
 button.onclick=()=>begin(page,node,button);
 applyFilter();setControls();
}
async function findPage(index,catalogURL,capture){
 const query=search;
 const previous=query.pages[index];
 const node=openPanel('Finding '+query.brand+' products',`<progress aria-label="Searching catalogue"></progress>
 <p role="status">${catalogURL?'Reading the catalogue':'Looking for product links'} · Page ${index+1}</p>
 <p class="bc-hint">Choose which products to import next. Photos and descriptions are retrieved during import.</p>`);
 const started=Date.now();
 const ticker=setInterval(()=>{
   if(!owns(node)||search!==query){clearInterval(ticker);return}
   const seconds=Math.floor((Date.now()-started)/1000);
   node.querySelector('[role=status]').textContent=`Waiting for catalogue results · Page ${index+1} · ${seconds}s`;
 },2000);
 try{
   const data=capture?await api('readCatalogue',{brand:query.brand,catalogURL,page:capture}):await api('discover',{brand:query.brand,catalogURL,page:index+1});
   if(!owns(node)||search!==query)return;
   const seen=new Set(query.pages.filter((_,i)=>i!==index).flatMap(page=>page.items.map(i=>i.url)));
   const items=[];
   for(const i of data.items){
     if(!seen.has(i.url)&&items.length<100){items.push({url:i.url,title:i.title});seen.add(i.url)}
   }
   const nextURL=query.pages[index+1]?.catalogURL||(data.nextURL!==catalogURL&&!query.pages.some(p=>p.catalogURL===data.nextURL)?data.nextURL:'');
   const selected=new Set(items.filter(i=>!previous||previous.selected.has(i.url)).map(i=>i.url));
   query.pages[index]={...data,items,selected,catalogURL,nextURL,filter:previous?.filter||''};
   showPage(index);
 }catch(err){
   if(!owns(node))return;
   node.innerHTML='<p class="bc-warning">'+esc(err.message)+'</p><div data-bc-assist></div><button type="button" data-bc-back>Go back</button>';
   brandRecovery(node,query.brand);
   node.querySelector('[data-bc-back]').onclick=()=>previous?showPage(index):index?showPage(index-1):modal.close();
 }finally{clearInterval(ticker)}
}
const agentPanel=`<section class="bc-agent" aria-labelledby="agent-heading">
 <div class="bc-prompt">
   <h2 id="agent-heading"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.5" ry="10"/><path d="M2 12h20M4 6.5h16M4 17.5h16"/></svg>Internet agent</h2>
   <p>Find photos and pack sizes online. With a local translator, get English and Mongolian drafts for approval.</p>
 </div>
 <div class="bc-inputs">
   <div class="bc-agent-line">
     <textarea id="agentTerms" rows="2" spellcheck="false" placeholder="Enter product names, REF numbers or supplier HTTPS links" aria-label="Products to research online" aria-describedby="agentGuide" aria-keyshortcuts="Control+Enter"></textarea>
     <button id="runAgent" type="button" class="primary">Run agent</button>
   </div>
   <div class="bc-agent-meta"><span id="agentGuide">One public product per line.</span><button type="button" data-bc-agent-google>Search Google</button><button type="button" data-bc-settings>Search settings</button><span data-bc-total></span></div>
   <div role="alert" data-agent-error></div>
 </div>
</section>`;
async function searchSettings(){
 if(batch?.running||starting)return;
 const node=openPanel('Search settings',`<div class="bc-config">
   <div data-bc-provider role="status">Checking automatic search…</div>
   <p>Direct supplier links skip search. Google opens when you choose it. Both work without a search API key.</p>
   <form autocomplete="off">
     <label>Brave Search API key (optional)<input data-bc-key type="password" maxlength="512" autocomplete="new-password" spellcheck="false" placeholder="Enter key for this session"></label>
     <small>Using a key sends product search terms to Brave. Warehouse keeps the key in memory for this session. Clear the key or restart Warehouse to restore the default provider.</small>
     <div class="row"><button data-bc-configure type="submit" class="primary" disabled>Use Brave</button>
       <button data-bc-reset type="button" disabled>Clear session key</button>
       <button data-bc-dismiss type="button">Done</button></div>
   </form>
 </div>`);
 const input=node.querySelector('[data-bc-key]'),save=node.querySelector('[data-bc-configure]');
 const reset=node.querySelector('[data-bc-reset]'),provider=node.querySelector('[data-bc-provider]');
 let ready=false,pending=false,session=false;
 function controls(){
   save.disabled=pending||!ready||!input.value.trim();
   reset.disabled=pending||!ready||!session;
   input.disabled=pending;
 }
 async function sync(action){
   if(pending||!owns(node))return;
   const key=action==='save'?input.value.trim():'';
   if(action==='save'&&!key)return;
   input.value='';pending=true;controls();panelError(node,'');
   try{
     const state=await (action==='load'?api('searchProvider'):api('configureSearch',{key}));
     if(!owns(node))return;
     session=state.sessionKey;
     ready=true;
     provider.textContent='Automatic search · '+state.provider+(state.paused?' (temporarily paused)':'')+(session?' · Session key active':'');
   }catch{
     if(!owns(node))return;
     if(action==='load')provider.textContent='Search settings unavailable.';
     panelError(node,action==='load'?'Reopen Warehouse and try again.':'Could not change the provider. Check the key and try again.');
   }finally{pending=false;controls()}
 }
 node.querySelector('form').onsubmit=e=>{e.preventDefault();if(!save.disabled)sync('save')};
 input.oninput=controls;
 reset.onclick=()=>sync('reset');
 node.querySelector('[data-bc-dismiss]').onclick=()=>modal.close();
 modal.addEventListener('close',()=>{input.value=''},{once:true});
 await sync('load');
}
function mountAgent(){
 bar.querySelector('[data-bc-settings]').onclick=searchSettings;
 const field=bar.querySelector('#agentTerms'),button=bar.querySelector('#runAgent');
 const total=bar.querySelector('[data-bc-total]'),error=bar.querySelector('[data-agent-error]');
 const lines=()=>field.value.split(/\r?\n/).map(term=>term.trim()).filter(Boolean);
 function update(){
   agentText=field.value;
   const n=lines().length;
   total.textContent=n+' / 25';
   const over=n>25;
   field.setAttribute('aria-invalid',String(over));
   error.textContent=over?'Use up to 25 products per run.':'';
 }
 const google=bar.querySelector('[data-bc-agent-google]');
 google.title='Search the product on the line with the cursor';
 google.onclick=async()=>{
   if(starting||batch?.running)return;
   const line=field.value.slice(0,field.selectionStart).split('\n').length-1;
   const term=field.value.split('\n')[line].trim()||(lines().length===1?lines()[0]:'');
   if(!term||term.length<2){error.textContent='Place the cursor on a product name or reference to search it.';field.focus();return}
   if(/:\/\//.test(term)||term.length>200){error.textContent='Enter a product name or REF up to 200 characters. Use Run agent for supplier links.';return}
   error.textContent='';
   try{await context.recover(term)}catch(err){error.textContent=err.message}
 };
 field.value=agentText;
 field.oninput=update;
 field.onkeydown=e=>{
   if(e.ctrlKey&&e.key==='Enter'&&!e.isComposing){e.preventDefault();button.click()}
 };
 update();
 button.onclick=async()=>{
   if(starting||batch?.running)return;
   update();
   const terms=lines();
   if(!terms.length||terms.length>25){
     if(!terms.length)error.textContent='Enter a product name, reference or supplier link.';
     field.focus();return;
   }
   starting=true;setControls();button.textContent='Starting…';
   try{
     const job=await api('runAgent',{terms});
     ++request;
     refreshed=false;
     batch=job;
     if(button.isConnected&&!modal.open)showProgress();
     await display(job);
   }catch(err){
     if(error.isConnected)error.textContent=err.message;
     else notice(err.message);
   }finally{
     starting=false;button.textContent='Run agent';setControls();
   }
 };
}
export function mountBrand({openProduct,refresh,initial,find,enabled,recover,useLink}){
 context={openProduct,refresh,find,recover,useLink};
 bar=$('#brandBar');
 if(!bar)return;
 bar.innerHTML=`${enabled?agentPanel:''}<form class="bc-search">
 <div class="bc-prompt"><h2>Find by brand</h2><p>Import photos and descriptions for review.</p></div>
 <div class="bc-inputs">
   <div class="bc-searchline">
     <label>${icon}<input type="search" aria-label="Find by brand" minlength="2" maxlength="100" placeholder="Search manufacturer or brand" value="${esc(search.brand)}" required></label>
     <button class="primary" type="submit">Find products</button>
   </div>
   <div class="bc-links"><span>Quick search</span>${['Renfert','Medesy','VITA'].map(s=>'<button type="button" data-bc-example="'+s+'">'+s+'</button>').join('')}
   <button type="button" data-bc-google>Search Google</button>
   <button type="button" data-bc-url aria-controls="bc-expand" aria-expanded="${!!search.catalogURL}">Catalogue URL</button>
   <button type="button" data-bc-last>Last search</button></div>
   <div id="bc-expand" ${search.catalogURL?'':'hidden'}><input type="url" aria-label="Optional manufacturer catalogue URL" placeholder="https://manufacturer.com/products" maxlength="2048" value="${esc(search.catalogURL)}" ${search.catalogURL?'':'disabled'}></div>
 </div>
 </form><div class="bc-status" hidden><div><strong></strong><span></span></div>
 <progress aria-label="Brand import progress"></progress><button type="button"></button></div>`;
 if(enabled)mountAgent();
 const input=bar.querySelector('.bc-searchline input'), catalogue=bar.querySelector('[type=url]');
 const toggle=bar.querySelector('[data-bc-url]'), expand=bar.querySelector('#bc-expand');
 function expandURL(open){
   toggle.setAttribute('aria-expanded',String(open));expand.hidden=!open;catalogue.disabled=!open;
   if(open)catalogue.focus();
 }
 toggle.onclick=()=>expandURL(expand.hidden);
 const google=bar.querySelector('[data-bc-google]');
 google.onclick=async()=>{
   if(batch?.running||starting||google.disabled)return;
   const brand=input.value.trim();
   if(brand.length<2){input.focus();notice('Enter a brand before searching.');return}
   google.disabled=true;
   try{
     const result=await pickSource(googleURL(brand+' dental product catalogue'),'catalog');
     if(!google.isConnected||starting||batch?.running)return;
     if(!insideBrowser()){expandURL(true);notice('Paste a supplier catalogue URL and choose Find products.');return}
     if(result){catalogue.value=result.url;expandURL(true);lookup(brand,result.url,result)}
   }catch(e){notice(e.message)}
   finally{google.disabled=false}
 };
 bar.querySelectorAll('[data-bc-example]').forEach(btn=>btn.onclick=()=>{
   if(batch?.running||starting)return;
   input.value=btn.dataset.bcExample;expandURL(false);lookup(input.value,'');
 });
 bar.querySelector('[data-bc-last]').onclick=()=>showPage(search.index);
 bar.querySelector('.bc-search').onsubmit=e=>{
   e.preventDefault();
   if(batch?.running||starting)return;
   const brand=input.value.trim();
   if(!brand){input.value='';input.reportValidity();return}
   lookup(brand,catalogue.disabled?'':catalogue.value.trim());
 };
 bar.querySelector('.bc-status button').onclick=showProgress;
 if(!batch&&initial?.total)display(initial);
 else setStatus();
}

