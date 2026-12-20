// A transfer bundle is the only input. There is no Git working tree or checkout.
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  closeSync,constants,existsSync,fstatSync,lstatSync,mkdirSync,openSync,opendirSync,readSync,writeFileSync
} from 'node:fs';
import {delimiter,dirname,isAbsolute,join,resolve} from 'node:path';

const repository='Uuganaa0127/Oyudent-warehouse-ai-data';
const apiRoot='repos/'+repository;
const MiB=1024*1024;
const missing='Install GitHub CLI, then run gh auth login --web and restart Warehouse.';
const access='Run gh auth login --web with an account that can access the private '+repository+' repository.';
const wrongRepo='Transfer stopped. '+repository+' must be private, must not be a fork and must use main.';
const invalid='Invalid or incomplete learning bundle. Export a fresh copy from Warehouse.';
const changed='The remote backup changed or main is protected. Review the latest backup before retrying.';
const empty='No learning backup yet. Upload from the PC with your approved products first.';
function check(condition,message=invalid){if(!condition)throw Error(message)}
function sha(value){
  check(typeof value==='string'&&/^[0-9a-f]{40}$/.test(value),'GitHub returned an invalid object ID.');
  return value;
}
function blobId(bytes){
  return createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
}

function findCLI(){
  const exe=process.platform==='win32'?'gh.exe':'gh';
  const locations=[process.env.ProgramFiles,process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'Programs')]
    .filter(Boolean).map(path=>join(path,'GitHub CLI'));
  locations.push(...(process.env.PATH||'').split(delimiter));
  for(const dir of locations){
    const path=join(dir.replace(/^"|"$/g,''),exe);
    if(isAbsolute(path)&&existsSync(path)&&lstatSync(path).isFile())return path;
  }
  throw Error(missing);
}

function gh(method,route,input,rawLimit){
  const raw=rawLimit!==undefined,max=raw?rawLimit:8*MiB;
  const args=['api','--hostname','github.com','--method',method,'-H',
    'Accept: application/vnd.github.'+(raw?'raw+json':'json'),apiRoot+route];
  if(input!==undefined)args.push('--input','-');
  const env={...process.env,GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1',GH_NO_EXTENSION_UPDATE_NOTIFIER:'1'};
  delete env.GH_FORCE_TTY;
  delete env.GH_DEBUG;
  const exe=findCLI();
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{shell:false,windowsHide:true,stdio:['pipe','pipe','pipe'],env,timeout:180000});
    const chunks=[];
    let length=0,stderr='',overflow=false;
    child.stdout.on('data',chunk=>{
      length+=chunk.length;
      if(length>max){overflow=true;child.kill()}
      else chunks.push(chunk);
    });
    child.stderr.on('data',chunk=>{if(stderr.length<8192)stderr+=chunk.toString('utf8',0,8192)});
    child.on('error',()=>reject(Error(missing)));
    child.on('close',(code,signal)=>{
      if(code!==0){
        const status=Number(/\bHTTP\s+(\d{3})\b/i.exec(stderr)?.[1])||0;
        let message=access;
        if(signal||/timed out|connection|network|dial tcp|resolve host/i.test(stderr))
          message='GitHub could not be reached. Check your connection and try again.';
        if(status===403||status===429)message='Check repository permissions and the GitHub API rate limit, then retry. '+access;
        if(status===409||status===422)message=changed;
        if(status===413)message='GitHub rejected a large file. Export a smaller bundle.';
        return reject(Object.assign(Error(message),{status}));
      }
      if(overflow)return reject(Error('GitHub returned more data than expected.'));
      const data=Buffer.concat(chunks,length);
      if(raw)return resolve(data);
      try{resolve(JSON.parse(data.toString('utf8')))}
      catch{reject(Error('Invalid GitHub response. Check your connection and retry.'))}
    });
    // Never send credentials or file contents in process arguments or error text.
    child.stdin.on('error',()=>{});
    child.stdin.end(input===undefined?undefined:JSON.stringify(input));
  });
}

