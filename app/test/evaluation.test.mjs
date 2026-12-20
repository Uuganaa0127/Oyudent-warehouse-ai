import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {createEvaluation} from '../evaluation.mjs';

const answer={en:'Glass tray 220 mm.',mn:'Шилэн хавтан 220 мм.',mnName:'Шилэн хавтан'};
const row=n=>({title:'Tray '+n,brand:'Example',ref:String(n),source:'Glass plate 220 mm',
  packaging:'1 pc',dimensions:'220 mm',approved:true,privateNote:'hidden',...answer});
function fixture(t){
  const root=resolve(tmpdir()),dir=mkdtempSync(join(root,'oy-eval-'));
  t.after(()=>{assert.equal(dirname(dir),root);rmSync(dir,{recursive:true})});
  return {dir,app:createEvaluation(dir)};
}
async function finish(app) {
  for(let i=0;i<100;i++){
    const s=app.status();
    if(!s.running){assert.equal(s.error,'');return s}
    await wait(3);
  }
  assert.fail('Evaluation did not finish');
}
test('Stable held-out selection, no reference leakage, persistent comparable runs and cloned results',async t=>{
  const {app,dir}=fixture(t);
  const rows=Array.from({length:17},(_,i)=>row(i)), calls=[];
  const generate=async input=>{calls.push(input);return answer};
  const started=app.start({rows,model:'First',generate});
  assert.equal(started.running,true);
  assert.equal(started.total,10);
  assert.equal(started.done,0);
  const [first]=(await finish(app)).runs;
  assert.equal(calls.length,10);
  assert.deepEqual(Object.keys(calls[0]).sort(),['brand','dimensions','packaging','ref','source','title']);
  assert.deepEqual([first.exact,first.numbers,first.tokens,first.failed],[100,100,100,0]);
  assert.ok(Number.isFinite(Date.parse(first.date)));
  assert.ok(first.samples.length>0&&first.samples.length<=3);
  const again=createEvaluation(dir);
  again.start({model:'Second',rows:[...rows.reverse(),rows[0]],generate});
  const [second,previous]=(await finish(again)).runs;
  assert.deepEqual(previous,first);
  assert.equal(second.dataset,first.dataset);
  assert.deepEqual(calls.slice(0,10),calls.slice(10));
  second.samples[0].title='changed';
  assert.notEqual(again.status().runs[0].samples[0].title,'changed');
  again.start({model:'Second',rows:rows.map(r=>({...r,en:'New text'})),generate});
  assert.notEqual((await finish(again)).runs[0].dataset,first.dataset);
});
test('Changed units and numbers are penalized and failed translations get zero without exposing error details',async t=>{
  const {app,dir}=fixture(t);
  app.start({model:'Local',rows:[0,1,2,3].map(row),generate:async input=>{
    if(input.ref==='0')return answer;
    if(input.ref==='1')return {...answer,en:'Glass tray 220 cm.'};
    if(input.ref==='2')return {...answer,mn:'Шилэн хавтан 230 мм.'};
    throw new Error('PRIVATE-KEY');
  }});
  const [run]=(await finish(app)).runs;
  assert.deepEqual([run.failed,run.exact,run.numericTotal,run.numbers],[1,25,4,25]);
  assert.ok(run.tokens>25&&run.tokens<75);
  assert.ok(run.samples[0].error);
  assert.doesNotMatch(readFileSync(join(dir,'Evaluation.json'),'utf8'),/PRIVATE-KEY/);
});
test('Vocabulary changes affect F1 separately from numbers, incomplete answers never earn partial credit',async t=>{
  const {app}=fixture(t);
  app.start({model:'Local',rows:[row(0),row(1)],generate:async input=>input.ref==='0'
    ? {...answer,en:'Transparent glass tray 220.0 millimeters.'} : {...answer,mnName:''}});
  const [run]=(await finish(app)).runs;
  assert.deepEqual([run.failed,run.exact,run.numbers],[1,0,50]);
  assert.ok(run.tokens>0&&run.tokens<50);
});
test('A missing evaluation set, concurrent evaluation and partial cancelled run are handled safely',async t=>{
  const {app}=fixture(t);
  assert.throws(()=>app.start({rows:[]}),/held-out/);
  assert.throws(()=>app.start({rows:[{...row(1),mn:''}]}),/held-out/);
  let done,called=0;
  const pending=new Promise(resolve=>{done=resolve});
  app.start({model:'First',rows:[row(0),row(1)],generate:()=>{called++;return pending}});
  await wait(1);
  assert.ok(app.status().current);
  assert.throws(()=>app.start({}),/already running/);
  assert.equal(app.cancel().cancelled,true);
  done(answer);
  assert.equal((await finish(app)).runs.length,0);
  assert.equal(called,1);
  const plain={en:'Glass tray',mn:'Шилэн хавтан',mnName:'Хавтан'};
  app.start({model:'New',rows:[{...row(0),...plain}],generate:async()=>plain});
  const resumed=await finish(app);
  assert.equal(resumed.cancelled,false);
  assert.equal(resumed.runs[0].numericReferenceTotal,0);
  assert.equal(resumed.runs[0].numericTotal,1);
  assert.equal(resumed.runs[0].numbers,100);
});

test('Number consistency compares the same products across models, including inventions and failures',async t=>{
  const {app}=fixture(t);
  const plain={en:'Porcelain bowl',mn:'Шаазан аяга',mnName:'Аяга'};
  const rows=[row(0), ...[1,2,3].map(i=>({...row(i),source:'Porcelain bowl',dimensions:'',packaging:'',...plain}))];
  async function evaluate(model,generate){
    app.start({model,rows,generate});
    const [run]=(await finish(app)).runs;
    assert.equal(run.scoringVersion,2);
    assert.equal(run.numericTotal,run.total);
    assert.equal(run.numericReferenceTotal,1);
    return run;
  }
  const good=await evaluate('Base',input=>input.ref==='0'?answer:plain);
  const invented=await evaluate('Invented',input=>input.ref==='0'?answer:
    input.ref==='1'?{...plain,mnName:'Аяга 50 мл'}:plain);
  const failed=await evaluate('Failure',input=>{
    if(input.ref==='0')return answer;
    if(input.ref==='1')throw Error('No reply');
    return plain;
  });
  const missing=await evaluate('Missing',input=>input.ref==='0'?{...answer,en:'Glass tray'}:plain);
  assert.deepEqual([good.numbers,invented.numbers,failed.numbers,missing.numbers],[100,75,75,75]);
  assert.deepEqual([invented.failed,failed.failed,missing.failed],[0,1,0]);
  for(const run of [invented,failed,missing])assert.equal(run.dataset,good.dataset);
});

test('Version 2 separates the comparison ID from the legacy numeric denominator for identical references',async t=>{
  const {app}=fixture(t);
  const single=row(0);
  const {title,brand,ref,source,packaging,dimensions}=single;
  const selected=[{input:{title,brand,ref,source,packaging,dimensions},expected:answer}];
  const id=version=>createHash('sha256').update(JSON.stringify(['warehouse-evaluation-v'+version,selected])).digest('hex').slice(0,16);
  app.start({model:'Local',rows:[single],generate:()=>answer});
  const [run]=(await finish(app)).runs;
  assert.notEqual(run.dataset,id(1));
  assert.equal(run.dataset,id(2));
});
