export const $=s=>document.querySelector(s);
export const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
export const date=s=>s?new Date(s).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Never';
export const modal=$('#modal');
let timer, token,provider;
export function notice(msg){
 const el=$('#toast'); el.textContent=msg;el.hidden=false;clearTimeout(timer);timer=setTimeout(()=>el.hidden=true,5500)
}
export async function state(){
 const res=await fetch('/api/state'); if(!res.ok)throw new Error('Unable to load. Reopen the app.');
 const data=await res.json();token=data.token;provider=data.search;return data
}
export async function api(action,params={}){
 let res;
 try {res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Local-Token':token,...(params.page?.html?{'X-Source-Page':'1'}:{})},body:JSON.stringify({...params,action})})}
 catch {throw new Error('Connection lost. Check that the app is running.')}
 const obj=await res.json(); if(!res.ok)throw new Error(obj.error||'Action failed.');return obj
}
export function popup(title,body){
 modal.innerHTML='<div class="row between"><h2>'+esc(title)+'</h2><button class="close" aria-label="Close dialog">×</button></div>'+body+'<div id="modalError" role="alert"></div>';
 $('.close').onclick=()=>modal.close(); if(!modal.open)modal.showModal()
}
export async function busy(el,progress,fn){
 const prior=[...el.childNodes];el.disabled=true;el.textContent=progress;
 const error=modal.open?$('#modalError'):$('#error')||$('#errorHome'); if(error)error.textContent='';
 try{await fn()}catch(e){if(error?.isConnected)error.textContent=e.message;else notice(e.message)}
 finally{el.disabled=false;el.replaceChildren(...prior)}
}
export function openFolder(){
 api('folder').catch(e=>notice(e.message))
}
export function resultLink(url,title){
 try{if(new URL(url).protocol!=='https:')return ''}catch{return ''}
 return '<a target="_blank" rel="noreferrer noopener" href="'+esc(url)+'">'+esc(title||new URL(url).hostname)+' ↗</a>'
}
export function finder(watch,chosen,term=''){
 popup(watch?'Find a store listing':'Research a product',
 '<p>Search by name or paste a public HTTPS product link.</p><form id="searchBox" class="row"><input id="term" aria-label="Product name or URL" placeholder="'+(watch?'XREAL One Pro':'Renfert 10430000')+'" required><button class="primary">Search</button></form><div id="searchHelp" class="sub"></div><div id="results"></div>');
 const input=$('#term'),help=$('#searchHelp'),results=$('#results');
 input.value=term;
 function change(){
   const s=input.value.trim();
   $('#searchBox button').textContent=/^https:\/\//i.test(s)?'Use link':'Search';
   const q=encodeURIComponent(s+(watch?' price buy':' manufacturer product details'));
   help.innerHTML='Search provider · '+esc(provider)+(s&&!s.includes('://')?' &nbsp; '+resultLink('https://www.google.com/search?q='+q,'Open web search'):'');
 }
 input.oninput=change;change();input.focus();
 $('#searchBox').onsubmit=e=>{
   e.preventDefault();const query=input.value.trim();results.innerHTML='';
   if(/^https:\/\//i.test(query)){try{const link=new URL(query);if(link.username||link.password)throw Error();chosen(link.href,'')}catch{$('#modalError').textContent='Check your public HTTPS link.'}return}
   if(query.includes('://')){$('#modalError').textContent='Use a secure HTTPS product link.';return}
   busy($('#searchBox button'),'Searching…',async()=>{
     const list=await api('search',{query});
     if(!results.isConnected)return;
     results.innerHTML=list.map((item,i)=>'<div class="result"><div><strong>'+esc(item.title)+'</strong><br>'+resultLink(item.url)+'</div><button data-choice="'+i+'">Select</button></div>').join('');
     results.querySelectorAll('button').forEach(btn=>btn.onclick=()=>{const row=list[btn.dataset.choice];chosen(row.url,row.title)});
   })
 }
}
export function getForm(sel){return Object.fromEntries(new FormData($(sel)).entries())}
export async function uploadPDF(file){
 if(!file.size||file.size>60*1024*1024)throw new Error('Select a PDF up to 60 MB.');
 const res=await fetch('/api/pdf',{method:'POST',headers:{'Content-Type':'application/pdf','X-Local-Token':token},body:file});
 const item=await res.json();
 if(!res.ok)throw new Error(item.error||'Could not open the PDF.');
 return item
}
export async function upload(file){
 if(file.size>8000000)throw new Error('Choose a photo under 8 MB.');
 const res=await fetch('/api/photo',{method:'POST',headers:{'Content-Type':file.type,'X-Local-Token':token},body:file});
 const item=await res.json();
 if(!res.ok)throw new Error(item.error||'Could not add that photo.');
 return item
}
window.addEventListener('unhandledrejection',e=>{notice(e.reason?.message||'Something went wrong. Reopen the app.');console.error(e.reason)});
