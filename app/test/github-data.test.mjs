import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {createGithubData,downloadLearning} from '../github-data.mjs';
import {makeWarehouse} from '../warehouse.mjs';

const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAO+/lVwAAAAASUVORK5CYII=','base64');
const file=createHash('sha256').update(image).digest('hex')+'.png';
const run='Adapters/2026-12-20-14-52-01-6axYR4/';
const json={type:'Oyudent Learning',version:1,terms:[],corrections:[],records:[
  {title:'Tray',approved:'2026-12-21T00:00:00.000Z',photos:[{file}]}
]};
function fixture(t){
  const root=resolve(tmpdir()),temp=mkdtempSync(join(root,'oy-gh-'));
  t.after(()=>{assert.equal(dirname(temp),root);rmSync(temp,{recursive:true,force:true})});
  const [source,destination,blank]=['source','destination','blank'].map(name=>{
    const path=join(temp,name);
    mkdirSync(path);
    return path;
  });
  const files={
    'Learning.json':JSON.stringify(json),['Photos/'+file]:image,
    [run+'result.json']:'{"state":"completed"}',[run+'adapter/adapter_config.json']:'{}',
    [run+'adapter/adapter_model.safetensors']:Buffer.from([123,0,56,255]),
    [run+'Unsloth-train.jsonl']:'{}\n',[run+'Unsloth-eval.jsonl']:''
  };
  for(const [path,data] of Object.entries(files)){
    mkdirSync(dirname(join(source,path)),{recursive:true});
    writeFileSync(join(source,path),data);
  }
  writeFileSync(join(blank,'Learning.json'),JSON.stringify({...json,records:[]}));
  return {source,destination,blank,files};
}

