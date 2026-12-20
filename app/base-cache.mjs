import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {completed} from './models.mjs';
import {trainingPython} from './training.mjs';

const script = join(import.meta.dirname,'base_cache.py');
const errors = {
  2:'Select a supported Qwen3 adapter.',
  3:'Repair the Hugging Face Hub and safetensors packages in Unsloth, then restart Warehouse.',
  4:'The cached base is incomplete or invalid. Check the model cache and try again.',
  5:'Base download failed. Check the internet connection and Hugging Face access, then retry.',
  6:'Cannot write to the model cache. Check free disk space and folder permissions.',
  7:'The base is missing and HF_HUB_OFFLINE is enabled. Turn off offline mode and restart Warehouse.'
};

function cacheEnv(){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(?:PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|PROGRAMDATA|PROGRAMFILES(?:\(X86\))?|TEMP|TMP|LANG|HF_HOME|HF_HUB_CACHE|HF_HUB_OFFLINE)$/i.test(key)));
  return {...env,HF_HUB_DISABLE_IMPLICIT_TOKEN:'1',HF_HUB_DISABLE_TELEMETRY:'1',
    DO_NOT_TRACK:'1',HF_HUB_DISABLE_PROGRESS_BARS:'1'};
}

export function createBaseCache(dir,{probe=trainingPython,launch=spawn}={}){
  const exe=probe();
  let child=null, cancelling=false;
  let job={available:!!exe,running:false,run:'',state:'idle',message:''};
  const status=()=>({...job});
  function stop(){
    if(!child||cancelling)return;
    cancelling=true;
    job.message='Stopping base preparation…';
    // The helper also exits on a closed input pipe if Warehouse is terminated.
    child.stdin?.destroy();
    try{child.kill()}catch{}
  }
  function start({run,confirmed}={}){
    if(job.running)throw Error('A base model is already being prepared.');
    if(confirmed!==true)throw Error('Confirm the public base model download first.');
    if(!exe)throw Error('Install Unsloth Studio or configure OY_TRAIN_PYTHON and restart Warehouse.');
    const adapter=completed(dir).find(record=>record.name===run);
    if(!adapter)throw Error('Choose a completed adapter with a supported Qwen3 base model.');
    const label='Qwen3 '+adapter.size.toUpperCase();
    // Only a validated size is sent to Python. The child never receives the run or data folder.
    const io=launch(exe,['-I','-B','-u','-X','utf8',script,adapter.size],
      {cwd:import.meta.dirname,windowsHide:true,env:cacheEnv(),stdio:['pipe','ignore','ignore']});
    job={available:true,running:true,run,state:'running',
      message:'Checking the '+label+' cache and downloading missing files. This may take several minutes.'};
    child=io;
    cancelling=false;
    process.once('exit',stop);
    function finish(code){
      if(io!==child)return;
      process.removeListener('exit',stop);
      child=null;
      job.running=false;
      job.state=cancelling?'cancelled':code===0?'completed':'failed';
      job.message=cancelling?'Preparation cancelled. Retry to reuse cached files.':
        code===0?label+' base files are ready. Load the adapter to test it.':
        errors[code]||'Base preparation stopped unexpectedly. Check Unsloth and try again.';
    }
    io.once('error',()=>finish(null));
    io.once('close',finish);
    return status();
  }
  function cancel(){stop();return status()}
  return {status,start,cancel,dispose:stop};
}
