import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGPU,chooseDevice,profile,inferenceArgs } from '../gpu.mjs';
test('RTX 5060 8 GB and RTX 3060 12/8 GB use an auto-fit Vulkan plan with a free memory margin',()=>{
  for(const [card,total] of [['5060',8151],['3060',12288],['3060',8192]]){
    const gpu=parseGPU('NVIDIA GeForce RTX '+card+', '+total+', 6700, 610.88')[0];
    const device=chooseDevice(gpu,'  Vulkan0: Intel Graphics\n  Vulkan1: NVIDIA GeForce RTX '+card+' (7000 MiB free)');
    assert.equal(device,'Vulkan1');
    const plan=profile({gpu,vulkan:true});
    assert.equal(plan.context,8192);
    const args=inferenceArgs(plan,device);
    assert.ok(args.includes('Vulkan1')&&args.includes('--fit-target')&&args.includes('1536'));
    assert.ok(!args.includes('--n-gpu-layers'));
  }
});
test('RTX 3060 Laptop 6 GB and low free memory use smaller batches or CPU',()=>{
 const gpu=parseGPU('NVIDIA GeForce RTX 3060 Laptop GPU, 6144, 4900, 610.88')[0];
 const p=()=>profile({gpu,vulkan:true});
 assert.equal(p().batch,128);
 assert.equal(p().context,6144);
 gpu.free=2800;assert.match(p().engine,/shared/);
 gpu.free=1700;assert.equal(p().engine,'CPU');
 gpu.free=5300;assert.equal(profile({gpu,vulkan:false}).engine,'CPU');
 assert.equal(profile({gpu,vulkan:true},true).engine,'CPU');
 assert.deepEqual(inferenceArgs(profile({gpu:null}),null).slice(-2),['--n-gpu-layers','0']);
});
test('No device is inferred from a missing driver or unrelated GPU',()=>{
 assert.deepEqual(parseGPU('NVIDIA-SMI has failed'),[]);
 assert.equal(chooseDevice({name:'NVIDIA GeForce RTX 5060'},'Vulkan0: Intel UHD'),null);
 assert.equal(profile({gpu:null,vulkan:true}).engine,'CPU');
});