const product={title:'Tray',ref:'TR-1',source:'Glass tray.',mnName:'Тавиур',en:'Tray.',mn:'Шилэн тавиур.',confirmed:true};
const enable=app=>app.act('setSync',{enabled:true,confirmed:true});
async function pair(t,trainer){
  const {destination,blank}=fixture(t),hub=github();
  const a=makeWarehouse(blank,undefined,{github:hub,trainer});
  const b=makeWarehouse(destination,undefined,{github:hub});
  t.after(()=>{a.shutdown();b.shutdown()});
  await a.act('approve',product);
  await a.act('githubOut',{confirmed:true});
  await enable(a);
  const state=await enable(b);
  assert.equal(state.sync.commit,hub.tip,state.sync.message);
  assert.equal(b.state().records.length,1);
  return {a,b,hub};
}
const correct=(app,en)=>app.act('approve',{...app.state().records.find(x=>x.ref==='TR-1'),en,confirmed:true});
test('Independent edits merge, conflicting changes wait for a choice, stale choices do not apply',async t=>{
  const {a,b,hub}=await pair(t);
  await a.act('approve',{...product,ref:'TR-2',title:'Another'});
  await b.act('save',{title:'Draft'});
  await correct(b,'Beta');
  await a.act('syncNow');
  await b.act('syncNow');
  await a.act('syncNow');
  assert.equal(a.state().records.length,2);
  assert.equal(b.state().records.length,3);
  assert.equal(a.state().records.find(x=>x.ref==='TR-1').en,'Beta');
  await correct(a,'Alpha');
  await correct(b,'New beta');
  await a.act('syncNow');
  const tip=hub.tip;
  const {sync}=await b.act('syncNow');
  assert.equal(sync.conflicts.length,1,sync.message);
  assert.equal(hub.tip,tip);
  await correct(a,'Latest alpha');
  await a.act('syncNow');
  const changed=await b.act('syncNow',{choices:{[sync.conflicts[0].token]:'remote'}});
  assert.equal(changed.sync.conflicts.length,1);
  const resolved=await b.act('syncNow',{choices:{[changed.sync.conflicts[0].token]:'remote'}});
  assert.equal(resolved.sync.conflicts.length,0);
  assert.equal(b.state().records.find(x=>x.ref==='TR-1').en,'Latest alpha');
});
test('Successful training starts sync once, failed training stays local and opt-out persists',async t=>{
  let job={running:false,state:'idle',available:true};
  const trainer={status:()=>({...job}),start(){job.running=true;job.state='running'},cancel(){job.running=false}};
  const {a,b,hub}=await pair(t,trainer);
  await correct(a,'Training edit');
  const tip=hub.tip;
  for(const state of ['failed','completed']){
    await a.act('train',{confirmed:true,size:'4b'});
    job.running=false;job.state=state;
    await new Promise(r=>setTimeout(r,1150));
    if(state==='failed')assert.equal(hub.tip,tip);
  }
  assert.notEqual(hub.tip,tip);
  await b.act('syncNow');
  assert.equal(b.state().records[0].en,'Training edit');
  await a.act('setSync',{enabled:false,confirmed:true});
  assert.equal((await a.act('learning')).sync.enabled,false);
});
test('A changed GitHub head rejects a stale upload before writing blobs',async t=>{
  const {source}=fixture(t),hub=github();
  await assert.rejects(hub.uploadLearning(source,undefined,'f'.repeat(40)),/changed/);
  assert.equal(hub.count('/git/blobs'),0);
});
test('Two PCs retain independent completed adapter runs and repeated sync is a no-op',async t=>{
  const {destination,blank}=fixture(t),hub=github();
  const a=makeWarehouse(blank,undefined,{github:hub}),b=makeWarehouse(destination,undefined,{github:hub});
  t.after(()=>{a.shutdown();b.shutdown()});
  for(const [root,n] of [[blank,1],[destination,2]]){
    const id='2026-12-21-00-01-0'+n+'-ABc123',folder=join(root,'Adapters',id),dest=join(folder,'adapter');
    mkdirSync(dest,{recursive:true});
    const model='unsloth/Qwen3-8B-unsloth-bnb-4bit';
    writeFileSync(join(folder,'result.json'),JSON.stringify({run:id,state:'completed',size:'8b',model,examples:3}));
    writeFileSync(join(folder,'Unsloth-eval.jsonl'),'');
    writeFileSync(join(dest,'adapter_config.json'),JSON.stringify({peft_type:'LORA',base_model_name_or_path:model}));
    writeFileSync(join(dest,'adapter_model.safetensors'),'fixture'+n);
  }
  await a.act('githubOut',{confirmed:true});
  for(const app of [b,a]){
    const res=await enable(app);
    assert.equal(res.model.versions.length,2,res.sync.message);
    assert.equal(res.sync.commit,hub.tip);
  }
  const tip=hub.tip;
  const retry=await b.act('syncNow');
  assert.match(retry.sync.message,/Synced/);
  assert.equal(tip,hub.tip);
});
function github(initialized=true){
  const info={id:1504602876,full_name:'Uuganaa0127/Oyudent-warehouse-ai-data',
    private:true,visibility:'private',fork:false,default_branch:'main',permissions:{pull:true,push:true}};
  const calls=[],blobs=new Map(),trees=new Map(),commits=new Map();
  let idx=0;
  const next=()=>(++idx).toString(16).padStart(40,'0');
  const state={calls,info,blobs,tip:null};
  const tree=entries=>{const id=next();trees.set(id,entries);return id};
  const commit=root=>{const id=next();commits.set(id,{tree:{sha:root}});return id};
  function init(){
    state.tip=commit(tree([{type:'blob',mode:'100644',path:'README.md',sha:next()}]));
  }
  if(initialized)init();
  state.root=()=>trees.get(commits.get(state.tip).tree.sha);
  state.files=()=>trees.get(state.root().find(e=>e.path==='learning').sha);
  state.count=route=>calls.filter(c=>c.route===route).length;
  async function api(method,route,body,limit){
    calls.push({method,route,body});
    if(method==='GET'){
      if(route==='')return info;
      if(route==='/git/ref/heads/main'){
        if(!state.tip)throw Object.assign(Error('Empty'),{status:409});
        return {ref:'refs/heads/main',object:{type:'commit',sha:state.tip}};
      }
      if(route==='/branches?per_page=1')return state.branches||[];
      if(route.startsWith('/git/commits/'))return commits.get(route.split('/').pop());
      if(route.startsWith('/git/trees/')){
        const id=route.split('/').pop().split('?')[0],entries=trees.get(id);
        return {truncated:!!state.truncated,tree:entries.map(entry=>({...entry,
          size:entry.size??blobs.get(entry.sha)?.length}))};
      }
      if(route.startsWith('/git/blobs/')){
        const data=blobs.get(route.split('/').pop());
        assert.equal(limit,data.length);
        return state.corrupt&&limit===image.length?Buffer.alloc(limit):data;
      }
    }
    if(method==='PUT'&&route==='/contents/README.md'){
      assert.equal(state.tip,null);
      assert.equal(body.branch,'main');
      assert.match(Buffer.from(body.content,'base64').toString(),/private/i);
      init();return {};
    }
    if(method==='POST'&&route==='/git/blobs'){
      assert.equal(body.encoding,'base64');
      const data=Buffer.from(body.content,'base64');
      const sha=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
      blobs.set(sha,data);
      return {sha};
    }
    if(method==='POST'&&route==='/git/trees'){
      const entries=body.tree;
      if(!body.base_tree)return {sha:tree(entries)};
      assert.equal(body.base_tree,commits.get(state.tip).tree.sha);
      assert.equal(entries.length,1);
      assert.equal(entries[0].path,'learning');
      return {sha:tree([...state.root().filter(entry=>entry.path!=='learning'),...entries])};
    }
    if(method==='POST'&&route==='/git/commits'){
      assert.deepEqual(body.parents,[state.tip]);
      if(state.makePublic)info.private=false;
      return {sha:commit(body.tree)};
    }
    if(method==='PATCH'&&route==='/git/refs/heads/main'){
      assert.equal(body.force,false);
      if(state.conflict)throw Error('non-fast-forward');
      state.tip=body.sha;
      return {object:{sha:state.tip}};
    }
    assert.fail('Unexpected API request '+method+' '+route);
  }
  return Object.assign(state,createGithubData(api));
}

