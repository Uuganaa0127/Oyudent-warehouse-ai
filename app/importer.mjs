import { setTimeout as wait } from 'node:timers/promises';
import {readWeb,publicURL} from './web.mjs';
import {extractProduct} from './extract.mjs';
import {photoURLs,photoCandidates,savePhoto} from './photos.mjs';
import {sourceChoices,fitsQuery} from './link-choice.mjs';
import {detectPack} from './public/pack.js';

// Short manually prepared examples, used only if a public source cannot be read.
const bases='https://www.renfert.com/en/products/instruments/mixing-trays/lay-art-';
const photoBase='https://www.renfert.com/var/site/storage/images/';
const starter={
  [bases+'crystal']:{title:'Renfert lay:art crystal',ref:'10430000',mnName:'Renfert lay:art crystal шаазан зуурах шилэн хавтан',
    en:'Glass tray for mixing dental porcelain. The 220 × 4 × 120 mm tray has no moistening system.',
    mn:'Шүдний шаазан зуурах зориулалттай 220 × 4 × 120 мм хэмжээтэй шилэн хавтан. Чийгшүүлэх системгүй.',
    image:photoBase+'2/4/9/6/256942-1-ger-INT/e2afe0a8a8e2-10430000_PROD_003.jpg'},
  [bases+'oasis']:{title:'Renfert lay:art oasis',ref:'10455000',mnName:'Renfert lay:art oasis шаазан зуурах хавтан',
    en:'Glazed porcelain mixing tray with perforated wells and a moistening pad. Tray dimensions are 159 × 9 × 90 mm.',
    mn:'Цоолбортой хонхор болон чийгшүүлэх дэвсгэртэй, пааландсан шаазан хавтан. Хавтангийн хэмжээ 159 × 9 × 90 мм.',
    image:photoBase+'0/4/4/6/256440-1-ger-INT/ee13feeeb123-10455000_PROD_002.jpg'},
  [bases+'tropic']:{title:'Renfert lay:art tropic s',ref:'10441000',mnName:'Renfert lay:art tropic s шаазан зуурах хавтан',
    en:'The small version of this mixing tray measures 159 × 4 × 90 mm. It uses capillary action to moisten dental porcelain and has two glazed wells.',
    mn:'Энэ хавтангийн жижиг хувилбар нь 159 × 4 × 90 мм хэмжээтэй. Хялгасан судасны үзэгдлээр шүдний шаазанг чийгшүүлдэг бөгөөд пааландсан хоёр хонхортой.',
    image:photoBase+'8/6/0/7/317068-1-ger-INT/a39d30c73d6a-10441000_PROD_002.jpg'}
};
const simplify=s=>String(s||'').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
const identity=s=>publicURL(s).href.replace(/\/$/,'');
function compatible(a,b){
  const key=s=>simplify(s).replace(/^(vitadental|vitazahnfabrik(?:h.*)?)$/,'vita').replace(/(gmbh|srl|limited|ltd|inc)$/,'');
  const x=key(a),y=key(b);
  return !!x&&x===y
}
export async function collectPhotos(dir,links,save=savePhoto,stop=()=>false,extras=[]){
  const photos=[],failed=[],blocked=new Set(),seen=new Set();
  let reason='';
  async function one(url){
    if(seen.has(url)||stop())return;
    seen.add(url);
    try{
      const host=publicURL(url).hostname;
      if(blocked.has(host)){failed.push(url);return}
      const p=await save(dir,url);
      if(!photos.some(o=>o.file===p.file))photos.push(p);
    }catch(e){
      if([202,403,429].includes(e.status)){
        blocked.add(new URL(url).hostname);
        if(!reason)reason=e.message;
      }
      failed.push(url)
    }
  }
  for(const url of links.slice(0,5)){if(stop())break;await one(url)}
  if(!photos.length&&!stop()){
    for(const url of extras.filter(url=>!seen.has(url)).slice(0,3)){
      if(stop()||photos.length)break;
      await one(url);
    }
  }
  return {photos,failed,reason};
}
export function importer({dir,records,saveDraft,canTranslate,translate,analyze,search,read=readWeb,saveImage=savePhoto,pause=550}){
  let job=null;
  const view=()=>job?structuredClone(job):null;
  const existing=url=>records().find(r=>r.url&&identity(r.url)===identity(url));
  async function one(x,brand,photos,translations){
    const skip=r=>({id:r.id,status:'skipped',note:'Already in the library.',photo:r.photos?.[0]?.file});
    const old=existing(x.url);if(old)return skip(old);
    const example=!job.agent&&compatible(brand,'Renfert')?starter[identity(x.url)]:null;
    let data, links=[],extras=[],offline=false;
    const notes=[];
    let page;
    if(job.agent)job.current='Reading '+new URL(x.url).hostname+' · '+x.term;
    try{page=x.page||await read(x.url)}
    catch(e){if(!example)throw e}
    if(page){
      const url=publicURL(page.url).href;
      const known=existing(url);if(known)return skip(known);
      const p=extractProduct(page.text,url);
      if(p.packFacts)p.description=[p.description,p.packFacts].filter(Boolean).join('\n').slice(0,5000);
      if(brand&&p.brand&&!compatible(p.brand,brand))throw new Error('Brand differs on this page. Confirm the product manually.');
      links=photoURLs(page.text,url);
      if(!p.description&&!links.length&&!example)throw new Error('No description found. Add facts manually from the source.');
      if(p.description||(!example&&links.length)){
        if(!p.description)notes.push('Photo only. Add the description from the source before translation.');
        if(!p.brand)notes.push('Verify brand and variant.');
        data={url,title:(p.title||(job.agent?'':x.title)||'').slice(0,160),source:p.description||'',brand:p.brand||brand,ref:'',en:'',mn:'',mnName:'',category:'',barcode:''};
        if(photos)extras=photoCandidates(page.text,url);
        if(p.sku)notes.push('Seller SKU '+p.sku+'. Check REF.');
      }
    }
    if(!data&&example){
      const {image,...info}=example;offline=true;
      data={...info,url:x.url,brand:'Renfert',source:info.en,category:'',barcode:''};
      links=[image];
      notes.push('Prepared example · live page unavailable. Check the exact variant.');
      if(!translations)Object.assign(data,{en:'',mn:'',mnName:''});
    }
    if(!data||(!data.title&&!job.agent))throw new Error('Missing product name.');
    Object.assign(data,detectPack(data.title+'\n'+data.source));
    let saved=[];
    if(photos&&links.length){
      if(job.agent)job.current='Downloading photos · '+(data.title||x.term);
      const result=await collectPhotos(dir,links,saveImage,()=>job.cancelled,extras);
      saved=result.photos;
      if(!saved.length&&result.reason)notes.push(result.reason);
      else if(result.failed.length)notes.push(result.failed.length+' photo link(s) unavailable.');
      links=result.failed;
    }
    if(!saved.length&&!links.length)notes.push('No product photo detected.');
    if(!offline&&!job.cancelled&&analyze){
      const result=await analyze(data,saved,{
        agent:!!job.agent,allowModel:translations,stop:()=>job.cancelled,
        progress:stage=>{job.current=stage+' · '+(data.title||x.term||'')}
      });
      notes.push(...result.notes);
      data=result.data;
    }
    if(!data.title)throw Error('Missing product name. Try the exact product link.');
    if(job.agent&&!fitsQuery(x.term,{...data,sku:x.sku}))throw Error('Could not verify the product or variant. Check the name, REF and pack.');
    if(translations&&data.source&&!offline&&!job.cancelled){
      if(job.agent)job.current='Drafting English and Mongolian · '+data.title;
      try{
        if(await canTranslate()&&!job.cancelled)Object.assign(data,await translate(data));
        else notes.push('Translator offline. Source saved.');
      }catch{notes.push('Translation needs review. Source saved.')}
    }
    if(job.cancelled)return {status:'skipped',note:'Stopped before saving.'};
    const duplicate=existing(data.url);if(duplicate)return skip(duplicate);
    const note=notes.join(' ');
    const id=saveDraft(data,{photos:saved,pendingPhotos:links,importNote:note,example:offline});
    return {id,status:'imported',url:data.url,title:data.title,note,photo:saved[0]?.file}
  }
  async function researchOne(x){
    job.current='Finding suppliers · '+x.term;
    const cards=await sourceChoices(x.term,{search,read,stop:()=>job.cancelled});
    let reason='',best;
    for(const card of cards){
      if(job.cancelled)break;
      job.current='Checking '+new URL(card.url).hostname+' · '+x.term;
      const old=existing(card.url);
      if(old&&fitsQuery(x.term,old))return {id:old.id,status:'skipped',note:'Already in the library.',url:old.url,title:old.title,photo:old.photos?.[0]?.file};
      try{
        const page=await read(card.url);
        page.url=publicURL(page.url).href;
        const p=extractProduct(page.text,page.url);
        const images=photoURLs(page.text,page.url);
        const source=[p.description,p.packFacts].filter(Boolean).join('\n');
        const fit=fitsQuery(x.term,{...p,url:page.url,source});
        if(!fit&&!images.length){reason='No exact variant found.';continue}
        if(!images.length&&!source){reason='No readable details. Try a supplier product page.';continue}
        const score=(fit?10:0)+(p.title?1:0)+(source?3:0)+(images.length?3:0)+(detectPack(source).packaging?1:0);
        if(!best||score>best.score)best={...card,page,term:x.term,sku:p.sku,score};
        if(fit&&p.title&&images.length&&source)break;
      }catch(e){reason=e.message}
    }
    if(job.cancelled)return {status:'skipped',note:'Stopped before saving.'};
    if(!best)throw Error(reason||'No suitable supplier page. Try a product URL.');
    return one(best,'',true,true);
  }
  async function run(items,brand,photos,translations){
    try{
      for(const x of items){
        if(job.cancelled)break;
        job.current=x.title;
        let result;
        try{result=job.agent?await researchOne(x):await one(x,brand,photos,translations)}
        catch(e){result={status:'error',...(e.fallback==='google'?{fallback:'google'}:{}),note:e.syscall?'Could not save. Check the data folder.':String(e.message).slice(0,260)}}
        job.rows.push({...x,...result});job.done++;
        if(!job.cancelled&&job.done<job.total&&pause)await wait(pause);
      }
    } finally{job.running=false;job.current=''}
  }
  return {view,agent({terms}){
    if(job?.running)throw Error('Another import is running.');
    if(!Array.isArray(terms)||terms.length<1||terms.length>25)throw Error('Enter 1 to 25 product names or supplier links, one per line.');
    const unique=new Set();
    for(const t of terms){
      if(typeof t!=='string'||t.trim().length<2||t.length>2048||/[\u0000-\u001f]/.test(t))throw Error('Check the product names and links.');
      unique.add(t.trim());
    }
    const items=[...unique].map(term=>({term,title:term,url:''}));
    job={agent:true,running:true,cancelled:false,total:items.length,done:0,current:'',rows:[]};
    void run(items,'',true,true);
    return view()
  },stop(){if(job?.running)job.cancelled=true;return view()},begin({items,brand,photos=true,translate=true}){
    if(job?.running)throw new Error('A catalogue import is already running.');
    if(typeof brand!=='string'||brand.trim().length<2||brand.length>100||!Array.isArray(items)||!items.length||items.length>100)throw new Error('Choose a brand and 1–100 products.');
    const picked=items.map(x=>({url:publicURL(x.url).href,title:String(x.title||x.url).slice(0,160)}));
    job={running:true,cancelled:false,total:picked.length,done:0,current:'',rows:[]};
    void run(picked,brand.trim(),photos===true,translate===true);
    return view()
  }}
}
