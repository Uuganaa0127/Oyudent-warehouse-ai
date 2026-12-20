import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {setImmediate as tick} from 'node:timers/promises';
import {spawnSync} from 'node:child_process';
import {trainingPython} from '../training.mjs';
import {completed,createModels,snapshot} from '../models.mjs';
import {provider} from '../studio.mjs';
import {makeWarehouse} from '../warehouse.mjs';

const BASE='unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit';
const BASE8='unsloth/Qwen3-8B-unsloth-bnb-4bit';
const A='2026-12-20-14-52-01-6axYR4',B='2026-12-20-15-00-00-7tygV0';
const facts={title:'Porcelain dish',brand:'Example',ref:'PX-1',source:'Porcelain dish, 12 mm wide.',dimensions:'12 mm'};
const answer={en:'Porcelain dish 12 mm.',mn:'Шаазан таваг 12 мм.',mnName:'Шаазан таваг'};
const evaluated=JSON.stringify({messages:[{role:'system',content:'Translate.'},
  {role:'user',content:JSON.stringify(facts)},{role:'assistant',content:JSON.stringify(answer)}]})+'\n';

function sandbox(t){
  const root=resolve(tmpdir()),dir=mkdtempSync(join(root,'oy-models-'));
  t.after(()=>{assert.equal(dirname(dir),root);rmSync(dir,{recursive:true,force:true})});
  return dir;
}
function createRun(dir,name,overrides={}){
  const root=join(dir,'Adapters',name),dest=join(root,'adapter');
  mkdirSync(dest,{recursive:true});
  const meta={run:name,state:'completed',model:BASE,examples:5,finishedAt:'2026-12-20T15:02:03.000Z',adapter:dest,...overrides};
  const files={'result.json':JSON.stringify(meta),'Unsloth-eval.jsonl':evaluated,
    'Unsloth-train.jsonl':evaluated.replace('Porcelain dish','Training sample'),
    'adapter/adapter_config.json':JSON.stringify({peft_type:'LORA',base_model_name_or_path:meta.model||BASE,r:8}),
    'adapter/adapter_model.safetensors':'synthetic test weights, never loaded'};
  for(const [file,value] of Object.entries(files))writeFileSync(join(root,file),value);
  return root;
}
function rig(t){
  const dir=sandbox(t), launched=[],calls=[],controls=[];
  createRun(dir,A);createRun(dir,B,{model:BASE8,size:'8b'});
  const control={pause:async()=>{controls.push('pause')},resume:()=>{controls.push('resume')}};
  const gate=new Map();
  const reply=async(route,body,id)=>{
    if(route==='/models')return {data:[{id,loaded:true}]};
    calls.push({id,route,body});
    return {choices:[{message:{content:JSON.stringify(answer)}}]};
  };
  const studio=provider(async(route,body)=>reply(route,body,studio.current().id));
  const original=studio.current();
  function launch(folder,id){
    assert.equal(folder,dir);
    const worker={id,stopped:false,stop(){this.stopped=true},loaded:Promise.resolve().then(()=>gate.get(id)?.()),
      call:async(route,body)=>{if(worker.stopped)throw Error('Stale worker');return reply(route,body,id)}};
    launched.push(worker);
    return worker;
  }
  const models=createModels(dir,studio,control,launch);
  t.after(()=>models.dispose());
  return {dir,studio,original,models,control,launch,launched,calls,controls,gate};
}

test('Version list validates run identity, completion, required files and held-out snapshot selection',t=>{
  const dir=sandbox(t);
  assert.deepEqual(completed(dir),[]);
  createRun(dir,A);createRun(dir,B);
  createRun(dir,'not-a-job');
  createRun(dir,'2026-12-20-16-00-00-failed',{state:'failed'});
  createRun(dir,'2026-12-20-16-00-00-cancel',{state:'cancelled'});
  createRun(dir,'2026-12-20-16-00-00-wrong0',{run:A});
  const broken=createRun(dir,'2026-12-20-16-00-00-broken');
  writeFileSync(join(broken,'result.json'),'{');
  const partial=createRun(dir,'2026-12-20-16-00-00-absent');
  rmSync(join(partial,'adapter','adapter_model.safetensors'));
  const empty=createRun(dir,'2026-12-20-16-00-00-empty0');
  writeFileSync(join(empty,'adapter','adapter_model.safetensors'),'');
  for(const [suffix,type,base] of [['model0','LORA','unrelated/model'],['method','OTHER',BASE],['remote','LORA','https://example.invalid/'+BASE]]){
    const run=createRun(dir,'2026-12-20-16-00-00-'+suffix);
    writeFileSync(join(run,'adapter','adapter_config.json'),JSON.stringify({peft_type:type,base_model_name_or_path:base}));
  }
  assert.deepEqual(completed(dir).map(r=>r.name),[B,A]);
  assert.equal(completed(dir)[0].examples,5);
  assert.deepEqual(snapshot(dir,A),[{...facts,...answer}]);
  assert.throws(()=>snapshot(dir,'../'+A),/missing|incomplete/);
  assert.throws(()=>snapshot(dir,'2026-12-20-16-00-00-failed'),/missing|incomplete/);
});