test('private GitHub round trip preserves README, photos, empty snapshots and adapters with progress',async t=>{
  const {source,destination,files}=fixture(t),hub=github(false);
  const events=[],count=Object.keys(files).length;
  const sent=await hub.uploadLearning(source,p=>events.push(p));
  assert.deepEqual(sent,{commit:hub.tip,files:count});
  assert.equal(hub.count('/contents/README.md'),1);
  assert.deepEqual(hub.root().map(entry=>entry.path),['README.md','learning']);
  assert.deepEqual(events.map(e=>e.done),[1,2,3,4,5,6,7]);
  const reads=[];
  assert.deepEqual(await hub.downloadLearning(destination,p=>reads.push(p)),sent);
  assert.deepEqual(reads.at(-1),{done:count,total:count,path:'Learning.json'});
  for(const [key,value] of Object.entries(files))assert.deepEqual(readFileSync(join(destination,key)),Buffer.from(value));
  const uploads=hub.count('/git/blobs');
  assert.deepEqual(await hub.uploadLearning(source),sent);
  assert.equal(hub.count('/git/blobs'),uploads);
  assert.equal(hub.count('/git/refs/heads/main'),1);
  const updated={...json,records:[{...json.records[0],photos:[]}]};
  writeFileSync(join(source,'Learning.json'),JSON.stringify(updated));
  rmSync(join(source,'Photos',file));
  assert.equal((await hub.uploadLearning(source)).files,count-1);
  assert.equal(hub.count('/git/blobs'),uploads+1);
  assert.equal(hub.files().some(e=>e.path==='Photos/'+file),false);
  assert.equal(hub.root()[0].path,'README.md');
});

test('wrong identity, public, fork, branch, or missing permissions stop before any private data is transmitted',async t=>{
  const {source,destination}=fixture(t);
  for(const changes of [{id:0},{private:false},{fork:true},{visibility:'public'},{full_name:'someone/else'},
    {default_branch:'test'},{permissions:{pull:false}}]){
    const hub=github();
    Object.assign(hub.info,changes);
    await assert.rejects(hub.uploadLearning(source),/private/);
    await assert.rejects(hub.downloadLearning(destination),/private/);
    assert.deepEqual(hub.calls.map(c=>c.route),['','']);
  }
  const readOnly=github();
  readOnly.info.permissions.push=false;
  await assert.rejects(readOnly.uploadLearning(source),/write access/);
  assert.equal(readOnly.calls.length,1);
});

test('empty backup protection, non-fast-forward and changed visibility keep current branch intact',async t=>{
  const {source,destination,blank}=fixture(t),hub=github(false);
  await assert.rejects(hub.downloadLearning(destination),/No learning backup/);
  assert.equal(hub.count('/contents/README.md'),0);
  hub.branches=[{name:'other'}];
  await assert.rejects(hub.uploadLearning(source),/no main/);
  hub.branches=[];
  const sent=await hub.uploadLearning(source);
  await assert.rejects(hub.uploadLearning(blank),/empty PC/);
  assert.equal(hub.tip,sent.commit);
  writeFileSync(join(source,'Learning.json'),JSON.stringify({...json,terms:[{en:'dish',mn:'таваг'}]}));
  hub.conflict=true;
  await assert.rejects(hub.uploadLearning(source),/non-fast-forward/);
  assert.equal(hub.tip,sent.commit);
  hub.conflict=false;hub.makePublic=true;
  await assert.rejects(hub.uploadLearning(source),/private/);
  assert.equal(hub.tip,sent.commit);
  assert.equal(hub.count('/git/refs/heads/main'),2);
});

