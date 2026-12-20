import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tokens, decode } from './extract.mjs';
import { publicURL, readRaster, photoByteLimit } from './web.mjs';

const otherArtwork=/(?:^|[^\p{L}\d])(?:logos?|icons?|favicon|avatar|sprite|placeholder|spacer|pixel|tracking|no[-_ ]?(?:image|photo|picture)|payment|social|flags?|badges?|loading|spinner|banner|related|similar|suggested|upsells?|cross[-_ ]?sells?|recommend(?:ed|ations?)?|recently[-_ ]?viewed|advert(?:ising|isement)?|reviews?|breadcrumb|certificates?|swatches?|country|footer|newsletter|youtube|video|cookies?|qr[-_ ]?code|add[-_ ]?to[-_ ]?cart|rating|trustpilot|1x1)(?:[^\p{L}\d]|$)|(?:相关推荐|猜你喜欢|推荐产品|二维码|店铺标志)/iu;
const gallery=/(?:product|goods|item|pdp|detail|main|featured)[-_ ]*(?:gallery|images?|img|photos?|pic(?:tures?)?|media|zoom|slider|preview|visual)|(?:gallery|image|photo|pic)[-_ ]*(?:product|zoom|gallery|viewer|slider)|(?:^|[\s_-])(?:gallery|fotorama|fancybox|lightbox|wp-post-image|photoswipe|zoomable|magnify)(?:$|[\s_-])|商品图片|产品图/i;
const raster=/\.(?:jpe?g|png|webp)(?:$|[?#])/i;
const productPath=/\/(?:products?|product[_-]images?|catalog\/product|goods|produits?|produkte?|productos?|pdp|p|item|product-detail)\//i;
const container=/^(?:div|section|main|article|aside|footer|nav|figure|picture|a|li|ul|span|header|button|product-gallery|media-gallery|product-media-gallery)$/;
const unsupported=/\.(?:svgz?|gif|ico|avif|pdf|mp4|mov|webm|html?|css|js|xml|zip|json|bmp|tiff?)$/i;
const array=v=>Array.isArray(v)?v:[v];
const words=s=>String(s||'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
const label=s=>String(s||'').replace(/([a-z])([A-Z])/g,'$1 $2');
function decoded(s){try{return decodeURIComponent(s)}catch{return s}}
function jsonText(s){
  try{return JSON.parse(s)}catch{return null}
}
function sourceSet(text){
  if(!text||text.length>65536)return [];
  const result=[];
  // Commas inside CDN transformation paths are part of the URL.
  for(const part of text.split(/,\s+|(?<=[\d.][wx]),/i,40)){
    const [url,descriptor='1x']=part.trim().split(/\s+/,2);
    if(!url||url.startsWith('data:'))continue;
    const size=parseFloat(descriptor)||1;
    result.push({url,size:/x$/i.test(descriptor)?size*512:size});
  }
  return result.sort((a,b)=>b.size-a.size).map(v=>v.url);
}

function normalize(raw,base){
  if(typeof raw!=='string'||!raw||raw.length>2048)return '';
  const value=decode(raw.trim());
  if(!value||/^[#?]|[<>{}\x00-\x1f]|^(?:true|false|null|undefined|none|lazy|auto)$/i.test(value))return '';
  try{
    const link=publicURL(new URL(value,base));
    const path=decoded(link.pathname);
    if(link.href===base.href||otherArtwork.test(label(path))||unsupported.test(path)||
       /^(svg|avif|gif)$/i.test(link.searchParams.get('format'))||
       /(?:^|[\/._-])(?:favicon|logo|sprite|icon)\d*\./i.test(path))return '';
    return link.href;
  }catch{return ''}
}

// Accept references to the one product on the page, excluding unrelated list entries.
function structured(roots,base,emit,names){
  const products=[],ids=new Map(),pending=[...roots];
  for(let n=0;n<5000&&pending.length;n++){
    const o=pending.pop();
    if(!o||typeof o!=='object')continue;
    if(Array.isArray(o)){pending.push(...o.slice(0,256));continue}
    if(typeof o['@id']==='string'&&(o.url||o.contentUrl))ids.set(o['@id'],o);
    if(array(o['@type']).some(t=>typeof t==='string'&&/(?:^|[/:#])Product(?:Group)?$/i.test(t)))products.push(o);
    for(const field of ['@graph','mainEntity','image','primaryImageOfPage'])if(o[field])pending.push(o[field]);
  }
  const matching=products.filter(p=>{
    const value=p.url||p['@id'];
    if(typeof value!=='string')return false;
    try{return publicURL(new URL(value,base)).href===base.href}catch{return false}
  });
  const p=matching.length===1?matching[0]:products.length===1?products[0]:null;
  if(!p)return;
  if(typeof p.name==='string')names.push(p.name);
  for(const image of array(p.image??p.images??p.primaryImageOfPage).slice(0,48)){
    const obj=ids.get(image?.['@id']??image)??image;
    emit(typeof obj==='string'?[obj]:[obj?.contentUrl,obj?.url,obj?.src,obj?.['@id']],0);
  }
}

// Read a small set of product-specific structures. Never evaluate storefront scripts,
// enumerate global asset lists or descend into related products, reviews and cart data.
function embedded(root,kind,emit,names){
  const queue=[[root,kind,0]];
  for(let n=0;n<300&&queue.length;n++){
    const [obj,key,depth]=queue.pop();
    if(!obj||depth>8)continue;
    if(Array.isArray(obj)){
      if(key==='gallery')for(const item of obj.slice(0,48))queue.unshift([item,'image',depth+1]);
      continue;
    }
    if(key==='image'){
      if(typeof obj==='string')emit([obj],1);
      else if(typeof obj==='object'&&(!obj.media_type||obj.media_type==='image')&&!/video|model|external/i.test(obj.type||'')){
        emit([obj.full,obj.originalSrc,obj.original?.url,obj.large?.url,obj.large,obj.imageUrl,obj.image_url,
          obj.contentUrl,obj.url,obj.src,obj.img,obj.image?.url,obj.image?.src,obj.image,obj.preview_image?.src,obj.thumb],1);
      }
      continue;
    }
    if(typeof obj!=='object')continue;
    const product=key==='product'||obj.__typename==='Product'||
      (typeof obj.title==='string'||typeof obj.name==='string')&&(obj.sku||obj.handle||obj.productId||obj.product_id||obj.variants);
    if(product&&typeof (obj.title??obj.name)==='string'&&names.length<20)names.push(obj.title??obj.name);
    for(const [prop,value] of Object.entries(obj).slice(0,120)){
      const k=prop.toLowerCase().replace(/[-_]/g,'');
      if(/^(?:props|pageprops|data|state|initialstate|payload|productpage|productdetails|loaderdata|result|attributes)$/.test(k))
        queue.push([value,product?'product':'container',depth+1]);
      else if(/^(?:product|productdata|productbyhandle|currentproduct|productdetail|productinfo)$/.test(k))
        queue.push([value,'product',depth+1]);
      else if(/^(?:productimages|productgallery|productmedia)$/.test(k)||
              (product&&/^(?:images|media|gallery|galleryimages|mediagallery|photos|pictures|imagelist)$/.test(k)))
        queue.push([value?.nodes??value,'gallery',depth+1]);
      else if(k==='productimage'||(product&&/^(?:image|featuredimage|imageurl|mainimage|primaryimage|featuredmedia|photo|picture)$/.test(k)))
        queue.push([value,Array.isArray(value)?'gallery':'image',depth+1]);
      else if(prop==='mage/gallery/gallery')queue.push([value?.data,'gallery',depth+1]);
      else if(prop.includes('gallery-placeholder'))queue.push([value,'container',depth+1]);
    }
  }
}

function collect(html,url,alternatives){
  if(typeof html!=='string')return [];
  const base=publicURL(url),found=new Map(),backups=new Map(),json=[],stack=[],groups=[];
  const slug=decoded(base.pathname.split('/').filter(Boolean).at(-1)||'').replace(/\.\w+$/,'');
  const names=[slug];
  let heading='',inHeading=false;
  function emit(values,score){
    const links=[...new Set(values.slice(0,30).map(v=>normalize(v,base)).filter(Boolean))];
    if(!links.length)return;
    const [first,...rest]=links;
    if(found.size<512||(score<=1&&found.size<1024))found.set(first,Math.min(found.get(first)??Infinity,score));
    if(alternatives)for(const link of rest)if(backups.size<256)backups.set(link,Math.min(backups.get(link)??Infinity,score));
  }
  // Include non-JS fallbacks. The shared tokenizer ignores original script bodies.
  const markup=html.slice(0,4_000_000).replace(/<(\/?)noscript(?=[\s>])/gi,'<$1div');
  for(const t of tokens(markup)){
    if(typeof t==='string'){
      if(inHeading&&heading.length<320)heading+=t.slice(0,320);
      continue;
    }
    const {tag,attrs:a}=t;
    if(t.closing){
      if(tag==='h1'&&inHeading){inHeading=false;if(heading&&names.length<20)names.push(decode(heading))}
      const frame=stack.at(-1);
      if(tag==='picture'&&frame?.tag==='picture'&&!frame.ignore&&!frame.picture.used&&frame.picture.sources.length&&groups.length<512){
        groups.push({links:frame.picture.sources,marked:frame.marked,isMain:frame.isMain,large:frame.hero,title:''});
      }
      if(frame?.tag===tag)stack.pop();
      else if(stack.length&&container.test(tag)){
        const i=stack.findLastIndex(frame=>frame.tag===tag);
        if(i>=0)stack.length=i;
      }
      continue;
    }
    const parent=stack.at(-1);
    if(parent?.ignore){
      if(container.test(tag)&&stack.length<128)stack.push({tag,ignore:true});
      continue;
    }
    if(tag==='script'){
      const type=(a.type||'').split(';')[0].toLowerCase().trim();
      const isProduct=/product[-_ ]*(?:json|data|info)|^product-\d+/i.test(a.id||'')||a['data-product-json']!=null;
      if(type==='application/ld+json'){
        if(json.length<80)json.push(jsonText(t.body));
      }else if(/^(?:application\/json|text\/(?:json|x-magento-init))$/.test(type)||a.id==='__NEXT_DATA__'||isProduct){
        embedded(jsonText(t.body),isProduct?'product':'container',emit,names);
      }else if(t.body.length<=1_000_000){
        const m=/^\s*(?:(?:var|let|const)\s+|window\.)?(product(?:Data|Info)?|__INITIAL_STATE__)\s*=\s*/i.exec(t.body);
        if(m)embedded(jsonText(t.body.slice(m[0].length).trim().replace(/;$/,'')),/^product/i.test(m[1])?'product':'container',emit,names);
      }
      continue;
    }
    const prop=(a.property||a.name||a.itemprop||'').trim().toLowerCase();
    if(tag==='meta'||tag==='link'){
      if(/^(?:og:image(?::(?:url|secure_url))?|twitter:image(?::src)?|image|contenturl|thumbnailurl)$/.test(prop)||a.rel==='image_src')emit([a.content||a.href],1);
      else if(prop==='og:title'&&a.content&&names.length<20)names.push(decode(a.content));
      else if(a.rel==='preload'&&a.as==='image')emit([...sourceSet(a.imagesrcset),a.href],5);
      continue;
    }
    const text=label([a.class,a.id,a.alt,a.title,a['aria-label'],a['data-role'],a['data-testid'],a['data-gallery-role']].filter(Boolean).join(' '));
    const isMain=tag==='main'||parent?.isMain||a.role==='main'||/\/Product\/?$/i.test(a.itemtype);
    const ignore=otherArtwork.test(text)||/^(?:footer|nav|header)$/.test(tag)||(tag==='aside'&&!gallery.test(text))||
      /(?:product[-_ ]?(?:cards?|tiles?|recommendations?|grid)|category[-_ ]?list|also[-_ ]?bought)/i.test(text);
    const marked=parent?.marked||gallery.test(text)||a['data-fancybox']!=null||a['data-pswp-width']!=null;
    const hero=parent?.hero||/\bhero\b/i.test(text);
    const full=tag==='a'&&raster.test(a.href||'')?a.href:parent?.full;
    const picture=tag==='picture'?{sources:[]}:parent?.picture;
    if(container.test(tag)&&stack.length<128)
      stack.push({tag,ignore,marked:marked||gallery.test(tag),isMain,full,picture,hero});
    if(ignore)continue;
    if(tag==='h1'){heading='';inHeading=true}
    if(tag==='a'&&marked&&full)emit([full],2);
    for(const attr of ['data-product-json','data-product','data-gallery','data-images','data-product-images']){
      const data=a[attr];
      if(data&&/^\s*[\[{]/.test(data))embedded(jsonText(decode(data)),/gallery|images/.test(attr)?'gallery':'product',emit,names);
    }
    if(groups.length>=512)continue;
    const zoom=a['data-large_image']||a['data-large-image']||a['data-zoom-image']||a['data-zoom-src']||a['data-full']||a['data-full-image']||a['data-full-size']||a['data-high-res']||a['data-image-large']||a['data-pswp-src'];
    const background=a['data-bg']||a['data-background-image']||a['data-background']||a['data-bg-src']||a['data-lazy-background']||a.style||'';
    const match=/(?:^|[;\s])(?:background(?:-image)?\s*:\s*[^;]{0,400}?)?url\(\s*(?:"([^"]{1,2048})"|'([^']{1,2048})'|([^"')\s]{1,2048}))\s*\)/i.exec(decode(background));
    const css=match?.[1]||match?.[2]||match?.[3];
    const bg=css||(background!==a.style?background:'');
    const candidate=tag==='img'||tag==='source';
    if(!candidate&&!bg&&!zoom&&!(marked&&(a['data-src']||a['data-image'])))continue;
    if(tag==='source'&&a.type&&!/^image\/(?:jpeg|png|webp)$/i.test(a.type))continue;
    const dims=[a.width,a.height].map(v=>/^\d+(?:px)?$/i.test(v||'')?parseInt(v):0);
    const small=dims.some(n=>n&&n<80);
    if(small&&!zoom&&!full)continue;
    const lazy=[a['data-original'],a['data-lazy-src'],a['data-src'],a['data-lazy'],a['data-image-src'],a['data-original-src'],a['data-image'],a['data-url'],a['data-hi-res-src'],a['data-lazyload'],a['data-lazy-image']];
    const set=sourceSet(a['data-srcset']||a['data-lazy-srcset']||a.srcset);
    const urls=[full,zoom,...set,...lazy,bg,small?'':a.src];
    if(tag==='source'&&picture){
      if(picture.sources.length<24)picture.sources.push(...urls.filter(v=>normalize(v,base)).slice(0,8));
      continue;
    }
    const choices=picture&&tag==='img'?[full,zoom,...picture.sources.slice(0,12),...set,...lazy,bg,small?'':a.src]:urls;
    const links=choices.filter(v=>normalize(v,base));
    if(!links.length)continue;
    if(picture&&tag==='img')picture.used=true;
    groups.push({links,marked:marked||!!zoom,explicit:prop==='image'||prop==='contenturl',isMain,
      large:Math.max(...dims)>=300||a.fetchpriority==='high'||hero,
      title:[a.alt,a.title,a['aria-label']].filter(Boolean).join(' ')});
  }
  structured(json,base,emit,names);
  const keys=names.slice(0,24).map(name=>words(name.slice(0,320)).join('')).filter(s=>s.length>=4&&!/^(?:product|products|item|detail|catalog|shop|default|index|page|gallery|image|photo|home)$/i.test(s));
  const heroes=groups.filter(g=>g.large),main=groups.filter(g=>g.isMain);
  const single=heroes.length===1?heroes[0]:main.length===1?main[0]:groups.length===1?groups[0]:null;
  for(const g of groups){
    const linked=decoded(g.links[0].split('?')[0]);
    const text=words(g.title+' '+linked.split('/').pop()).join('');
    const matches=keys.some(k=>text.includes(k));
    if(g.explicit)emit(g.links,1);
    else if(g.marked)emit(g.links,2);
    else if(matches)emit(g.links,3);
    else if(g===single&&(g.large||g.isMain||productPath.test(base.pathname)||heading))emit(g.links,4);
    else if(productPath.test(linked))emit(g.links,5);
  }
  const sorted=map=>[...map].sort((a,b)=>a[1]-b[1]);
  const ranked=sorted(found);
  const cutoff=ranked[0]?.[1]<=3?3:ranked[0]?.[1]??5;
  const picks=ranked.filter(([,score])=>score<=cutoff).map(([u])=>u);
  if(!alternatives)return picks.slice(0,5);
  const extra=single&&(single.large||single.isMain)?single.links.map(u=>normalize(u,base)).filter(Boolean):[];
  return [...new Set([...picks,...extra,...sorted(backups).filter(([,score])=>score<=cutoff).map(([u])=>u)])].slice(0,12);
}

export const photoURLs=(html,url)=>collect(html,url,false);
export const photoCandidates=(html,url)=>collect(html,url,true);

export function extension(type,bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>photoByteLimit)
    throw new Error('The image is incomplete or exceeds 8 MB.');
  const mime=String(type).split(';')[0].trim().toLowerCase();
  if(mime==='image/jpeg'&&bytes.readUIntBE(0,3)===0xffd8ff&&bytes.readUInt16BE(bytes.length-2)===0xffd9)return 'jpg';
  if(mime==='image/png'&&bytes.length>=33&&bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&
     bytes.readUInt32BE(8)===13&&bytes.toString('latin1',12,16)==='IHDR')return 'png';
  if(mime==='image/webp'&&bytes.length>=20&&bytes.toString('latin1',0,4)==='RIFF'&&bytes.readUInt32LE(4)+8===bytes.length&&
     /^WEBPVP8[ XL]$/.test(bytes.toString('latin1',8,16)))return 'webp';
  throw new Error('Unsupported photo format or mismatched image type.');
}

export async function savePhoto(dir,url,reader=readRaster){
  const source=publicURL(url).href;
  const result=await reader(source);
  const finalURL=publicURL(result.url??source).href;
  const {bytes,type}=result;
  return storeBytes(dir,type,bytes,finalURL);
}
export async function storeBytes(dir,type,bytes,finalURL=''){
  const ext=extension(type,bytes);
  const file=createHash('sha256').update(bytes).digest('hex')+'.'+ext;
  const folder=join(dir,'Photos');
  await mkdir(folder,{recursive:true});
  if(!(await lstat(folder)).isDirectory())throw new Error('Choose a regular local Photos directory.');
  const temp=join(folder,randomUUID()+'.part');
  try{
    await writeFile(temp,bytes,{flag:'wx'});
    await rename(temp,join(folder,file));
  }catch(error){
    await unlink(temp).catch(()=>{});
    throw error;
  }
  return {file,url:finalURL};
}
