import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {makeWarehouse} from '../warehouse.mjs';

const item={title:'Glass tray',ref:'TR-001',brand:'Example',source:'Glass tray, 100 mm wide.',
  packaging:'1 pc',dimensions:'100 mm',en:'One glass tray.',mn:'Нэг шилэн хавтан.',mnName:'Шилэн хавтан'};
const term={en:'tray',mn:'хавтан'};
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lVwAAAAASUVORK5CYII=','base64');
const run='2026-12-20-14-52-01-6axYR4';
const read=path=>readFileSync(path,'utf8');
const totals=({products,photos,runs,terms,corrections})=>({products,photos,runs,terms,corrections});

function fixture(t){
  const temp=resolve(tmpdir()),root=mkdtempSync(join(temp,'oy-transfer-'));
  const source=join(root,'source'),target=join(root,'target'),drive=join(root,'drive'),copy=join(root,'copy');
  const apps=[];
  t.after(()=>{
    for(const app of apps)app.shutdown();
    assert.equal(dirname(root),temp);
    rmSync(root,{recursive:true,force:true});
  });
  for(const dir of [source,target,drive])mkdirSync(dir);
  for(const dir of [source,target])writeFileSync(join(dir,'Terminology.json'),'[]');
  function open(dir,folder){
    const app=makeWarehouse(dir,undefined,{pickTransfer:async()=>folder});
    apps.push(app);
    return app;
  }
  const sender=open(source,drive),receiver=open(target,copy);
  async function send(photos){
    const result=await sender.act('transferOut',{photos});
    cpSync(result.path,copy,{recursive:true});
    return result;
  }
  return {source,target,copy,sender,receiver,open,send};
}

// A minimal saved training run exercises the real transfer and model discovery code offline.
function addRun(dir){
  const folder=join(dir,'Adapters',run),adapter=join(folder,'adapter');
  mkdirSync(adapter,{recursive:true});
  const model='unsloth/Qwen3-8B-unsloth-bnb-4bit';
  writeFileSync(join(folder,'result.json'),JSON.stringify({run,model,state:'completed',size:'8b',examples:1}));
  writeFileSync(join(adapter,'adapter_config.json'),JSON.stringify({peft_type:'LORA',base_model_name_or_path:model}));
  writeFileSync(join(adapter,'adapter_model.safetensors'),'synthetic test weights');
  writeFileSync(join(folder,'Unsloth-eval.jsonl'),read(join(dir,'Unsloth-train.jsonl')));
}

test('Copied transfer folder restores approved bilingual data, edits, glossary, photos and saved 8B runs',async t=>{
  const {source,target,copy,sender,receiver,open,send}=fixture(t);
  const {file}=await sender.upload('image/png',image);
  await sender.act('approve',{...item,photoFiles:[file],confirmed:true});
  const mn='Нэг ширхэг шилэн хавтан.';
  await sender.act('approve',{...sender.state().records[0],mn,confirmed:true});
  await sender.act('save',{title:'Draft only',en:'private draft',generated:{en:'private wording'}});
  await sender.act('saveTerm',term);
  addRun(source);
  const expected={products:1,photos:1,runs:1,terms:1,corrections:1};
  const sent=await send(true);
  assert.deepEqual(totals(sent),expected);
  assert.doesNotMatch(read(join(copy,'Learning.json')),/Draft only|private draft|private wording/);
  const preview=await receiver.act('transferPreview',{});
  assert.deepEqual(totals(preview),expected);
  assert.ok(preview.token);
  assert.equal(receiver.state().records.length,0);
  assert.deepEqual(await receiver.act('terms'),[]);
  const added=await receiver.act('transferIn',{token:preview.token,confirmed:true});
  assert.deepEqual(totals(added),expected);
  assert.equal(added.skipped,0);
  await assert.rejects(receiver.act('transferIn',{token:preview.token,confirmed:true}),/again/i);
  assert.equal(receiver.state().stats.train,1);
  const reopened=open(target,copy);
  const [row]=reopened.state().records;
  assert.ok(row.approved);
  for(const [key,value] of Object.entries({...item,mn}))assert.equal(row[key],value);
  assert.deepEqual(await reopened.act('terms'),[term]);
  assert.equal((await reopened.act('memory',item)).exact,true);
  assert.deepEqual(readFileSync(join(target,'Photos',row.photos[0].file)),image);
  assert.ok(read(join(target,'Unsloth-train.jsonl')).includes(mn));
  const dashboard=await reopened.act('learning');
  assert.equal(dashboard.transfer,true);
  assert.equal(dashboard.count,1);
  assert.equal(dashboard.corrections[0].id,row.id);
  assert.equal(dashboard.corrections[0].changes[0].after,mn);
  assert.equal(dashboard.model.versions[0].name,run);
  assert.equal(dashboard.model.versions[0].size,'8b');
  assert.ok(read(join(target,'Adapters',run,'Unsloth-eval.jsonl')).includes(mn));

  await reopened.act('approve',{...row,en:'Locally corrected wording.',confirmed:true});
  await reopened.act('saveTerm',{...term,mn:'тавиур'});
  const again=await reopened.act('transferPreview',{});
  const repeated=await reopened.act('transferIn',{token:again.token,confirmed:true});
  assert.deepEqual(totals(repeated),{products:0,photos:0,runs:0,terms:0,corrections:0});
  assert.ok(repeated.skipped>0);
  assert.equal(reopened.state().records.length,1);
  assert.equal(reopened.state().records[0].en,'Locally corrected wording.');
  assert.equal((await reopened.act('terms'))[0].mn,'тавиур');
  assert.equal((await reopened.act('learning')).count,2);
});

