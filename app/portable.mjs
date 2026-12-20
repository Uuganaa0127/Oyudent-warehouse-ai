import { readFileSync, statSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

export const portableRoot=join(import.meta.dirname,'runtime','translator');
export const release='b13043';
export const portableModels=Object.freeze({
  '4b':Object.freeze({
    file:'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    url:'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    hash:'3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
    gb:2.5
  }),
  '8b':Object.freeze({
    file:'Qwen3-8B-Q4_K_M.gguf',
    url:'https://huggingface.co/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf',
    hash:'120307ba529eb2439d6c430d94104dabd578497bc7bfe7e322b5d9933b449bd4',
    gb:5.03
  })
});

// Preserve the marker format of older Warehouse versions. It selects a pinned
// model ID only. Both its location and hash are checked again before loading.
export function portableSize(root=portableRoot){
  const app=dirname(dirname(root));
  const roots=[root];
  // An existing selection in this installation always wins. Read only the
  // previous selection marker on first launch. The runtime verifies the weights.
  if(basename(app).toLowerCase()==='app-2.8.2')
    roots.push(join(dirname(app),'App-2.8.1','runtime','translator'),join(dirname(app),'App-2.8.0','runtime','translator'),join(dirname(app),'App-2.7.0','runtime','translator'),join(dirname(app),'App-2.6.0','runtime','translator'),join(dirname(app),'App-2.5.0','runtime','translator'),join(dirname(app),'App-2.4.0','runtime','translator'));
  for(const path of roots){
    try {
      const marker=join(path,release+'.ready');
      const info=statSync(marker);
      if(!info.isFile()||info.size>128)continue;
      const hash=readFileSync(marker,'utf8').trim();
      if(hash===portableModels['8b'].hash)return '8b';
      if(hash===portableModels['4b'].hash)return '4b';
    } catch { /* No prior selection at this path. */ }
  }
  return '4b';
}
export function installSize(request,info){
  if(request==null||request==='')return info?.gpu?.total>=11*1024?'8b':'4b';
  const size=String(request).toLowerCase();
  if(!Object.hasOwn(portableModels,size))throw new Error('Select 4b or 8b, or omit the size for automatic selection.');
  return size;
}

// prepare must finish the verified download or cache check first. A failed
// installation never changes the active marker or removes the old model.
export async function preparePortable(size,prepare,root=portableRoot){
  if(!Object.hasOwn(portableModels,size))throw new Error('Unknown portable model size.');
  const spec=portableModels[size];
  const file=await prepare(spec);
  if(!file)return null;
  if(basename(file)!==spec.file)throw new Error('The verified weights do not match the requested size.');
  await mkdir(root,{recursive:true});
  const marker=join(root,release+'.ready');
  const tmp=marker+'.'+randomUUID()+'.part';
  try{
    await writeFile(tmp,spec.hash+'\n',{flag:'wx',flush:true});
    await rename(tmp,marker);
    return file;
  }catch(error){
    await unlink(tmp).catch(()=>{});
    throw error;
  }
}

export function reasoningFlags(size,usage){
  if(size!=='8b')return [];
  const option=/--reasoning(?=[\s=])([^\n]{1,170})/i.exec(usage);
  return option&&/\boff\b/i.test(option[1])?['--reasoning','off']:[];
}
