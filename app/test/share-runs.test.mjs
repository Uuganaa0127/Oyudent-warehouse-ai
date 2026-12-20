import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs,{
  existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,
  rmSync,truncateSync,unlinkSync,writeFileSync
} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {completed,snapshot} from '../models.mjs';
import {exportRuns,importRuns,previewRuns} from '../share-runs.mjs';

const A='2026-12-20-14-52-01-6axYR4',B='2026-12-20-15-00-00-7tygV0';
const line=JSON.stringify({messages:[
  {role:'system',content:'Translate.'},
  {role:'user',content:JSON.stringify({title:'Brush',source:'Two brushes',packaging:'2 pcs'})},
  {role:'assistant',content:JSON.stringify({en:'Two brushes',mn:'Хоёр сойз',mnName:'Сойз'})}
]})+'\n';

function sandbox(t){
  const root=resolve(tmpdir()),work=mkdtempSync(join(root,'oy-share-'));
  t.after(()=>{assert.equal(dirname(work),root);rmSync(work,{recursive:true,force:true})});
  return ['source','bundle','destination'].map(name=>{
    const path=join(work,name);
    mkdirSync(path);
    return path;
  });
}
const pathFor=(dir,name)=>join(dir,'Adapters',name);
const get=path=>JSON.parse(readFileSync(path,'utf8'));
function create(dir,name=A,size='4b'){
  const path=pathFor(dir,name),adapter=join(path,'adapter');
  mkdirSync(adapter,{recursive:true});
  const model=size==='4b'?'unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit':'unsloth/Qwen3-8B-unsloth-bnb-4bit';
  const result={run:name,state:'completed',examples:1,model,size,finishedAt:'2026-12-20T15:00:00.000Z',
    logs:['private'],adapter,setup:'private',env:{token:'private'}};
  const cfg={peft_type:'LORA',base_model_name_or_path:size==='4b'?model:'Qwen/Qwen3-8B',r:size==='4b'?8:4,
    auto_mapping:{parent_library:'custom_code'},revision:'unexpected'};
  writeFileSync(join(path,'result.json'),JSON.stringify(result));
  writeFileSync(join(path,'Unsloth-eval.jsonl'),line);
  writeFileSync(join(path,'Unsloth-train.jsonl'),line);
  writeFileSync(join(adapter,'adapter_config.json'),JSON.stringify(cfg));
  writeFileSync(join(adapter,'adapter_model.safetensors'),'synthetic mock weights');
  writeFileSync(join(adapter,'model.py'),'ignored');
  writeFileSync(join(adapter,'chat_template.jinja'),'ignored');
  writeFileSync(join(path,'.env'),'ignored');
  return path;
}

test('4B and 8B transfer with snapshots and safe config, excluding scripts, logs, paths and templates',t=>{
  const [src,bundle,dst]=sandbox(t);
  create(src);
  create(src,B,'8b');
  assert.deepEqual(exportRuns(src,bundle),{added:2,skipped:0});
  assert.deepEqual(exportRuns(src,bundle),{added:0,skipped:2});
  assert.deepEqual(completed(bundle),completed(src));
  writeFileSync(join(pathFor(bundle,A),'adapter','injected.exe'),'ignored');
  writeFileSync(join(pathFor(bundle,A),'private.json'),'ignored');
  assert.deepEqual(importRuns(dst,bundle),{added:2,skipped:0});
  assert.deepEqual(completed(dst),completed(src));
  for(const name of [A,B]){
    const path=pathFor(dst,name),adapter=join(path,'adapter');
    assert.deepEqual(readdirSync(path).sort(),['Unsloth-eval.jsonl','Unsloth-train.jsonl','adapter','result.json']);
    assert.deepEqual(readdirSync(adapter).sort(),['adapter_config.json','adapter_model.safetensors']);
    assert.deepEqual(snapshot(dst,name),snapshot(src,name));
    assert.equal(readFileSync(join(path,'Unsloth-train.jsonl'),'utf8'),line);
    assert.equal(readFileSync(join(adapter,'adapter_model.safetensors'),'utf8'),'synthetic mock weights');
    const cfg=get(join(adapter,'adapter_config.json'));
    assert.equal(cfg.auto_mapping,undefined);
    assert.equal(cfg.revision,undefined);
    assert.equal(cfg.lora_alpha,name===A?16:8);
    assert.equal(cfg.target_modules.length,name===A?4:2);
    assert.deepEqual(Object.keys(get(join(path,'result.json'))).sort(),['examples','finishedAt','model','run','size','state']);
  }
  const local=join(pathFor(dst,A),'adapter','adapter_model.safetensors');
  writeFileSync(local,'updated locally');
  assert.deepEqual(importRuns(dst,bundle),{added:0,skipped:2});
  assert.equal(readFileSync(local,'utf8'),'updated locally');
});

