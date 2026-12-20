// Only read File objects from a user-initiated paste or drop. Never fetch links or read HTML.
const mounts=new WeakMap();
const limit=8_000_000;
const formats={
  'image/png':'image/png','image/jpeg':'image/jpeg','image/jpg':'image/jpeg',
  'image/webp':'image/webp','image/bmp':'image/bmp','image/x-ms-bmp':'image/bmp'
};

function localFiles(transfer){
  if(!transfer)return [];
  // Some Windows clipboard providers expose files only through DataTransferItem.
  const files=Array.from(transfer.files||[]);
  if(files.length)return files;
  return Array.from(transfer.items||[])
    .filter(item=>item.kind==='file')
    .map(item=>item.getAsFile()).filter(Boolean);
}

async function prepare(file,doc){
  const original=(file.type||'').toLowerCase();
  if(!Object.hasOwn(formats,original)||/\.svgz?$/i.test(file.name||''))
    throw new Error('Use a JPEG, PNG, WebP or BMP image.');
  if(!file.size||file.size>limit)throw new Error('Each photo must be under 8 MB.');
  const type=formats[original];
  if(type!=='image/bmp'){
    if(type===original)return file;
    return new File([file],file.name||'photo.jpg',{type});
  }

  // Windows bitmap pastes need a PNG before the regular warehouse uploader can use them.
  const bytes=await file.slice(0,26).arrayBuffer();
  if(bytes.byteLength<26)throw new Error('Incomplete bitmap. Copy the photo again.');
  const data=new DataView(bytes);
  const width=data.getInt32(18,true),height=Math.abs(data.getInt32(22,true));
  if(data.getUint16(0)!==0x424d||width<=0||!height||width*height>16_000_000||width>8192||height>8192)
    throw new Error('This bitmap is unsupported. Try a smaller PNG.');
  let bitmap;
  try{
    bitmap=await createImageBitmap(file);
    if(bitmap.width!==width||bitmap.height!==height)throw new Error();
    const canvas=doc.createElement('canvas');
    canvas.width=width;canvas.height=height;
    canvas.getContext('2d').drawImage(bitmap,0,0);
    const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!png?.size||png.size>limit)throw new Error();
    return new File([png],'clipboard.png',{type:'image/png'});
  }catch{throw new Error('Could not convert this bitmap. Try a PNG under 8 MB.')}
  finally{bitmap?.close()}
}

export function mountPaste({host,add,form}){
  const doc=host.ownerDocument;
  mounts.get(doc)?.();
  const controller=new AbortController();
  const {signal}=controller;
  host.innerHTML=`<div class="pastePhoto">
    <button type="button" aria-keyshortcuts="Control+V Meta+V" aria-describedby="pastePhotoHint">
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">
        <rect x="8" y="2" width="8" height="5" rx="1.5"/><path d="M8 4H5a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-3M7 18l3-3 2 2 3-4 2 3"/><circle cx="9" cy="11" r=".8"/>
      </svg>
      <span>Paste photo</span><kbd>Ctrl + V</kbd>
    </button>
    <span id="pastePhotoHint">Copy an image or screenshot, then press Ctrl + V here. You can also drop photos.</span>
    <span class="pasteStatus" role="status" aria-live="polite" aria-atomic="true"></span>
  </div>`;
  const zone=host.querySelector('.pastePhoto');
  const button=zone.querySelector('button'), status=zone.querySelector('.pasteStatus');
  const connected=()=>!signal.aborted&&form.isConnected&&zone.isConnected&&host.contains(zone);
  const active=()=>connected()&&!form.closest('[hidden],[inert]')&&!doc.querySelector('dialog[open]');
  let busy=false;
  function tell(message,tone=''){
    if(!connected())return;
    status.dataset.tone=tone;
    status.textContent=message;
  }
  async function attach(files){
    if(busy){tell('Please wait until the current photos finish.');return}
    if(!files.length){tell('Choose Copy image from the website menu or drop an image file.','error');return}
    if(files.length>10){tell('Choose up to 10 photos at once.','error');return}
    busy=true;
    button.setAttribute('aria-busy','true');
    let saved=0;
    const errors=new Set();
    try{
      for(const [i,file] of files.entries()){
        if(!connected())return;
        tell('Adding photo '+(i+1)+' of '+files.length+'…');
        try{
          const image=await prepare(file,doc);
          if(!connected())return;
          if(await add(image)===false)errors.add('Check for duplicate photos or the 10-photo limit.');
          else saved++;
        }catch(error){
          errors.add(error?.message||'Could not add this photo. Try again.');
        }
      }
      const added=saved?(saved===1?'1 photo added.':saved+' photos added.')+' Save the product to keep changes.':'';
      tell([added,...errors].filter(Boolean).join(' '),errors.size?'error':'ok');
    }finally{busy=false;button.removeAttribute('aria-busy')}
  }
  button.addEventListener('click',()=>{
    button.focus();
    if(!busy)tell('Ready. Press Ctrl + V to paste your copied photo.');
  },{signal});
  doc.addEventListener('paste',event=>{
    if(!active()||event.defaultPrevented)return;
    const target=event.target;
    if(target?.isContentEditable||target?.closest?.('input,textarea,select,[contenteditable],[role="textbox"]'))return;
    if(target!==doc&&target!==doc.body&&target!==doc.documentElement&&!form.contains(target)&&!zone.contains(target))return;
    const files=localFiles(event.clipboardData);
    if(!files.length){if(zone.contains(target))tell('Copy a photo or screenshot first.','error');return}
    if(!zone.contains(target)&&!files.some(f=>f.type?.startsWith('image/')))return;
    event.preventDefault();
    void attach(files);
  },{signal});
  for(const name of ['dragenter','dragover']){
    zone.addEventListener(name,event=>{
      event.preventDefault();
      if(!active())return;
      if(event.dataTransfer)event.dataTransfer.dropEffect='copy';
      zone.classList.add('isOver');
    },{signal});
  }
  zone.addEventListener('dragleave',event=>{
    if(!zone.contains(event.relatedTarget))zone.classList.remove('isOver');
  },{signal});
  zone.addEventListener('drop',event=>{
    event.preventDefault();event.stopPropagation();
    zone.classList.remove('isOver');
    if(active())void attach(localFiles(event.dataTransfer));
  },{signal});
  const watcher=new MutationObserver(()=>{if(!connected())dispose()});
  function dispose(){
    watcher.disconnect();
    controller.abort();
    if(mounts.get(doc)===dispose)mounts.delete(doc);
  }
  mounts.set(doc,dispose);
  watcher.observe(doc.documentElement,{childList:true,subtree:true});
  return dispose;
}
