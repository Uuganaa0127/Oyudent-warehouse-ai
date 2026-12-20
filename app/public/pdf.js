import { modal, popup, upload } from './common.js';
import { openDocument } from './renderer.js';

const limit=(n,min,max)=>Math.min(max,Math.max(min,n));
const button=(name,text,title=text)=>'<button type="button" class="pdf-'+name+'" aria-label="'+title+'" title="'+title+'">'+text+'</button>';
const landscape='<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m3 18 5-5 3 3 5-6 5 6"/></svg>';

async function decodePage(url){
  const prefix=/^data:(image\/(?:png|jpeg|webp));base64,/i.exec(url);
  if(!prefix)throw new Error('The PDF renderer did not return a page image.');
  const data=url.slice(prefix[0].length);
  const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),c=>c.charCodeAt(0));
  return createImageBitmap(new Blob([bytes],{type:prefix[1]}));
}

function drawCrop(canvas,page,rect,scale){
  canvas.width=Math.max(1,Math.round(rect.w*scale));
  canvas.height=Math.max(1,Math.round(rect.h*scale));
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(page,rect.x,rect.y,rect.w,rect.h,0,0,canvas.width,canvas.height);
}
async function cropFile(page,rect,number){
  const canvas=document.createElement('canvas');
  const encode=(type,q)=>new Promise(resolve=>canvas.toBlob(resolve,type,q));
  try{
    let scale=Math.min(1,4096/Math.max(rect.w,rect.h),Math.sqrt(12_000_000/(rect.w*rect.h)));
    drawCrop(canvas,page,rect,scale);
    let blob=await encode('image/png');
    if(!blob||blob.size>8_000_000)blob=await encode('image/jpeg',.94);
    if(!blob||blob.size>8_000_000){
      drawCrop(canvas,page,rect,scale*.75);
      blob=await encode('image/jpeg',.87);
    }
    if(!blob||!blob.size||blob.size>8_000_000)throw new Error('Select a smaller area on the page.');
    return new File([blob],'catalogue-page-'+number+(blob.type==='image/png'?'.png':'.jpg'),{type:blob.type});
  }finally{canvas.width=canvas.height=1}
}

