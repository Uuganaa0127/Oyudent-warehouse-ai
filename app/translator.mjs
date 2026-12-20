// Node 22+, Windows x64. --install is the only mode allowed to download anything.
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname, basename } from 'node:path';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { detectGPU, chooseDevice, profile, inferenceArgs } from './gpu.mjs';
import { portableRoot as root, release, portableModels, portableSize, installSize, preparePortable, reasoningFlags } from './portable.mjs';

const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
// Pin both GitHub release assets to the publisher's build attestation.
// https://github.com/ggml-org/llama.cpp/attestations/77309344
const hashes = {
  vulkan: 'd5a066fc096a97da4e26a37050bdcdaa18404f596dc59d147a771db0be13fc87',
  cpu: 'cda6bd83045242f4d1490bc7ff7bf44720db61e71175d23a67c7a86cc5d57886'
};
const ready = join(root, release + '.ready');
const host = '127.0.0.1', port = 18772;

async function verified(file, hash) {
  if (!existsSync(file)) return false;
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex') === hash;
}

function runSystem(tool, args) {
  const result = spawnSync(join(system, tool), args, {
    cwd: root, stdio: 'inherit', windowsHide: true
  });
  if (result.error) throw result.error;
  return result.status;
}

async function download(name, url, hash) {
  const file = join(root, name);
  if (await verified(file, hash)) return file;
  const partial = file + '.part';
  console.log('Downloading ' + name);
  if (!(await verified(partial, hash))) {
    const curl = ['-q', '--fail', '--location', '--proto', '=https', '--proto-redir',
      '=https', '--progress-bar', '--retry', '3', '--connect-timeout', '30',
      '--speed-limit', '1024', '--speed-time', '120', '--output', partial, url];
    let status = runSystem('curl.exe', ['-q', '-C', '-', ...curl.slice(1)]);
    if (status === 33) status = runSystem('curl.exe', curl); // server cannot resume
    if (status !== 0) throw new Error('Download interrupted. Run setup again to resume ' + name);
    if (!(await verified(partial, hash))) {
      await unlink(partial);
      throw new Error('SHA-256 mismatch. Discarded the unverified download of ' + name);
    }
  }
  await rename(partial, file);
  return file;
}

const binDir = backend => join(root, release + '-' + backend);
async function executable(backend) {
  const dir = binDir(backend);
  const match = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .find(item => item.isFile() && item.name === 'llama-server.exe');
  if (!match) throw new Error('Missing llama-server.exe. Run Setup-Translator.cmd again.');
  return join(match.parentPath, match.name);
}

