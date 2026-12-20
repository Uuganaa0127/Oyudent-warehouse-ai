import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {existsSync,readFileSync,readdirSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {adapterSize,trainingPython} from './training.mjs';

export function completed(dir){
 const base=join(dir,'Adapters');
 if(!existsSync(base)||lstatSync(base).isSymbolicLink())return [];
 const runs=[];
 for(const name of readdirSync(base).filter(s=>/^\d{4}(-\d{2}){5}-[a-zA-Z0-9]{6}$/.test(s)).sort().reverse()){
   const root=join(base,name),dest=join(root,'adapter');
   try{
     if([root,dest,join(root,'result.json'),join(dest,'adapter_config.json'),join(dest,'adapter_model.safetensors'),join(root,'Unsloth-eval.jsonl')].some(p=>lstatSync(p).isSymbolicLink()))continue;
     const meta=JSON.parse(readFileSync(join(root,'result.json'),'utf8'));
     if(meta.run!==name||meta.state!=='completed')continue;
     const weights=lstatSync(join(dest,'adapter_model.safetensors'));
     const config=JSON.parse(readFileSync(join(dest,'adapter_config.json'),'utf8'));
     const size=adapterSize(config.base_model_name_or_path);
     if(!weights.isFile()||weights.size===0||config.peft_type!=='LORA'||!size)continue;
     if((meta.size!==undefined&&meta.size!==size)||(meta.model!==undefined&&adapterSize(meta.model)!==size))continue;
     runs.push({name,examples:meta.examples,finishedAt:meta.finishedAt,size,model:meta.model??config.base_model_name_or_path});
   }catch{}
 }
 return runs;
}
export function snapshot(dir,name){
 if(!completed(dir).some(r=>r.name===name))throw Error('This training run is incomplete or missing.');
 return readFileSync(join(dir,'Adapters',name,'Unsloth-eval.jsonl'),'utf8').split(/\r?\n/).filter(Boolean).map(line=>{
  const {messages}=JSON.parse(line);
  return {...JSON.parse(messages[1].content),...JSON.parse(messages[2].content)};
 });
}
// The worker runs only when the user selects a locally completed run.
function localAdapter(dir,name){
 const exe=trainingPython();
 if(!exe||!completed(dir).some(r=>r.name===name))throw Error('Check your Unsloth installation and the saved adapter.');
 const root=join(dir,'Adapters',name);
 const io=spawn(exe,['-I','-u','-B','-X','utf8',join(import.meta.dirname,'adapter_worker.py'),join(root,'adapter')],{
     cwd:root,windowsHide:true,stdio:['pipe','pipe','ignore'],
     env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/TOKEN|KEY|SECRET|PASSWORD|UNSLOTH_|WANDB_/i.test(k))),
         UNSLOTH_COMPILE_DISABLE:'1',UNSLOTH_DISABLE_STATISTICS:'1',UNSLOTH_AUTO_INSTALL:'0'}});
 let ready=false,closed=false,pending,timer;
 const finish=(err,value)=>{
   clearTimeout(timer);const cb=pending;pending=null;
   if(err)cb?.reject(err);else cb?.resolve(value);
 };
 function stop(){
   if(closed)return;
   closed=true;ready=false;process.removeListener('exit',stop);
   finish(Error('The adapter stopped. Try reloading it or return to the default model.'));
   io.stdin.destroy();try{io.kill()}catch{}
 }
 process.once('exit',stop);
 const request=(data,ms)=>new Promise((resolve,reject)=>{
   if(pending||closed)return reject(Error('Adapter busy or offline. Try again after the current job.'));
   pending={resolve,reject};
   timer=setTimeout(()=>{finish(Error('Adapter timed out. Check GPU memory.'));stop()},ms);
   if(data)io.stdin.write(JSON.stringify(data)+'\n');
 });
 io.on('error',stop);io.on('exit',stop);io.stdin.on('error',stop);
 const lines=createInterface({input:io.stdout,crlfDelay:Infinity});
 lines.on('line',line=>{
   if(!line.startsWith('OYDATA ')||!pending)return;
   try{const msg=JSON.parse(line.slice(7));if(msg.error)return finish(Error(msg.error));
       if(msg.ready)ready=true;
       finish(null,msg);
   }catch{finish(Error('Invalid reply from the adapter.'))}
 });
 return {stop,loaded:request(null,200000),async call(route,body){
    if(route==='/models')return {data:ready?[{id:name}]:[]};
    if(!ready||route!=='/chat/completions')throw Error('This adapter is offline.');
    const result=await request({messages:body.messages,max_tokens:body.max_tokens},160000);
    return {choices:[{message:{content:result.text}}]};
 }};
}
const label=r=>r.label+' / '+r.id;
export function createModels(dir,studio,control={},launch=localAdapter){
 const base=studio.current();
 let worker, switching=false, stopped=false;
 const stack=[];
 const stop=()=>{worker?.stop();worker=null};
 const describe=()=>({active:label(studio.current()),adapter:studio.current().adapter||'',
   previous:stack.length?label(stack.at(-1)):'',switching,versions:completed(dir)});
 async function launchSet(target){
   if(target.adapter){
     await control.pause?.();
     if(stopped)throw Error('Warehouse is closing.');
     worker=launch(dir,target.adapter);
     await worker.loaded;
     studio.use({...target,call:worker.call});
   }else{
     if(target===base)control.resume?.();
     else{
       const response=await target.call('/models');
       if(!response?.data?.some(x=>x.id===target.id&&x.loaded!==false))throw Error('The previous Studio model is no longer loaded. Reload it in Studio, or select the default model.');
     }
     studio.use(target);
   }
 }
 async function switchModel(action,x={}){
   if(switching||stopped)throw Error('Already changing models.');
   const old=studio.current();
   switching=true;
   try{
     if(action==='connectStudio'){
       const res=await studio.connect(x);
       stack.push(old);stop();return res;
     }
     const rollback=action==='modelRollback';
     const target=rollback?stack.at(-1):action==='useAdapter'?{adapter:x.run,id:x.run,label:'Oyudent LoRA'}:base;
     if(!target)throw Error('No previous model in this session.');
     if(action==='useAdapter'&&!completed(dir).some(r=>r.name===x.run))throw Error('Choose a completed training run.');
     if(target===old)return {ok:true};
     stop();
     try{await launchSet(target)}
     catch(e){
       stop();
       try{await launchSet(old)}catch{stop();await launchSet(base)}
       throw e;
     }
     if(rollback)stack.pop();else stack.push(old);
     return {ok:true}
   }finally{switching=false;if(stack.length>12)stack.shift()}
 }
 return {describe,switchModel,async pause(){
   if(studio.current().adapter)throw Error('Select the default translator before starting a new training run.');
   await control.pause?.();
 },resume(){if(!stopped)control.resume?.()},dispose(){stopped=true;stop()}};
}