const run='[0-9]{4}(?:-[0-9]{2}){5}-[A-Za-z0-9]{6}';
const allowedDir=new RegExp('^(?:Photos|Adapters(?:/'+run+'(?:/adapter)?)?)$');
const runFile=new RegExp('^Adapters/('+run+')/(.+)$');
const limits=new Map([
  ['result.json',MiB],['Unsloth-train.jsonl',32*MiB],['Unsloth-eval.jsonl',16*MiB],
  ['adapter/adapter_config.json',128*1024],['adapter/adapter_model.safetensors',95*MiB]
]);
function inventory(){
  const files=new Map(),seen=new Set(),runs=new Set();
  let total=0;
  function add(path,directory,size,extra){
    check(typeof path==='string'&&path.length<=128&&!seen.has(path.toLowerCase()));
    seen.add(path.toLowerCase());
    check(seen.size<=2500,'Too many files for GitHub transfer. Use a folder transfer instead.');
    if(directory){check(allowedDir.test(path));return}
    const match=runFile.exec(path);
    const max=path==='Learning.json'?64*MiB:/^Photos\/[a-f0-9]{64}\.(jpg|webp|png)$/.test(path)?8*MiB:
      match&&limits.get(match[2]);
    check(max&&Number.isSafeInteger(size)&&size>=0&&(size>0||path.endsWith('.jsonl')));
    total+=size;
    check(size<=max&&total<=1024*MiB,'Learning files exceed GitHub transfer limits. Use a folder transfer instead.');
    if(match)runs.add(match[1]);
    files.set(path,{size,...extra});
  }
  function finish(){
    check(files.has('Learning.json')&&runs.size<=128);
    for(const name of runs)for(const key of limits.keys()){
      if(key!=='Unsloth-train.jsonl')check(files.has('Adapters/'+name+'/'+key));
    }
    return files;
  }
  return {add,finish};
}
function folder(path){
  const stat=lstatSync(path);
  check(stat.isDirectory()&&!stat.isSymbolicLink());
}
function rootPath(dir){
  const root=resolve(dir);
  for(let path=root;;path=dirname(path)){
    folder(path);
    if(path===dirname(path))return root;
  }
}
function localFiles(root){
  const list=inventory();
  function visit(prefix){
    const dir=opendirSync(join(root,prefix));
    try{
      for(let entry;(entry=dir.readSync());){
        const path=prefix+entry.name,stat=lstatSync(join(root,path));
        check(!stat.isSymbolicLink()&&(stat.isDirectory()||stat.isFile()&&stat.nlink===1));
        list.add(path,stat.isDirectory(),stat.size,{stat});
        if(stat.isDirectory())visit(path+'/');
      }
    }finally{dir.closeSync()}
  }
  visit('');
  return list.finish();
}
function readLocal(root,path,{size,stat}){
  const full=join(root,path);
  rootPath(dirname(full));
  check(!lstatSync(full).isSymbolicLink());
  const fd=openSync(full,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  try{
    const actual=fstatSync(fd);
    check(actual.isFile()&&actual.nlink===1&&actual.size===size&&actual.ino===stat.ino&&
      actual.dev===stat.dev&&actual.mtimeMs===stat.mtimeMs);
    const data=Buffer.alloc(size);
    for(let offset=0;offset<size;){
      const count=readSync(fd,data,offset,size-offset,offset);
      check(count>0);
      offset+=count;
    }
    return data;
  }finally{closeSync(fd)}
}
function save(root,path,data){
  let dir=root;
  rootPath(root);
  for(const part of path.split('/').slice(0,-1)){
    dir=join(dir,part);
    if(!existsSync(dir))mkdirSync(dir);
    folder(dir);
  }
  writeFileSync(join(root,path),data,{flag:'wx'});
}
function verifyPhoto(path,data){
  if(path.startsWith('Photos/'))check(createHash('sha256').update(data).digest('hex')===path.slice(7,71));
}
function manifest(data,files){
  let item;
  try{item=JSON.parse(data.toString('utf8'))}catch{throw Error(invalid)}
  check(item?.type==='Oyudent Learning'&&item.version===1&&Array.isArray(item.records)&&
    Array.isArray(item.terms)&&Array.isArray(item.corrections));
  const photos=new Set();
  for(const row of item.records){
    check(row?.approved&&Array.isArray(row.photos)&&row.photos.length<=10);
    for(const photo of row.photos){
      check(typeof photo?.file==='string'&&files.has('Photos/'+photo.file));
      photos.add('Photos/'+photo.file);
    }
  }
  for(const path of files.keys())if(path.startsWith('Photos/'))check(photos.has(path));
  return item;
}

async function verify(api,write){
  const info=await api('GET','');
  check(info?.id===1504602876&&info.full_name?.toLowerCase()===repository.toLowerCase()&&info.private===true&&
    info.visibility==='private'&&info.fork===false&&info.default_branch==='main',wrongRepo);
  if(write)check(!info.archived&&info.permissions?.push!==false,'GitHub write access is required. '+access);
  check(info.permissions?.pull!==false,access);
}
async function head(api,write){
  await verify(api,write);
  const ref='/git/ref/heads/main';
  let tip;
  try{tip=await api('GET',ref)}
  catch(error){
    if(![404,409].includes(error.status))throw error;
    const branches=await api('GET','/branches?per_page=1');
    check(Array.isArray(branches)&&branches.length===0,'The repository has no main branch. Check its branch settings.');
    if(!write)throw Error(empty);
    await api('PUT','/contents/README.md',{
      branch:'main',message:'Initialize private warehouse backups',
      content:Buffer.from('# Private warehouse backups\n\nKeep this repository private.\n').toString('base64')
    });
    tip=await api('GET',ref);
  }
  check(tip.ref==='refs/heads/main'&&tip.object?.type==='commit');
  const commit=sha(tip.object.sha),base=await api('GET','/git/commits/'+commit);
  const root=sha(base.tree?.sha),tree=await api('GET','/git/trees/'+root);
  check(tree.truncated===false&&Array.isArray(tree.tree));
  const matches=tree.tree.filter(entry=>entry.path.toLowerCase()==='learning');
  if(!matches.length){
    if(!write)throw Error(empty);
    return {commit,root,files:new Map()};
  }
  const [learning]=matches;
  check(matches.length===1&&learning.path==='learning'&&learning.type==='tree'&&learning.mode==='040000');
  const current=sha(learning.sha),contents=await api('GET','/git/trees/'+current+'?recursive=1');
  check(contents.truncated===false&&Array.isArray(contents.tree));
  const list=inventory();
  for(const entry of contents.tree){
    const directory=entry.type==='tree';
    check(directory?entry.mode==='040000':entry.type==='blob'&&entry.mode==='100644');
    list.add(entry.path,directory,entry.size,{sha:sha(entry.sha)});
  }
  return {commit,root,current,files:list.finish()};
}

async function fetchBlob(api,path,{sha:id,size}){
  const data=await api('GET','/git/blobs/'+id,undefined,size);
  check(Buffer.isBuffer(data)&&data.length===size&&blobId(data)===id);
  verifyPhoto(path,data);
  return data;
}

// Tests supply an in-memory GitHub API. The application always uses the fixed
// github.com repository above, with the signed-in GitHub CLI account.
export function createGithubData(api=gh){
  async function downloadLearning(dir,onProgress){
    const root=rootPath(dir),handle=opendirSync(root);
    try{check(!handle.readSync(),'Choose an empty folder for the GitHub download.')}
    finally{handle.closeSync()}
    const {commit,files}=await head(api,false);
    const data=await fetchBlob(api,'Learning.json',files.get('Learning.json'));
    manifest(data,files);
    let done=0;
    for(const [path,file] of files){
      if(path==='Learning.json')continue;
      save(root,path,await fetchBlob(api,path,file));
      onProgress?.({done:++done,total:files.size,path});
    }
    // Publish the marker last. Interrupted downloads cannot be imported.
    save(root,'Learning.json',data);
    onProgress?.({done:files.size,total:files.size,path:'Learning.json'});
    return {commit,files:files.size};
  }
  async function uploadLearning(dir,onProgress,expected){
    const root=rootPath(dir),files=localFiles(root);
    const data=readLocal(root,'Learning.json',files.get('Learning.json'));
    const item=manifest(data,files),remote=await head(api,true);
    if(expected&&remote.commit!==expected)throw Error(changed);
    if(remote.files.size&&!item.records.length&&![...files.keys()].some(key=>key.endsWith('.safetensors'))){
      const previous=manifest(await fetchBlob(api,'Learning.json',remote.files.get('Learning.json')),remote.files);
      check(!previous.records.length&&![...remote.files.keys()].some(key=>key.endsWith('.safetensors'))&&
        (item.terms.length>0||!previous.terms.length),
        'An empty PC cannot replace the existing learning backup. Download and merge it first.');
    }
    const known=new Set([...remote.files.values()].map(entry=>entry.sha)),entries=[];
    for(const [path,file] of files){
      const bytes=path==='Learning.json'?data:readLocal(root,path,file);
      verifyPhoto(path,bytes);
      const id=blobId(bytes);
      if(!known.has(id)){
        const result=await api('POST','/git/blobs',{encoding:'base64',content:bytes.toString('base64')});
        check(sha(result.sha)===id);
        known.add(id);
      }
      entries.push({path,mode:'100644',type:'blob',sha:id});
      onProgress?.({done:entries.length,total:files.size,path});
    }
    if(remote.files.size===entries.length&&entries.every(entry=>remote.files.get(entry.path)?.sha===entry.sha))
      return {commit:remote.commit,files:files.size};
    // Build learning from scratch so removed files do not carry forward. All
    // unrelated paths are inherited from the current root, including README.
    const tree=await api('POST','/git/trees',{tree:entries});
    const next=await api('POST','/git/trees',{base_tree:remote.root,
      tree:[{path:'learning',mode:'040000',type:'tree',sha:sha(tree.sha)}]});
    const revision=await api('POST','/git/commits',{tree:sha(next.sha),parents:[remote.commit],
      message:'Update Oyudent Warehouse learning backup'});
    const commit=sha(revision.sha);
    await verify(api,true);
    const updated=await api('PATCH','/git/refs/heads/main',{sha:commit,force:false});
    check(updated.object?.sha===commit,changed);
    return {commit,files:files.size};
  }
  async function latest(){
    await verify(api,false);
    return sha((await api('GET','/git/ref/heads/main')).object?.sha);
  }
  return {uploadLearning,downloadLearning,latest};
}

export const {uploadLearning,downloadLearning,latest}=createGithubData();

