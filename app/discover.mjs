import {publicURL, readWeb, searchWeb} from './web.mjs';
import {decode, plainText, tokens} from './extract.mjs';

// The index addresses and backup product links are curated, not product text.
// They seed discovery even when a manufacturer's interactive listing is unavailable.
const makers = {
  renfert: {
    home:'https://www.renfert.com/en/products',
    category:/^\/en\/products\/(?:equipment|instruments|materials)\/[^/]+\/?$/i,
    product:/^\/en\/products\/(?:equipment|instruments|materials)\/[^/]+\/[^/]+\/?$/i,
    starter:[
      ['lay:art crystal','/en/products/instruments/mixing-trays/lay-art-crystal'],
      ['lay:art oasis','/en/products/instruments/mixing-trays/lay-art-oasis'],
      ['lay:art natural','/en/products/instruments/mixing-trays/lay-art-natural'],
      ['lay:art tropic','/en/products/instruments/mixing-trays/lay-art-tropic'],
      ['SIMPLEX 2 SX','/en/products/equipment/3d-filament-printing/simplex-2-sx'],
      ['SILENT XS','/en/products/equipment/dental-suction-units/silent-xs'],
      ['POWER steamer 1','/en/products/equipment/dental-steam-cleaners/power-steamer-1'],
      ['Renfert Polish','/en/products/materials/dental-polishing-agents/renfert-polish']
    ]
  },
  medesy: {
    home:'https://www.medesy.it/en/category/products/',
    category:/^\/en\/categories\/[^/]+\/?$/i,
    product:/^\/en\/products\/[^/]+\/?$/i,
    starter:[
      ['Photography mirror','/en/products/photography-mirror/'],
      ['Double-sided mirror','/en/products/double-sided-mirror/'],
      ['Periodontal probe with explorer','/en/products/periodontal-probe-with-explorer/'],
      ['Endodontic explorer','/en/products/endodontic-explorer/'],
      ['Extra-fine double-ended explorer','/en/products/extra-fine-double-ended-explorer/'],
      ['Surgical suture kit','/en/products/surgical-suture-kit/'],
      ['Bone curette kit','/en/products/bone-curette-kit/'],
      ['First visit kit','/en/products/first-visit-kit/']
    ]
  },
  vita: {
    home:'https://www.vita-zahnfabrik.com/index_en.html',
    product:/^\/(?:en\/(?:[^/]+\/)*[^/]+-\d+(?:,|%2C)27568\.html|pdb_[\w-]+_en(?:[,-]|%2C|\.html)[\w,%.+-]*)$/i,
    starter:[
      ['VITA LUMEX AC','/en/Veneering/All-ceramics/VITA-LUMEX-AC-87902,27568.html'],
      ['VITA ENAMIC','/en/CAD/CAM-fabrication/Single-tooth-restoration/VITA-ENAMIC-24970,27568.html'],
      ['VITA ENAMIC multiColor','/en/CAD/CAM-fabrication/Single-tooth-restoration/VITA-ENAMIC-multiColor-55319,27568.html'],
      ['VITA AMBRIA','/en/Press-technique/Pressing-material/VITA-AMBRIA-87934,27568.html']
    ]
  }
};
const size=100, categoryBatch=3;
const key=s=>String(s||'').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
const aliases={renfert:'renfert',renfertgmbh:'renfert',medesy:'medesy',medesysrl:'medesy',vita:'vita',vitadental:'vita',vitazahnfabrik:'vita'};
const makerFor=s=>makers[Object.hasOwn(aliases,key(s))?aliases[key(s)]:''];
const host=u=>u.hostname.replace(/^www\./,'');
const normalizeName=v=>plainText(v).slice(0,160);
const brandMatch=(s,brand)=>key(s).includes(key(brand)) || !!makerFor(brand)&&makerFor(s)===makerFor(brand);
const track=/^(utm_.*|gclid|fbclid|markierung|mc_cid|mc_eid|_pos|_sid|_ss)$/i;
function cleanLink(raw,base){
  if(typeof raw!=='string'||!raw.trim()||raw.length>2048||raw.trim().startsWith('#'))return null;
  try{
    const u=publicURL(new URL(decode(raw.trim()),base));
    for(const k of [...u.searchParams.keys()])if(track.test(k))u.searchParams.delete(k);
    if(/\.(pdf|docx?|xlsx?|jpe?g|png|gif|webp|svg|zip|csv|xml|mp4|js|css|exe)\/?$/i.test(u.pathname) ||
       /(?:^|\/)(cart|checkout|login|wishlist|my-account|blog|news|contact|downloads?|events?|privacy|register|login|account|support|search|logout|add-to-cart)(\/|$)/i.test(u.pathname) ||
       /^(?:.*&)?(?:add-to-cart|remove_item|action|token|password|session|access_token)=/i.test(u.search.slice(1)))return null;
    return u;
  }catch{return null}
}
function identity(u){
  return host(u)+u.pathname.replace(/%2C/ig,',').replace(/\/+$/,'')+u.search;
}
function productTitle(title,u){
  let name=normalizeName(title);
  if(!name||/^(?:more|learn more|view|view product|details|read more|see details|shop now|go to the product|discover more)$/i.test(name)){
    const slug=u.pathname.split('/').filter(Boolean).at(-1)||'';
    try{name=decodeURIComponent(slug)}catch{name=slug}
    name=normalizeName(name.replace(/\.html?$/i,'').replace(/[-_]+/g,' '));
  }
  return name;
}
function classify(u,official,strong=false){
  const path=u.pathname;
  if(official){
    if(official.product.test(path))return 'product';
    if(official.category?.test(path))return 'category';
    return '';
  }
  if(/\/(?:product-category|categor(?:y|ies)|collections|brands|catalogue?)\/[^/]+\/?$/i.test(path))return 'category';
  if(/\/(?:categories|category|products?|product-category|collections|brands|catalog(?:ue)?|shop|store|page|all|about|services|sales?|offers?|accessories)\/?$/i.test(path) && !u.searchParams.has('product_id'))return '';
  if(/\/page\/\d+\/?$/i.test(path)||path==='/'&&!u.searchParams.has('product_id'))return '';
  if(strong || /\/(?:products?|shop|p|dp|item|produkt|prod|goods|detail|product-detail)\/[^/]+\/?$/i.test(path)||
    u.searchParams.has('product_id'))return 'product';
  return '';
}
function nodeType(node,what){
  return [node?.['@type']].flat().some(t=>typeof t==='string' && t.split('/').pop()===what);
}
function listJSON(raw,accept){
  if(raw.length>2000000)return;
  let data;
  try{data=JSON.parse(raw.trim())}catch{return}
  let budget=10000;
  function visit(node,depth=0){
    if(--budget<0||depth>8||!node||typeof node!=='object')return;
    if(Array.isArray(node)){
      for(const child of node){if(budget<=0)break;visit(child,depth+1)}
      return;
    }
    if(nodeType(node,'ItemList') && Array.isArray(node.itemListElement)){
      for(const row of node.itemListElement){
        if(--budget<0)break;
        if(!row)continue;
        const p=row.item??row;
        if(p['@type'] && !['Product','ProductGroup','ListItem'].some(t=>nodeType(p,t)))continue;
        const brand=p.brand?.name||p.brand;
        accept({raw:typeof p==='string'?p:p.url||p['@id']||row.url,
          title:p.name||row.name,brand:typeof brand==='string'?brand:'',strong:true});
      }
    }
    for(const k of ['@graph','mainEntity','hasPart'])if(node[k])visit(node[k],depth+1);
  }
  visit(data);
}
function parsePage(html,base,brand,official){
  const products=new Map(), categories=new Map(), denied=new Set();
  let link=null,nextURL='';
  function accept({raw,title,strong=false,brand:declared,rel=''}){
    const u=cleanLink(raw,base);
    if(!u||host(u)!==host(base)||identity(u)===identity(base))return;
    const k=identity(u);
    if(/\bnext\b/i.test(rel)||/^(?:next(?: page)?|далеe|дараах|дараагийн хуудас|›|»|→)$/i.test(normalizeName(title))){
      const pageNum=u.searchParams.get('page')||u.searchParams.get('paged');
      if(!nextURL && (!pageNum||Number(pageNum)>Number(base.searchParams.get('page')||base.searchParams.get('paged')||1))) nextURL=u.href;
      return;
    }
    if(declared && !brandMatch(declared,brand)){denied.add(k);products.delete(k);return}
    if(denied.has(k))return;
    const kind=classify(u,official,strong);
    if(!kind)return;
    const name=productTitle(title,u);
    if(!name)return;
    const map=kind==='product'?products:categories;
    if(map.size<5000 && !map.has(k))map.set(k,{url:u.href,title:name});
  }
  function flush(){
    if(link){
      const {attrs:a,text}=link;
      accept({raw:a.href,title:text.trim()||a['aria-label']||a.title||link.alt,rel:a.rel,
        brand:a['data-brand'],strong:!!(a['data-product-id']||a['data-sku']||/(?:^|\s)(?:woocommerce-loop-product__link|product[-_](?:card|title|link)|product-item-link)\b/i.test(a.class||''))});
    }
    link=null;
  }
  for(const token of tokens(html)){
    if(typeof token==='string'){if(link&&link.text.length<500)link.text+=' '+token.slice(0,500);continue}
    const {tag,attrs:a}=token;
    if(tag==='script'&&/^application\/ld\+json\b/i.test(a.type||''))listJSON(token.body,accept);
    if(tag==='link'&&a&&/\bnext\b/i.test(a.rel))accept({raw:a.href,rel:a.rel});
    if(tag==='a'){flush();if(a?.href)link={attrs:a,text:''}}
    if(tag==='img'&&link&&a?.alt)link.alt=a.alt;
  }
  flush();
  return {products,categories:[...categories.values()],nextURL};
}
function starterProducts(official){
  return official.starter.map(([title,path])=>({title,url:new URL(path,official.home).href}));
}
function backup(official,warning){
  const items=starterProducts(official);
  return {items,source:official.home,nextURL:'',warning:warning+' Showing saved manufacturer links only. Recheck each page online.'};
}
// The live catalogue is a bounded page. An otherwise working first page
// can omit a requested product in a later section. Keep the curated public
// URLs available as candidates. Product facts must come from the supplier.
export function knownProducts(brand){
  const official=makerFor(brand);
  return official?starterProducts(official):[];
}
async function webCandidates(brand,search){
  const found=await search('"'+brand.replaceAll('"','')+'" products','warehouse');
  const seen=new Set(),items=[];
  for(const row of found.slice(0,size)){
    const u=cleanLink(row.url);
    if(!u || !brandMatch([row.title,u.hostname,u.pathname].join(' '),brand) || seen.has(identity(u)))continue;
    const strong=/\d/.test(row.title) || /\.html?$/i.test(u.pathname);
    if(classify(u,null,strong)!=='product')continue;
    const title=productTitle(row.title,u);
    if(!title)continue;
    seen.add(identity(u));items.push({title,url:u.href});
  }
  const warning=items.length?'Web matches only. Check each brand, seller and product before import.':'No clear product links. Paste the brand’s catalogue page.';
  return {items,source:'Web search',nextURL:'',warning,...(!items.length?{fallback:'google'}:{})};
}

