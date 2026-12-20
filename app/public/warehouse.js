import { $, api, busy, date, esc, finder, getForm, modal, notice, openFolder, popup, resultLink, state } from './common.js';
import {mountBrand} from './brand.js';
import {upload} from './common.js';
import {icon,glossary,mountLibrary,openDraft} from './library.js';
import {drawGallery} from './gallery.js';
import {qualityChecks} from './quality.js';
let data=await state(), selected=null, dirty=false,online=false,photos=[],savedScroll=0;
const desktop=window.chrome?.webview;
const {googleURL,insideBrowser,pickSource,spellingIssue}=await import('./source.js');
const {mountPaste}=await import('./paste.js');
const {cropPhoto}=await import('./crop.js');
const readProduct=(url,page)=>data.desktopVersion==='2.8.2'?api('readProduct',{url,page}):api('inspect',{url});
const supported=()=>data.desktopVersion==='2.8.2';
// An older local service may not serve the v2.8.2 modules. Keep the original editor usable.
const [{mountPack,detectPack},{findProducts},{openPDF},{showExport},{showLearning}]=supported()?
 await Promise.all([import('./pack.js'),import('./search.js'),import('./pdf.js'),import('./exporter.js'),import('./learning.js')]):[{},{},{},{},{}];
function setDirty(value){
 dirty=value;
 if(desktop)desktop.postMessage(value?'dirty':'clean');
}
async function refreshLibrary(){
 const wasSample=selected===data.sample;
 data=await state();
 if(wasSample)selected=data.sample;
 if(!selected)mountLibrary(data,choose);
 else updateNext();
}
function discard(){return !dirty||confirm('Discard unsaved changes to this product?')}
function choose(r){
 if(!discard())return;
 if(!selected)savedScroll=scrollY;
 selected=r;setDirty(false);render();
 if(r)window.scrollTo(0,0);else window.scrollTo(0,savedScroll);
}
function edit(){
 setDirty(selected!==data.sample);
 $('#confirm').checked=false;$('#approve').disabled=true;
 $('#handoff').hidden=true;$('#status').textContent=selected===data.sample?'Preview only':'Unsaved changes';
}
function entry(label,key,value,placeholder=''){
 return `<label>${label}<input name="${key}" maxlength="160" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`
}
function updateNext(){
 const btn=$('#nextDraft'); if(!btn)return;
 const next=openDraft(data.records,selected);
 btn.hidden=!next;btn.title=next?'Review '+next.title:'';
 btn.onclick=()=>{if(next)choose(next)};
}
// Only use evidence from the inspected page. A search phrase can contain a different size or model.
function pageFacts(product){
 const description=String(product.description||'').trim();
 const extra=typeof product.packFacts==='string'?product.packFacts.trim():'';
 const compact=v=>v.replace(/\s+/g,' ').trim().toLowerCase();
 const source=extra&&!compact(description).includes(compact(extra))?
   [description,extra].filter(Boolean).join('\n').slice(0,5000):description.slice(0,5000);
 return {source,...detectPack([product.title,description,extra].filter(Boolean).join('\n'))};
}
function lookupPack(form,refresh){
 if(!form.isConnected)return;
 const prior=getForm('#editor');
 const initial={query:prior.title,brand:prior.brand,ref:prior.ref};
 const unchanged=()=>form.isConnected&&JSON.stringify(getForm('#editor'))===JSON.stringify(prior);
 findProducts(async (url,_title,page)=>{
   if(!unchanged()){modal.close();notice('This product changed. Search again.');return}
   popup('Check packaging and size','<div class="packLookup"><p role="status">Reading the selected page…</p></div>');
   const box=modal.querySelector('.packLookup');
   const active=()=>box.isConnected&&modal.open&&unchanged();
   try{
     const result=await readProduct(url,page);
     if(!active())return;
     const found=pageFacts(result);
     const choices=[['packaging','Packaging'],['dimensions','Dimensions']].filter(([key])=>found[key]);
     box.innerHTML=`<div class="stack"><div><b>${esc(result.title||'Product page')}</b><br>${resultLink(result.url)}</div>
       <p>${esc(found.source.slice(0,550))}${found.source.length>550?'…':''}</p>
       ${choices.length?`<p>Choose which values to replace. The product name, source facts, photos and translations will stay unchanged.</p>
       ${choices.map(([key,label])=>`<div><label class="check"><input type="checkbox" data-pack="${key}">${label} · ${esc(found[key])}</label><small>Current value · ${esc(prior[key]||'Empty')}</small></div>`).join('')}
       ${prior.packURL&&prior.packURL!==result.url?'<p>The new link will replace the packaging evidence URL. Check any values you keep.</p>':''}
       <label class="check"><input id="sameProduct" type="checkbox">I verified the exact product and variant${prior.title?' for '+esc(prior.title):''}${prior.ref?' (REF '+esc(prior.ref)+')':''}.</label>`:'<p>No packaging or dimensions found. Try another listing or enter them manually.</p>'}
       <div class="row"><button type="button" data-again>Search again</button>
       ${choices.length?'<button type="button" class="primary" data-apply disabled>Apply selection</button>':''}</div></div>`;
     box.querySelector('[data-again]').onclick=()=>lookupPack(form,refresh);
     if(!choices.length)return;
     const apply=box.querySelector('[data-apply]');
     const picked=()=>Array.from(box.querySelectorAll('[data-pack]:checked'));
     box.onchange=()=>{apply.disabled=!box.querySelector('#sameProduct').checked||!picked().length};
     apply.onclick=()=>{
       if(!active()||apply.disabled)return;
       for(const field of picked())form.elements.namedItem(field.dataset.pack).value=found[field.dataset.pack];
       form.elements.namedItem('packURL').value=result.url;
       modal.close();refresh();notice('Selected values applied. Review and save this product.');
     };
   }catch(e){
     if(!active())return;
     box.innerHTML=`<p role="alert">${esc(e.message)}</p><button type="button">Search again</button>`;
     box.querySelector('button').onclick=()=>lookupPack(form,refresh);
   }
 },initial);
}
function render(){
 const r=selected, example=r===data.sample;
 let generated=null;
 photos=[...(r?.photos||[])];
 const legacy=supported()?'':'<div class="older">An older warehouse server is running. Close the earlier warehouse window and server, then reopen Warehouse 2.8.2 to use product search, packaging, PDF import, learning and folder exports.</div>';
 $('#root').innerHTML=`<header><div class="wrap row between">
 <div class="row tools"><b class="wordmark">${desktop?'Warehouse':'Oyudent Warehouse'}</b><span class="tag">2.8.2</span>
 <button id="model">Checking translator…</button></div>
 <div class="row tools"><button id="terms" ${supported()?'':'disabled'}>${icon('book')} Glossary</button>
 <button id="memory">Learning</button><button id="folder" title="${esc(data.folder)}">${icon('folder')} Files</button><button id="export">${icon('export')} Export</button></div>
 </div></header>
 <main class="wrap">${legacy}
 <section id="overview" ${r?'hidden':''}>
 <div class="row between top"><div><h1>Product library</h1></div>
 <div class="row"><button id="new">${icon('plus')} New product</button>
 ${supported()?'<button id="newPDF">From PDF</button><button id="chinese">中文 Search</button>':''}
 <button id="research" class="primary">${icon('search')} Find product</button></div></div>
 <div id="brandBar"></div><section id="shelf"></section>
 <div class="row between under"><button id="sample" class="textAction">Preview a Renfert sample</button><span>Exports include approved products by default.</span></div>
 <div id="errorHome" role="alert">${esc(data.exportWarning)}</div></section>
 <div id="detail"></div></main>`;
 $('#folder').onclick=openFolder;$('#model').onclick=modelHelp;
 $('#terms').onclick=glossary;
 $('#memory').onclick=supported()?()=>showLearning({modelHelp,refresh:async()=>{await refreshLibrary();await refreshModel()}}):showMemory;
 $('#export').onclick=supported()?()=>showExport(data):e=>busy(e.currentTarget,'Exporting…',async()=>{
   await api('export');
   const total=data.records.filter(r=>r.approved).length;
   popup('Warehouse exports',`<p>Refreshed the CSV and JSON files for ${total} approved product${total===1?'':'s'}. No live stock changed.</p><p>Training examples and photos stay in the same data folder.</p><button id="showExports" class="primary">Open data folder</button>`);
   $('#showExports').onclick=openFolder;
 });
 $('#sample').onclick=()=>choose(data.sample);$('#new').onclick=()=>choose({});
 $('#research').onclick=()=>supported()?findProducts(research):finder(false,research);
 if(supported()){
   $('#chinese').onclick=()=>findProducts(research,{language:'zh'});
   $('#newPDF').onclick=()=>{choose({});$('#fromPDF')?.click()};
 }
 mountBrand({enabled:supported(),
   recover:async term=>{
     const page=await pickSource(/^https:\/\//i.test(term)?term:googleURL(term));
     if(page)return research(page.url,page.title||'',page);
     if(!insideBrowser())notice('Paste the supplier link into Warehouse to import the product.');
   },useLink:url=>research(url,''),find:term=>findProducts(research,{query:term}),openProduct:id=>{const item=data.records.find(i=>i.id===id);if(item)choose(item)},refresh:refreshLibrary,initial:data.batch});
 refreshModel();
 if(!r){mountLibrary(data,choose);return}
 $('#detail').innerHTML=`<div class="row between editTop"><button class="textAction" id="goBack">${icon('left')} Product library</button>
 <div class="row"><span id="status" class="badge">${example?'Sample only':r.approved?'Approved · '+date(r.approved):r.id?'Draft · '+date(r.updated):'New product'}</span>
 <button id="nextDraft" hidden>Next draft ${icon('right')}</button></div></div>
 ${example?'<div class="older">Preview only. Try editing or translating this example. It stays out of your product library and exports.</div>':''}
 <form id="editor">
 <div class="workGrid">
 <aside class="card photoBlock">
 <div class="row between"><h3>Product photos</h3><span id="photoCount"></span></div><div id="gallery"></div>
 <div class="photoButtons"><input hidden id="localPhoto" type="file" accept="image/jpeg,image/png,image/webp" multiple>
 <button id="addPhoto" type="button">Add from PC</button><button id="photoLoad" type="button">Get photos</button>
 ${supported()?'<button id="fromPDF" type="button">From PDF</button>':''}</div>
 ${supported()?'<button type="button" class="ps-google" id="googlePhotos">Google Images</button><div id="pastePhoto"></div><p class="ps-photo-msg" role="status" id="photoMessage"></p>':''}
 <details><summary>Use an image link</summary><input id="imageURL" type="url" placeholder="https://…" aria-label="Direct image link"><p>Paste the link and click Get photos.</p></details>
 <div class="reviewBox"><h3>Review checks</h3><div id="checkPanel"></div></div>
 </aside>
 <article class="card editor"><div class="sectionHead row between"><h2>${example?'Review sample':r.id?'Product details':'New product'}</h2><span id="sourceLink">${resultLink(r.url)}</span></div>
 <div class="inputRow"><input aria-label="Source URL" name="url" maxlength="2048" type="url" value="${esc(r.url)}" placeholder="Paste the supplier’s HTTPS product link"><button id="read" type="button">Read page</button></div>
 ${supported()?'<div class="ps-web-tools"><button type="button" id="fillOnline">Fill from web</button><button type="button" id="livePage">Open in browser</button><button type="button" id="takePhoto">'+(insideBrowser()?'Capture photo':'Open photo source')+'</button><small>'+(insideBrowser()?'Use a loaded page for facts or crop a visible picture.':'Paste a supplier link or copy a picture and press Ctrl+V.')+'</small></div>':''}
 ${r.importNote?'<p class="importNote">'+esc(r.importNote)+'</p>':''}
 <div class="grid three">${entry('Product name','title',r.title,'Name or model') }${entry('Manufacturer','brand',r.brand)}${entry('Reference (REF)','ref',r.ref)}</div>
 <details ${r.category||r.barcode?'open':''}><summary>Barcode and category</summary><div class="grid">${entry('Barcode','barcode',r.barcode)}${entry('Category','category',r.category)}</div></details>
 <label>Source facts<textarea name="source" rows="3" maxlength="5000" placeholder="Paste the original description, dimensions and technical details.">${esc(r.source)}</textarea></label>
 ${supported()?`<div id="packFields"></div>
 <label>Packaging evidence URL <span id="packLink">${resultLink(r.packURL)}</span>
 <input name="packURL" type="url" maxlength="2048" value="${esc(r.packURL)}" placeholder="Optional product page for the pack size or dimensions"></label>`:''}
 <div class="row between translationHead"><h2>Translation review</h2><div class="row"><button id="fresh" type="button" title="Use the glossary and model without previous product examples">Regenerate</button><button id="translate" type="button" class="tint">Translate both</button></div></div>
 ${entry('Монгол нэр','mnName',r.mnName,'Барааны монгол нэр')}
 <div class="grid bilingual"><label>English description<textarea lang="en" rows="6" name="en" maxlength="5000" placeholder="Edit the English draft.">${esc(r.en)}</textarea></label><label>Монгол тайлбар<textarea lang="mn" rows="6" name="mn" maxlength="5000" placeholder="Монгол тайлбараа энд засна уу.">${esc(r.mn)}</textarea></label></div>
 <div class="row"><strong>Алдаа шалгах · Spellcheck.mn</strong>
 <button type="button" data-spell="mnName">Монгол нэр</button>
 <button type="button" data-spell="mn">Монгол тайлбар</button></div>
 <p id="factsCheck" class="importNote" hidden></p>
 <div id="handoff" ${r.approved?'':'hidden'}><h3>Ready for warehouse entry</h3>
 <p>Copy the details into your warehouse form and check the match before saving.</p>
 <div class="row"><button type="button" data-copy="request">Copy request</button><button type="button" data-copy="mnName">Copy Монгол нэр</button><button type="button" data-copy="both">Copy both languages</button></div></div>
 </article></div>
 <footer class="card" ${example?'data-preview':''}>
 <div id="error" role="alert">${esc(data.exportWarning)}</div>
 <div class="row between" ${example?'hidden':''}><label class="check"><input id="confirm" type="checkbox"> I checked the photos, facts, measurements and both languages against the source.</label>
 <div class="row"><button id="save" type="button" title="Ctrl+S">Save draft</button><button type="button" id="approve" class="primary" disabled>Approve &amp; export</button></div></div>
 </footer></form>`;
 $('#goBack').onclick=()=>choose(null);
 const editor=$('#editor');
 let scan=null;
 const addFile=async file=>{
   if(!editor.isConnected)throw Error('Open the product again.');
   if(photos.length>=10)throw Error('Remove a photo first. The limit is ten.');
   const p=await upload(file);
   if(!editor.isConnected||photos.length>=10)throw Error('Selection changed. Try adding the photo again.');
   if(photos.some(item=>item.file===p.file))throw Error('This photo is already attached.');
   photos.push(p);edit();renderPhotos();if($('#photoMessage'))$('#photoMessage').textContent='';
   notice('Photo attached. Save or approve to keep it.');
 };
 let refreshPack=()=>{};
 const changed=()=>{
   if(!editor.isConnected)return;
   if(supported())$('#packLink').innerHTML=resultLink(editor.elements.namedItem('packURL').value);
   refreshPack();edit();checkNumbers();
 };
 if(supported()){
   mountPaste({host:$('#pastePhoto'),form:editor,add:addFile});
   const searchFor=(images=false)=>{
      const x=getForm('#editor');
      return googleURL([x.brand,x.title,x.ref].filter(Boolean).join(' '),images);
   };
   function capture(images){
     return async()=>{
       const url=images?searchFor(true):editor.elements.url.value.trim()||searchFor(true);
       const result=await pickSource(url,'photo');
       if(!editor.isConnected)return;
       if(result)await cropPhoto({screenshot:result.screenshot,add:addFile});
       else if(!insideBrowser())$('#photoMessage').textContent='Copy a product image from your browser, then press Ctrl+V here.';
     }
   }
   $('#fillOnline').onclick=e=>busy(e.currentTarget,'Checking supplier…',async()=>{
     const before=getForm('#editor');
     if(!before.url)throw Error('Enter a supplier link or use the Internet agent on the product library screen.');
     const original=JSON.stringify(before);
     const valid=()=>editor.isConnected&&original===JSON.stringify(getForm('#editor'));
     const page=await readProduct(before.url);
     if(!valid())return;
     const warnings=[];
     let found=[];
     try{found=(await api('getPhotos',{url:page.url,scan:page.scan})).photos}
     catch(e){warnings.push(e.message)}
     if(!valid())return;
     const result=await api('onlineDetails',{url:page.url,scan:page.scan});
     if(!valid())return;
     const item=result.data;
     const same=(a,b)=>!a||!b||a.toLowerCase().replace(/[ ._-]/g,'')===b.toLowerCase().replace(/[ ._-]/g,'');
     for(const k of ['brand','ref','barcode']){
       if(!same(before[k],item[k]))throw Error('The supplier '+k+' differs. Compare the item with the page before entering details.');
     }
     if(before.title&&item.title&&!same(before.title,item.title)&&(!before.ref||!item.ref)&&!confirm('The supplier page lists “'+item.title+'”. Is this the same product and variant as “'+before.title+'”?'))return;
     const fill={};
     for(const k of ['title','source','ref','brand','barcode','packaging','dimensions']){
       if(!before[k]&&item[k])fill[k]=item[k].slice(0,k==='source'?5000:['dimensions','packaging'].includes(k)?400:160);
     }
     if((fill.packaging||fill.dimensions)&&!before.packURL&&!before.packaging&&!before.dimensions)fill.packURL=item.packURL||page.url;
     const merged={...before,...fill};
     let translated=false;
     if(merged.title&&merged.source&&(!before.en||!before.mn||!before.mnName)){
       try{
         const tr=await api('translate',merged);
         for(const k of ['en','mn','mnName'])if(!before[k])fill[k]=tr[k];
         translated=true;
       }catch(err){warnings.push('Translation unavailable. '+err.message)}
     }
     if(!valid())return;
     for(const [k,v] of Object.entries(fill))editor.elements.namedItem(k).value=v;
     const initial=photos.length;
     for(const p of found)if(photos.length<10&&!photos.some(row=>row.file===p.file))photos.push(p);
     scan=page.scan;
     if(Object.keys(fill).length||photos.length!==initial){changed();renderPhotos()}
     $('#photoMessage').textContent=[...result.notes,...warnings].join(' ');
     notice('Added '+Object.keys(fill).length+' fields and '+(photos.length-initial)+' photos. '+(translated?'Check translations before saving.':'Existing values kept. Review before saving.'));
   });
   $('#googlePhotos').onclick=e=>busy(e.currentTarget,'Searching…',capture(true));
   $('#takePhoto').onclick=e=>busy(e.currentTarget,'Choosing…',capture(false));
   $('#livePage').onclick=e=>busy(e.currentTarget,'Opening…',async()=>{
     const original=JSON.stringify(getForm('#editor'));
     const page=await pickSource(editor.elements.url.value.trim()||searchFor());
     if(!editor.isConnected||!page)return;
     if(original!==JSON.stringify(getForm('#editor')))throw Error('Product changed. Try again.');
     await readIntoEditor(page);
   });
   refreshPack=mountPack({host:$('#packFields'),form:editor,item:r,edit:changed,search:()=>lookupPack(editor,changed)});
   $('#fromPDF').onclick=()=>openPDF({
     add:photo=>{
       if(!editor.isConnected||photos.length>=10||photos.some(p=>p.file===photo.file))return false;
       photos.push(photo);edit();renderPhotos();return true;
     },
     appendSource:text=>{
       if(!editor.isConnected||!text.trim())return false;
       const input=editor.elements.namedItem('source');
       if(input.value.includes(text.trim()))throw new Error('These facts are already in the product source.');
       const joined=[input.value,text.trim()].filter(Boolean).join('\n\n');
       if(joined.length>5000)throw new Error('Choose a shorter excerpt. Source facts can contain up to 5,000 characters.');
       input.value=joined;changed();return true;
     }
   });
 }
 updateNext();renderPhotos();

 $('#addPhoto').onclick=()=>$('#localPhoto').click();
 $('#localPhoto').onchange=e=>{
   const input=e.target, files=Array.from(input.files);input.value='';
   if(!files.length)return;
   busy($('#addPhoto'),'Adding…',async()=>{
     if(files.length+photos.length>10)throw new Error('Up to ten photos per product.');
     for(const file of files){
       const p=await upload(file);
       if(!input.isConnected)return;
       if(!photos.some(item=>item.file===p.file))photos.push(p);
       renderPhotos();edit()
     }
     notice('Photo selection updated. Save or approve to keep the changes.');
   })
 };
 $('#photoLoad').onclick=e=>busy(e.currentTarget,'Loading…',async()=>{
   const form=$('#editor'), url=form.elements.url.value,link=$('#imageURL').value.trim();
   let result;
   try{result=await api('getPhotos',{url,link,scan,id:r.id,retry:r.url===url&&!!r.pendingPhotos?.length})}
   catch(e){if(form.isConnected&&$('#photoMessage'))$('#photoMessage').textContent=e.message;throw e}
   if(form.isConnected&&$('#photoMessage'))$('#photoMessage').textContent='';
   if(!form.isConnected||form.elements.url.value!==url)return;
   let next=[...photos];
   for(const p of result.photos)if(!next.some(s=>s.file===p.file))next.push(p);
   if(next.length===photos.length)throw new Error('These photos are already attached. Try Capture photo or Google Images.');
   if(next.length>10)throw new Error('Remove some photos first. Maximum 10 per product.');
   photos=next;$('#imageURL').value='';renderPhotos();edit();notice('Photos loaded. Save the draft or approve to keep the selection.');
 });

 for(const button of document.querySelectorAll('[data-spell]')){
   button.onclick=()=>reviewSpelling($('#editor').elements[button.dataset.spell]);
 }
 $('#editor').onsubmit=e=>e.preventDefault();
 $('#editor').oninput=e=>{
   if(!e.target.name)return;
   edit();checkNumbers();if(e.target.name==='url')$('#sourceLink').innerHTML=resultLink(e.target.value);
   if(e.target.name==='packURL')$('#packLink').innerHTML=resultLink(e.target.value);
 };
 $('#confirm').onchange=e=>{$('#approve').disabled=!e.target.checked||example};
 $('#read').onclick=e=>busy(e.currentTarget,'Reading…',()=>readIntoEditor());
 async function readIntoEditor(page){
   const f=$('#editor'),before=getForm('#editor');
   if(before.source&&!confirm('Replace the source facts with the page text? Translations will need another review.'))return;
   const product=await readProduct(page?.url||before.url,page);
   if(!f.isConnected||JSON.stringify(before)!==JSON.stringify(getForm('#editor')))throw new Error('Product changed. Try reading again.');
   const facts=supported()?pageFacts(product):{source:product.description};
   scan=product.scan;
   if(!facts.source&&!product.title&&!scan)throw new Error('No product text found. Paste verified facts instead.');
   if(!facts.source&&before.source&&product.url!==before.url)throw Error('This page had no description. Original facts and URL kept. Use Capture photo for the picture.');
   f.elements.url.value=product.url;$('#sourceLink').innerHTML=resultLink(product.url);
   if(!r.id&&!before.title&&product.title)f.elements.namedItem('title').value=product.title.slice(0,160);
   if(!before.brand)f.elements.brand.value=product.brand||'';
   if(facts.source)f.elements.source.value=facts.source;
   if(supported()&&!before.packaging&&!before.dimensions&&!before.packURL&&(facts.packaging||facts.dimensions)){
     for(const name of ['packaging','dimensions'])f.elements.namedItem(name).value=facts[name]||'';
     f.elements.namedItem('packURL').value=product.url;
   }
   generated=null;
   changed();$('#error').textContent=(product.sku?'Seller SKU '+product.sku+'. Check the manufacturer REF separately. ':'')+(facts.source?'Check the extracted text before translating.':'No description found. Paste verified facts.');
   if(scan&&!photos.length&&page)$('#photoLoad').click();
 }
 for(const regenerate of [false,true])$(regenerate?'#fresh':'#translate').onclick=e=>busy(e.currentTarget,'Translating…',async()=>{
   const f=$('#editor'),before=getForm('#editor');
   if((before.en||before.mn||before.mnName)&&!confirm('Replace both translations and the Mongolian name with new drafts?'))return;
   const memory=regenerate?{matched:[]}:await api('memory',before);
   const result=await api('translate',{...before,fresh:regenerate});
   if(!f.isConnected||JSON.stringify(before)!==JSON.stringify(getForm('#editor')))throw new Error('Product changed. Translate again.');
   for(const key of ['en','mn','mnName'])f.elements[key].value=result[key];
   if(!r.id&&supported())generated={en:result.en,mn:result.mn,mnName:result.mnName};
   edit();checkNumbers();notice(memory.exact?'Reused your latest approved translation.':memory.matched.length?'Language examples used · '+memory.matched.join(', '):'Drafts ready. Check both descriptions against the source.');
 });
 for(const key of ['save','approve'])$('#'+key).onclick=e=>busy(e.currentTarget,'Saving…',async()=>{
   if(key==='save'&&r.approved&&!confirm('Return this product to draft and remove it from approved exports?'))return;
   const body=getForm('#editor'), form=$('#editor');
   if(example)return;const submitted=photos.map(p=>p.file).join('/');
   const result=await api(key,{...body,scan,id:r.id,revision:r.revision,confirmed:$('#confirm').checked,photoFiles:photos.map(p=>p.file),...(generated&&!r.id?{generated}:{})});
   data=await state();
   if(!form.isConnected||submitted!==photos.map(p=>p.file).join('/')||JSON.stringify(body)!==JSON.stringify(getForm('#editor'))){notice('Earlier version saved. Reload to view it.');return}
   selected=data.records.find(i=>i.id===result.id);setDirty(false);render();
   if(key==='approve')$('#handoff').scrollIntoView({block:'nearest'});
   notice(data.exportWarning?'Product saved. '+data.exportWarning:key==='save'?'Draft saved locally.':'Approved and exported. Inventory unchanged.');
 });
 document.querySelectorAll('[data-copy]').forEach(el=>el.onclick=async()=>{
   const txt=el.dataset.copy==='both'?r.mn+'\n\n'+r.en:r[el.dataset.copy];
   try{await navigator.clipboard.writeText(txt);notice('Copied. Paste into the Warehouse form.')}
   catch{popup('Copy text',`<textarea rows="9" readonly>${esc(txt)}</textarea>`);$('#modal textarea').select()}
 });
 if(example){$('#approve').disabled=true;$('#confirm').disabled=true;$('#save').disabled=true}
}
async function research(url,title,page){
 modal.close();if(!discard())return;
 savedScroll=scrollY;selected={url,title:title.slice(0,160)};setDirty(true);render();window.scrollTo(0,0);
 const form=$('#editor'),initial=JSON.stringify(getForm('#editor'));
 const changing=()=>photos.length>0||!form.isConnected||JSON.stringify(getForm('#editor'))!==initial;
 const progress=$('#status');
 progress.textContent='Reading product…';
 try{
   const product=await readProduct(url,page);
   if(changing())return;
   const facts={title:(product.title||title||'').slice(0,160),url:product.url,brand:product.brand||'',
     ...(supported()?pageFacts(product):{source:product.description||''})};
   if(facts.packaging||facts.dimensions)facts.packURL=product.url;
   const similar=data.records.find(r=>r.url===facts.url);
   if(similar){
     selected=similar;setDirty(false);render();
     notice('Already in your library. Use Fill from web to add missing details.');return
   }
   let info='',retrieved=[];
   progress.textContent='Looking for product photos…';
   try{
     const result=await api('getPhotos',{url:facts.url,scan:product.scan});
     retrieved=result.photos;facts.photoFiles=result.photos.map(p=>p.file);
   }catch(e){info=e.message}
   if(changing())return;
   if(supported()&&product.scan){
     progress.textContent='Reading online labels and checking quantities…';
     try{
       const details=await api('onlineDetails',{url:facts.url,scan:product.scan});
       if(changing())return;
       const d=details.data;
       Object.assign(facts,{title:(d.title||facts.title).slice(0,160),source:d.source||facts.source,
         brand:d.brand||facts.brand,ref:d.ref||'',barcode:d.barcode||'',packaging:d.packaging||'',
         dimensions:d.dimensions||'',packURL:d.packURL||'',scan:product.scan});
       if(details.notes.length)info=[info,details.notes.join(' ')].filter(Boolean).join(' ');
     }catch(e){info+=' Label check incomplete. '+e.message}
     if(changing())return;
   }
   if(!facts.title||!facts.source){
     selected={...facts,photos:retrieved};render();
     $('#error').textContent='Add the missing name or description before translating. '+info;
     if($('#photoMessage'))$('#photoMessage').textContent=info;
     return;
   }
   const status=await api('model');
   if(changing())return;
   if(status.online){
     progress.textContent='Drafting both languages…';
     try{Object.assign(facts,await api('translate',facts))}
     catch(e){info+=' '+e.message}
   }else info+=' Translator offline. Set it up or add both languages manually.';
   if(changing())return;
   progress.textContent='Saving draft…';
   const saved=await api('save',facts);
   data=await state();
   if(changing()){notice('Draft saved. Return to the library after finishing your edits.');return}
   selected=data.records.find(r=>r.id===saved.id);setDirty(false);render();
   if(!retrieved.length&&$('#photoMessage'))$('#photoMessage').textContent=info;
   $('#error').textContent=[data.exportWarning,info,product.sku?'Seller SKU '+product.sku+'. Verify the manufacturer REF separately.':''].filter(Boolean).join(' ');
   notice('Draft saved. Check the source facts and both descriptions before approving.');
 }catch(e){
   if(changing())return;
   progress.textContent='Unsaved';
   if($('#photoMessage'))$('#photoMessage').textContent=e.message;
   $('#error').textContent=e.message+' Choose Open in browser or paste verified product facts.';
 }
}
async function refreshModel(){
 const btn=$('#model');
 try{online=!!(await api('model')).online}catch{online=false}
 if(!btn?.isConnected)return;
 btn.classList.toggle('connected',online);
 btn.textContent=online?data.provider:'Connect translator';
 btn.title=online?'Translator connected. Click to test or switch model.':'Open local translator settings';
}
function checkNumbers(){
 const f=getForm('#editor'),panel=$('#factsCheck');
 const warnings=qualityChecks(f);
 const needed=[!f.title.trim()&&'Add a product name.',!f.source.trim()&&'Add the original product description.',!photos.length&&'Check whether a product photo is available.',...warnings.map(w=>w.message)].filter(Boolean);
 $('#checkPanel').innerHTML=needed.length?`<ul>${needed.map(m=>'<li>'+esc(m)+'</li>').join('')}</ul>`:'<p class="passed">No automated flags. Check the details against the source before approving.</p>';
 const urgent=warnings.filter(w=>!w.code.startsWith('missing')).map(w=>w.message);
 panel.hidden=!urgent.length;panel.textContent=urgent.join(' ');
}
function renderPhotos(){
 drawGallery({host:$('#gallery'),photos,pending:selected.pendingPhotos||[],change:next=>{photos=next;edit();renderPhotos()}});
 $('#photoCount').textContent=photos.length+' / 10';checkNumbers()
}

function showMemory(){
 const a=data.records.filter(r=>r.approved);
 popup('Translation memory',`<p>${a.length} approved records · ${data.stats.groups} product groups</p>
 <h3>What changes after approval?</h3>
 <p>Identical product facts reuse the latest approved wording, even offline. For related products the translator can consult up to two approved examples. Each new result still needs review.</p>
 <p>To correct a record, edit it and approve again. Saving it as a draft removes it from future examples and training exports.</p>
 <h3>Unsloth fine-tuning</h3>
 <p>Unsloth-train.jsonl · ${data.stats.train} examples<br>Unsloth-eval.jsonl · ${data.stats.eval} held out</p>
 <p>${data.stats.eval?'Keep the evaluation set separate. Compare translations on those products before switching models.':'A separate evaluation file starts filling after five distinct product groups. That is a split rule, not a minimum training recommendation.'}</p>
 <p>Training is manual. Use a compatible trainable base model in Studio and upload the training file. Check for copied specifications, lost warnings and incorrect units.</p>
 <button id="memoryFolder">Open product folder ↗</button>`);
 $('#memoryFolder').onclick=openFolder
}
function modelHelp(){
 popup('Local translator',`<p>${online?'Connected · '+esc(data.provider)+' / '+esc(data.model):'No model connected. You can still import photos and edit both languages.'}</p>
 <div class="modelPanel"><h3>Unsloth Studio</h3>
 <p>Load a local text model in Studio. Use its API port and a key from Settings → API. Connection details stay in this server session.</p>
 <form id="connectForm" class="stack" autocomplete="off">
 <div class="grid"><label>Port<input name="port" type="number" min="1024" max="65535" value="8888" required></label><label>Model ID, if several loaded<input name="modelID" placeholder="Auto-select one"></label></div>
 <label>Local API key<input type="password" name="key" autocomplete="off" placeholder="If required by Studio"></label>
 <div class="row"><button id="connect" class="primary">Connect Studio</button><button id="resetModel" type="button">Use default</button></div>
 </form></div>
 <details><summary>Use the portable Qwen3 model</summary><p>In Warehouse Desktop open System check and choose Set up Qwen3 8B or Use Qwen3 4B. Restart after installation. If Studio already has your model, use Connect Studio above.</p></details>
 <p id="hw">Checking GPU…</p>
 <div class="row"><button id="retry">Check connection</button><button id="testModel">Test translation</button></div><p id="testOutput"></p>`);
 const hw=$('#hw');
 api('hardware').then(r=>hw.textContent=r.gpu+' · Portable profile · '+r.plan).catch(()=>hw.textContent='Run Check-PC.cmd for hardware details.');
 async function update(){
   data=await state();await refreshModel();if(hw.isConnected&&modal.open)modelHelp()
 }
 $('#retry').onclick=update;
 $('#connectForm').onsubmit=e=>{
   e.preventDefault();
   const payload=getForm('#connectForm');e.currentTarget.elements.key.value='';
   busy($('#connect'),'Connecting…',async()=>{await api('connectStudio',payload);await update()})
 };
 $('#resetModel').onclick=async()=>{await api('disconnectStudio');await update()};
 $('#testModel').onclick=e=>busy(e.currentTarget,'Testing…',async()=>{
   const out=$('#testOutput');out.textContent='';
   const result=await api('translate',{fresh:true,title:'Glass tray',source:'A glass tray for mixing dental porcelain. Tray width 220 mm.'});
   out.textContent='Test only · '+result.en+' / '+result.mn+' — Check that both descriptions preserve 220 mm. Nothing was saved.';
 })
}

window.onbeforeunload=e=>{if(dirty){e.preventDefault();e.returnValue=''}};
document.addEventListener('keydown',e=>{
 if(modal.open)return;
 if(e.ctrlKey&&e.key.toLowerCase()==='s'&&selected){
   e.preventDefault();
   if(dirty&&selected!==data.sample&&!$('#save').disabled)$('#save').click();
 }
 if(!selected&&e.key==='/'&&!e.ctrlKey&&!e.altKey&&!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)){
   e.preventDefault();$('#filter').focus();
 }
});
render();
let syncNote='';
if(supported())setInterval(async()=>{
 if(document.hidden||modal.open||selected||dirty)return;
 try{
   const s=await api('syncStatus');
   if(!s.enabled||s.running||modal.open||selected||dirty)return;
   if(s.commit!==data.syncCommit)await refreshLibrary();
   if(s.message&&s.message!==syncNote){
     syncNote=s.message;
     if(s.conflicts||s.message.startsWith('Sync paused'))notice('Sync needs attention. Open Learning → Transfer.');
   }
 }catch{}
},15000);
setInterval(()=>{if(!online&&!document.hidden&&!modal.open)refreshModel()},12000);


