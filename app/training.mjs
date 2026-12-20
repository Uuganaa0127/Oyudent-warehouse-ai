import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, isAbsolute, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';

const script = join(import.meta.dirname,'train_adapter.py');
const trainingModels = Object.freeze({
  '4b':'unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit',
  '8b':'unsloth/Qwen3-8B-unsloth-bnb-4bit'
});
// PEFT can record either a base repository or its pre-quantized variant.
export function adapterSize(id){
  if(typeof id!=='string')return '';
  const match=/^(?:(?:unsloth|Qwen)\/)?Qwen3-(4B-Instruct-2507|8B)(?:-(?:unsloth-)?bnb-4bit)?$/i.exec(id);
  return match ? match[1].slice(0,2).toLowerCase() : '';
}
const setup = 'Install or repair Unsloth Studio for NVIDIA, or set OY_TRAIN_PYTHON to the full path of a compatible Python executable. Restart Warehouse.';
const utc = () => new Date().toISOString();
const pythonArgs = ['-I','-B','-u','-X','utf8',script];

function childEnv() {
  // This process needs a public base model only. Do not pass credentials or tracking settings.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(?:PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|PROGRAMDATA|ALLUSERSPROFILE|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|TEMP|TMP|LANG|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CUDA_PATH(?:_V\d+_\d+)?|CUDA_VISIBLE_DEVICES|HF_HOME|HF_HUB_CACHE|HF_HUB_OFFLINE|TRITON_CACHE_DIR)$/i.test(name)));
  return {...env,HF_HUB_DISABLE_IMPLICIT_TOKEN:'1',HF_HUB_DISABLE_TELEMETRY:'1',
    UNSLOTH_DISABLE_STATISTICS:'1',UNSLOTH_AUTO_INSTALL:'0',WANDB_MODE:'disabled',TOKENIZERS_PARALLELISM:'false'};
}

function detect() {
  const exe = process.env.OY_TRAIN_PYTHON || join(homedir(),'.unsloth','studio','unsloth_studio',
    ...(process.platform === 'win32' ? ['Scripts','python.exe'] : ['bin','python']));
  if (!isAbsolute(exe) || !existsSync(exe) || !existsSync(script)) return {exe:null, setup};
  // Probe reads package metadata only. Never import ML libraries or load a model on startup.
  const probe = spawnSync(exe,[...pythonArgs,'--probe'],{
    windowsHide:true, encoding:'utf8',timeout:6000,env:childEnv()
  });
  if (probe.status !== 0) return {exe:null,setup:setup+' '+(probe.stdout||'').trim().slice(0,180)};
  return {exe, setup:'Unsloth packages detected. CUDA and available memory will be checked when training starts.'};
}

let detected;
const installed = () => (detected ??= detect());
export function trainingPython() {return installed().exe||''}

