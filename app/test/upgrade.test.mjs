import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {makeWarehouse} from '../warehouse.mjs';

const unbranded={
  title:'Self-seal sterilization pouch',category:'Packaging',brand:'',ref:'',
  packaging:'200 pcs / box',dimensions:'90 × 260 mm',
  source:'Self-seal sterilization pouch.',
  en:'Self-seal sterilization pouch.',
  mn:'Өөрөө наалддаг ариутгалын уут.',mnName:'Ариутгалын уут'
};
function fixture(t,deps={}){
  const root=resolve(tmpdir()),dir=mkdtempSync(join(root,'oy-upgrade-'));
  t.after(()=>{
    assert.equal(dirname(dir),root);
    rmSync(dir,{recursive:true,force:true});
  });
  const offline=async()=>{throw new Error('No live model in this test.')};
  const open=()=>makeWarehouse(dir,offline,deps);
  return {app:open(),open,dir,read:file=>readFileSync(join(dir,file),'utf8')};
}
async function searchQueue(){
  // Load the same search function the library uses, without running the browser app.
  const stubs={document:{querySelector:()=>null},window:{addEventListener:()=>{}}};
  const added=[];
  try{
    for(const [key,value] of Object.entries(stubs)){
      if(key in globalThis)continue;
      globalThis[key]=value;
      added.push(key);
    }
    return (await import('../public/library.js')).queue;
  }finally{for(const key of added)delete globalThis[key]}
}
const csvFields=row=>[...row.matchAll(/"((?:[^"]|"")*)"/g)].map(m=>m[1].replaceAll('""','"'));

test('Unbranded manual products can be found by pack and dimensions and exported only after approval',async t=>{
  const {app,open,read}=fixture(t),queue=await searchQueue();
  const {id}=await app.act('save',unbranded);
  assert.deepEqual(JSON.parse(read('Approved.json')),[]);
  assert.ok(!read('Approved.csv').includes(unbranded.packaging));
  const restored=open(),records=restored.state().records;
  assert.equal(records.length,1);
  const [draft]=records;
  assert.equal(draft.id,id);
  assert.equal(draft.brand,'');
  assert.equal(draft.packaging,unbranded.packaging);
  assert.equal(draft.dimensions,unbranded.dimensions);
  // Numbers appear only in their dedicated fields, not elsewhere in the fixture.
  assert.deepEqual(queue(records,{query:'200 260',filter:'draft'}).visible.map(r=>r.id),[id]);
  assert.equal(queue(records,{query:'200 261'}).visible.length,0);
  await restored.act('approve',{...draft,confirmed:true});
  const approved=JSON.parse(read('Approved.json'));
  assert.equal(approved.length,1);
  assert.equal(approved[0].brand,'');
  assert.equal(approved[0].id,id);
  assert.equal((await restored.act('memory',unbranded)).exact,true);
  for(const variant of [{packaging:'100 pcs / box'},{dimensions:'60 × 100 mm'}]){
    assert.equal((await restored.act('memory',{...unbranded,...variant})).exact,false);
  }
  const [head,row]=read('Approved.csv').trim().split(/\r?\n/);
  const columns=csvFields(head),values=csvFields(row);
  assert.equal(columns.length,values.length);
  assert.equal(values[columns.indexOf('manufacturer')],'');
  for(const field of ['packaging','dimensions']){
    assert.equal(approved[0][field],unbranded[field]);
    assert.equal(values[columns.indexOf(field)],unbranded[field]);
  }
});

test('An edited draft records one approved correction with its prior and corrected wording',async t=>{
  const {app,open}=fixture(t);
  const original='Ариутгалын уут.';
  await app.act('save',{...unbranded,mn:original});
  const draft=app.state().records[0];
  assert.deepEqual((await app.act('learning',{})).corrections,[]);
  await assert.rejects(app.act('approve',{...draft,mn:unbranded.mn,confirmed:false}));
  assert.deepEqual((await app.act('learning',{})).corrections,[]);
  await app.act('approve',{...draft,mn:unbranded.mn,confirmed:true});
  const corrections=(await app.act('learning',{})).corrections;
  assert.equal(corrections.length,1);
  assert.deepEqual(corrections[0].changes,[{field:'mn',before:original,after:unbranded.mn}]);
  const reopened=open();
  assert.deepEqual((await reopened.act('learning',{})).corrections,corrections);
  assert.equal((await reopened.act('translate',unbranded)).mn,unbranded.mn);
});

test('Studio rollback restores the previous loaded model and client without serializing credentials',async t=>{
  const secrets=['mock-key-first-0701','mock-key-next-0702'];
  const ids=['mock-original','mock-candidate'];
  const calls=[];
  const client=(url,key,isStudio)=>async(route,body)=>{
    assert.equal(isStudio,true);
    const index=secrets.indexOf(key);
    assert.ok(index>=0,'Unexpected Studio credentials');
    assert.equal(url,'http://127.0.0.1:'+(8890+index)+'/v1');
    if(route==='/models')return {data:ids.map(id=>({id,loaded:true}))};
    assert.equal(route,'/chat/completions');
    calls.push({index,model:body.model});
    const {mn,en,mnName}=unbranded;
    return {choices:[{message:{content:JSON.stringify({mn,en,mnName})}}]};
  };
  const {app,dir}=fixture(t,{client});
  function noKeys(payload){
    for(const key of secrets)assert.ok(!JSON.stringify(payload).includes(key),'A mock API key leaked into public data');
  }
  for(let i=0;i<2;i++){
    noKeys(await app.act('connectStudio',{port:8890+i,key:secrets[i],modelID:ids[i]}));
    const current=app.state();
    assert.equal(current.model,ids[i]);
    noKeys(current);
  }
  noKeys(await app.act('modelRollback',{}));
  assert.equal(app.state().model,ids[0]);
  noKeys(app.state());
  noKeys(await app.act('learning',{}));
  await app.act('translate',{...unbranded,fresh:true});
  assert.deepEqual(calls.at(-1),{index:0,model:ids[0]});
  for(const item of readdirSync(dir,{recursive:true,withFileTypes:true})){
    if(item.isFile())noKeys(readFileSync(join(item.parentPath,item.name),'utf8'));
  }
});
