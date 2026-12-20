import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { installSize, portableModels, portableSize, preparePortable, reasoningFlags, release } from '../portable.mjs';
import { previousApps, findCached } from '../translator.mjs';
import { profile } from '../gpu.mjs';

function fixture(t){
  const root=resolve(tmpdir());
  const dir=mkdtempSync(join(root,'oy-weights-'));
  t.after(()=>{assert.equal(dirname(dir),root);rmSync(dir,{recursive:true,force:true})});
  return dir;
}

test('Automatic installation uses total VRAM, explicit model sizes override hardware',()=>{
  for(const [total,size] of [[6144,'4b'],[8151,'4b'],[11263,'4b'],[11264,'8b'],[12282,'8b']]){
    assert.equal(installSize(undefined,{gpu:{total,free:800}}),size);
  }
  assert.equal(installSize(null,null),'4b');
  assert.equal(installSize('4b',{gpu:{total:24576}}),'4b');
  assert.equal(installSize('8B',null),'8b');
  assert.throws(()=>installSize('../weights'),/Select/);
  const card={gpu:{name:'NVIDIA GeForce RTX 4070',total:12282,free:9049},vulkan:true};
  assert.equal(profile(card,false,'8b').context,8192);
  card.gpu.free=6000;
  assert.match(profile(card,false,'8b').engine,/shared/);
  assert.equal(profile(card,true,'8b').engine,'CPU');
});

test('Model pins and optional reasoning flags are limited to the requested Qwen3 build',()=>{
  const spec=portableModels['8b'];
  assert.equal(spec.url,'https://huggingface.co/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf');
  assert.equal(spec.hash,'120307ba529eb2439d6c430d94104dabd578497bc7bfe7e322b5d9933b449bd4');
  assert.notEqual(spec.file,portableModels['4b'].file);
  const help='--reasoning [on|off|auto]  Toggle thinking';
  assert.deepEqual(reasoningFlags('8b',help),['--reasoning','off']);
  assert.deepEqual(reasoningFlags('4b',help),[]);
  assert.deepEqual(reasoningFlags('8b','--reasoning-format {off,auto}\n--reasoning-budget N'),[]);
  assert.deepEqual(reasoningFlags('8b',''),[]);
});

test('Legacy and failed installs retain 4B. Selecting 8B and rolling back does not remove either model.',async t=>{
  const dir=fixture(t);
  const marker=join(dir,release+'.ready');
  const four=join(dir,portableModels['4b'].file),eight=join(dir,portableModels['8b'].file);
  assert.equal(portableSize(dir),'4b');
  writeFileSync(four,'4B fixture');writeFileSync(eight,'8B fixture');
  writeFileSync(marker,portableModels['4b'].hash+'\n');
  assert.equal(portableSize(dir),'4b');
  const check=spec=>findCached([dir],spec.file,spec.hash);
  assert.equal(await preparePortable('8b',check,dir),null,'invalid cached weights rejected');
  await assert.rejects(preparePortable('8b',async()=>{throw new Error('Interrupted')},dir),/Interrupted/);
  await assert.rejects(preparePortable('8b',async()=>four,dir),/match/);
  assert.equal(readFileSync(marker,'utf8'),portableModels['4b'].hash+'\n');
  // Simulate successful cache checks without shipping model weights or using the network.
  const verified=async spec=>join(dir,spec.file);
  assert.equal(await preparePortable('8b',verified,dir),eight);
  assert.equal(portableSize(dir),'8b');
  assert.equal(await preparePortable('4b',verified,dir),four);
  assert.equal(portableSize(dir),'4b');
  assert.equal(readFileSync(four,'utf8'),'4B fixture');
  assert.equal(readFileSync(eight,'utf8'),'8B fixture');
  assert.equal(readdirSync(dir).length,3);
});

test('2.8 locates earlier Warehouse installations and skips incomplete or modified cache files',async t=>{
  const dir=fixture(t);
  const [old281,old28,old27,old26,old25,old24,old23,old22]=previousApps(join(dir,'App-2.8.2'),dir);
  assert.equal(old281,join(dir,'App-2.8.1'));
  assert.equal(old28,join(dir,'App-2.8.0'));
  assert.equal(old27,join(dir,'App-2.7.0'));
  assert.equal(old26,join(dir,'App-2.6.0'));
  assert.equal(old25,join(dir,'App-2.5.0'));
  assert.equal(old24,join(dir,'App-2.4.0'));
  assert.equal(old23,join(dir,'App-2.3.0'));
  assert.equal(old22,join(dir,'App-2.2.0'));
  mkdirSync(old23);mkdirSync(old22);
  const file='test.gguf';
  writeFileSync(join(old23,file),'partial');
  writeFileSync(join(old22,file),'complete');
  const hash=createHash('sha256').update('complete').digest('hex');
  assert.equal(await findCached([join(dir,'missing'),old23,old22],file,hash),join(old22,file));
});

test('Upgrading carries over an existing 8B model choice until 4B is explicitly selected',t=>{
  const dir=fixture(t),old=join(dir,'App-2.4.0','runtime','translator'),current=join(dir,'App-2.8.2','runtime','translator');
  mkdirSync(old,{recursive:true});
  writeFileSync(join(old,release+'.ready'),portableModels['8b'].hash);
  assert.equal(portableSize(current),'8b');
  assert.equal(existsSync(current),false);
  mkdirSync(current,{recursive:true});writeFileSync(join(current,release+'.ready'),portableModels['4b'].hash);
  assert.equal(portableSize(current),'4b');
});

test('Normal startup is offline and declines tampered weights before running a server',t=>{
  const dir=fixture(t),app=join(dir,'App-2.8.2');
  mkdirSync(app);
  for(const file of ['gpu.mjs','portable.mjs','translator.mjs'])copyFileSync(join(import.meta.dirname,'..',file),join(app,file));
  const start=()=>spawnSync(process.execPath,[join(app,'translator.mjs'),'--if-installed'],{
    cwd:app,env:{...process.env,USERPROFILE:dir,HOME:dir},timeout:8000,encoding:'utf8',windowsHide:true
  });
  const first=start();
  assert.equal(first.status,0,first.stderr);
  const runtime=join(app,'runtime','translator');
  assert.equal(existsSync(runtime),false);
  mkdirSync(runtime,{recursive:true});
  writeFileSync(join(runtime,release+'.ready'),portableModels['8b'].hash+'\n');
  writeFileSync(join(runtime,portableModels['8b'].file),'bad weights');
  const second=start();
  assert.equal(second.status,1);
  assert.match(second.stderr,/8B weights missing or changed/);
  assert.doesNotMatch(second.stdout,/Downloading|Starting Unsloth/);
  assert.equal(readdirSync(runtime).length,2);
});
