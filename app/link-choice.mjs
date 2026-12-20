import {productSearch} from './search.mjs';
import {discoverBrand,knownProducts} from './discover.mjs';
import {publicURL,readWeb} from './web.mjs';

const makers=new Map([['renfert','renfert.com'],['medesy','medesy.it'],['vita','vita-zahnfabrik.com']]);
const skip=new Set('the and of for by with a an ref reference sku code model number item dental dentistry product'.split(' '));
const units=new Set('mm cm ml l g mg kg pcs pack box bottle tube syringe tip'.split(' '));
const number=/^\d+(?:\.\d+)?$/;
const words=text=>(String(text||'').normalize('NFKC').toLowerCase()
  .replace(/(?<=\d),(?=\d)/g,'.').replace(/(\d)\s*(?:[x×*✕]|by)\s*(?=\d)/g,'$1 x ')
  .replace(/毫米/g,' mm ').replace(/厘米/g,' cm ').replace(/毫升/g,' ml ')
  .replace(/(?<=\d)\s*[支片个只]/g,' pcs ').replace(/盒/g,' box ')
  .match(/\p{L}+|\d+(?:\.\d+)?/gu)||[])
  .map(s=>s.replace(/^(pc|pieces?|pcs|ct)$/,'pcs').replace(/^(\w{3,}(?:ch|sh|ss|x))es$/,'$1').replace(/^([a-z]{3,}[^s])s$/,'$1'));