export async function discoverBrand({brand,catalogURL='',page=1},{read=readWeb,search=searchWeb}={}){
  if(typeof brand!=='string'||brand.trim().length<2||brand.length>100||!key(brand)||/[\u0000-\u001f]|:\/\//.test(brand))throw new Error('Enter a brand name with 2–100 characters.');
  brand=brand.trim();
  if(typeof catalogURL!=='string'||catalogURL.length>2048)throw new Error('Use a public catalogue link.');
  catalogURL=catalogURL.trim();
  const known=makerFor(brand);
  if(!catalogURL&&!known){
    try{return await webCandidates(brand,search)}
    catch(error){
      if(error?.fallback!=='google'&&error?.status!==202)throw error;
      const reason=error?.fallback==='google'&&error.reason||'Automated search is temporarily paused.';
      const warning=reason+' Choose Google or paste the manufacturer catalogue URL.';
      return {items:[],source:'Web search',nextURL:'',fallback:'google',warning};
    }
  }
  const root=publicURL(catalogURL||known.home);
  const official=known&&host(root)===host(new URL(known.home))?known:null;
  const mainIndex=official&&identity(root)===identity(new URL(official.home));
  // A fragment carries only local progress, never a new parameter sent to a store.
  const cursor=/#oy-batch=(\d{1,4}),(\d{1,4})$/.exec(catalogURL);
  const start=cursor?Number(cursor[1]):!catalogURL&&Number.isInteger(page)&&page>1&&page<=1667?(page-1)*categoryBatch:0;
  const offset=cursor?Number(cursor[2]):0;
  let first;
  try{first=await read(root.href)}
  catch(error){
    if(mainIndex && !start&&!offset)return backup(official,'The live catalogue could not be reached.');
    throw error;
  }
  const base=publicURL(first.url||root.href);
  if(host(base)!==host(root))throw new Error('The catalogue moved to another site. Enter its final manufacturer link.');
  const parsed=parsePage(first.text,base,brand,official);
  const scanSections=mainIndex||!parsed.products.size||start>0;
  const categories=scanSections?parsed.categories:[];
  const products=start?new Map():parsed.products;
  let failed=0;
  for(const cat of categories.slice(start,start+categoryBatch)){
    try{
      const pageResult=await read(cat.url);
      const final=publicURL(pageResult.url||cat.url);
      if(host(final)!==host(base)){failed++;continue}
      if(classify(final,official)==='product'){
        products.set(identity(final),{url:final.href,title:cat.title});
        continue;
      }
      const sub=parsePage(pageResult.text,final,brand,official);
      for(const [k,p] of sub.products){
        if(start && parsed.products.has(k))continue;
        if(official===makers.renfert&&!publicURL(p.url).pathname.startsWith(final.pathname.replace(/\/?$/,'/')))continue;
        if(!products.has(k))products.set(k,p);
      }
    }catch{failed++}
  }
  const items=[...products.values()].slice(offset,offset+size);
  let nextURL=parsed.nextURL;
  if(start+categoryBatch<categories.length)nextURL=root.href+'#oy-batch='+(start+categoryBatch)+',0';
  if(offset+size<products.size)nextURL=root.href+'#oy-batch='+start+','+(offset+size);
  if(!items.length&&mainIndex&&!start&&!offset){
    return {...backup(official,'No direct product links were readable in this batch.'),nextURL};
  }
  const notes=['Partial catalogue. Check the manufacturer and exact variant for each result.'];
  if(!official)notes.push('Supplier listings may include other brands.');
  if(failed)notes.push(failed+' section(s) could not be read.');
  if(!items.length)notes.push(nextURL?'Try the next batch.':'No product pages found. Try a more specific category URL.');
  return {items,source:base.href,nextURL,warning:notes.join(' ')};
}
