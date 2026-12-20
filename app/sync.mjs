import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {database} from './local.mjs';
import {importRuns,previewRuns} from './share-runs.mjs';
import {validate} from './terms.mjs';

const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const termKey=t=>t.en.normalize('NFKC').toLowerCase();
const values=({revision,updated,approved,...data})=>data;
const fingerprint=r=>digest(values(r));
const compact=v=>Array.isArray(v)?v.map(x=>x.file.slice(0,10)).join(', '):String(v||'');
function combine(left,right,key,base,choices,conflicts){
  const merged=new Map(left.map(x=>[key(x),x]));
  for(const b of right){
    const id=key(b),a=merged.get(id);
    if(!a){merged.set(id,b);continue}
    const l=fingerprint(a),r=fingerprint(b);
    if(l===r||base[id]===r)continue;
    if(base[id]===l){merged.set(id,b);continue}
    const token=digest([id,l,r]);
    if(choices[token]==='local')continue;
    if(choices[token]==='remote'){merged.set(id,b);continue}
    const fields=Object.keys(values(a)).filter(k=>digest(a[k])!==digest(b[k])).map(k=>[k,compact(a[k]),compact(b[k])]);
    conflicts.push({token,name:a.title||a.en,fields});
  }
  return [...merged.values()];
}
const runNames=root=>existsSync(join(root,'Adapters'))?readdirSync(join(root,'Adapters')):[];
function mergeRuns(local,remote,dir){
  const names=new Set(runNames(local));
  for(const name of runNames(remote)){
    if(!names.has(name)){
      if(existsSync(join(dir,'Adapters',name)))throw Error('An incomplete local run conflicts with '+name+'. Check the data folder.');
      continue;
    }
    const a=join(local,'Adapters',name),b=join(remote,'Adapters',name);
    for(const file of ['adapter/adapter_model.safetensors','adapter/adapter_config.json','Unsloth-train.jsonl','Unsloth-eval.jsonl','result.json']){
      const x=join(a,file),y=join(b,file);
      if(!existsSync(x)&&!existsSync(y))continue;
      if(!existsSync(x)||!existsSync(y)||!readFileSync(x).equals(readFileSync(y)))
        throw Error('Two different training runs share the name '+name+'. Both copies were kept.');
    }
  }
  importRuns(local,remote);
}
export function createSync(dir,db,terms,io,refresh){
  const state=database(dir,'Sync.json',{enabled:false,base:{},commit:'',last:'',message:''});
  let busy=false,conflicts=[],closed=false;
  const set=fields=>state.update(v=>Object.assign(v,fields));
  function status(){
    const {enabled,commit,last,message}=state.get();
    return {enabled,commit,last,message,running:busy,conflicts};
  }
  function configure({enabled,confirmed}){
    if(busy||confirmed!==true||typeof enabled!=='boolean')throw Error('Confirm the sync setting first.');
    set({enabled,message:enabled?'Automatic sync enabled.':'Automatic sync off.'});
    conflicts=[];
  }
  async function run({choices={},checkOnly=false}={}){
    const start=state.get();
    if(busy||closed||!start.enabled)return;
    busy=true;
    let local,remote,merged;
    try{
      if(checkOnly&&!start.retry&&start.commit&&io.github.latest&&await io.github.latest()===start.commit)return;
      set({retry:true,message:'Checking the private backup…'});
      remote=io.temp();
      const {commit}=await io.github.downloadLearning(remote);
      if(closed)return;
      local=io.temp();merged=io.temp();
      const original=db.get(),drafts=original.records.filter(x=>!x.approved);
      io.bundle(local,true);
      const a=io.inspect(local),b=io.inspect(remote);
      if(b.counts.skipped||a.records.some(row=>row.photos.length!==(original.records.find(r=>r.id===row.id).photos||[]).length))
        throw Error('A photo or remote adapter could not be verified. Repair it and retry.');
      const issues=[];
      const rows=combine(a.records,b.records,r=>r.id,start.base,choices,issues);
      const glossary=validate(combine(a.terms,b.terms,t=>'term:'+termKey(t),start.base,choices,issues));
      conflicts=issues;
      if(issues.length){set({message:'Sync paused. Review both versions in Transfer. Neither copy was replaced.'});return}
      if(io.unique([],rows).length!==rows.length)throw Error('Different products share a barcode, REF or unbranded identity. Correct the duplicate before syncing.');
      const draftIds=new Set(drafts.map(d=>d.id));
      const incoming=rows.filter(r=>!draftIds.has(r.id));
      if(io.unique(drafts,incoming).length!==incoming.length)throw Error('A local draft matches a different shared product. Review its REF or barcode first.');
      const corrections=[...new Map([...a.corrections,...b.corrections].map(c=>[digest(c),c])).values()].sort((x,y)=>y.date.localeCompare(x.date));
      rows.sort((a,b)=>a.id.localeCompare(b.id));
      glossary.sort((a,b)=>termKey(a).localeCompare(termKey(b)));
      const localRows=new Map(a.records.map(r=>[r.id,r]));
      const rowIndex=new Map(rows.map(r=>[r.id,r]));
      const previous=new Map(original.records.map(x=>[x.id,x]));
      for(const row of rows){
        const old=previous.get(row.id);
        if(old?.approved&&fingerprint(localRows.get(row.id))!==fingerprint(row))
          row.revision=Math.max(row.revision,old.revision+1);
        for(const p of row.photos)io.copy(existsSync(join(local,'Photos',p.file))?local:remote,merged,p.file);
      }
      for(const c of corrections){
        const row=rowIndex.get(c.id);
        if(row)row.revision=Math.max(row.revision,c.revision);
      }
      mergeRuns(local,remote,dir);
      const n=importRuns(remote,merged);
      if(n.skipped||n.added!==new Set([...runNames(local),...runNames(remote)]).size||previewRuns(merged).skipped)throw Error('Adapter merge was incomplete. Both copies were kept.');
      writeFileSync(join(merged,'Learning.json'),JSON.stringify({type:'Oyudent Learning',version:1,records:rows,terms:glossary,corrections}),{flag:'wx'});
      io.inspect(merged);
      const stamp=digest([original,terms.list()]);
      const sent=await io.github.uploadLearning(merged,undefined,commit);
      if(closed)return;
      if(stamp!==digest([db.get(),terms.list()]))throw Error('This PC changed during sync. Review and sync again.');
      importRuns(merged,dir);
      terms.applySync(glossary);
      db.update(d=>{
        d.records=[...drafts,...incoming.map(r=>({...previous.get(r.id),...r}))].sort((x,y)=>y.updated.localeCompare(x.updated));
        d.corrections=[...new Map([...(d.corrections||[]),...corrections.filter(c=>!draftIds.has(c.id))].map(c=>[digest(c),c])).values()].sort((x,y)=>y.date.localeCompare(x.date));
      });
      refresh();
      const base=Object.fromEntries([...incoming.map(r=>[r.id,fingerprint(r)]),...glossary.map(t=>['term:'+termKey(t),fingerprint(t)])]);
      set({base,retry:false,commit:sent.commit,last:new Date().toISOString(),message:'Synced '+incoming.length+' approved products and '+n.added+' adapters.'+(draftIds.size?' Drafts stayed local.':'')});
    }catch(e){set({message:'Sync paused. '+(e.syscall?'Check local files and disk space.':e.message)+' Use Sync now to retry.'})}
    finally{io.remove(local);io.remove(remote);io.remove(merged);busy=false}
  }
  return {status,configure,run,dispose(){closed=true}};
}
