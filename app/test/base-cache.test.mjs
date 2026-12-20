import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createBaseCache} from '../base-cache.mjs';
import {trainingPython} from '../training.mjs';

const run='2026-12-20-14-52-01-6axYR4';
function fixture(t,model='Qwen/Qwen3-8B'){
  const temp=resolve(tmpdir()),dir=mkdtempSync(join(temp,'oy-cache-'));
  t.after(()=>{assert.equal(dirname(dir),temp);rmSync(dir,{recursive:true,force:true})});
  const root=join(dir,'Adapters',run),adapter=join(root,'adapter');
  mkdirSync(adapter,{recursive:true});
  writeFileSync(join(root,'result.json'),JSON.stringify({run,state:'completed'}));
  writeFileSync(join(root,'Unsloth-eval.jsonl'),'private products');
  writeFileSync(join(adapter,'adapter_config.json'),JSON.stringify({peft_type:'LORA',base_model_name_or_path:model}));
  writeFileSync(join(adapter,'adapter_model.safetensors'),'private adapter');
  const jobs=[];
  const cache=createBaseCache(dir,{probe:()=>'mock-python',launch(exe,args,opts){
    const child=Object.assign(new EventEmitter(),{kill(){this.killed=true}});
    jobs.push({exe,args,opts,child});
    return child;
  }});
  t.after(cache.dispose);
  return {cache,dir,jobs};
}

test('base preparation needs confirmation, a recognized adapter and Unsloth',t=>{
  const {cache,dir,jobs}=fixture(t,'unknown/repository');
  assert.equal(cache.status().state,'idle');
  assert.throws(()=>cache.start({run,confirmed:'true'}),/Confirm/);
  assert.throws(()=>cache.start({run:'../',confirmed:true}),/completed/);
  assert.throws(()=>cache.start({run,confirmed:true}),/completed/);
  const unavailable=createBaseCache(dir,{probe:()=>''});
  assert.equal(unavailable.status().available,false);
  assert.throws(()=>unavailable.start({run,confirmed:true}),/Unsloth/);
  assert.equal(jobs.length,0);
});

test('only validated size and sanitized environment go to the worker',t=>{
  const {cache,dir,jobs}=fixture(t);
  const start=()=>cache.start({run,confirmed:true,size:'4b',repo:'other/repo'});
  assert.equal(start().state,'running');
  assert.throws(start,/already/);
  const {exe,args,opts,child}=jobs[0];
  assert.equal(exe,'mock-python');
  assert.equal(args.at(-1),'8b');
  assert.ok(!args.join(' ').includes(dir)&&!args.includes(run));
  assert.equal(opts.env.HF_HUB_DISABLE_IMPLICIT_TOKEN,'1');
  assert.equal(opts.env.HF_HOME,process.env.HF_HOME);
  assert.equal(opts.env.HF_TOKEN,undefined);
  assert.equal(opts.env.HF_ENDPOINT,undefined);
  child.emit('close',0);
  assert.equal(cache.status().state,'completed');
  start();
  jobs[1].child.emit('error',Error('private error'));
  assert.equal(cache.status().state,'failed');
  assert.doesNotMatch(cache.status().message,/private/);
  start();
  jobs[1].child.emit('close',0);
  assert.equal(cache.status().running,true);
  jobs[2].child.emit('close',6);
  assert.match(cache.status().message,/disk/);
});

test('cancellation prevents a late success and dispose stops pending downloads',t=>{
  const {cache,jobs}=fixture(t,'unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit');
  cache.start({run,confirmed:true});
  assert.equal(jobs[0].args.at(-1),'4b');
  cache.cancel();
  assert.equal(jobs[0].child.killed,true);
  jobs[0].child.emit('close',0);
  assert.equal(cache.status().state,'cancelled');
  cache.start({run,confirmed:true});
  cache.dispose();
  assert.equal(jobs[1].child.killed,true);
  jobs[1].child.emit('close',null);
  assert.equal(cache.status().running,false);
});

test('offline Python helper checks cache, fixed repositories, sharded weights and file restrictions',t=>{
  const python=trainingPython();
  if(!python)return t.skip('Unsloth Python unavailable');
  const helper=resolve(import.meta.dirname,'../base_cache.py');
  const result=spawnSync(python,['-I','-B','-c',String.raw`
import sys, runpy, os, types, tempfile, json, struct
from pathlib import Path
prepare=runpy.run_path(sys.argv[1])['prepare']
calls=[]
def mock(**options):
    calls.append(options)
    return str(root)
sys.modules['huggingface_hub']=types.SimpleNamespace(snapshot_download=mock)
with tempfile.TemporaryDirectory() as d:
    root=Path(d)
    assert prepare('../')==2 and not calls
    os.environ['HF_HUB_OFFLINE']='1'
    assert prepare('8b')==7 and len(calls)==1 and calls[-1]['local_files_only']
    os.environ['HF_HUB_OFFLINE']='0'
    assert prepare('8b')==4 and len(calls)==3
    assert calls[-1]['repo_id']=='unsloth/Qwen3-8B-unsloth-bnb-4bit'
    assert calls[-1]['token'] is False
    assert all(p.endswith(('.safetensors','.json','.txt','.jinja')) for p in calls[-1]['allow_patterns'])
    (root/'config.json').write_text('{"model_type":"qwen3"}')
    for filename in ('tokenizer.json','tokenizer_config.json'):
        (root/filename).write_text('{}')
    header=json.dumps({'w':{'dtype':'U8','shape':[1],'data_offsets':[0,1]}}).encode()
    shard='model-00001-of-00001.safetensors'
    (root/shard).write_bytes(struct.pack('<Q',len(header))+header+b'A')
    index=root/'model.safetensors.index.json'
    index.write_text(json.dumps({'weight_map':{'w':shard}}))
    assert prepare('4b')==0 and len(calls)==4 and calls[-1]['local_files_only']
    assert calls[-1]['repo_id']=='unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit'
    index.write_text(json.dumps({'weight_map':{'w':'../'+shard}}))
    assert prepare('4b')==4
`,helper],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(result.status,0,result.stderr);
});