const contiguous=(list,seq)=>list.some((_,i)=>seq.every((w,j)=>list[i+j]===w));
const contains=(list,w)=>list.includes(w)||(/\p{Script=Han}/u.test(w)&&list.some(s=>s.includes(w)));
const makerOf=host=>[...makers].find(([,domain])=>host===domain||host.endsWith('.'+domain))?.[0]||'';
function supplier(input){
  const u=publicURL(input);
  if(/(^|\.)(google|googleusercontent|gstatic|bing|duckduckgo|baidu|youtube|facebook|instagram|pinterest)\./i.test(u.hostname)
    ||/\.(?:pdf|docx?|csv|xlsx?|zip|xml|js|png|jpe?g|bmp|gif|webp|avif|svg|mp4|exe)\/?$/i.test(u.pathname)
    ||/\/(?:cart|checkout|login|account|register|search|logout|sign-in|add-to-cart)(?:\/|$)/i.test(u.pathname)
    ||[...u.searchParams.keys()].some(k=>/^(?:add-to-cart|action|session|password|token|access_token|api_key)$/i.test(k)))
    throw Error('Use a public supplier product page.');
  return u;
}
function query(input){
  if(typeof input!=='string'||/[\x00-\x1f\x7f]/.test(input))throw Error('Enter one product name or HTTPS link per line.');
  const term=input.trim();
  if(/^https:\/\//i.test(term)&&!/\s/.test(term))return {url:supplier(term).href};
  if(/:\/\/|\/\/|\\|@|(?:https?|javascript|file|data|mailto):|(?:^|\s)(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\s|\/|[?#:]|$)|(?:^|\s)\d{1,3}(?:\.\d{1,3}){3}\b/i.test(term))
    throw Error('Enter only a product name or a full public HTTPS link.');
  if(!term||term.length>190)throw Error('Use a product name or reference of up to 190 characters.');
  const tokens=words(term);
  const maker=tokens.find(x=>makers.has(x));
  const keys=[...new Set(tokens.filter((w,i)=>!skip.has(w)&&w!=='x'&&
    !(units.has(w)&&(number.test(tokens[i-1])||units.has(tokens[i-1])))&&w!==maker))];
  if(!keys.length)throw Error('Include a product or reference. To import a whole brand use Find by brand.');
  return {term,tokens,maker,keys};
}

// Treat listed sizes and part numbers as full sequences. A tray described as
// 190 x 260 mm, or a 200 count refill, cannot satisfy 90 x 260 mm or 20 pcs.
function constraints(term,tokens){
  const groups=[];
  for(let i=0;i<tokens.length;i++){
    if(!number.test(tokens[i]))continue;
    let j=i;
    while(tokens[j+1]==='x'&&number.test(tokens[j+2]))j+=2;
    const unit=units.has(tokens[j+1])?tokens[++j]:null;
    groups.push({seq:tokens.slice(i,j+1),unit});
    i=j;
  }
  for(const hit of term.matchAll(/(?:\b(?:ref(?:erence)?|sku|model)\s*[:#.]?\s*|\b(?=[a-z]{1,8}-?\d)|\b(?=\d+\/\d))[a-z\d]+(?:[-/][a-z\d]+)*\b/gi)){
    const seq=words(hit[0]).filter(w=>!['ref','reference','sku','model'].includes(w));
    if(seq.length>1&&seq.some(w=>number.test(w))&&seq[0]!=='x')groups.push({seq});
  }
  return groups;
}
export function fitsQuery(term,item){
  try{
    const q=query(term);
    if(q.url)return true;
    const brand=words(item.brand),title=words(item.title),sku=words(item.sku),ref=words(item.ref);
    let official='';
    try{official=makerOf(publicURL(item.url).hostname)}catch{}
    const front=[...title,...brand,...sku,...ref];
    if(q.maker&&!front.includes(q.maker)&&official!==q.maker)return false;
    if(q.maker&&brand.length&&!brand.includes(q.maker)&&brand.some(w=>makers.has(w)&&w!==q.maker))return false;
    const areas=[title,sku,ref,brand,...[item.source,item.description,item.dimensions,item.packaging,item.packFacts].filter(Boolean).map(words)];
    if(!q.keys.every(w=>areas.some(list=>contains(list,w))))return false;
    // A passing mention in a description alone is insufficient.
    const names=q.keys.filter(w=>!number.test(w));
    if(!(names.length?names:q.keys).some(w=>contains(front,w)))return false;
    for(const {seq,unit} of constraints(q.term,q.tokens)){
      if(!areas.some(a=>contiguous(a,seq)))return false;
      if(unit&&title.includes(unit)&&!contiguous(title,seq))return false;
    }
    return true;
  }catch{return false}
}

export async function sourceChoices(term,{search,read=readWeb,stop=()=>false}={}){
  const q=query(term);
  if(stop())return [];
  if(q.url)return [{url:q.url,title:''}];
  const cards=new Map();
  const groups=constraints(q.term,q.tokens);
  const names=q.keys.filter(w=>!number.test(w)&&!groups.some(g=>g.seq.includes(w)));
  function add(item){
    let u;
    try{u=supplier(item.url)}catch{return}
    if((u.pathname==='/'&&!u.search)||/\/(?:catalogue?|categories|collections|products?|shop|brands)\/?$/i.test(u.pathname))return;
    for(const k of [...u.searchParams.keys()])if(/^(?:utm_.*|gclid|fbclid|mc_cid|mc_eid)$/i.test(k))u.searchParams.delete(k);
    const key=u.hostname.replace(/^www\./,'')+u.pathname.replace(/\/+$/,'')+u.search;
    if(cards.has(key))return;
    const official=q.maker&&makerOf(u.hostname)===q.maker;
    const title=String(item.title||'').slice(0,160);
    const front=words(title);
    let slug=u.pathname;
    try{slug=decodeURIComponent(slug)}catch{}
    const text=words(title+' '+slug);
    const hits=q.keys.filter(w=>contains(text,w));
    // Search titles often omit the size or SKU. Verify those against the
    // actual page before allowing a draft, never from a query or URL.
    const named=names.filter(w=>hits.includes(w)).length;
    const ref=hits.some(w=>/^\d{4,}$/.test(w))||
      groups.some(({seq,unit})=>!unit&&seq.length>1&&!seq.includes('x')&&contiguous(text,seq));
    if(!hits.length||names.length&&named<Math.min(names.length,3)&&!ref)return;
    if(groups.some(({seq,unit})=>unit&&front.includes(unit)&&!contiguous(front,seq)))return;
    const score=(official?5:0)+hits.length*2+q.keys.filter(w=>contains(front,w)).length+
      (hits.length===q.keys.length?8:0)+(contiguous(front,q.tokens)?3:0)-Math.min(3,front.length*.05);
    cards.set(key,{url:u.href,title,score});
  }
  const result=await productSearch({query:q.term},{search});
  if(stop())return [];
  result.items.forEach(add);
  if(q.maker&&![...cards.values()].some(c=>makerOf(new URL(c.url).hostname)===q.maker&&fitsQuery(q.term,c))){
    const cache=new Map();
    const once=url=>{
      if(stop())throw Error('Stopped.');
      if(!cache.has(url))cache.set(url,Promise.resolve().then(()=>read(url)));
      return cache.get(url);
    };
    try{(await discoverBrand({brand:q.maker},{read:once,search})).items.forEach(add)}catch{}
    if(!stop())knownProducts(q.maker).forEach(add);
  }
  if(stop())return [];
  if(!cards.size)throw Object.assign(Error(result.items.length?'No matching supplier page. Choose Google or paste a supplier URL.':
    (result.warning||'No supplier pages found. Choose Google or paste a supplier URL.')),{fallback:'google'});
  return [...cards.values()].sort((a,b)=>b.score-a.score).slice(0,4).map(({url,title})=>({url,title}));
}
