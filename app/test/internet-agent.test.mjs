import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {enrich,selectMeasurements} from '../online-details.mjs';
import {makeWarehouse} from '../warehouse.mjs';
import {defaultID} from '../studio.mjs';
import {storeBytes} from '../photos.mjs';
const item={title:'Dental material',url:'https://supplier.example/products/dental-material',brand:'Northwind',source:'Liquid material.'};
const photo='https://images.example/material.png';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const modelResult=data=>({choices:[{message:{content:JSON.stringify(data)}}]});
function folder(t){
  const base=resolve(tmpdir()),dir=mkdtempSync(join(base,'oy-agent-'));
  t.after(()=>{assert.equal(dirname(dir),base);rmSync(dir,{recursive:true})});
  return dir;
}
function testApp(t,extra={}){
  const dir=folder(t),seen=[];
  const call=async(route,body)=>{
    if(route==='/models')return {data:[{id:defaultID}]};
    const x=JSON.parse(body.messages.at(-1).content);seen.push(x);
    return x.choices?modelResult({keep:x.choices.map((_,n)=>n)}):modelResult({en:'Volume 25 ml.',mn:'Хэмжээ 25 мл.',mnName:'Материал'});
  };
  const deps={search:async()=>[{title:item.title,url:item.url}],read:async url=>({url,text:'<script type="application/ld+json">'+JSON.stringify({'@type':'Product',name:item.title,description:item.source,image:photo})+'</script>'}),
    saveImage:(d,u)=>storeBytes(d,'image/png',png,u),pause:0,ocr:async()=>({text:'Net contents 25 ml\nREF D-150\nSize 10 cm'}),...extra};
  const app=makeWarehouse(dir,call,deps);t.after(()=>app.shutdown());
  return {app,seen};
}
async function finish(app){
  for(let i=0;i<200;i++){
    const job=await app.act('batchStatus',{});
    if(!job.running)return job;
    await wait(8)
  }
  assert.fail('queue timeout');
}

test('Automatic product name, supplier, internet photo, evidence selection, translation and duplicate guard',async t=>{
  const {app,seen}=testApp(t);
  const status=await app.act('runAgent',{terms:[item.title,item.url]});
  assert.equal(status.agent,true);
  const job=await finish(app);
  assert.deepEqual(job.rows.map(x=>x.status),['imported','skipped']);
  const [record]=app.state().records;
  assert.equal(record.url,item.url);
  assert.equal(record.approved,null);
  assert.equal(record.packaging,'25 ml');assert.equal(record.dimensions,'10 cm');
  assert.equal(record.ref,'D-150');
  assert.equal(record.packURL,photo);
  assert.equal(record.photos[0].url,photo);
  assert.match(record.mn,/25/);assert.match(record.en,/25/);
  assert.equal(seen[0].choices[0].value,'25 ml');assert.equal(seen[1].dimensions,'10 cm');
  assert.equal(JSON.stringify(seen).includes(png.toString('base64')),false);
  assert.equal(app.state().stats.train,0);
});
test('No input from local uploads, mismatched file names or missing internet URLs',async t=>{
  const dir=folder(t),local=await storeBytes(dir,'image/png',png);
  let calls=0;
  const r=await enrich(item,[local,{url:photo,file:'../../local.png'}],{dir,ocr:async()=>{calls++}});
  assert.equal(calls,0);assert.equal(r.data.packaging,'')
});
test('Page measurements take priority over label conflicts and conflicting identifiers are excluded',async t=>{
  const dir=folder(t),p=await storeBytes(dir,'image/png',png,photo);
  const r=await enrich({...item,source:'Contents 4 ml'},[p],{dir,ocr:async()=>({text:'50 ml'})});
  assert.equal(r.data.packaging,'4 ml');assert.match(r.notes.join(' '),/differs/);
  const wrong=await enrich({...item,ref:'NW-1'},[p],{dir,ocr:async()=>({text:'REF NW-2\nNet contents 50 ml'})});
  assert.equal(wrong.data.packaging,'');assert.equal(wrong.data.ref,'NW-1');assert.match(wrong.notes.join(' '),/excluded/);
});
test('Numbers from invented AI fields or invalid choices cannot enter a draft',async t=>{
  const choices=[{key:'packaging',value:'5 mL',origin:'page'}];
  await assert.rejects(selectMeasurements({call:async()=>modelResult({keep:[99],packaging:'11 L'})},item,choices),/Unknown/);
  const r=await enrich({...item,source:'Contents 5 mL'},[],{dir:folder(t),agent:true,select:async()=>{throw Error('bad JSON')}});
  assert.equal(r.data.packaging,'5 mL');assert.match(r.notes.join(' '),/unavailable/);
});
test('A blocked item does not stop other items, and stopping a research job prevents the write',async t=>{
  const {app}=testApp(t,{search:async()=>{throw Error('Unavailable')}});
  await app.act('runAgent',{terms:['Unlisted supplier tray',item.url]});
  assert.deepEqual((await finish(app)).rows.map(x=>x.status),['error','imported']);
  const {app:next}=testApp(t,{read:async url=>{await wait(30);return {url,text:'<h1>Dental material</h1>'}}});
  await next.act('runAgent',{terms:[item.url]});
  await next.act('cancelImport',{});
  assert.equal((await finish(next)).cancelled,true);
  assert.equal(next.state().records.length,0);
  await assert.rejects(next.act('runAgent',{terms:new Array(26).fill('test')}),/25/);
});
test('Interactive supplier selection reuses only the current scan and never sends OCR images to a model',async t=>{
  const {app}=testApp(t);
  const {scan,url}=await app.act('readProduct',{url:item.url});
  await app.act('getPhotos',{scan,url});
  const result=await app.act('onlineDetails',{scan,url});
  assert.equal(result.data.packaging,'25 ml');
  await assert.rejects(app.act('onlineDetails',{scan,url:'https://other.example/'}),/expired/);
});