export function openPDF({add,appendSource}){
  if(modal.open)return;
  popup('Import from a PDF',
    '<div class="pdf-import"><input class="pdf-input" type="file" accept=".pdf,application/pdf" hidden>'+
    '<div class="pdf-filebar"><span class="pdf-name">Choose a product catalogue or brochure saved on this PC.</span>'+button('choose','Choose PDF')+'</div>'+
    '<button type="button" class="pdf-drop">'+landscape+'<strong>Open a PDF or drop it here</strong><span>Select a product picture from any page.</span></button>'+
    '<div class="pdf-tools" hidden><div>'+button('back','‹','Previous page')+'<label>Page <input type="number" class="pdf-number" min="1" step="1"></label><span class="pdf-total"></span>'+button('next','›','Next page')+'</div>'+
    '<div>'+button('minus','−','Zoom out')+'<output class="pdf-scale"></output>'+button('plus','+','Zoom in')+button('fit','Fit','Fit page')+button('pan','Pan','Drag to scroll the page')+'</div></div>'+
    '<div class="pdf-body" hidden><div class="pdf-viewport"><canvas tabindex="0" class="pdf-page" aria-label="Draw a rectangle on the PDF page. Arrow keys move your selection."></canvas></div>'+
    '<div class="pdf-side"><h3>Crop preview</h3><div class="pdf-preview"><span>'+landscape+'Drag over a picture</span><canvas class="pdf-crop" hidden></canvas></div>'+
    '<div class="pdf-stats"><output class="pdf-size"></output>'+button('clear','Clear','Clear selection')+'</div>'+
    '<p>Drag inside to move. Drag an edge or corner to resize. Draw outside to start a new crop.</p>'+
    '<button type="button" class="pdf-add primary">Add photo to product</button>'+
    '<details class="pdf-copy" hidden><summary>Text from this page</summary><label>Keep only the facts for this product<textarea class="pdf-text" rows="5"></textarea></label>'+button('append','Append to source')+'</details></div></div>'+
    '<div class="pdf-bottom"><output class="pdf-msg" role="status">Only selected photos and text are added to the editor.</output>'+button('done','Done')+'</div></div>');
  const root=modal.querySelector('.pdf-import');
  const get=key=>root.querySelector('.pdf-'+key);
  const page=get('page'),port=get('viewport'),input=get('input'),crop=get('crop'),message=get('msg');
  const zoomLevels=[1,1.25,1.5,2,2.5,3,4,5];
  let doc=null,bitmap=null,index=0,zoom=0,rect=null,drag=null,pan=false;
  let busy=false,disposed=false,frame=0,added=0;
  const active=()=>!disposed&&root.isConnected&&modal.open;
  const valid=()=>rect&&rect.w>=16&&rect.h>=16;
  const release=d=>{try{Promise.resolve(d?.close()).catch(()=>{})}catch{}};
  function dispose(){
    if(disposed||active())return;
    disposed=true;
    watcher.disconnect();resize.disconnect();
    cancelAnimationFrame(frame);
    modal.removeEventListener('close',dispose);
    bitmap?.close();bitmap=null;
    release(doc);doc=null;
    page.width=page.height=crop.width=crop.height=1;
    get('text').value='';input.value='';
  }
  const watcher=new MutationObserver(()=>{if(!root.isConnected)dispose()});
  watcher.observe(modal,{childList:true});
  modal.addEventListener('close',dispose);
  get('done').onclick=()=>modal.close();
  function say(text,error=false){message.textContent=text;message.classList.toggle('pdf-error',error)}
  function controls(){
    get('drop').disabled=get('choose').disabled=get('number').disabled=busy;
    get('back').disabled=busy||index===0;
    get('next').disabled=busy||index+1>=doc?.count;
    get('minus').disabled=busy||zoom===0;
    get('plus').disabled=busy||zoom===zoomLevels.length-1;
    get('fit').disabled=busy||zoom===0;
    get('pan').disabled=busy||zoom===0;
    get('pan').setAttribute('aria-pressed',String(pan));
    get('clear').disabled=busy||!rect;
    get('add').disabled=busy||!valid();
    get('append').disabled=busy||!get('text').value.trim();
    get('text').disabled=busy;
    page.classList.toggle('pdf-panning',pan);
    root.setAttribute('aria-busy',String(busy));
  }
  async function task(label,fn){
    if(busy||!active())return;
    busy=true;drag=null;say(label);controls();
    try{await fn()}catch(e){if(active())say(e.message||'The action could not be completed.',true)}
    finally{busy=false;if(active())controls()}
  }
  function paint(){
    frame=0;
    if(!active()||!bitmap)return;
    const ctx=page.getContext('2d',{alpha:false});
    ctx.setTransform(page.width/bitmap.width,0,0,page.height/bitmap.height,0,0);
    ctx.fillStyle='white';ctx.fillRect(0,0,bitmap.width,bitmap.height);
    ctx.drawImage(bitmap,0,0);
    if(rect){
      const {x,y,w,h}=rect;
      const px=bitmap.width/Math.max(page.clientWidth,1);
      ctx.beginPath();ctx.rect(0,0,bitmap.width,bitmap.height);ctx.rect(x,y,w,h);
      ctx.fillStyle='rgba(15,39,45,.44)';ctx.fill('evenodd');
      ctx.strokeStyle='#007568';ctx.lineWidth=2*px;ctx.strokeRect(x,y,w,h);
      ctx.fillStyle='#fff';
      for(const cx of [x,x+w])for(const cy of [y,y+h]){
        ctx.beginPath();ctx.arc(cx,cy,4.7*px,0,Math.PI*2);ctx.fill();ctx.stroke();
      }
    }
    const ready=!!valid();
    crop.hidden=!ready;get('preview').querySelector('span').hidden=ready;
    if(ready)drawCrop(crop,bitmap,rect,Math.min(1,620/rect.w,420/rect.h));
    get('size').textContent=ready?rect.w+' × '+rect.h+' px':rect?'Select a larger area':'No selection';
    controls();
  }
  function repaint(){if(!frame)frame=requestAnimationFrame(paint)}
  function layout(reset=false){
    if(!bitmap||!active()||!port.clientWidth)return;
    const prev=page.getBoundingClientRect(),area=port.getBoundingClientRect();
    const midX=(area.left+area.width/2-prev.left)/Math.max(prev.width,1);
    const midY=(area.top+area.height/2-prev.top)/Math.max(prev.height,1);
    const fit=Math.min((port.clientWidth-22)/bitmap.width,(port.clientHeight-22)/bitmap.height);
    page.style.width=Math.max(1,Math.round(bitmap.width*fit*zoomLevels[zoom]))+'px';
    page.style.height=Math.max(1,Math.round(bitmap.height*fit*zoomLevels[zoom]))+'px';
    port.scrollLeft=reset?0:page.offsetWidth*midX-port.clientWidth/2+10;
    port.scrollTop=reset?0:page.offsetHeight*midY-port.clientHeight/2+10;
    get('scale').textContent=Math.round(zoomLevels[zoom]*100)+'%';
    if(!zoom)pan=false;
    repaint();controls();
  }
  const resize=new ResizeObserver(()=>layout());
  resize.observe(port);
  async function renderPage(documentHandle,n,name){
    const result=await documentHandle.page(n);
    if(!active())return;
    const pixels=await decodePage(result.url);
    if(!active()){pixels.close();return}
    if(documentHandle!==doc){release(doc);doc=documentHandle}
    bitmap?.close();bitmap=pixels;
    index=n;zoom=0;rect=null;pan=false;
    const ratio=Math.min(1,2600/Math.max(pixels.width,pixels.height));
    page.width=Math.max(1,Math.round(pixels.width*ratio));page.height=Math.max(1,Math.round(pixels.height*ratio));
    if(name)get('name').textContent=name;
    get('drop').hidden=true;get('tools').hidden=false;get('body').hidden=false;
    get('number').value=n+1;get('number').max=doc.count;get('total').textContent='of '+doc.count;
    const text=typeof result.text==='string'?result.text.trim():'';
    get('copy').open=false;get('copy').hidden=!text||typeof appendSource!=='function';
    get('text').value=text;
    layout(true);
    say('Drag a box around one product picture. Zoom in for precise selection.');
  }
  function open(file){
    if(!file)return;
    task('Opening PDF…',async()=>{
      if(!/\.pdf$/i.test(file.name)&&file.type!=='application/pdf')throw new Error('Choose a PDF document.');
      const next=await openDocument(file);
      try{
        if(!active())return;
        if(!Number.isInteger(next.count)||next.count<1)throw new Error('No pages were found in this PDF.');
        await renderPage(next,0,file.name);
      }finally{if(next!==doc)release(next)}
    });
  }
  function go(n){
    get('number').value=index+1;
    if(!Number.isInteger(n)||n<0||n>=doc.count||n===index)return;
    task('Opening page '+(n+1)+'…',()=>renderPage(doc,n));
  }
  get('choose').onclick=get('drop').onclick=()=>input.click();
  input.onchange=()=>{const file=input.files[0];input.value='';open(file)};
  root.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'};
  root.ondrop=e=>{e.preventDefault();open(e.dataTransfer.files[0])};
  get('back').onclick=()=>go(index-1);get('next').onclick=()=>go(index+1);
  get('number').onchange=e=>go(Number(e.target.value)-1);
  get('number').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go(Number(e.target.value)-1)}};
  get('minus').onclick=()=>{zoom=Math.max(0,zoom-1);layout()};
  get('plus').onclick=()=>{zoom=Math.min(zoomLevels.length-1,zoom+1);layout()};
  get('fit').onclick=()=>{zoom=0;layout(true)};
  get('pan').onclick=()=>{pan=!pan;controls()};
  get('clear').onclick=()=>{rect=null;repaint();page.focus({preventScroll:true})};
  function point(e){
    const b=page.getBoundingClientRect();
    return {x:limit(Math.round((e.clientX-b.left)*bitmap.width/b.width),0,bitmap.width),
      y:limit(Math.round((e.clientY-b.top)*bitmap.height/b.height),0,bitmap.height)};
  }
  function hit(p){
    if(pan)return 'pan';
    if(!rect)return 'new';
    const {x,y,w,h}=rect,t=Math.min(11*bitmap.width/page.clientWidth,Math.min(w,h)/3);
    if(p.x<x-t||p.y<y-t||p.x>x+w+t||p.y>y+h+t)return 'new';
    const v=Math.abs(p.y-y)<=t?'n':Math.abs(p.y-y-h)<=t?'s':'';
    const u=Math.abs(p.x-x)<=t?'w':Math.abs(p.x-x-w)<=t?'e':'';
    return v+u||'move';
  }
  page.onpointerdown=e=>{
    if(busy||drag||!bitmap||e.button!==0)return;
    const p=point(e);
    drag={id:e.pointerId,p,mode:hit(p),before:rect,ox:e.clientX+port.scrollLeft,oy:e.clientY+port.scrollTop};
    page.setPointerCapture(e.pointerId);page.focus({preventScroll:true});
  };
  page.onpointermove=e=>{
    if(busy||!bitmap)return;
    const p=point(e);
    if(!drag){
      const m=hit(p);
      page.style.cursor=m==='new'?'crosshair':m==='pan'?'grab':m==='move'?'move':m+'-resize';
      return;
    }
    if(e.pointerId!==drag.id)return;
    const {mode:m,before:b,p:a}=drag;
    if(m==='pan'){port.scrollLeft=drag.ox-e.clientX;port.scrollTop=drag.oy-e.clientY;return}
    if(m==='move'){
      rect={...b,x:limit(b.x+p.x-a.x,0,bitmap.width-b.w),y:limit(b.y+p.y-a.y,0,bitmap.height-b.h)};
    }else{
      const x1=m==='new'?a.x:m.includes('w')?p.x:b.x;
      const x2=m==='new'||m.includes('e')?p.x:b.x+b.w;
      const y1=m==='new'?a.y:m.includes('n')?p.y:b.y;
      const y2=m==='new'||m.includes('s')?p.y:b.y+b.h;
      rect={x:Math.min(x1,x2),y:Math.min(y1,y2),w:Math.abs(x1-x2),h:Math.abs(y1-y2)};
    }
    repaint();
  };
  page.onpointerup=e=>{if(drag?.id===e.pointerId){drag=null;repaint()}};
  page.onpointercancel=page.onlostpointercapture=e=>{
    if(drag?.id===e.pointerId){rect=drag.before;drag=null;repaint()}
  };
  page.onkeydown=e=>{
    if(busy||!rect||!/^Arrow(Up|Down|Left|Right)$/.test(e.key))return;
    e.preventDefault();
    const step=e.shiftKey?10:1;
    rect.x=limit(rect.x+step*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),0,bitmap.width-rect.w);
    rect.y=limit(rect.y+step*((e.key==='ArrowDown')-(e.key==='ArrowUp')),0,bitmap.height-rect.h);
    repaint();
  };
  get('add').onclick=()=>task('Preparing the selected photo…',async()=>{
    if(!valid())throw new Error('Select a product picture first.');
    const file=await cropFile(bitmap,rect,index+1);
    if(!active())return;
    const photo=await upload(file);
    if(!active())return;
    const result=await add(photo);
    if(!active())return;
    if(result===false){say('Photo was not added. Check the photo limit or duplicates.',true);return}
    added++;rect=null;pan=false;repaint();
    say('Added '+added+(added===1?' photo. ':' photos. ')+'Select another picture or choose Done. Save the product to keep your changes.');
  });
  get('text').oninput=controls;
  get('append').onclick=()=>task('Adding page text…',async()=>{
    const value=get('text').value.trim();
    if(!value)return;
    const result=await appendSource(value);
    if(!active())return;
    if(result===false){say('The text was not added. Check the source length.',true);return}
    get('text').value='';get('copy').open=false;
    say('Text added to source facts. Check it in the editor before saving.');
  });
  get('choose').focus();
}