function reviewSpelling(field){
 const url='https://spellcheck.mn/', original=field.value;
 const [start,end]=field.selectionStart!==field.selectionEnd?[field.selectionStart,field.selectionEnd]:[0,original.length];
 const draft=original.slice(start,end);
 if(!draft.trim()||draft.length>1200){
   notice(draft.trim()?'Select up to 1,200 characters in the field first.':'Enter Mongolian text first.');
   field.focus();return;
 }
 popup(field.name==='mn'?'Монгол тайлбар':'Монгол нэр',`
  <p>Only the text below will go to Spellcheck.mn when you send it. Remove confidential details first.</p>
  <label>Original · ${draft.length} / 1,200<textarea id="spellOriginal" lang="mn" rows="4" readonly></textarea></label>
  <div class="row">
    ${insideBrowser()?'<button class="primary" id="spellSend">Send to Spellcheck.mn</button>':''}
    <button id="spellCopy">Copy &amp; open website</button>
    <a href="${url}" target="_blank" rel="noopener noreferrer">Spellcheck.mn ↗</a>
  </div>
  <p>Click Алдаа шалгах and choose suggestions. In an external browser, paste the text there first and copy your corrections back here.</p>
  <label>Corrected text<textarea id="spellResult" lang="mn" rows="4" placeholder="Зассан бичвэр"></textarea></label>
  <p role="status" id="spellHint"></p>
  <button class="primary" id="spellApply" disabled>Apply to draft</button>`);
 const source=$('#spellOriginal'), result=$('#spellResult'), apply=$('#spellApply'),hint=$('#spellHint');
 source.value=draft;
 $('#spellCopy').onclick=async()=>{
   try{await navigator.clipboard.writeText(draft)}
   catch{source.select();hint.textContent='Press Ctrl+C, then open Spellcheck.mn.';return}
   hint.textContent='Copied. Paste with Ctrl+V on Spellcheck.mn. If blocked, use the website link.';
   window.open(url,'_blank','noopener,noreferrer');
 };
 const validate=()=>{
   const change=result.value, next=original.slice(0,start)+change+original.slice(end);
   const issue=!field.isConnected||field.value!==original?'Draft changed. Reopen spelling review.':
     spellingIssue(draft,change,field.maxLength)|| (next.length>field.maxLength?'Text exceeds the field limit.':'');
   hint.textContent=issue||(draft===change?'No changes.':'Review the correction before applying it.');
   apply.disabled=!!issue||draft===change;
   return next;
 };
 result.oninput=validate;
 const send=$('#spellSend');
 if(send)send.onclick=()=>busy(send,'Checking…',async()=>{
   const response=await pickSource(url,'spell',draft);
   if(response&&result.isConnected){result.value=response.text;validate()}
 });
 apply.onclick=()=>{
   const next=validate();
   if(apply.disabled)return;
   field.value=next;
   field.dispatchEvent(new Event('input',{bubbles:true}));
   modal.close();field.focus();field.setSelectionRange(start,start+result.value.length);
   notice('Spelling applied to the draft. Review before saving.');
 };
}