// Older data, model and archives are read in place. Never execute code from a
// previous installation. Unpack only the verified release archives locally.
export function previousApps(appRoot, home) {
  const name='Oyudent-Warehouse-Assistant';
  const v2='Oyudent-Warehouse-Agent-v2';
  const roots=[join(home,'Downloads',v2,v2),join(home,'Downloads',v2),join(home,'Downloads',name,name),join(home,'Downloads',name),join(appRoot,'..',name)];
  if (basename(appRoot).toLowerCase()==='app-2.8.2') roots.unshift(join(dirname(appRoot),'App-2.8.1'),join(dirname(appRoot),'App-2.8.0'),join(dirname(appRoot),'App-2.7.0'),join(dirname(appRoot),'App-2.6.0'),join(dirname(appRoot),'App-2.5.0'),join(dirname(appRoot),'App-2.4.0'),join(dirname(appRoot),'App-2.3.0'),join(dirname(appRoot),'App-2.2.0'),join(dirname(appRoot),'App-2.1.0'));
  return roots;
}
function previousCaches(){
  return [...new Set(previousApps(import.meta.dirname,homedir()).map(app=>join(app,'runtime','translator')))]
    .filter(dir=>dir!==root && existsSync(join(dir,release+'.ready')));
}
export async function findCached(dirs,name,hash){
  for(const dir of dirs){
    const file=join(dir,name);
    try{if(await verified(file,hash))return file}
    catch{ /* An unavailable older folder must not hide the next cache. */ }
  }
  return null;
}
async function ensureRuntime(caches,allowDownload){
  for(const [kind,sha] of Object.entries(hashes)){
    // Switching sizes must leave a running server and existing weights alone.
    if(existsSync(ready)){
      try{await executable(kind);continue}catch{/* Repair incomplete runtime. */}
    }
    const name='llama-'+release+'-bin-win-'+kind+'-x64.zip';
    let zip=await findCached([root,...caches],name,sha);
    if(!zip){
      if(!allowDownload)return false;
      zip=await download(name,'https://github.com/ggml-org/llama.cpp/releases/download/'+release+'/'+name,sha);
    }
    await mkdir(binDir(kind),{recursive:true});
    if(runSystem('tar.exe',['-xf',zip,'-C',binDir(kind)])!==0)
      throw new Error('Could not unpack '+name+'. Close the agent and retry setup.');
    await executable(kind);
  }
  return true;
}
async function install(request){
  const size=installSize(request,request?null:detectGPU());
  const caches=previousCaches();
  await preparePortable(size,async spec=>{
    console.log('Preparing Unsloth Qwen3 '+size.toUpperCase()+' ('+spec.gb+' GB).');
    await mkdir(root,{recursive:true});
    await ensureRuntime(caches,true);
    const existing=await findCached([root,...caches],spec.file,spec.hash);
    if(existing)console.log('Reusing verified weights: '+existing);
    return existing||download(spec.file,spec.url,spec.hash);
  });
  console.log('Selected Qwen3 '+size.toUpperCase()+'. Restart Warehouse to load it.');
}
async function start() {
  const installed=existsSync(ready);
  const size=portableSize(),spec=portableModels[size],caches=previousCaches();
  if(!installed&&!caches.length)return;
  let child, stopping = false;
  function stop() {
    stopping = true;
    child?.kill();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.once('exit', stop);
  // The parent keeps the pipe open. A clean stop or exit closes it.
  if (!process.stdin.isTTY) process.stdin.once('end', stop).resume();
  try {
    async function loadVerified(spec){
      const file=await findCached(installed?[root,...caches]:caches,spec.file,spec.hash);
      if(!file){
        if(!installed)return null;
        throw new Error('Selected Qwen3 '+size.toUpperCase()+' weights missing or changed. Run Setup-Translator.cmd '+size+'.');
      }
      if(stopping)return null;
      if(!await ensureRuntime(caches,false))throw new Error('Runtime missing. Run Setup-Translator.cmd '+size+'.');
      return file;
    }
    const localModel=installed?await loadVerified(spec):await preparePortable(size,loadVerified);
    if(!localModel||stopping)return;
    if(dirname(localModel)!==root)console.log('Using verified weights from a previous Warehouse installation.');
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([key]) => !/^(LLAMA_|HF_TOKEN|BRAVE_|UNSLOTH_|OPENAI_)/i.test(key)));
    const info=detectGPU();
    const plan=profile(info,process.env.OY_CPU_ONLY==='1',size);
    console.log('Requested translator profile: '+plan.engine);
    for (const backend of Object.keys(hashes)) {
      if (stopping) return;
      if (backend === 'vulkan' && plan.engine==='CPU') continue;
      try {
        const exe = await executable(backend);
        let device=null;
        if(backend==='vulkan'){
          const list=spawnSync(exe,['--list-devices'],{cwd:dirname(exe),env,windowsHide:true,timeout:20000,encoding:'utf8'});
          device=chooseDevice(info.gpu,(list.stdout||'')+'\n'+(list.stderr||''));
          if(!device)throw new Error('Unable to match an NVIDIA Vulkan device.');
          console.log('Using '+device+' / '+info.gpu.name+' / '+info.gpu.free+' MiB free');
        }
        // Another instance may already own the port. Never replace it.
        await new Promise((resolve, reject) => {
          const probe = createServer();
          probe.once('error', reject);
          probe.listen(port, host, () => probe.close(resolve));
        });
        if (stopping) return;
        const help=size==='8b'?spawnSync(exe,['--help'],{cwd:dirname(exe),env,windowsHide:true,timeout:10000,encoding:'utf8'}):null;
        const reasoning=reasoningFlags(size,(help?.stdout||'')+'\n'+(help?.stderr||''));
        console.log('Starting Unsloth Qwen3 '+size.toUpperCase()+' on ' + backend + ' at ' + host + ':' + port);
        const args = ['--model', localModel, '--alias', 'oyudent-translator',
          '--host', host, '--port', String(port), '--offline', '--no-webui',
          '--no-slots', '--cors-origins', 'localhost',
          ...inferenceArgs(device?plan:profile(info,true,size),device), ...reasoning,'--verbosity', '2'];
        const result = await new Promise((resolve, reject) => {
          child = spawn(exe, args, { cwd: dirname(exe), env, windowsHide: true,
            stdio: ['ignore', 'inherit', 'inherit'] });
          child.once('error', reject);
          child.once('exit', resolve);
        });
        if (stopping || result === 0) return;
        throw new Error('Server exited with code ' + result);
      } catch (error) {
        if (error.code === 'EADDRINUSE') return;
        if (backend === 'cpu') throw error;
        console.warn('Retrying on CPU. ' + error.message);
      }
    }
  } finally {
    if (!process.stdin.isTTY) process.stdin.destroy();
  }
}

if(import.meta.main)try {
  if (process.argv[2] === '--if-installed') await start();
  else if (process.argv[2] === '--install' && process.platform === 'win32' && process.arch === 'x64')
    await install(process.argv[3]);
  else throw new Error('Use --install [4b|8b] or --if-installed on Windows x64.');
} catch (error) {
  console.error('Translator: ' + error.message);
  process.exitCode = 1;
}