test('No photo option leaves the product usable with no broken references and keeps the source photo',async t=>{
  const {source,copy,sender,receiver,send}=fixture(t);
  const {file}=await sender.upload('image/png',image);
  await sender.act('approve',{...item,photoFiles:[file],confirmed:true});
  const sent=await send(false);
  assert.equal(sent.photos,0);
  assert.equal(existsSync(join(copy,'Photos',file)),false);
  const {token,photos}=await receiver.act('transferPreview',{});
  assert.equal(photos,0);
  const added=await receiver.act('transferIn',{token,confirmed:true});
  assert.equal(added.products,1);
  assert.equal(added.photos,0);
  assert.deepEqual(receiver.state().records[0].photos??[],[]);
  assert.equal(sender.state().records[0].photos[0].file,file);
  assert.deepEqual(readFileSync(join(source,'Photos',file)),image);
});

test('Import needs confirmation, a current preview token and unchanged Learning.json',async t=>{
  const {copy,sender,receiver,send}=fixture(t);
  await sender.act('approve',{...item,confirmed:true});
  await sender.act('saveTerm',term);
  await send(false);
  await assert.rejects(receiver.act('transferIn',{path:copy,confirmed:true}));
  const preview=await receiver.act('transferPreview',{});
  await assert.rejects(receiver.act('transferIn',{token:preview.token}),/confirm/i);
  await assert.rejects(receiver.act('transferIn',{token:preview.token,confirmed:'true'}),/confirm/i);
  assert.equal(receiver.state().records.length,0);
  const {token}=await receiver.act('transferPreview',{});
  appendFileSync(join(copy,'Learning.json'),' ');
  await assert.rejects(receiver.act('transferIn',{token,confirmed:true}),/changed/i);
  assert.equal(receiver.state().records.length,0);
  assert.deepEqual(await receiver.act('terms'),[]);
});

test('A receiving PC keeps a matching local draft and adds a new unbranded item from the same folder',async t=>{
  const {sender,receiver,send}=fixture(t);
  await receiver.act('save',{title:'Local draft',brand:'EXAMPLE',ref:'TR- 001'});
  const [local]=receiver.state().records;
  await sender.act('approve',{...item,confirmed:true,generated:{...item,en:'Old wording.'}});
  const unbranded={...item,brand:'',ref:'',title:'Generic glass tray'};
  await sender.act('approve',{...unbranded,confirmed:true});
  await send(false);
  const {token}=await receiver.act('transferPreview',{});
  const added=await receiver.act('transferIn',{token,confirmed:true});
  assert.equal(added.products,1);
  assert.equal(added.corrections,0);
  assert.ok(added.skipped>0);
  const rows=receiver.state().records;
  assert.equal(rows.length,2);
  assert.deepEqual(rows.find(r=>r.id===local.id),local);
  assert.ok(rows.find(r=>r.title===unbranded.title)?.approved);
});

test('Folder picker cancellation ignores caller paths and a new preview invalidates the previous token',async t=>{
  const {sender,receiver,copy,target,open,send}=fixture(t);
  await sender.act('approve',{...item,confirmed:true});
  await send(false);
  const cancelled=open(target,'');
  assert.deepEqual(await cancelled.act('transferOut',{path:copy}),{cancelled:true});
  assert.deepEqual(await cancelled.act('transferPreview',{path:copy}),{cancelled:true});
  const old=await receiver.act('transferPreview',{});
  const next=await receiver.act('transferPreview',{});
  assert.notEqual(old.token,next.token);
  await assert.rejects(receiver.act('transferIn',{token:old.token,confirmed:true}));
  assert.equal(receiver.state().records.length,0);
});

test('Photo references must be bare, content-addressed filenames inside the copied Photos folder',async t=>{
  const {sender,receiver,source,target,copy,send}=fixture(t);
  const {file}=await sender.upload('image/png',image);
  await sender.act('approve',{...item,photoFiles:[file],confirmed:true});
  await send(true);
  const path=join(copy,'Learning.json'),data=JSON.parse(read(path));
  writeFileSync(join(copy,file),image);
  for(const name of ['../'+file,'..\\'+file,join(source,'Photos',file),'nested/'+file]){
    data.records[0].photos[0].file=name;
    writeFileSync(path,JSON.stringify(data));
    await assert.rejects(receiver.act('transferPreview',{}),/intact/i);
  }
  assert.equal(receiver.state().records.length,0);
  assert.equal(existsSync(join(target,'Photos',file)),false);
});

test('A damaged photo or changed adapter aborts the reviewed import before any records or files are added',async t=>{
  const {sender,receiver,source,target,copy,send}=fixture(t);
  const {file}=await sender.upload('image/png',image);
  await sender.act('approve',{...item,photoFiles:[file],confirmed:true});
  await sender.act('saveTerm',term);
  addRun(source);
  await send(true);
  const photo=join(copy,'Photos',file),weights=join('Adapters',run,'adapter','adapter_model.safetensors');
  const preview=await receiver.act('transferPreview',{});
  const corrupted=Buffer.from(image);
  corrupted[32]^=1;
  writeFileSync(photo,corrupted);
  await assert.rejects(receiver.act('transferIn',{token:preview.token,confirmed:true}),/intact/i);
  await assert.rejects(receiver.act('transferPreview',{}),/intact/i);
  writeFileSync(photo,image);
  const next=await receiver.act('transferPreview',{});
  writeFileSync(join(copy,weights),'different mock weights');
  await assert.rejects(receiver.act('transferIn',{token:next.token,confirmed:true}),/changed/i);
  assert.equal(receiver.state().records.length,0);
  assert.deepEqual(await receiver.act('terms'),[]);
  assert.equal(existsSync(join(target,'Photos',file)),false);
  assert.equal(existsSync(join(target,weights)),false);
});
