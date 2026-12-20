import { esc, modal, popup, resultLink } from './common.js';

const sessions=new WeakMap();
const glyph={
  photo:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m3 18 5-5 3 3 5-6 5 6"/>',
  zoom:'<path d="M9 4H4v5m16 0V4h-5M4 15v5h5m6 0h5v-5"/>',
  left:'<path d="m15 6-6 6 6 6"/>',right:'<path d="m9 6 6 6-6 6"/>',
  remove:'<path d="M4 6h16M9 6V3h6v3m-9 1 1 14h10l1-14M10 10v7m4-7v7"/>',
  cover:'<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2 7.5 14 3 9.6l6.2-.9z"/>'
};
const icon=k=>'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+glyph[k]+'</svg>';
const btn=(id,label,body)=>'<button type="button" class="pg-'+id+'" aria-label="'+label+'" title="'+label+'">'+body+'</button>';
const files=items=>items.map(p=>p.file).join('|');
function image(item,i){
  if(!/^[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(item.file))return '<span>Image unavailable</span>';
  return '<img src="/photos/'+esc(item.file)+'" alt="Product photo '+(i+1)+'" draggable="false">';
}
function source(p){
  try{
    const u=new URL(p.url);
    if(u.protocol==='https:'&&!u.password&&!u.username)return resultLink(u.href,'Source');
  }catch{}
  return '<span>Local file</span>';
}

export function drawGallery({host,photos=[],pending=[],change}){
  if(!host)return;
  const previous=sessions.get(host);
  if(previous?.zoom?.isConnected && modal.open)modal.close();
  const items=[...photos];
  const count=items.length;
  const selected=Math.max(0,items.findIndex(p=>p.file===previous?.file));
  const session={file:items[selected]?.file,undo:previous?.undo?.expected===files(items)?previous.undo:null};
  sessions.set(host,session);
  const current=()=>host.isConnected&&sessions.get(host)===session;
  const get=key=>host.querySelector('.pg-'+key);
  const links=[...new Set(pending||[])].filter(u=>u&&!items.some(p=>p.url===u))
    .map((u,i)=>resultLink(u,'Photo '+(i+1))).filter(Boolean);
  host.classList.add('pg');
  host.innerHTML=(count?
    '<div class="pg-stage">'+btn('open','Enlarge product photo','<span class="pg-main"></span><span class="pg-expand">'+icon('zoom')+'</span>')+
    '<span class="pg-flag" aria-live="polite"></span></div>'+
    (count>1?'<div class="pg-strip" role="group" aria-label="Choose a photo">'+items.map((p,i)=>
      btn('thumb','Select photo '+(i+1)+(i===0?', cover':''),image(p,i))).join('')+'</div>':'')+
    '<div class="pg-tools"><div class="pg-source"></div>'+
    btn('cover','Make cover photo',icon('cover')+'Set cover')+
    btn('remove','Remove selected photo from product',icon('remove'))+'</div>':
    '<div class="pg-empty">'+icon('photo')+'<b>No product photos</b><span>Use a product link or add a photo from this PC.</span></div>')+
    (session.undo?'<div class="pg-undoBar" role="status">Photo removed'+btn('undo','Undo photo removal','Undo')+'</div>':'')+
    (links.length?'<details class="pg-pending"><summary>Available links ('+links.length+')</summary><div>'+links.join(' ')+'</div></details>':'');
  if(session.undo)get('undo').onclick=()=>{
    if(!current())return;
    const restore=session.undo;
    session.undo=null;session.file=restore.file;
    change([...restore.items]);
  };
  if(!count)return;

  let index=selected;
  const thumbs=[...host.querySelectorAll('.pg-thumb')];
  function select(i,focus=false){
    if(!current())return;
    index=(i+count)%count;
    session.file=items[index].file;
    get('main').innerHTML=image(items[index],index);
    get('source').innerHTML=source(items[index]);
    get('flag').textContent=(index===0?'Cover · ':'')+(index+1)+' / '+count;
    get('cover').hidden=index===0;
    thumbs.forEach((t,n)=>t.setAttribute('aria-pressed',String(n===index)));
    if(focus)thumbs[index]?.focus({preventScroll:true});
  }
  thumbs.forEach((el,i)=>{
    el.onclick=()=>select(i);
    el.onkeydown=e=>{
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();select(i+(e.key==='ArrowRight'?1:-1),true)}
    };
  });
  select(index);
  get('cover').onclick=()=>{
    if(!current()||!index)return;
    session.undo=null;
    change([items[index],...items.filter((_,n)=>n!==index)]);
  };
  get('remove').onclick=()=>{
    if(!current())return;
    const next=items.filter((_,n)=>n!==index);
    session.undo={items,file:items[index].file,expected:files(next)};
    session.file=next[Math.min(index,next.length-1)]?.file;
    change(next);
  };
  get('open').onclick=()=>{
    if(!current()||modal.open)return;
    popup('Product photo','<div class="pg-viewer"><div class="pg-canvas">'+
      btn('full','Zoom in','')+'</div><div class="pg-controls">'+
      (count>1?btn('prev','Previous photo',icon('left')):'')+
      '<span class="pg-counter" aria-live="polite"></span>'+
      (count>1?btn('next','Next photo',icon('right')):'')+
      btn('scale','Zoom in','Zoom in')+'<div class="pg-attribution"></div></div></div>');
    const viewer=modal.querySelector('.pg-viewer');
    session.zoom=viewer;
    const find=key=>viewer.querySelector('.pg-'+key);
    const valid=()=>current()&&modal.open&&viewer.isConnected&&modal.contains(viewer);
    const scale=large=>{
      if(!valid())return;
      viewer.classList.toggle('pg-magnified',large);
      const label=large?'Fit photo':'Zoom in';
      find('scale').textContent=label;
      for(const key of ['scale','full']){
        find(key).setAttribute('aria-label',label);find(key).title=label;
      }
      const pane=find('canvas');
      pane.scrollLeft=(pane.scrollWidth-pane.clientWidth)/2;
      pane.scrollTop=(pane.scrollHeight-pane.clientHeight)/2;
    };
    const show=i=>{
      if(!valid())return;
      select(i);
      find('full').innerHTML=image(items[index],index);
      find('counter').textContent=(index+1)+' / '+count;
      find('attribution').innerHTML=source(items[index]);
      scale(false);
    };
    find('scale').onclick=find('full').onclick=()=>scale(!viewer.classList.contains('pg-magnified'));
    if(count>1){
      find('prev').onclick=()=>show(index-1);
      find('next').onclick=()=>show(index+1);
      viewer.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();show(index+(e.key==='ArrowRight'?1:-1));
      };
    }
    show(index);
    find('full').focus({preventScroll:true});
  };
}
