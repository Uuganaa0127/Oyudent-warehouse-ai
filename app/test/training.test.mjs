import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTraining, trainingPython } from '../training.mjs';

const base4='unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit', base8='unsloth/Qwen3-8B-unsloth-bnb-4bit';

const row = (name) => JSON.stringify({messages:[
  {role:'system',content:'Translate only.'},
  {role:'user',content:JSON.stringify({title:name,source:'Glass dish'})},
  {role:'assistant',content:JSON.stringify({en:'Glass dish',mn:'Шилэн таваг',mnName:'Таваг'})}
]})+'\n';

function sandbox(t) {
  const dir=mkdtempSync(join(tmpdir(),'warehouse-train-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const train=join(dir,'Unsloth-train.jsonl'), evaluation=join(dir,'Unsloth-eval.jsonl');
  writeFileSync(train,row('Example'));
  writeFileSync(evaluation,row('Held out'));
  const jobs=[];
  const trainer=createTraining(dir,{
    probe:()=>({exe:'mock-python',setup:'Ready'}),
    launch(exe,args,opts){
      const child=new EventEmitter();
      const run=opts.cwd;
      Object.assign(child,{exe,args,opts,run,stdin:new PassThrough(),stdout:new PassThrough(),
        event:(event)=>child.stdout.write('OYTRAIN:'+JSON.stringify(event)+'\n'),
        kill(){child.stopped=true;return true},
        save(base=args.at(-1)==='8b'?base8:base4){
          mkdirSync(join(run,'candidate'));
          writeFileSync(join(run,'candidate','adapter_config.json'),JSON.stringify({peft_type:'LORA',base_model_name_or_path:base}));
          writeFileSync(join(run,'candidate','adapter_model.safetensors'),'Mock weights');
        },
        finish(code){child.stdout.end();child.stdin.end();child.emit('close',code)}
      });
      jobs.push(child);
      return child;
    }
  });
  return {trainer,dir,jobs,train,evaluation};
}

test('No implicit launch. A start captures separate approved train/eval snapshots and streams bounded progress.',t=>{
  const {trainer,jobs,train,evaluation}=sandbox(t);
  assert.equal(trainer.status().state,'idle');assert.equal(jobs.length,0);
  const started=trainer.start(),job=jobs[0];
  assert.equal(started.running,true);assert.equal(started.examples,1);
  assert.equal(job.exe,'mock-python');assert.deepEqual(job.args.slice(-2),['--train','4b']);
  assert.equal(started.model,base4);assert.equal(started.size,'4b');
  assert.ok(job.opts.windowsHide);assert.ok(!job.opts.shell);
  assert.equal(job.opts.env.UNSLOTH_AUTO_INSTALL,'0');assert.equal(job.opts.env.HF_HUB_DISABLE_IMPLICIT_TOKEN,'1');
  assert.ok(!('UNSLOTH_API_KEY' in job.opts.env));assert.ok(!('HF_TOKEN' in job.opts.env));
  assert.equal(job.stdin.writableEnded,false);
  assert.throws(()=>trainer.start(),/already/);
  writeFileSync(train,row('New'));writeFileSync(evaluation,'');
  assert.equal(readFileSync(join(job.run,'Unsloth-train.jsonl'),'utf8'),row('Example'));
  assert.equal(readFileSync(join(job.run,'Unsloth-eval.jsonl'),'utf8'),row('Held out'));
  job.stdout.write('Private library debug line\n');
  for(let i=0;i<24;i++)job.event({message:'Step '+i,percent:i*3});
  const status=trainer.status();assert.equal(status.progress,69);
  assert.equal(status.logs.length,20);assert.equal(status.logs[0],'Step 4');
  status.logs.pop();assert.equal(trainer.status().logs.length,20);
  job.save();assert.equal(trainer.status().adapter,'');
  job.finish(0);
  const done=trainer.status();
  assert.equal(done.state,'completed');assert.equal(done.progress,100);assert.equal(done.running,false);
  assert.match(done.run,/^\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d-[A-Za-z0-9]{6}$/);
  assert.equal(done.adapter,join(job.run,'adapter'));
  assert.equal(readFileSync(join(done.adapter,'adapter_model.safetensors'),'utf8'),'Mock weights');
  assert.deepEqual(JSON.parse(readFileSync(join(job.run,'result.json'),'utf8')),done);
  const second=trainer.start();assert.notEqual(second.run,done.run);
  jobs[1].finish(0);
  assert.equal(trainer.status().state,'failed');assert.equal(trainer.status().adapter,'');
  assert.ok(existsSync(done.adapter));
});

test('8B is opt-in, validates the selected base and keeps the size in the run summary',t=>{
  const {trainer,jobs,dir}=sandbox(t);
  for(const size of ['','7b','14b','8b --other','../../8b',null,['8b'],8]){
    assert.throws(()=>trainer.start({size}),/4B or 8B/);
  }
  assert.equal(jobs.length,0);assert.equal(existsSync(join(dir,'Adapters')),false);
  const started=trainer.start({size:'8B'});
  assert.equal(started.model,base8);assert.equal(started.size,'8b');
  assert.deepEqual(jobs[0].args.slice(-2),['--train','8b']);
  jobs[0].save('unsloth/Qwen3-8B');jobs[0].finish(0);
  const result=JSON.parse(readFileSync(join(jobs[0].run,'result.json'),'utf8'));
  assert.equal(result.state,'completed');assert.equal(result.size,'8b');assert.equal(result.model,base8);
  trainer.start({size:'8b'});jobs[1].save(base4);jobs[1].finish(0);
  assert.equal(trainer.status().state,'failed');assert.match(trainer.status().message,/does not match/);
  assert.equal(existsSync(join(jobs[1].run,'adapter')),false);
  assert.equal(trainer.start().size,'4b');jobs[2].finish(1);
});

test('Cancellation does not publish partial adapters, even on a late zero exit',t=>{
  const {trainer,jobs}=sandbox(t);
  trainer.start();jobs[0].save();
  assert.equal(trainer.cancel().state,'cancelling');assert.equal(jobs[0].stopped,true);
  assert.throws(()=>trainer.start(),/already/);
  jobs[0].finish(0);assert.equal(trainer.status().state,'cancelled');
  assert.equal(trainer.cancel().adapter,'');assert.ok(!existsSync(join(jobs[0].run,'adapter')));
});

test('Errors retain actionable status and cannot publish candidate files',t=>{
  const {trainer,jobs}=sandbox(t);
  trainer.start();
  jobs[0].event({error:true,message:'Close other GPU apps.'});jobs[0].save();jobs[0].finish(1);
  assert.equal(trainer.status().message,'Close other GPU apps.');
  assert.equal(trainer.status().state,'failed');assert.equal(trainer.status().adapter,'');
  assert.equal(existsSync(join(jobs[0].run,'adapter')),false);
  trainer.start();jobs[1].emit('error',new Error('Failed to spawn'));jobs[1].finish(-1);
  assert.match(trainer.status().message,/Python/);
});

test('Missing interpreter, empty exports and invalid training rows are refused before any download',t=>{
  const {trainer,jobs,dir,train}=sandbox(t);
  const unavailable=createTraining(dir,{probe:()=>({exe:null,setup:'Repair Unsloth.'})});
  assert.equal(unavailable.status().available,false);
  assert.throws(()=>unavailable.start(),/Repair Unsloth/);
  for(const bad of ['', '   ', '{}', '{"messages":[]}',row('Example').replace('assistant','user')]){
    writeFileSync(train,bad);assert.throws(()=>trainer.start(),/training|Approve/);
  }
  assert.equal(jobs.length,0);assert.ok(!existsSync(join(dir,'Adapters')));
});

test('Optional dry Python check uses a fake tokenizer, masks prompts and skips truncated examples',t=>{
  const python=trainingPython();
  if(!python)return t.skip('Unsloth Python not present. Mock job tests still run.');
  const {train}=sandbox(t);
  const check=String.raw`
import runpy, sys
module=runpy.run_path(sys.argv[1], run_name="offline_validation")
rows=module["read_examples"](sys.argv[2])
class Fake:
    def apply_chat_template(self, conv, tokenize, add_generation_prompt):
        return "PROMPT" if add_generation_prompt else "PROMPTANSWER"
    def encode(self, text, add_special_tokens):
        return [ord(c) for c in text]
assert len(rows)==1
encode=module["encode_example"]
ids, labels=encode(Fake(), rows[0], 12)
assert labels[:6]==[-100]*6 and labels[6:]==ids[6:]
assert encode(Fake(), rows[0], 11) is None
class Hybrid(Fake):
    eos_token="<|im_end|>"
    def apply_chat_template(self, conv, tokenize, add_generation_prompt, enable_thinking):
        assert add_generation_prompt and not tokenize and enable_thinking is False and len(conv)==2
        return "PROMPT<think>\n\n</think>\n\n"
prefix_length=len("PROMPT<think>\n\n</think>\n\n")
ids, labels=encode(Hybrid(), rows[0], 1024, "8b")
assert labels[:prefix_length]==[-100]*prefix_length
target=rows[0][2]["content"]+Hybrid.eos_token
assert labels[prefix_length:]==ids[prefix_length:]==[ord(c) for c in target]
assert encode(Hybrid(), rows[0], len(ids)-1, "8b") is None
profile=module["training_profile"]
gib=1024**3
assert module["MODELS"]["8b"]=="unsloth/Qwen3-8B-unsloth-bnb-4bit"
assert profile("8b",9*gib)["limit"]==768 and profile("8b",10*gib)["limit"]==1024
assert profile("8b",11*gib)["targets"]==["q_proj","v_proj"] and profile("8b",11*gib)["rank"]==4
assert profile("4b",4*gib)["limit"]==1024 and profile("4b",9*gib)["rank"]==8
for size,free,expected in [("8b",9*gib-1,"choose 4B"),("4b",4*gib-1,"Unload"),("9b",10*gib,"4B or 8B")]:
    try:
        profile(size,free)
    except module["TrainingError"] as exc:
        assert expected in str(exc)
    else:
        raise AssertionError("Unsupported profile was allowed")
assert "torch" not in sys.modules and "unsloth" not in sys.modules
`;
  const result=spawnSync(python,['-I','-B','-c',check,join(import.meta.dirname,'..','train_adapter.py'),train],
    {encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(result.status,0,result.stderr);
});