test('Legacy 4B and new 8B adapters coexist, and size or base mismatches stay hidden',t=>{
  const dir=sandbox(t);
  createRun(dir,A,{model:undefined});
  const root=createRun(dir,B,{model:BASE8,size:'8b'});
  createRun(dir,'2026-12-20-16-00-00-mixed0',{size:'8b',model:BASE});
  for (const id of [BASE8,'unsloth/Qwen3-8B','Qwen/Qwen3-8B','unsloth/Qwen3-8B-bnb-4bit']) {
    writeFileSync(join(root,'adapter','adapter_config.json'),JSON.stringify({peft_type:'LORA',base_model_name_or_path:id}));
    assert.deepEqual(completed(dir).map(({name,size,model})=>[name,size,model]),[[B,'8b',BASE8],[A,'4b',BASE]]);
  }
  for (const id of [BASE,'other/Qwen3-8B','Qwen/Qwen3-8B-Base','https://example.invalid/'+BASE8]) {
    writeFileSync(join(root,'adapter','adapter_config.json'),JSON.stringify({peft_type:'LORA',base_model_name_or_path:id}));
    assert.deepEqual(completed(dir).map(r=>r.name),[A]);
  }
});

test('Switching is exclusive, the active model changes only on readiness and rollback returns to the default',async t=>{
  const {models,gate,studio,original,launched,controls}=rig(t);
  const baseline=models.describe().active;
  assert.equal(models.describe().previous,'');
  await assert.rejects(models.switchModel('modelRollback'),/previous model/);
  await assert.rejects(models.switchModel('useAdapter',{run:'not-found'}),/completed/);
  assert.equal(launched.length,0);
  const ready=Promise.withResolvers();
  gate.set(A,()=>ready.promise);
  const boot=models.switchModel('useAdapter',{run:A});
  await tick();
  assert.equal(models.describe().switching,true);
  assert.equal(studio.current(),original);
  await assert.rejects(models.switchModel('useAdapter',{run:B}),/changing/);
  ready.resolve();await boot;
  const active=models.describe();
  assert.equal(active.adapter,A);assert.ok(active.active.includes(A));
  assert.equal(active.previous,baseline);assert.equal(active.switching,false);
  await assert.rejects(models.pause(),/default translator/);
  await models.switchModel('modelRollback');
  assert.equal(models.describe().active,baseline);
  assert.equal(models.describe().previous,'');
  assert.equal(launched[0].stopped,true);
  assert.deepEqual(controls,['pause','resume']);
});

test('An initial load failure restores the portable model without creating a rollback entry',async t=>{
  const {models,gate,original,studio,launched,controls}=rig(t);
  gate.set(A,()=>{throw Error('No cached base weights')});
  await assert.rejects(models.switchModel('useAdapter',{run:A}),/cached base weights/);
  assert.equal(launched[0].stopped,true);
  assert.equal(studio.current(),original);
  assert.equal(models.describe().previous,'');assert.equal(models.describe().switching,false);
  assert.deepEqual(controls,['pause','resume']);
});

test('A failed rollback restores the current adapter on a fresh worker and a retry reopens the previous version',async t=>{
  const {models,gate,studio,launched}=rig(t);
  await models.switchModel('useAdapter',{run:A});
  await models.switchModel('useAdapter',{run:B});
  gate.set(A,()=>{throw Error('GPU memory exhausted')});
  await assert.rejects(models.switchModel('modelRollback'),/GPU memory/);
  const restored=models.describe();
  assert.equal(restored.adapter,B);assert.ok(restored.previous.includes(A));
  assert.deepEqual(launched.map(w=>w.id),[A,B,A,B]);
  assert.deepEqual(launched.map(w=>w.stopped),[true,true,true,false]);
  assert.equal((await studio.current().call('/models')).data[0].id,B);
  gate.delete(A);
  await models.switchModel('modelRollback');
  assert.equal(models.describe().adapter,A);
  assert.equal(launched.at(-1).id,A);
  await models.switchModel('modelRollback');
  assert.equal(models.describe().adapter,'');
});