export function createTraining(dir, {probe=installed, launch=spawn}={}) {
  const runtime = probe();
  const initial = {state:'idle',running:false,available:!!runtime.exe,setup:runtime.setup,
    message:'No training job started.',progress:0,logs:[],adapter:'',run:'',model:trainingModels['4b'],size:'4b',
    startedAt:'',finishedAt:'',examples:0};
  let job=initial, child=null;
  const status=()=>structuredClone(job);
  function start({size='4b'}={}){
    if(job.running)throw new Error('A training job is already running.');
    if(typeof size!=='string'||!/^[48]b$/i.test(size))throw Error('Select Qwen3 4B or 8B for training.');
    size=size.toLowerCase();
    if(!runtime.exe)throw new Error(runtime.setup);
    const input=join(dir,'Unsloth-train.jsonl');
    if(!existsSync(input)||!statSync(input).size) throw new Error('Approve products and refresh exports first.');
    const data=readFileSync(input,'utf8');
    const rows=data.split(/\r?\n/).filter(line=>line.trim());
    if(!rows.length)throw new Error('No training examples. Approve products and refresh exports first.');
    for(const line of rows){
      try{
        const {messages}=JSON.parse(line);
        if(!Array.isArray(messages)||messages.length!==3||!['system','user','assistant'].every(
          (role,i)=>messages[i].role===role&&typeof messages[i].content==='string'&&messages[i].content.trim()))throw Error();
        const product=JSON.parse(messages[1].content), answer=JSON.parse(messages[2].content);
        if(![product.source,answer.en,answer.mn,answer.mnName].every(s=>typeof s==='string'&&s.trim()))throw Error();
      }catch{throw new Error('Invalid bilingual training example. Refresh the approved exports and try again.')}
    }
    const base=resolve(dir,'Adapters');
    mkdirSync(base,{recursive:true});
    const run=mkdtempSync(join(base,utc().slice(0,19).replace(/[T:]/g,'-')+'-'));
    const validation=join(dir,'Unsloth-eval.jsonl');
    writeFileSync(join(run,'Unsloth-train.jsonl'),data,{flag:'wx'});
    writeFileSync(join(run,'Unsloth-eval.jsonl'),existsSync(validation)?readFileSync(validation):'',{flag:'wx'});
    job={...initial,size,model:trainingModels[size],run:run.slice(base.length+1),running:true,state:'running',startedAt:utc(),
      examples:rows.length,message:'Checking CUDA and loading the model…',logs:[]};
    let failure='';
    function note(message){
      job.message=message;
      job.logs.push(message);
      if(job.logs.length>20)job.logs.shift();
    }
    const stop=()=>{if(child)child.kill()};
    function finish(code){
      if(!job.running)return;
      process.removeListener('exit',stop);
      child=null;
      job.running=false;
      job.finishedAt=utc();
      if(job.state==='cancelling'){
        job.state='cancelled';note('Cancelled. No new adapter was published.');
      }else{
        try{
          if(code!==0 || failure)throw Error();
          const pending=join(run,'candidate');
          for(const file of ['adapter_config.json','adapter_model.safetensors']){
            const f=statSync(join(pending,file));if(!f.isFile()||!f.size)throw Error();
          }
          const config=JSON.parse(readFileSync(join(pending,'adapter_config.json'),'utf8'));
          if(config.peft_type!=='LORA'||adapterSize(config.base_model_name_or_path)!==job.size){
            failure='The adapter does not match the selected Qwen3 '+job.size.toUpperCase()+' model. Check the Unsloth installation.';
            throw Error();
          }
          const adapter=join(run,'adapter');
          renameSync(pending,adapter);
          Object.assign(job,{adapter,state:'completed',progress:100});
          note('Adapter saved locally. Compare with the current model on held-out products before using it.');
        }catch{
          job.state='failed';
          note(failure||'No complete adapter saved. Check NVIDIA drivers, free GPU memory, disk space and the Unsloth installation.');
        }
      }
      try{writeFileSync(join(run,'result.json'),JSON.stringify(job,null,2),{flag:'wx'})}
      catch{job.logs.push('Unable to save the job summary. Check disk space.')}
    }
    try{
      child=launch(runtime.exe,[...pythonArgs,'--train',size],{cwd:run,windowsHide:true,
        env:childEnv(),stdio:['pipe','pipe','ignore']});
      process.once('exit',stop);
      const out=createInterface({input:child.stdout,crlfDelay:Infinity});
      out.on('line',line=>{
        if(job.state!=='running'||!line.startsWith('OYTRAIN:'))return;
        try{
          const event=JSON.parse(line.slice(8));
          if(typeof event.message!=='string')return;
          const msg=event.message.slice(0,400);
          if(event.error)failure=msg;
          else{
            note(msg);
            if(Number.isFinite(event.percent))job.progress=Math.max(job.progress,Math.min(99,Math.round(event.percent)));
          }
        }catch{}
      });
      child.once('error',()=>{failure='Could not run Python. '+setup});
      child.once('close',finish);
      child.stdin.on('error',()=>{if(job.running&&!failure)failure='Python could not receive the training examples. '+setup});
      // Keep stdin open. A watcher in Python terminates this job on parent loss.
    }catch{failure='Could not launch the trainer. '+setup;finish(-1)}
    return status();
  }
  function cancel(){
    if(child&&job.state==='running'){
      job.state='cancelling';job.message='Stopping training…';
      if(!child.kill())job.message='Waiting for the training process to exit.';
    }
    return status();
  }
  return {status,start,cancel};
}
