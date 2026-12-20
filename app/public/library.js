import {$,api,esc,notice,popup,modal,getForm} from './common.js';
import {qualityChecks} from './quality.js';
export const icon= (key,size=17)=>{
 const path={
  box:'M3 7l9-5 9 5v10l-9 5-9-5V7zm0 0 9 5 9-5m-9 5v10M7.5 4.5l9 5V13',
  review:'M14 3H4v18h16v-9M8 8h3M8 12h3M8 16h7m-1-6 1-4 4-4 3 3-4 4z',
  image:'M3 4h18v16H3zM3 17l5-5 4 4 4-5 5 5M8 8h.2',
  warn:'M12 3 1.8 20h20.4zM12 9v4m0 3v.4',
  approved:'M22 12A10 10 0 1 1 12 2a10 10 0 0 1 10 10M7 12l3.4 3.4L17 9',
  plus:'M12 4v16M4 12h16',search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list:'M4 5h16M4 12h16M4 19h16', right:'m9 5 7 7-7 7', left:'m15 5-7 7 7 7',
  book:'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5q-4-2-10 1v14',
  folder:'M2 5h8l2 3h10v12H2zM2 11h20',export:'M12 2v13m-5-5 5 5 5-5M3 15v6h18v-6',
  check:'M4 13l5 5 11-12',refresh:'M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-17-2m16 8a9 9 0 0 1-17-2',
  pencil:'m15 5 4 4m-16 12 5-1L21 7l-4-4L4 16z',x:'m6 6 12 12M6 18 18 6'
 };
 return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path[key]}"/></svg>`;
};
const buckets=[['all','All products','box'],['draft','To review','review'],['photo','No photos','image'],['flag','Check text','warn'],['done','Approved','approved']];
const clean=s=>String(s??'').normalize('NFKC').trim().toLowerCase();
const hasPhoto=item=>!!item.photos?.length;
const collate=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
const warningCache=new WeakMap();
function warnings(item){
 if(!warningCache.has(item))warningCache.set(item,qualityChecks(item));
 return warningCache.get(item);
}
export function queue(records,{filter='all',brand='',query='',sort='new'}={}){
 const matches={all:()=>true,draft:r=>!r.approved,photo:r=>!hasPhoto(r),flag:r=>warnings(r).length>0,done:r=>!!r.approved};
 const words=clean(query).split(/\s+/).filter(Boolean);
 const items=records.filter(r=>{
   if(brand&&clean(r.brand)!==clean(brand))return false;
   if(!words.length)return true;
   const haystack=clean([r.title,r.mnName,r.brand,r.ref,r.barcode,r.category,r.packaging,r.dimensions,r.source,r.en,r.mn].join(' '));
   return words.every(word=>haystack.includes(word));
 });
 const counts=Object.fromEntries(Object.entries(matches).map(([key,fn])=>[key,items.filter(fn).length]));
 const visible=items.filter(matches[filter]||matches.all);
 if(sort==='az')visible.sort((a,b)=>collate.compare(a.title,b.title));
 if(sort==='brand')visible.sort((a,b)=>collate.compare(a.brand,b.brand)||collate.compare(a.title,b.title));
 if(sort==='old')visible.reverse();
 return {counts,visible};
}
let layout='grid';
try{if(localStorage.getItem('oy-layout')==='list')layout='list'}catch{}
const view={filter:'all',brand:'',query:'',sort:'new',layout,page:0};
const size=24;
export function openDraft(records,selected){
 const rows=queue(records,view).visible;
 const i=rows.findIndex(r=>r.id===selected?.id);
 return [...rows.slice(i+1),...rows.slice(0,Math.max(0,i))].find(r=>!r.approved&&r.id!==selected?.id);
}
export function mountLibrary(data,choose){
 const records=data.records;
 const brands=[...new Set(records.map(r=>r.brand).filter(Boolean))].sort(collate.compare);
 if(!brands.includes(view.brand))view.brand='';
 $('#shelf').innerHTML=`<div id="filters" aria-label="Product status"></div>
 <div class="shelfTools"><label class="query">${icon('search',18)}<input type="search" id="filter" aria-label="Search saved products" placeholder="Search products, REF or barcode" value="${esc(view.query)}"></label>
 <select id="manufacturer" aria-label="Filter by manufacturer"><option value="">All brands</option>${brands.map(b=>`<option value="${esc(b)}">${esc(b)}</option>`).join('')}</select>
 <select id="order" aria-label="Sort products"><option value="new">Latest first</option><option value="old">Oldest first</option><option value="az">Name A–Z</option><option value="brand">Brand A–Z</option></select>
 <div class="layoutSwitch">${['grid','list'].map(k=>`<button aria-label="${k} view" data-layout="${k}" title="${k==='grid'?'Photo grid':'Compact list'}">${icon(k)}</button>`).join('')}</div></div>
 <div class="row between shelfTitle"><h2 id="subtitle"></h2><div class="row"><button id="review" class="textAction">Review drafts ${icon('right',14)}</button><button id="reset" class="textAction">Clear filters</button></div></div>
 <div id="shelfRows"></div><div class="row between" id="pager"></div>`;
 $('#manufacturer').value=view.brand;$('#order').value=view.sort;
 const draw=(reset=true)=>{
   if(reset)view.page=0;
   const {counts,visible}=queue(records,view);
   const pages=Math.max(1,Math.ceil(visible.length/size));
   view.page=Math.min(view.page,pages-1);
   $('#filters').innerHTML=buckets.map(([key,label,badge])=>`<button data-bucket="${key}" aria-pressed="${view.filter===key}"><span class="metricIcon">${icon(badge,20)}</span><span>${label}<strong>${counts[key]}</strong></span></button>`).join('');
   $('#filters').querySelectorAll('button').forEach(btn=>btn.onclick=()=>{view.filter=btn.dataset.bucket;draw()});
   document.querySelectorAll('[data-layout]').forEach(btn=>btn.setAttribute('aria-pressed',String(view.layout===btn.dataset.layout)));
   $('#reset').hidden=!view.query&&!view.brand&&view.filter==='all';
   const upcoming=visible.find(r=>!r.approved);
   $('#review').hidden=!upcoming;$('#review').onclick=()=>choose(upcoming);
   $('#subtitle').textContent=buckets.find(b=>b[0]===view.filter)[1]+' ('+visible.length+')';
   const rows=$('#shelfRows');
   rows.className='shelfRows '+view.layout+'View';
   const page=visible.slice(view.page*size,(view.page+1)*size);
   rows.innerHTML=page.map((item,i)=>{
    const cover=item.photos?.[0]?.file;
    const count=warnings(item).length;
    return `<button class="productTile" data-product="${i}">
      <span class="cover">${cover?`<img loading="lazy" src="/photos/${esc(cover)}" alt="">`:`<span class="emptyPhoto">${icon('image',28)} No photo</span>`}
      ${item.photos?.length>1?`<span class="countPics">${icon('image',13)} ${item.photos.length}</span>`:''}</span>
      <span class="cardBody"><span class="tileBrand">${esc(item.brand||'Unbranded')}</span><strong>${esc(item.title)}</strong><span class="tileRef">${esc([item.ref?'REF '+item.ref:item.barcode||'',item.packaging,item.dimensions].filter(Boolean).join(' · ')||'No reference')}</span></span>
      <span class="tileState"><span class="pill ${item.approved?'ok':''}">${item.approved?'Approved':'Draft'}</span>${count?`<span class="attention" title="${esc(warnings(item).map(x=>x.message).join(' '))}">${icon('warn',14)} ${count} check${count===1?'':'s'}</span>`:''}</span>
     </button>`;
   }).join('');
   if(!page.length)rows.innerHTML=records.length?`<div class="blank">${icon('search',33)}<h3>No matching products</h3><p>Try another name or clear the filters.</p><button data-clear>Show all products</button></div>`:`<div class="blank"><span class="startBox">${icon('box',37)}</span><div><h2>Start your product library</h2><p>Search a brand above or import one product from its manufacturer’s page.</p></div><div class="row"><button id="startURL" class="primary">Import a product</button><button id="tryDemo">Preview a sample</button></div></div>`;
   rows.querySelectorAll('[data-product]').forEach(btn=>btn.onclick=()=>choose(page[Number(btn.dataset.product)]));
   if($('#startURL'))$('#startURL').onclick=()=>$('#research').click();
   if($('#tryDemo'))$('#tryDemo').onclick=()=>$('#sample').click();
   if($('[data-clear]'))$('[data-clear]').onclick=()=>$('#reset').click();
   $('#pager').hidden=pages===1;
   $('#pager').innerHTML=`<button id="prevPage" ${view.page===0?'disabled':''}>Previous</button><span>Page ${view.page+1} of ${pages}</span><button id="nextPage" ${view.page===pages-1?'disabled':''}>Next</button>`;
   for(const [id,delta] of [['prevPage',-1],['nextPage',1]])$('#'+id).onclick=()=>{view.page+=delta;draw(false);$('#shelf').scrollIntoView({block:'start'})};
 };
 $('#filter').oninput=e=>{view.query=e.target.value;draw()};
 $('#manufacturer').onchange=e=>{view.brand=e.target.value;draw()};
 $('#order').onchange=e=>{view.sort=e.target.value;draw()};
 $('#reset').onclick=()=>{view.query=view.brand='';view.filter='all';$('#filter').value='';$('#manufacturer').value='';draw()};
 document.querySelectorAll('[data-layout]').forEach(btn=>btn.onclick=()=>{view.layout=btn.dataset.layout;try{localStorage.setItem('oy-layout',view.layout)}catch{}draw(false)});
 draw(false);
}
export async function glossary(){
 popup('Dental glossary','<p>Loading your terms…</p>');
 const busyState=$('#modal p');
 let terms;
 try{terms=await api('terms')}catch(e){if(busyState.isConnected)busyState.textContent=e.message;return}
 if(!busyState.isConnected||!modal.open)return;
 function show(message=''){
   popup('Dental glossary',`<p>These English phrases guide new Mongolian drafts and brand imports. Approved descriptions stay unchanged.</p>
   <form id="termForm" class="stack">
     <div class="grid"><label>English<input name="en" maxlength="80" placeholder="glass mixing tray" required></label><label>Монгол<input name="mn" maxlength="120" placeholder="шилэн хавтан" required></label></div>
     <div class="row between"><span id="termMsg" role="status">${esc(message)}</span><div class="row"><button type="button" id="termReset" hidden>Cancel edit</button><button class="primary">Save term</button></div></div>
   </form><div id="termRows"></div>`);
   const f=$('#termForm'),box=$('#termRows');
   let previous='';
   box.innerHTML=terms.map((term,i)=>`<div class="termRow"><span>${esc(term.en)}</span><span lang="mn">${esc(term.mn)}</span><button data-edit="${i}" aria-label="Edit ${esc(term.en)}">${icon('pencil',15)}</button><button data-remove="${i}" aria-label="Remove ${esc(term.en)}">${icon('x',15)}</button></div>`).join('')||'<p>No custom terms yet.</p>';
   const change=async(action,body)=>{
     if(f.dataset.pending)return;f.dataset.pending='1';
     const error=$('#modalError');error.textContent='';
     try{terms=await api(action,body);if(f.isConnected&&modal.open)show(action==='saveTerm'?'Term saved.':'Term removed.')}
     catch(e){error.textContent=e.message}
     finally{delete f.dataset.pending}
   };
   f.onsubmit=e=>{e.preventDefault();change('saveTerm',{...getForm('#termForm'),previous})};
   $('#termReset').onclick=()=>{if(!f.dataset.pending)show()};
   box.querySelectorAll('[data-edit]').forEach(btn=>btn.onclick=()=>{
     if(f.dataset.pending)return;
     const t=terms[Number(btn.dataset.edit)];previous=t.en;
     f.elements.en.value=t.en;f.elements.mn.value=t.mn;
     $('#termReset').hidden=false;$('#termMsg').textContent='Editing term';f.elements.mn.focus();
   });
   box.querySelectorAll('[data-remove]').forEach(btn=>btn.onclick=()=>{
     const t=terms[Number(btn.dataset.remove)];
     if(confirm('Remove “'+t.en+'” from your glossary?'))change('removeTerm',{en:t.en});
   });
 }
 show();
}

