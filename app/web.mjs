import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP, BlockList } from 'node:net';
import { extractProduct, plainText } from './extract.mjs';

const blocked = new BlockList();
for (const [ip, bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],
  ['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]]) blocked.addSubnet(ip, bits);
export const publicAddress = (address) => isIP(address)===4 && !blocked.check(address);
export function publicURL(input) {
  let url;
  try { url = new URL(String(input).trim()) } catch { throw new Error('Enter a complete HTTPS product link.') }
  if (url.href.length>2048 || url.protocol!=='https:' || url.port || url.username || url.password ||
      isIP(url.hostname) || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
      /\.(local|internal|localhost|lan|home|onion|invalid)$/i.test(url.hostname))
    throw new Error('Use a public HTTPS page without credentials or a custom port.');
  url.hash = '';
  return url;
}
async function resolveIP(host) {
  let timeout;
  try {
    const ips = await Promise.race([
      lookup(host,{family:4,all:true}),
      new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('DNS timeout')),6000)})
    ]);
    if(!ips.length || !ips.every(r=>publicAddress(r.address))) throw new Error('Non-public address');
    return ips[0].address;
  } catch { throw new Error('Cannot reach '+host+'. Check internet access or use a different public page.') }
  finally { clearTimeout(timeout) }
}
export const photoByteLimit = 8_000_000;
export function readWeb(input, headers={}, hops=0) {
  return readResource(input,headers,hops,false);
}
export function readRaster(input) {
  return readResource(input,{},0,true);
}
// A 202 has no final result yet. Retry a pending GET once, never retry a
// challenge or a long delay, and never treat an interstitial as a product.
const challenge=/<title[^>]*>\s*(?:just a moment|attention required|access denied|verify (?:you are|that you are)|security (?:check|verification)|captcha|robot check)|id=["']challenge-form|class=["']anomaly-modal|\/challenge-platform\/h\/[bg]\/orchestrate|<form[^>]*id=["'](?:challenge|captcha)-form/i;
export function checkPage(text){
  if(challenge.test(text.slice(0,160000)))
    throw Object.assign(Error('This website needs browser verification. Open it in the browser, then select the supplier page or paste a photo.'),{challenge:true});
}
function responseError(url,status,photo,after){
  const host=url.hostname;
  const name=/(^|\.)duckduckgo\.com$/.test(host)||host==='api.search.brave.com'?'Search provider':photo?'Photo host':'Page';
  const action=name==='Search provider'?'Use Google search.':photo?'Use Capture photo or paste a copied image.':'Use Open in browser to select the loaded page.';
  const reason=status===202?'did not return the content yet':status===429?'is limiting requests':status===403?'refused this request':'could not send the content';
  const error=Error(name+' '+host+' '+reason+' (HTTP '+status+'). '+action);
  error.status=status;
  if(after!=null){
    const ms=/^\d+$/.test(after)?Number(after)*1000:Date.parse(after)-Date.now();
    if(Number.isFinite(ms)&&ms>0)error.retryAfterMs=ms;
  }
  return error;
}
export async function pendingPage(request,url,photo=false,sleep=ms=>new Promise(done=>setTimeout(done,ms))){
  let result=await request();
  if(result.pending){
    if(challenge.test(result.preview||''))throw responseError(url,202,photo,result.after);
    const retryAfter=result.after;
    const ms=retryAfter==null?950:/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now();
    if(!Number.isFinite(ms)||ms>4000)throw responseError(url,202,photo,result.after);
    await sleep(Math.max(ms,600));
    result=await request();
    if(result.pending)throw responseError(url,202,photo,result.after);
  }
  if(!photo&&result.text)checkPage(result.text);
  return result;
}
async function readResource(input,headers,hops,photo) {
  const url=publicURL(input), ip=await resolveIP(url.hostname);
  const maxBytes=photo?photoByteLimit:4_000_000;
  const accept=photo?'image/jpeg,image/png,image/webp':'text/html,application/json,*/*;q=0.1';
  const response=await pendingPage(()=>new Promise((resolve,reject)=>{
    const req=https.get(url,{agent:false,family:4,lookup:(_host,_options,cb)=>cb(null,ip,4),
      signal:AbortSignal.timeout(14000),
      headers:{'User-Agent':'OyudentProductAssistant/1.0 (public product research)',Accept:accept,'Accept-Encoding':'identity','Accept-Language':'en-US,en;q=0.9',...headers}
    },res=>{
      const status=res.statusCode;
      if ([301,302,303,307,308].includes(status) && res.headers.location) {
        resolve({location:res.headers.location});res.destroy();return;
      }
      if(status===202){
        // Do not poll a search endpoint. Leave the user free to choose an
        // interactive search or open a supplier page directly.
        if(url.hostname==='html.duckduckgo.com'||url.hostname==='api.search.brave.com'){
          reject(responseError(url,status,photo,res.headers['retry-after']));res.destroy();return
        }
        let preview='';
        function finish(){resolve({pending:true,after:res.headers['retry-after'],preview});res.destroy()}
        res.on('error',()=>reject(responseError(url,202,photo)));
        res.on('data',buf=>{preview+=buf.toString('utf8');if(preview.length>=32000)finish()});
        res.once('end',finish);return;
      }
      if(status!==200) {reject(responseError(url,status,photo,res.headers['retry-after']));res.destroy();return}
      const type=res.headers['content-type']||'text/html';
      if(photo && !/^(?:image\/(?:jpe?g|png|webp)|application\/octet-stream)$/i.test(type.split(';')[0].trim())){
        reject(new Error('Only JPEG, PNG or WebP photos are supported.'));res.destroy();return;
      }
      if(!photo && !/^(text\/(html|plain)|application\/(json|xhtml\+xml))/i.test(type)){
        reject(new Error('Please use an HTML product page.'));res.destroy();return;
      }
      const oversize=()=>{reject(new Error(photo?'Photo exceeds 8 MB.':'Page exceeds 4 MB. Choose a smaller page.'));res.destroy()};
      if(Number(res.headers['content-length'])>maxBytes){oversize();return}
      let len=0;const chunks=[];
      res.on('error',()=>reject(new Error('Page transfer failed.')));
      res.on('data',d=>{
        if((len+=d.length)>maxBytes)oversize();
        else chunks.push(d)
      });
      res.on('end',()=>{
        if(photo){
          const bytes=Buffer.concat(chunks);
          const fmt=/^application\/octet-stream/i.test(type)?
            (bytes[0]===0xff?'image/jpeg':bytes[0]===137?'image/png':'image/webp'):type.replace(/^image\/jpg\b/i,'image/jpeg');
          resolve({url:url.href,bytes,type:fmt});return
        }
        const encoding=/charset=["']?([\w-]+)/i.exec(type)?.[1]||'utf-8';
        let decoder;try{decoder=new TextDecoder(encoding)}catch{decoder=new TextDecoder()}
        resolve({url:url.href,text:decoder.decode(Buffer.concat(chunks))})
      })
    });
    req.on('error',()=>reject(new Error('The site did not respond securely in time. Try another source.')));
  }),url,photo);
  if(response.location){
    if(hops>=3 || Object.keys(headers).length) throw new Error('Open the final product URL directly.');
    return readResource(new URL(response.location,url),{},hops+1,photo)
  }
  return response;
}
export function searchLinks(items) {
  const seen=new Set(), out=[];
  for(const item of items){
    try {
      const url=publicURL(item.url).href,title=plainText(item.title).slice(0,180);
      if(!title || seen.has(url)) continue;
      seen.add(url);out.push({url,title});
      if(out.length===8)break;
    } catch {}
  }
  return out
}
export function parseDDG(html) {
  const items=[];
  for (const m of html.matchAll(/<a\b([^>]{1,4000})>([\s\S]{1,1500}?)<\/a>/gi)) {
    if(!/\bresult__a\b/.test(m[1]))continue;
    const href=/\bhref=["']([^"']+)["']/i.exec(m[1])?.[1]?.replaceAll('&amp;','&');
    if(!href)continue;
    try {
      const u=new URL(href,'https://html.duckduckgo.com');
      items.push({title:m[2],url:/(^|\.)duckduckgo\.com$/.test(u.hostname)?u.searchParams.get('uddg'):u.href});
    } catch {}
  }
  return searchLinks(items)
}
// Per-process session. Never serialize or persist a search credential. A
// provider pause does not affect links, manufacturer pages or photo requests.
export function createWebSearch({read=readWeb,clock=Date.now,envKey=process.env.BRAVE_SEARCH_API_KEY}={}){
  const inherited=String(envKey||'').trim();
  let session='',ddgUntil=0,braveUntil=0,generation=0;
  function status(){
    const brave=!!(session||inherited);
    return {provider:brave?'Brave':'DuckDuckGo',sessionKey:!!session,paused:clock()<(brave?braveUntil:ddgUntil)};
  }
  function configure(key){
    if(typeof key!=='string'||key.length>1024||/[\x00-\x1f\x7f]/.test(key)||/[^\x21-\x7e]/.test(key.trim()))
      throw Error('Enter a valid Brave Search API key.');
    const value=key.trim();
    if(value!==session){session=value;generation++;braveUntil=0}
    return status();
  }
  function manual(reason){
    return Object.assign(Error(reason+' Choose Google or paste a supplier product link.'),{fallback:'google',reason});
  }
  async function search(term,mode){
    const query=String(term??'').trim();
    if(query.length<2||query.length>200)throw Error('Search with a product name or reference (2-200 characters).');
    const q=encodeURIComponent(query+(mode==='product'?'':mode==='watch'?' buy price':' manufacturer product specifications'));
    const key=session||inherited,version=generation;
    const {provider,paused}=status();
    const hold=provider+' is temporarily paused.';
    if(paused)throw manual(hold);
    let items;
    try{
      if(key){
        const {text}=await read('https://api.search.brave.com/res/v1/web/search?count=8&text_decorations=false&q='+q,
          {'X-Subscription-Token':key,Accept:'application/json'});
        items=searchLinks(JSON.parse(text)?.web?.results||[])
          .filter(row=>!row.title.includes(key)&&!row.url.includes(key)&&!row.url.includes(encodeURIComponent(key)));
      }else{
        const {text}=await read('https://html.duckduckgo.com/html/?q='+q);
        checkPage(text);
        items=parseDDG(text);
      }
    }catch(e){
      // Keep the rest of a batch moving without repeatedly hitting a blocked
      // search provider. Never expose remote error bodies or request headers.
      const denied=key&&[401,403].includes(e?.status);
      const restricted=denied||e?.challenge||[202,403,429].includes(e?.status);
      const deadline=clock()+Math.max(restricted?30*60_000:60_000,Number(e?.retryAfterMs)||0);
      if(!key)ddgUntil=Math.max(ddgUntil,deadline);
      else if(version===generation)braveUntil=Math.max(braveUntil,deadline);
      throw manual(denied?'Brave rejected the key. Check the API key or plan.':hold);
    }
    if(!items.length)throw manual('No readable search results.');
    return items;
  }
  return {search,configure,status};
}
export const searchWeb=createWebSearch().search;
// An exact, named variant is preferable to any generic minimum or accessory price.
export async function shopify(url,html,read=readWeb) {
  const u=publicURL(url), m=/^(.*\/)products\/([\w-]+)\/?$/.exec(u.pathname);
  if(!m || !/cdn\.shopify\.com|Shopify\.shop|shopify-section/i.test(html))return null;
  const base=u.origin+m[1].replace(/collections\/[\w-]+\/$/,'');
  const productURL=base+'products/'+m[2]+'.js';
  const currencyURL=base+'cart.js';
  const [a,b]=await Promise.all([read(productURL),read(currencyURL)]);
  if(a.url!==productURL || b.url!==currencyURL)throw new Error('Store redirected its price feed. Use the local store link.');
  const prod=JSON.parse(a.text), currency=JSON.parse(b.text).currency;
  const variantId=u.searchParams.get('variant');
  if(!Array.isArray(prod.variants) || prod.handle!==m[2] || typeof currency!=='string' || !Intl.supportedValuesOf('currency').includes(currency)) throw new Error('No verified store data.');
  const choices=prod.variants.filter(v=>Number.isSafeInteger(v.id)&&Number.isSafeInteger(v.price)&&v.price>0);
  const variant=variantId?choices.find(v=>String(v.id)===variantId):prod.variants.length===1 && choices.length===1?choices[0]:null;
  if(variantId && !variant)throw new Error('This store variant is no longer available.');
  const variantLinks=choices.slice(0,50).map(v=>({title:String(v.title).slice(0,150),url:u.origin+u.pathname+'?variant='+v.id}));
  if(!variant)return {price:null,currency:'',variantLinks,priceSource:'Select the exact variant'};
  return {price:variant.price/100, currency,availability:variant.available===true?'InStock':'OutOfStock',
    title:[prod.title,variant.title!=='Default Title'?variant.title:''].filter(Boolean).join(' · ').slice(0,250),
    sku:String(variant.sku||'').slice(0,120),priceSource:'Store variant',variantLinks:[]}
}
export async function inspect(input,mode,read=readWeb){
  const {url,text}=await read(input);
  const product=extractProduct(text,url);
  const data={...product,url,checked:new Date().toISOString()};
  if(mode==='warehouse'&&product.packFacts)data.description=[product.description,product.packFacts].filter(Boolean).join('\n').slice(0,5000);
  if(mode==='watch') {
    let specific;
    try { specific=await shopify(url,text,read) } catch(e){
      if(new URL(url).searchParams.has('variant'))throw new Error('Could not verify the selected variant. No price recorded.');
      if(!product.price)throw new Error('Store price unavailable. Open the exact variant or choose another shop.')
    }
    if(specific)Object.assign(data,specific)
  }
  return data;
}
