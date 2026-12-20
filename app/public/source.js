// Only the isolated desktop browser can return page contents. An ordinary
// browser opens a normal new tab and the user pastes a public link or image.
export function googleURL(terms,images=false){
  const q=String(terms||'').trim().replace(/\s+/g,' ').slice(0,500);
  if(!q)throw Error('Enter a product, brand or reference first.');
  return 'https://www.google.com/search?'+(images?'udm=2&':'')+'q='+encodeURIComponent(q);
}
export function safeURL(input,max=2048){
  let url;
  try{url=new URL(input)}catch{throw Error('Choose a public HTTPS page.')}
  if(url.href.length>max||url.protocol!=='https:'||url.port||url.username||url.password||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)||
    /\.(local|internal|localhost|lan|home|intranet|corp|test|onion|invalid|arpa|localdomain)$/i.test(url.hostname))
    throw Error('Use a complete public HTTPS supplier link.');
  return url.href;
}
export const insideBrowser=()=>!!window.chrome?.webview?.postMessage;
let picking=false;
export async function pickSource(input,mode='product'){
  const url=safeURL(input,8192);
  const desktop=window.chrome?.webview;
  if(!desktop?.postMessage){
    window.open(url,'_blank','noopener,noreferrer');
    return null;
  }
  if(picking)throw Error('Finish choosing the source in the browser first.');
  const id=crypto.randomUUID();
  picking=true;
  try{
    const result=await new Promise((resolve,reject)=>{
      const stop=()=>{clearTimeout(timer);desktop.removeEventListener('message',receive)};
      const receive=event=>{
        if(typeof event.data!=='string'||!event.data.startsWith(id+'\n'))return;
        stop();
        try{resolve(JSON.parse(event.data.slice(id.length+1)))}catch{reject(Error('The browser returned an unreadable selection.'))}
      };
      const timer=setTimeout(()=>{stop();reject(Error('The source selection expired. Open the search again.'))},1200000);
      desktop.addEventListener('message',receive);
      try{desktop.postMessage({id,mode,url})}catch(e){stop();reject(e)}
    });
    if(!result)return null;
    if(result.failed)throw Error('The built-in browser could not open. Use your usual browser and paste the supplier link or photo.');
    if(mode==='photo'){
      if(typeof result.screenshot!=='string'||result.screenshot.length>10800000||!result.screenshot.startsWith('data:image/png;base64,'))throw Error('The captured photo is too large. Zoom out or copy it instead.');
      return {screenshot:result.screenshot};
    }
    if(typeof result.html!=='string'||result.html.length>1000000||!result.html.trim())throw Error('Select a loaded supplier page.');
    return {url:safeURL(result.url),html:result.html,selection:String(result.selection||'').slice(0,5000),title:String(result.title||'').slice(0,160)};
  }finally{picking=false}
}