test('incomplete, invalid and oversized runs are skipped before publishing',t=>{
  const [,bundle,dst]=sandbox(t);
  const broken=[
    p=>writeFileSync(join(p,'result.json'),JSON.stringify({...get(join(p,'result.json')),state:'running'})),
    p=>writeFileSync(join(p,'result.json'),JSON.stringify({...get(join(p,'result.json')),size:'8b'})),
    p=>writeFileSync(join(p,'adapter','adapter_config.json'),JSON.stringify({peft_type:'LORA',base_model_name_or_path:'../bad'})),
    p=>writeFileSync(join(p,'Unsloth-eval.jsonl'),'{"messages":[]}'),
    p=>writeFileSync(join(p,'Unsloth-train.jsonl'),'bad json'),
    p=>truncateSync(join(p,'adapter','adapter_model.safetensors'),0),
    p=>truncateSync(join(p,'adapter','adapter_config.json'),256*1024),
    p=>unlinkSync(join(p,'Unsloth-eval.jsonl'))
  ];
  broken.forEach((mutate,i)=>mutate(create(bundle,A.slice(0,-1)+i)));
  create(bundle,'invalid-name');
  const good=create(bundle,B,'8b');
  unlinkSync(join(good,'Unsloth-train.jsonl'));
  writeFileSync(join(good,'Unsloth-eval.jsonl'),'');
  assert.deepEqual(importRuns(dst,bundle),{added:1,skipped:broken.length+1});
  assert.deepEqual(readdirSync(join(dst,'Adapters')),[B]);
  assert.deepEqual(snapshot(dst,B),[]);
  assert.equal(existsSync(join(pathFor(dst,B),'Unsloth-train.jsonl')),false);
});

test('reject linked roots, nested junctions, hard-linked files and linked destinations',t=>{
  const [,bundle,dst]=sandbox(t);
  const path=create(bundle),other=create(bundle,B);
  mkdirSync(join(dst,'Adapters'));
  // Restricted Windows environments cannot create real junctions or hard links.
  const linked=new Set([path]),original=fs.lstatSync;
  const mock=t.mock.method(fs,'lstatSync',(file,...opts)=>{
    const info=original(file,...opts);
    if(linked.has(file))info.isSymbolicLink=()=>true;
    if(file===join(other,'Unsloth-train.jsonl'))info.nlink=2;
    return info;
  });
  syncBuiltinESMExports();
  t.after(()=>{mock.mock.restore();syncBuiltinESMExports()});
  assert.deepEqual(importRuns(dst,bundle),{added:0,skipped:2});
  assert.deepEqual(readdirSync(join(dst,'Adapters')),[]);
  linked.add(bundle);
  assert.throws(()=>importRuns(dst,bundle),/regular folder/);
  linked.delete(bundle);
  linked.add(join(dst,'Adapters'));
  assert.throws(()=>importRuns(dst,bundle),/regular folder/);
});

test('preview validates without publishing, hashes only transferable data and detects changed weights or snapshots',t=>{
  const [src,bundle]=sandbox(t);
  const empty=previewRuns(bundle);
  assert.equal(empty.added,0);
  assert.match(empty.signature,/^[a-f0-9]{64}$/);
  assert.equal(existsSync(join(bundle,'Adapters')),false);
  const path=create(bundle);
  create(bundle,B,'8b');
  create(bundle,'bad-name');
  const preview=previewRuns(bundle);
  assert.equal(preview.added,2);
  assert.equal(preview.skipped,1);
  assert.notEqual(preview.signature,empty.signature);
  writeFileSync(join(path,'adapter','script.py'),'ignored');
  assert.deepEqual(previewRuns(bundle),preview);
  create(src,B,'8b');
  create(src);
  assert.equal(previewRuns(src).signature,preview.signature);
  writeFileSync(join(path,'adapter','adapter_model.safetensors'),'different mock weights');
  const changed=previewRuns(bundle);
  assert.notEqual(changed.signature,preview.signature);
  writeFileSync(join(path,'Unsloth-eval.jsonl'),line.replace('Brush','Cup'));
  assert.notEqual(previewRuns(bundle).signature,changed.signature);
  writeFileSync(join(path,'result.json'),'broken');
  assert.equal(previewRuns(bundle).added,1);
  assert.equal(previewRuns(bundle).skipped,2);
});

test('failed write removes staging files without changing other runs and allows retry',t=>{
  const [,bundle,dst]=sandbox(t);
  create(bundle);
  create(dst,B,'8b');
  const write=fs.writeFileSync;
  const mock=t.mock.method(fs,'writeFileSync',(file,...args)=>{
    if(file.endsWith('adapter_model.safetensors'))throw Error('Simulated full disk');
    return write(file,...args);
  });
  syncBuiltinESMExports();
  try{
    assert.throws(()=>importRuns(dst,bundle),/full disk/);
    assert.deepEqual(readdirSync(join(dst,'Adapters')),[B]);
  }finally{mock.mock.restore();syncBuiltinESMExports()}
  assert.deepEqual(importRuns(dst,bundle),{added:1,skipped:0});
  assert.deepEqual(completed(dst).map(r=>r.name),[B,A]);
});