test('Warehouse validation identifies each model version and compares only the matching frozen held-out data',async t=>{
  const {dir,original,control,launch,calls}=rig(t);
  const trainer={status:()=>({available:true,running:false,state:'idle'})};
  const app=makeWarehouse(dir,original.call,{trainer,control,launch});
  t.after(()=>app.shutdown());
  async function evaluate(run){
    await app.act('evaluate',{run});
    for(let i=0;i<50;i++){
      const status=(await app.act('learning')).evaluation;
      if(!status.running){
        assert.equal(status.error,'');
        return status.runs[0];
      }
      await tick();
    }
    assert.fail('Validation still running.');
  }
  const base=await evaluate(A);
  assert.equal(base.model,(await app.act('learning')).model.active);
  await app.act('useAdapter',{run:A});
  assert.deepEqual(await app.act('model'),{online:true});
  assert.equal(app.state().model,A);
  await assert.rejects(app.act('evaluate',{run:B}),/held-out/);
  await assert.rejects(app.act('evaluate',{}),/held-out/);
  const result=await evaluate(A);
  const status=await app.act('learning');
  assert.equal(result.model,status.model.active);
  assert.equal(result.dataset,base.dataset);assert.notEqual(result.model,base.model);
  assert.equal(status.model.adapter,A);
  assert.deepEqual(status.model.versions.map(v=>v.name),[B,A]);
  assert.equal(result.failed,0);assert.equal(result.exact,100);
  assert.equal(calls.at(-1).body.model,A);
  assert.ok(!JSON.stringify(calls.at(-1).body.messages).includes(answer.mnName));
  await app.act('modelRollback',{});
  assert.equal((await app.act('learning')).model.active,base.model);
});

test('Optional local worker dry run uses only fake ML modules and round-trips Cyrillic over UTF-8 pipes',t=>{
  const python=trainingPython();
  if(!python)return t.skip('Local Unsloth environment not present.');
  const dir=sandbox(t);
  const worker=join(import.meta.dirname,'..','adapter_worker.py');
  const mock=String.raw`
import contextlib, os, runpy, sys, types, pathlib
worker, folder, exact = sys.argv[1:]
class FakeIDs:
    shape = [1, 3]
class Inputs(dict):
    def to(self, device):
        assert device == "mock"
        return self
class Tokenizer:
    def apply_chat_template(self, messages, **kw):
        assert kw["enable_thinking"] is False and kw["add_generation_prompt"] is True
        assert messages[-1]["content"] == "Холих хавтан"
        return "input"
    def __call__(self, text, **kw):
        return Inputs(input_ids=FakeIDs())
    def decode(self, answer, **kw):
        assert answer == [9]
        return "Шилэн хавтан"
class Model:
    device = "mock"
    def generate(self, **kwargs):
        assert kwargs["max_new_tokens"] == 64
        return [[1,2,3,9]]
class FakeLanguage:
    @staticmethod
    def from_pretrained(**kw):
        assert pathlib.Path(kw["model_name"]) == pathlib.Path(folder).resolve()
        assert kw["use_exact_model_name"] == (exact=="true")
        assert kw["local_files_only"] and kw["load_in_4bit"] and not kw["trust_remote_code"]
        assert os.environ["HF_HUB_OFFLINE"]=="1"
        return Model(), Tokenizer()
    @staticmethod
    def for_inference(model):
        pass
sys.modules["unsloth"] = types.SimpleNamespace(FastLanguageModel=FakeLanguage)
sys.modules["torch"] = types.SimpleNamespace(inference_mode=contextlib.nullcontext)
sys.argv = [worker,folder]
runpy.run_path(worker, run_name="__main__")
`;
  const input=JSON.stringify({messages:[{role:'user',content:'Холих хавтан'}],max_tokens:64})+'\n';
  for(const [id,model,exact] of [[A,BASE,true],[B,BASE8,true],['2026-12-20-16-00-00-alias8','unsloth/Qwen3-8B',false]]){
  const run=createRun(dir,id,{model});
  const result=spawnSync(python,['-I','-B','-u','-X','utf8','-c',mock,worker,join(run,'adapter'),String(exact)],
    {cwd:run,windowsHide:true,encoding:'utf8',timeout:5000,input});
  assert.equal(result.status,0,result.stdout+result.stderr);
  const replies=result.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line.slice('OYDATA '.length)));
  assert.ok(replies[0].ready);
  assert.equal(replies[1].text,'Шилэн хавтан');
  }
});