test('untrusted paths, links, oversized files and corrupted or truncated downloads fail closed',async t=>{
  const {source,destination,blank}=fixture(t),hub=github();
  await hub.uploadLearning(source);
  await assert.rejects(hub.downloadLearning(blank),/empty folder/);
  writeFileSync(join(source,'secret.txt'),'do not send');
  await assert.rejects(hub.uploadLearning(source),/Invalid/);
  const entries=hub.files(),entry=entries.find(f=>f.path.startsWith('Photos/'));
  for(const edit of [{path:'../forbidden'},{path:'Photos\\bad'},{path:run+'adapter/run.py'},
    {type:'commit',mode:'160000'},{mode:'120000'},{mode:'100755'},{size:9*1024*1024}]){
    const old={...entry};
    Object.assign(entry,edit);
    await assert.rejects(hub.downloadLearning(destination),/Invalid|limits/);
    Object.assign(entry,old);
    delete entry.size;
  }
  hub.truncated=true;
  await assert.rejects(hub.downloadLearning(destination),/Invalid/);
  hub.truncated=false;hub.corrupt=true;
  await assert.rejects(hub.downloadLearning(destination),/Invalid/);
  assert.equal(existsSync(join(destination,'Learning.json')),false);
});

test('Warehouse uploads an approval and restores it only after private preview and confirmation',async t=>{
  const {destination,blank}=fixture(t),hub=github();
  const sender=makeWarehouse(blank,undefined,{github:hub});
  const receiver=makeWarehouse(destination,undefined,{github:hub});
  t.after(()=>{sender.shutdown();receiver.shutdown()});
  const {file:photo}=await sender.upload('image/png',image);
  await sender.act('approve',{title:'Glass tray',ref:'T-01',source:'A glass mixing tray.',
    en:'Glass tray.',mn:'Шилэн таваг.',mnName:'Таваг',photoFiles:[photo],confirmed:true});
  await sender.act('save',{title:'A draft stays on PC 1'});
  await assert.rejects(sender.act('githubOut'),/Confirm/);
  assert.equal(hub.calls.length,0);
  const sent=await sender.act('githubOut',{confirmed:true,photos:true});
  assert.equal(sent.commit,hub.tip);
  assert.equal(sent.products,1);
  assert.equal(sent.photos,1);
  const preview=await receiver.act('githubPreview');
  assert.equal(preview.commit,hub.tip);
  assert.equal(preview.products,1);
  assert.equal(receiver.state().records.length,0);
  const received=await receiver.act('transferIn',{token:preview.token,confirmed:true});
  assert.equal(received.products,1);
  assert.equal(receiver.state().records[0].mnName,'Таваг');
  assert.deepEqual(readFileSync(join(destination,'Photos',photo)),image);
});

test('GitHub CLI invocation is shell-free, fixed to github.com and never forwards server messages',async t=>{
  const {source,destination}=fixture(t);
  const env={PATH:process.env.PATH,ProgramFiles:process.env.ProgramFiles,LOCALAPPDATA:process.env.LOCALAPPDATA};
  const mock=t.mock.method(childProcess,'spawn',(exe,args,opts)=>{
    assert.equal(opts.shell,false);
    assert.deepEqual(args,['api','--hostname','github.com','--method','GET','-H',
      'Accept: application/vnd.github.json','repos/Uuganaa0127/Oyudent-warehouse-ai-data']);
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
    queueMicrotask(()=>{
      child.stderr.end('Do not expose this error (HTTP 404)');
      child.emit('close',1);
    });
    return child;
  });
  syncBuiltinESMExports();
  try{
    delete process.env.ProgramFiles;
    delete process.env.LOCALAPPDATA;
    process.env.PATH=source;
    await assert.rejects(downloadLearning(destination),/Install GitHub CLI.*gh auth login --web/);
    writeFileSync(join(source,process.platform==='win32'?'gh.exe':'gh'),'mock location');
    await assert.rejects(downloadLearning(destination),error=>{
      assert.match(error.message,/gh auth login --web/);
      assert.doesNotMatch(error.message,/Do not expose/);
      return true;
    });
    assert.equal(mock.mock.callCount(),1);
  }finally{
    for(const [key,value] of Object.entries(env)){
      if(value===undefined)delete process.env[key];
      else process.env[key]=value;
    }
    mock.mock.restore();syncBuiltinESMExports();
  }
});

