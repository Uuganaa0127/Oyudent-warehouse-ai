import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeWarehouse} from '../warehouse.mjs';
import {provider} from '../studio.mjs';
import {suggestions,splitExamples} from '../memory.mjs';
const facts={title:'Glass mixing tray',ref:'XT-1',brand:'Renfert',source:'Dental porcelain on a glass mixing tray 100 mm wide.'};
const text={en:'Glass mixing tray, 100 mm wide.',mn:'100 мм өргөн шилэн хавтан.',mnName:'Шилэн хавтан'};
function temp(t){
 const dir=mkdtempSync(join(tmpdir(),'agent-memory-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir
}
test('Approved fixes persist and replace exact hits without calling a model, drafts withdraw them',async t=>{
 const dir=temp(t), call=async()=>{throw Error('offline')};
 let app=makeWarehouse(dir,call);
 await app.act('approve',{...facts,...text,confirmed:true});
 app=makeWarehouse(dir,call);
 assert.deepEqual(await app.act('translate',facts),text);
 const mn='Зуурмагийн шилэн хавтан, өргөн 100 мм.';
 await app.act('approve',{...app.state().records[0],mn,confirmed:true});
 assert.equal((await app.act('translate',facts)).mn,mn);
 const rows=readFileSync(join(dir,'Unsloth-train.jsonl'),'utf8').trim().split('\n');
 assert.equal(rows.length,1);assert.equal(JSON.parse(JSON.parse(rows[0]).messages[2].content).mn,mn);
 await assert.rejects(app.act('translate',{...facts,ref:'XT-2'}),/offline/);
 await app.act('save',app.state().records[0]);
 await assert.rejects(app.act('translate',facts),/offline/);
 assert.equal(readFileSync(join(dir,'Unsloth-train.jsonl'),'utf8'),'')
});
test('Similar items get examples, while quantities and names remain separate',async t=>{
 const dir=temp(t);let messages;
 const app=makeWarehouse(dir,async(_,body)=>{messages=body.messages;return {choices:[{message:{content:JSON.stringify(text)}}]}});
 await app.act('approve',{...facts,...text,confirmed:true});
 const other={...facts,title:'Porcelain mixing tray',source:'Dental porcelain on a glass mixing tray 120 mm wide.',ref:'XT-2'};
 const match=await app.act('memory',other);
 assert.equal(match.exact,false);assert.equal(match.matched.length,1);
 await app.act('translate',other);
 const content=JSON.parse(messages[1].content);
 assert.equal(content.languageExamples[0].mn,text.mn);
 assert.equal(content.product.source,other.source);
 assert.deepEqual(suggestions({...other,brand:'Other'},app.state().records).matched,[]);
 assert.equal(suggestions({...other,source:'Completely different'},[]).exact,null)
});
test('Evaluation keeps identical sources and families together, splits at 5, skips unapproved',()=>{
 const records=['Alpha','Beta','Gamma','Delta','Epsilon','Zeta'].map((title,i)=>({...facts,...text,title,ref:String(i),source:'Source '+i,approved:true}));
 records.push({...records[0],title:'Alpha 5',source:'Source A'},{...records[0],title:'Renamed'},{...records[4],title:'Recalled',approved:null});
 const a=splitExamples(records),b=splitExamples(records.slice().reverse());
 assert.equal(a.groups,6);
 const key=r=>r.title;
 assert.deepEqual(a.evaluation.map(key).sort(),b.evaluation.map(key).sort());
 assert.ok(a.evaluation.length>=1);
 assert.equal(a.train.length+a.evaluation.length,8);
 const alpha=a.train.some(r=>r.title==='Alpha')?a.train:a.evaluation;
 assert.ok(alpha.some(r=>r.title==='Alpha 5')&&alpha.some(r=>r.title==='Renamed'));
});
test('Studio connects only to a loaded model on loopback and does not serialize credentials',async t=>{
 const calls=[];
 const client=(url,key,studio)=>async route=>{
   calls.push({url,key,studio,route});return {data:[{id:'wrong',loaded:false},{id:'local-1',loaded:true}]}
 };
 const app=makeWarehouse(temp(t),async()=>{throw Error('unavailable')},{client});
 await assert.rejects(app.act('connectStudio',{port:'9000/foo',key:'X'}),/port/);
 await assert.rejects(app.act('connectStudio',{port:8888,modelID:'wrong'}),/exact/);
 await app.act('connectStudio',{port:8888,key:'secret test'});
 assert.equal(calls.at(-1).url,'http://127.0.0.1:8888/v1');
 assert.equal(calls.at(-1).route,'/models');
 assert.equal(app.state().model,'local-1');
 assert.ok(!JSON.stringify(app.state()).includes('secret test'));
 assert.deepEqual(await app.act('model'),{online:true});
 await app.act('disconnectStudio',{});
 assert.deepEqual(await app.act('model'),{online:false})
});
test('Studio disables tools, retries only rejected JSON formatting, never follows redirects',async t=>{
 const original=globalThis.fetch;
 t.after(()=>{globalThis.fetch=original});
 const calls=[];
 globalThis.fetch=async (url,init)=>{
  calls.push({url:url.href,init});
  if(init.method==='GET')return Response.json({data:[{id:'q',loaded:true}]});
  if(JSON.parse(init.body).response_format)return new Response('response_format unsupported',{status:400});
  return Response.json({choices:[]})
 };
 const p=provider(async()=>{});
 await p.connect({port:8888,key:'test-key'});
 await p.current().call('/chat/completions',{response_format:{type:'json_object'}});
 assert.equal(calls.length,3);
 for(const {init} of calls.slice(1)){
   assert.equal(JSON.parse(init.body).enable_tools,false);
   assert.equal(init.redirect,'error');
   assert.equal(init.headers.Authorization,'Bearer test-key')
 }
});
