import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { installSize, portableSize } from './portable.mjs';

export function parseGPU(text) {
  return text.trim().split(/\r?\n/).map(row=>{
    const [name,total,free,driver]=row.split(',').map(v=>v.trim());
    return {name,total:Number(total),free:Number(free),driver}
  }).filter(g=>/NVIDIA/i.test(g.name)&&Number.isFinite(g.total)&&g.total>0&&g.free>=0&&g.free<=g.total)
    .sort((a,b)=>b.free-a.free)
}
export function detectGPU(){
  const sys=join(process.env.SystemRoot||'C:\\Windows','System32');
  const smi=join(sys,'nvidia-smi.exe');
  const vulkan=existsSync(join(sys,'vulkan-1.dll'));
  const info=spawnSync(smi,['--query-gpu=name,memory.total,memory.free,driver_version','--format=csv,noheader,nounits'],{windowsHide:true,encoding:'utf8',timeout:5000});
  const gpu=info.status===0?parseGPU(info.stdout)[0]:null;
  return {gpu:gpu||null,vulkan};
}
export function chooseDevice(gpu,list){
  const lines=list.split(/\r?\n/);
  const match=lines.map(s=>s.match(/^\s*(Vulkan\d+):\s*(.*)/i)).filter(Boolean)
    .find(m=>m[2].toLowerCase().includes(gpu.name.toLowerCase()));
  return match?match[1]:null;
}
export function profile({gpu,vulkan},cpuOnly=false,size='4b') {
  const cpu={engine:'CPU',context:8192,batch:128,reserve:0};
  if(cpuOnly||!vulkan||!gpu||gpu.free<2048)return cpu;
  if(gpu.free<(size==='8b'?7800:4096))return {engine:'Vulkan · shared CPU/GPU',context:6144,batch:128,reserve:1024};
  if(gpu.total<7000)return {engine:'Vulkan · compact',context:6144,batch:128,reserve:1024};
  return {engine:'Vulkan · automatic',context:8192,batch:256,reserve:gpu.free>=6400?1536:1024};
}
export function inferenceArgs(plan,device) {
  const common=['--ctx-size',String(plan.context),'--batch-size',String(plan.batch),'--ubatch-size',String(plan.batch),'--parallel','1'];
  return device ? [...common,'--device',device,'--fit','on','--fit-target',String(plan.reserve)] : [...common,'--n-gpu-layers','0']
}
export function report() {
  const info=detectGPU();
  const selected=portableSize();
  const plan=profile(info,process.env.OY_CPU_ONLY==='1',selected);
  const card=info.gpu;
  return {gpu:card?card.name+' · '+card.free+' / '+card.total+' MiB free · driver '+card.driver:'No NVIDIA reading',vulkan:info.vulkan,plan:plan.engine,context:plan.context,selected,recommended:installSize(null,info)}
}
if(import.meta.main){
  const r=report();
  console.log('Warehouse Assistant / local inference check');
  console.log(r.gpu);
  console.log('Vulkan loader: '+(r.vulkan?'found':'unavailable'));
  console.log('Recommended Qwen3 model for setup: '+r.recommended.toUpperCase());
  console.log('Startup plan: '+r.plan+' / context '+r.context+' tokens');
  console.log('Inference needs Setup-Translator.cmd. If the GPU cannot load, the server retries on CPU.');
  console.log('Orbit price tracking runs on CPU and does not need this model.');
}
