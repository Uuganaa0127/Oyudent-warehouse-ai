import {modal,popup} from './common.js';

const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
const edge=(a,b)=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)});
const acceptable=r=>r&&r.w>=8&&r.h>=8;
const changed=(r,x,y,W,H)=>({...r,x:clamp(x,0,W-r.w),y:clamp(y,0,H-r.h)});
const template=
  '<section class="crop-panel">'+
    '<div class="crop-intro"><p>Drag around the product photo. Exclude names, tabs and other private details.</p>'+
    '<button type="button" data-crop="zoom" disabled>Actual size</button></div>'+
    '<div class="crop-viewport"><div class="crop-stage">'+
    '<img alt="Captured page" draggable="false">'+
    '<canvas tabindex="0" role="application" aria-label="Select product photo" aria-describedby="crop-keys"></canvas></div></div>'+
    '<div class="crop-info"><b data-crop="size" aria-live="polite">Opening capture…</b>'+
    '<button type="button" data-crop="center" disabled>Center selection</button>'+
    '<button type="button" data-crop="clear" disabled>Clear</button></div>'+
    '<small id="crop-keys">Drag inside to move or drag a corner to resize. With the image focused, press Enter to start, use arrows to move and Shift + arrows to resize.</small>'+
    '<div data-crop="error" role="alert"></div>'+
    '<div class="crop-actions"><button type="button" data-crop="cancel">Cancel</button>'+
    '<button type="button" data-crop="add" class="primary" disabled>Add photo</button></div>'+
  '</section>';

function validateCapture(s){
  if(typeof s!=='string'||s.length>68000000||!/^data:image\/png;base64,/i.test(s))return false;
  try{
    const bytes=Uint8Array.from(atob(s.slice(22,54)),v=>v.charCodeAt(0));
    if(bytes.length!==24)return false;
    const header=new DataView(bytes.buffer);
    const width=header.getUint32(16),height=header.getUint32(20);
    return header.getUint32(0)===0x89504e47&&header.getUint32(4)===0x0d0a1a0a&&
      header.getUint32(12)===0x49484452&&width>=8&&height>=8&&width<=16384&&height<=16384&&width*height<=40000000;
  }catch{return false}
}

async function makePNG(img,r){
  if(r.w*r.h>16000000)throw new Error('Select a smaller area around the product.');
  const out=document.createElement('canvas');
  out.width=r.w;out.height=r.h;
  try{
    const ctx=out.getContext('2d');
    if(!ctx)throw new Error('Unable to crop this capture. Try a smaller selection.');
    ctx.drawImage(img,r.x,r.y,r.w,r.h,0,0,r.w,r.h);
    const blob=await new Promise(resolve=>out.toBlob(resolve,'image/png'));
    if(!blob?.size)throw new Error('Could not create the photo. Try a smaller selection.');
    if(blob.size>8000000)throw new Error('This PNG exceeds 8 MB. Crop closer to the product.');
    return new File([blob],'product-photo.png',{type:'image/png'});
  }finally{out.width=out.height=0}
}

