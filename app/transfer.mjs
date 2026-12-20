import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {uploadLearning,downloadLearning,latest} from './github-data.mjs';
import {rmSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {choose,approvedFolder,validate as verifyFolder} from './exporter.mjs';
import {validate as validateTerms} from './terms.mjs';
import {extension} from './photos.mjs';
import {publicURL} from './web.mjs';
import {exportRuns,previewRuns,importRuns} from './share-runs.mjs';

const type='Oyudent Learning',version=1,limit=64*1024*1024;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const problem='Choose an intact Oyudent-Learning folder containing Learning.json.';
function check(ok){if(!ok)throw Error(problem)}
function date(value){
  check(typeof value==='string'&&value.length===24&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value);
  return value;
}
function read(path,max){
  const info=lstatSync(path);
  check(info.isFile()&&!info.isSymbolicLink()&&info.size>0&&info.size<=max);
  return readFileSync(path);
}
function record(r,fields){
  check(typeof r?.id==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(r.id));
  check(Number.isSafeInteger(r.revision)&&r.revision>0);
  const item=fields(r);
  check(item.source&&item.mnName&&/[а-яА-ЯёЁөӨүҮ]/u.test(item.mn)&&/[a-z]/i.test(item.en));
  return {...item,id:r.id,revision:r.revision,approved:date(r.approved),updated:date(r.updated),photos:[]};
}
function histories(entries,rows){
  check(Array.isArray(entries));
  const map=new Map(rows.map(r=>[r.id,r]));
  return entries.filter(c=>c?.approved===true&&map.has(c.id)).map(c=>{
    const r=map.get(c.id);
    check(Number.isSafeInteger(c.revision)&&c.revision>=1&&c.revision<=r.revision&&Array.isArray(c.changes)&&c.changes.length<=13);
    const changes=c.changes.map(({field,before,after})=>{
      check(['title','ref','brand','en','mn','mnName','packaging','dimensions','barcode','category','source','packURL'].includes(field));
      check([before,after].every(x=>typeof x==='string'&&x.length<=5000));
      return {field,before,after};
    });
    return {id:r.id,title:r.title,revision:c.revision,date:date(c.date),approved:true,changes};
  });
}
const mime={jpg:'image/jpeg',png:'image/png',webp:'image/webp'};
function photo(dir,file){
  check(typeof file==='string'&&/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(file));
  const root=join(dir,'Photos');
  check(lstatSync(root).isDirectory());
  const data=read(join(root,file),8*1024*1024);
  const ext=file.split('.')[1];
  check(hash(data)===file.slice(0,64)&&extension(mime[ext],data)===ext);
  return data;
}
function putPhoto(dest,file,bytes){
  const root=join(dest,'Photos');
  if(!existsSync(root))mkdirSync(root);
  check(lstatSync(root).isDirectory());
  if(existsSync(join(root,file))){photo(dest,file);return false}
  writeFileSync(join(root,file),bytes,{flag:'wx'});
  return true;
}
function summary(path,records,corrections,terms,photos,runs,skipped=0){
  return {path,products:records.length,corrections:corrections.length,terms:terms.length,photos,runs:runs.added,skipped:skipped+runs.skipped};
}
function inspect(dir,fields){
  const bytes=read(join(dir,'Learning.json'),limit);
  const data=JSON.parse(bytes.toString('utf8'));
  check(data?.type===type&&data.version===version&&Array.isArray(data.records));
  const terms=validateTerms(data.terms),files=new Set(),ids=new Set();
  const records=data.records.map(entry=>{
    const row=record(entry,fields);
    check(!ids.has(row.id)&&Array.isArray(entry.photos)&&entry.photos.length<=10);
    ids.add(row.id);
    for(const p of entry.photos){
      if(!files.has(p.file)){
        photo(dir,p.file);
        files.add(p.file);
      }
      row.photos.push({file:p.file,url:p.url?publicURL(p.url).href:''});
    }
    return row;
  });
  const corrections=histories(data.corrections,records),runs=previewRuns(dir);
  return {records,corrections,terms,signature:hash(bytes)+runs.signature,
    counts:summary(dir,records,corrections,terms,files.size,runs)};
}
function unique(current,incoming){
  const key=x=>(x||'').toLowerCase().replace(/\s+/g,'');
  const seen=new Set();
  const add=(r,existing=false)=>{
    const keys=['id:'+r.id];
    if(r.ref)keys.push('ref:'+JSON.stringify([key(r.brand),key(r.ref)]));
    if(r.barcode)keys.push('code:'+key(r.barcode));
    if(!r.ref&&!r.barcode)keys.push('name:'+JSON.stringify([key(r.brand),key(r.title),key(r.packaging),key(r.dimensions),r.url||'']));
    const duplicate=keys.some(k=>seen.has(k));
    if(existing||!duplicate)keys.forEach(k=>seen.add(k));
    return !duplicate;
  };
  current.forEach(r=>add(r,true));
  return incoming.filter(r=>add(r));
}
export function createTransfer(dir,{db,terms,fields,pick=choose,github={uploadLearning,downloadLearning,latest}}){
  let pending,timer,closed=false;
  const scratch=resolve(tmpdir());
  const temp=()=>mkdtempSync(join(scratch,'Oyudent-Private-'));
  const remove=path=>{
    if(path&&dirname(path)===scratch&&path.startsWith(join(scratch,'Oyudent-Private-'))){
      try{rmSync(path,{recursive:true,force:true,maxRetries:2})}catch{}
    }
  };
  function clear(){
    clearTimeout(timer);
    remove(pending?.temporary);
    pending=null;
  }
  function dispose(){closed=true;clear()}
  async function out({photos=true}={}){
    const selected=await pick('transferOut');
    if(!selected)return {cancelled:true};
    const folder=await approvedFolder(selected);
    return bundle(mkdtempSync(join(folder.path,'Oyudent-Learning-')),photos);
  }
  function bundle(dest,photos){
    const source=db.get(),records=[],files=new Set();
    let skipped=0;
    for(const r of source.records.filter(r=>r.approved)){
      const row=record(r,fields);
      if(photos===true)for(const p of r.photos||[]){
        let bytes,url;
        try{
          url=p.url?publicURL(p.url).href:'';
          if(!files.has(p.file))bytes=photo(dir,p.file);
        }catch{skipped++;continue}
        if(bytes){putPhoto(dest,p.file,bytes);files.add(p.file)}
        row.photos.push({file:p.file,url});
      }
      records.push(row);
    }
    const corrections=histories(source.corrections||[],records),glossary=terms.list();
    const manifest=JSON.stringify({type,version,records,corrections,terms:glossary});
    if(Buffer.byteLength(manifest)>limit)throw Error('The learning data exceeds the 64 MB manifest limit.');
    const runs=exportRuns(dir,dest);
    // Publish the manifest last so an interrupted copy cannot be mistaken for a finished export.
    writeFileSync(join(dest,'Learning.json'),manifest,{flag:'wx'});
    return summary(dest,records,corrections,glossary,files.size,runs,skipped);
  }
  async function githubOut({confirmed,photos=true}={}){
    if(confirmed!==true)throw Error('Confirm the private backup before uploading.');
    clear();
    const local=temp();
    try{
      const {path,...counts}=bundle(local,photos);
      const {commit}=await github.uploadLearning(path);
      return {...counts,commit};
    }finally{remove(local)}
  }
  async function githubPreview(){
    clear();
    const local=temp();
    try{
      const {commit}=await github.downloadLearning(local);
      const {path,...counts}=await inspectPreview(local,local);
      return {...counts,commit};
    }catch(e){remove(local);throw e}
  }
  async function preview(){
    clear();
    const selected=await pick('transferIn');
    if(!selected)return {cancelled:true};
    return inspectPreview(selected);
  }
  async function inspectPreview(selected,temporary){
    const folder=await approvedFolder(selected);
    if(closed)throw Error('Warehouse is closing.');
    let data;
    try{data=inspect(folder.path,fields)}catch{throw Error(problem)}
    pending={...folder,temporary,signature:data.signature,token:randomUUID(),expires:Date.now()+900000};
    timer=setTimeout(clear,900000);
    timer.unref();
    return {...data.counts,token:pending.token};
  }
  async function receive({token,confirmed}={}){
    if(confirmed!==true)throw Error('Confirm that you trust the source before importing.');
    const source=pending;
    clearTimeout(timer);
    pending=null;
    try{return await applyPreview(source,token)}finally{remove(source?.temporary)}
  }
  async function applyPreview(source,token){
    if(!source||Date.now()>source.expires)throw Error('Choose the transfer folder again.');
    const path=await verifyFolder(source,token);
    const data=inspect(path,fields);
    if(data.signature!==source.signature)throw Error('The transfer changed. Review the folder again.');
    const records=unique(db.get().records,data.records);
    const corrections=histories(data.corrections,records);
    const files=new Set(records.flatMap(r=>r.photos.map(p=>p.file)));
    let photos=0;
    for(const file of files)if(putPhoto(dir,file,photo(path,file)))photos++;
    const runs=importRuns(dir,path);
    const glossary=terms.merge(data.terms);
    if(records.length)db.update(d=>{
      d.records=[...records,...d.records];
      d.corrections=[...(d.corrections||[]),...corrections].sort((a,b)=>b.date.localeCompare(a.date));
    });
    return {products:records.length,corrections:corrections.length,terms:glossary.added,runs:runs.added,photos,
      skipped:data.records.length-records.length+glossary.skipped+runs.skipped};
  }
  return {out,preview,import:receive,githubOut,githubPreview,dispose,
    syncIO:{temp,remove,bundle,github,inspect:path=>inspect(path,fields),unique,
      copy:(source,target,file)=>putPhoto(target,file,photo(source,file))}};
}
