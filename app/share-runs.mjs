import {
  closeSync,fstatSync,lstatSync,mkdirSync,mkdtempSync,openSync,opendirSync,
  readSync,renameSync,rmSync,writeFileSync
} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {adapterSize} from './training.mjs';

const MiB=1024*1024, runName=/^\d{4}(-\d{2}){5}-[a-zA-Z0-9]{6}$/;
const stat=path=>lstatSync(path,{throwIfNoEntry:false});
function check(ok){
  if(!ok)throw Error('Invalid or unsupported training run.');
}

// Refuse linked directories, including junctions anywhere above the selected folder.
function folder(path,required=true){
  const info=stat(path);
  if(!info&&!required)return false;
  if(!info?.isDirectory()||info.isSymbolicLink())throw Error('Use a regular folder for adapter transfers.');
  return true;
}
function adapters(dir){
  const root=resolve(dir);
  for(let p=root;;p=dirname(p)){
    folder(p);
    if(dirname(p)===p)break;
  }
  const path=join(root,'Adapters');
  folder(path,false);
  return path;
}

function read(path,limit,budget,optional=false){
  const info=stat(path);
  if(!info&&optional)return;
  check(info?.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size<=limit&&info.size<=budget.bytes);
  const file=openSync(path,'r');
  try{
    const opened=fstatSync(file);
    check(opened.isFile()&&opened.nlink===1&&opened.size===info.size&&opened.dev===info.dev&&opened.ino===info.ino);
    budget.bytes-=opened.size;
    const data=Buffer.alloc(opened.size);
    for(let pos=0;pos<data.length;){
      const count=readSync(file,data,pos,data.length-pos,pos);
      check(count>0);
      pos+=count;
    }
    return data;
  }finally{closeSync(file)}
}

function snapshot(data){
  const lines=[],text=new TextDecoder('utf-8',{fatal:true}).decode(data);
  for(let start=0;start<text.length;){
    const end=text.indexOf('\n',start),line=text.slice(start,end===-1?text.length:end);
    start=end===-1?text.length:end+1;
    if(!line.trim())continue;
    check(line.length<=128*1024&&lines.length<50000);
    const {messages}=JSON.parse(line);
    check(Array.isArray(messages)&&messages.length===3&&['system','user','assistant'].every(
      (role,i)=>messages[i].role===role&&typeof messages[i].content==='string'&&messages[i].content.trim()));
    const {title,brand,ref,source,packaging,dimensions}=JSON.parse(messages[1].content);
    const {en,mn,mnName}=JSON.parse(messages[2].content);
    check([source,en,mn,mnName].every(v=>typeof v==='string'&&v.trim()));
    check([title,brand,ref,packaging,dimensions].every(v=>v===undefined||typeof v==='string'));
    lines.push(JSON.stringify({messages:[
      {role:'system',content:messages[0].content},
      {role:'user',content:JSON.stringify({title,brand,ref,source,packaging,dimensions})},
      {role:'assistant',content:JSON.stringify({en,mn,mnName})}
    ]})+'\n');
  }
  return lines.join('');
}

// Reconstruct the two Warehouse LoRA profiles. Never copy tokenizer templates,
// arbitrary model loading options, training logs, or the source PC's paths.
function filesFor(root,name,budget){
  const adapter=join(root,'adapter');
  folder(root);
  folder(adapter);
  const meta=JSON.parse(read(join(root,'result.json'),MiB,budget));
  check(meta.run===name&&meta.state==='completed');
  const cfg=JSON.parse(read(join(adapter,'adapter_config.json'),128*1024,budget));
  const base=cfg.base_model_name_or_path,size=adapterSize(base);
  check(size&&cfg.peft_type==='LORA'&&(meta.size===undefined||meta.size===size));
  check(meta.model===undefined||adapterSize(meta.model)===size);
  const r=cfg.r??(size==='8b'?4:8),alpha=cfg.lora_alpha??r*2;
  check([4,8].includes(r)&&alpha===r*2);
  const targets=size==='8b'?['q_proj','v_proj']:['q_proj','k_proj','v_proj','o_proj'];
  if(cfg.target_modules!==undefined)check(Array.isArray(cfg.target_modules)&&cfg.target_modules.length===targets.length&&
    targets.every(t=>cfg.target_modules.includes(t)));
  const config={peft_type:'LORA',base_model_name_or_path:base,task_type:'CAUSAL_LM',r,lora_alpha:alpha,
    lora_dropout:0,bias:'none',target_modules:targets,inference_mode:true};
  const result={run:name,state:'completed',size,model:meta.model??base};
  if(Number.isSafeInteger(meta.examples)&&meta.examples>=0)result.examples=meta.examples;
  if(typeof meta.finishedAt==='string'&&Number.isFinite(Date.parse(meta.finishedAt)))
    result.finishedAt=new Date(meta.finishedAt).toISOString();
  const files={
    'result.json':JSON.stringify(result,null,2),
    'adapter/adapter_config.json':JSON.stringify(config,null,2),
    'Unsloth-eval.jsonl':snapshot(read(join(root,'Unsloth-eval.jsonl'),16*MiB,budget))
  };
  const training=read(join(root,'Unsloth-train.jsonl'),32*MiB,budget,true);
  if(training)files['Unsloth-train.jsonl']=snapshot(training);
  const weights=read(join(adapter,'adapter_model.safetensors'),128*MiB,budget);
  check(weights.length>0);
  files['adapter/adapter_model.safetensors']=weights;
  return files;
}

function publish(dest,name,files){
  if(!folder(dest,false))mkdirSync(dest);
  const target=join(dest,name),stage=mkdtempSync(join(dest,'.transfer-'));
  let done=false;
  try{
    mkdirSync(join(stage,'adapter'));
    for(const [file,data] of Object.entries(files))writeFileSync(join(stage,file),data,{flag:'wx'});
    if(stat(target))return false;
    renameSync(stage,target);
    done=true;
    return true;
  }finally{
    if(!done&&dirname(stage)===dest)rmSync(stage,{recursive:true,force:true});
  }
}

function transfer(source,destination,signatures){
  const src=adapters(source),dest=signatures?null:adapters(destination);
  const counts={added:0,skipped:0},budget={bytes:1024*MiB};
  if(!folder(src,false))return counts;
  const entries=opendirSync(src);
  try{
    for(let i=0;;i++){
      const entry=entries.readSync();
      if(!entry)break;
      if(i>=128){counts.skipped++;break}
      const {name}=entry;
      if(!runName.test(name)||(dest&&stat(join(dest,name)))){counts.skipped++;continue}
      let files;
      try{files=filesFor(join(src,name),name,budget)}
      catch{counts.skipped++;continue}
      if(signatures){
        const digest=createHash('sha256').update(name);
        for(const [key,data] of Object.entries(files)){
          digest.update(key).update(createHash('sha256').update(data).digest());
        }
        signatures.push(digest.digest('hex'));
        counts.added++;
      }else if(publish(dest,name,files))counts.added++;
      else counts.skipped++;
    }
  }finally{entries.closeSync()}
  return counts;
}

export function exportRuns(dir,transferDir){return transfer(dir,transferDir)}
export function importRuns(dir,transferDir){return transfer(transferDir,dir)}
// Hash only validated files as they would be imported, independent of directory order.
export function previewRuns(transferDir){
  const signatures=[];
  const counts=transfer(transferDir,null,signatures);
  const signature=createHash('sha256').update(signatures.sort().join('')).digest('hex');
  return {...counts,signature};
}