// The source image stays in this dialog. Only an explicitly selected crop can reach add().
export async function cropPhoto({screenshot,add}){
  if(typeof add!=='function'||!validateCapture(screenshot))throw new Error('Capture a visible page as a PNG, then try again.');
  popup('Crop product photo',template);
  const panel=modal.querySelector('.crop-panel'),close=modal.querySelector('.close');
  const find=k=>panel.querySelector('[data-crop="'+k+'"]');
  const img=panel.querySelector('img'),layer=panel.querySelector('canvas');
  const viewport=panel.querySelector('.crop-viewport'),ctx=layer.getContext('2d');
  let done=false,pending=false,selection=null,gesture=null,W=0,H=0,frame=0;
  let settle;
  const result=new Promise(resolve=>{settle=resolve});
  const owns=()=>!done&&modal.open&&panel.isConnected&&modal.contains(panel);
  const ready=()=>owns()&&W&&H&&!pending;
  function finish(success){
    if(done)return;
    const mine=modal.contains(panel);
    done=true;
    watcher.disconnect();
    modal.removeEventListener('close',closed);
    modal.removeEventListener('cancel',cancel);
    cancelAnimationFrame(frame);
    img.onload=img.onerror=null;
    img.removeAttribute('src');
    layer.width=layer.height=0;
    if(mine){
      if(modal.open)modal.close();
      panel.remove();
      close.disabled=false;
    }
    settle(success);
  }
  function closed(){if(!modal.open)finish(false)}
  function cancel(e){if(owns()){e.preventDefault();if(!pending)finish(false)}}
  // A newer shared popup can replace the panel before the previous close event arrives.
  const watcher=new MutationObserver(()=>{if(!owns())finish(false)});
  watcher.observe(modal,{childList:true,attributes:true,attributeFilter:['open']});
  modal.addEventListener('close',closed);
  modal.addEventListener('cancel',cancel);
  find('cancel').onclick=close.onclick=()=>{if(!pending&&owns())finish(false)};
  modal.scrollTop=0;

  function draw(){
    frame=0;
    if(!owns()||!W||!H)return;
    const w=layer.width,h=layer.height;
    ctx.clearRect(0,0,w,h);
    if(!selection)return;
    const x=selection.x*w/W,y=selection.y*h/H,rw=selection.w*w/W,rh=selection.h*h/H;
    const k=w/Math.max(1,layer.getBoundingClientRect().width);
    ctx.fillStyle='rgba(9,24,31,.55)';
    ctx.fillRect(0,0,w,h);ctx.clearRect(x,y,rw,rh);
    ctx.lineWidth=k*3;ctx.strokeStyle='#065e5c';ctx.strokeRect(x,y,rw,rh);
    ctx.lineWidth=k;ctx.strokeStyle='white';ctx.strokeRect(x,y,rw,rh);
    ctx.fillStyle='white';ctx.strokeStyle='#056d67';ctx.lineWidth=1.5*k;
    for(const cx of [x,x+rw])for(const cy of [y,y+rh]){
      ctx.beginPath();ctx.arc(cx,cy,5*k,0,Math.PI*2);ctx.fill();ctx.stroke();
    }
  }
  function refresh(){
    if(!owns())return;
    if(!frame)frame=requestAnimationFrame(draw);
    find('size').textContent=selection?selection.w+' × '+selection.h+' px'+(acceptable(selection)?'':' · Minimum 8 × 8'):'Select a photo area';
    find('add').disabled=pending||!!gesture||!acceptable(selection);
    find('clear').disabled=pending||!selection;
    find('center').disabled=find('zoom').disabled=pending||!W;
    close.disabled=find('cancel').disabled=pending;
  }
  function reset(area){
    gesture=null;
    selection=area;
    find('error').textContent='';
    refresh();
  }
  function center(){
    if(!ready())return;
    const side=Math.max(8,Math.round(Math.min(W,H)/2));
    reset({x:Math.floor((W-side)/2),y:Math.floor((H-side)/2),w:side,h:side});
    layer.focus({preventScroll:true});
    centerView();
  }
  function centerView(){
    const x=selection?(selection.x+selection.w/2)/W:.5,y=selection?(selection.y+selection.h/2)/H:.5;
    viewport.scrollLeft=viewport.scrollWidth*x-viewport.clientWidth/2;
    viewport.scrollTop=viewport.scrollHeight*y-viewport.clientHeight/2;
  }
  find('center').onclick=center;
  find('clear').onclick=()=>{if(ready()){reset(null);layer.focus({preventScroll:true})}};
  find('zoom').onclick=()=>{
    if(!ready())return;
    const large=viewport.classList.toggle('crop-actual');
    find('zoom').textContent=large?'Fit capture':'Actual size';
    centerView();refresh();
  };
  function point(e){
    const r=layer.getBoundingClientRect();
    return {x:clamp(Math.round((e.clientX-r.left)*W/r.width),0,W),
      y:clamp(Math.round((e.clientY-r.top)*H/r.height),0,H)};
  }
  function hit(p){
    const s=selection;
    if(!acceptable(s))return {type:'new',anchor:p};
    const r=layer.getBoundingClientRect();
    const left=p.x<s.x+s.w/2,top=p.y<s.y+s.h/2;
    const cornerX=s.x+(left?0:s.w),cornerY=s.y+(top?0:s.h);
    if(Math.hypot((cornerX-p.x)*r.width/W,(cornerY-p.y)*r.height/H)<12)
      return {type:left===top?'nwse':'nesw',anchor:{x:s.x+(left?s.w:0),y:s.y+(top?s.h:0)}};
    if(p.x>=s.x&&p.x<=s.x+s.w&&p.y>=s.y&&p.y<=s.y+s.h)return {type:'move',anchor:p};
    return {type:'new',anchor:p};
  }
  layer.onpointerdown=e=>{
    if(!ready()||gesture||e.button!==0||!e.isPrimary)return;
    e.preventDefault();layer.focus({preventScroll:true});
    const start=point(e);
    layer.setPointerCapture(e.pointerId);
    gesture={...hit(start),pointer:e.pointerId,previous:selection};
    find('error').textContent='';
    if(gesture.type==='new')selection=edge(start,start);
    refresh();
  };
  function update(e){
    const {anchor,previous,type}=gesture,p=point(e);
    selection=type==='move'?changed(previous,previous.x+p.x-anchor.x,previous.y+p.y-anchor.y,W,H):edge(anchor,p);
  }
  layer.onpointermove=e=>{
    if(!ready())return;
    if(!gesture){layer.dataset.mode=hit(point(e)).type;return}
    if(e.pointerId!==gesture.pointer)return;
    update(e);refresh();
  };
  layer.onpointerup=e=>{
    if(gesture?.pointer!==e.pointerId||!ready())return;
    update(e);
    if(!acceptable(selection))selection=gesture.previous;
    gesture=null;refresh();
  };
  layer.onpointercancel=layer.onlostpointercapture=e=>{
    if(gesture?.pointer===e.pointerId)reset(gesture.previous);
  };
  layer.onkeydown=e=>{
    if(!ready()||gesture)return;
    if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!selection)center();return}
    const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(!direction)return;
    e.preventDefault();
    if(!selection)center();
    const [dx,dy]=direction.map(n=>n*(e.ctrlKey?10:1)),r=selection;
    reset(e.shiftKey?{...r,w:clamp(r.w+dx,8,W-r.x),h:clamp(r.h+dy,8,H-r.y)}:changed(r,r.x+dx,r.y+dy,W,H));
  };
  find('add').onclick=async()=>{
    if(!ready()||gesture||!acceptable(selection))return;
    pending=true;refresh();find('add').textContent='Adding…';find('error').textContent='';
    try{
      const file=await makePNG(img,selection);
      if(!owns())return;
      await add(file);
      finish(true);
    }catch(error){
      if(owns())find('error').textContent=error?.message||'Could not add this photo.';
    }finally{
      if(owns()){pending=false;find('add').textContent='Add photo';refresh()}
    }
  };
  img.onload=()=>{
    if(!owns())return;
    if(!ctx){img.onerror();return}
    W=img.naturalWidth;H=img.naturalHeight;
    const factor=Math.min(1,3200/Math.max(W,H));
    layer.width=Math.max(1,Math.round(W*factor));layer.height=Math.max(1,Math.round(H*factor));
    refresh();layer.focus({preventScroll:true});
  };
  img.onerror=()=>{if(owns()){find('size').textContent='Capture unavailable';find('error').textContent='Close this dialog and capture the page again.'}};
  img.src=screenshot;
  return result;
}
