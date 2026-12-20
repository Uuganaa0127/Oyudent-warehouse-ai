import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

// No path or executable is provided by the browser. Only the picker can grant a destination.
const system=process.env.SystemRoot||'C:\\Windows';
const chooser=`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$picker = New-Object System.Windows.Forms.FolderBrowserDialog
try {
  $owner.Text = 'Oyudent Warehouse'
  $owner.ShowInTaskbar = $false
  $owner.TopMost = $true
  $owner.Opacity = 0
  $owner.StartPosition = 'CenterScreen'
  $owner.Show()
  $owner.Activate()
  $picker.Description = 'Choose a destination for your Oyudent product folders'
  $picker.ShowNewFolderButton = $true
  if ($picker.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($picker.SelectedPath)))
  }
} finally {
  $picker.Dispose()
  $owner.Dispose()
}`;
export async function choose(purpose){
  const title=purpose==='transferIn'?'Select the Oyudent-Learning folder containing Learning.json':purpose==='transferOut'?'Choose where to create a new Oyudent-Learning folder':'';
  const script=title?chooser.replace('Choose a destination for your Oyudent product folders',title):chooser;
  if(process.platform!=='win32')throw new Error('The folder picker requires the Windows desktop app.');
  let answer;
  try{
    const exe=join(system,'System32','WindowsPowerShell','v1.0','powershell.exe');
    answer=await promisify(execFile)(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',script],
      {windowsHide:true,timeout:300000,maxBuffer:65536});
  }catch{throw new Error('The folder picker closed or could not start. Choose a folder again.')}
  return Buffer.from(answer.stdout.trim(),'base64').toString('utf8');
}
async function reveal(path){
  if(process.platform!=='win32')throw new Error('Use the folder path shown to open the export.');
  await new Promise((resolve,reject)=>{
    const child=spawn(join(system,'explorer.exe'),[path],{windowsHide:true,detached:true,stdio:'ignore'});
    child.once('error',()=>reject(new Error('Could not open Explorer. Use the folder path shown.')));
    child.once('spawn',()=>{child.unref();resolve()});
  });
}
const value=x=>String(x??'').trim().normalize('NFC');
const groupKey=x=>value(x).replace(/\s+/g,' ').toLowerCase();
const simple=x=>value(x).replace(/[\u0000-\u001F<>:"/\\|?*\u007F\u202A-\u202E\u2066-\u2069]/gu,' ').replace(/\s+/g,' ').trim();
const device=/^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?: *\.|$)/i;
function folderName(input,used,limit){
  const clean=simple(input).replace(/^[. ]+/,'')||'Item';
  for(let attempt=1;;attempt++){
    const suffix=attempt===1?'':' ('+attempt+')';
    let stem=clean.slice(0,limit-suffix.length-1).replace(/[\uD800-\uDBFF]$/,'').replace(/[. ]+$/,'')||'Item';
    if(device.test(stem))stem='_'+stem;
    const result=stem+suffix,key=result.toUpperCase();
    if(!used.has(key)){used.add(key);return result}
  }
}
export async function approvedFolder(path){
  if(typeof path!=='string'||!isAbsolute(path))throw new Error('Choose an existing folder on this computer.');
  const canonical=await realpath(path);
  const info=await lstat(canonical,{bigint:true});
  if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Choose a regular folder.');
  return {path:canonical,dev:info.dev,ino:info.ino};
}
export async function validate(folder,token){
  if(!folder||folder.token!==token)throw new Error('Select your destination again.');
  const check=await approvedFolder(folder.path);
  if(check.path!==folder.path||check.dev!==folder.dev||check.ino!==folder.ino)
    throw new Error('The selected folder changed. Choose it again.');
  return folder.path;
}
function put(path,contents){return writeFile(path,contents,{flag:'wx',encoding:'utf8'})}
function lines(path,items){
  return put(path,'\uFEFF'+items.join('\n').replace(/\r\n?|\n/g,'\r\n')+'\r\n');
}
async function exportPhotos(dir,product,photos){
  const destination=join(product,'Photos'), source=join(dir,'Photos');
  await mkdir(destination);
  const files=[];
  let missing=0;
  for(const p of Array.isArray(photos)?photos:[]){
    const match=typeof p?.file==='string'&&/^[a-f0-9]{64}\.(jpg|png|webp)$/.exec(p.file);
    if(!match){missing++;continue}
    const origin=join(source,p.file);
    try{
      const base=await lstat(source);
      if(!base.isDirectory()||base.isSymbolicLink()){missing++;continue}
      const stats=await lstat(origin);
      if(!stats.isFile()||stats.isSymbolicLink()||stats.size>8_000_000){missing++;continue}
    }catch(e){if(e.code==='ENOENT'){missing++;continue}throw e}
    const filename=String(files.length+1).padStart(2,'0')+'.'+match[1];
    await copyFile(origin,join(destination,filename),constants.COPYFILE_EXCL);
    files.push({file:'Photos/'+filename,sourceURL:value(p.url)});
  }
  return {files,missing};
}
async function productFiles(dir,path,r){
  const {files,missing}=await exportPhotos(dir,path,r.photos);
  const status=r.approved?'Approved':'Draft';
  const metadata={
    id:value(r.id),title:value(r.title),mnName:value(r.mnName),brand:value(r.brand),category:value(r.category),
    ref:value(r.ref),barcode:value(r.barcode),packaging:value(r.packaging||r.packageSize||r.package),
    dimensions:value(r.dimensions||r.size),status,approvedAt:r.approved||null,updatedAt:r.updated||null,
    sourceURL:value(r.url),packagingSource:value(r.packURL),source:value(r.source),en:value(r.en),mn:value(r.mn),photos:files,missingPhotos:missing
  };
  await put(join(path,'Metadata.json'),JSON.stringify(metadata,null,2)+'\n');
  const {title,brand,ref,barcode,packaging,dimensions,category,mnName,en,mn,sourceURL}=metadata;
  const detail=(label,v)=>label+'  '+(v||'—');
  await lines(join(path,'English.txt'),[title,'',en||'[English description missing]','',
    detail('Brand',brand),detail('REF',ref),detail('Barcode',barcode),detail('Category',category),
    detail('Packaging',packaging),detail('Dimensions',dimensions),detail('Status',status),detail('Source',sourceURL)]);
  await lines(join(path,'Mongolian.txt'),[mnName||title,'',mn||'[Монгол тайлбар оруулаагүй]','',
    detail('Брэнд',brand),detail('REF',ref),detail('Баркод',barcode),detail('Ангилал',category),
    detail('Савлагаа',packaging),detail('Хэмжээ',dimensions),detail('Төлөв',r.approved?'Баталсан':'Ноорог'),detail('Эх сурвалж',sourceURL)]);
  return metadata;
}
async function build(dir,records,base,input){
  if(input.brand!=null&&typeof input.brand!=='string')throw new Error('Choose a brand from the list.');
  const groups=new Map(), filter=input.brand==null?null:groupKey(input.brand);
  for(const r of records){
    if(!r.approved&&input.includeDrafts!==true)continue;
    const key=groupKey(r.brand);
    if(filter!==null&&filter!==key)continue;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(r);
  }
  if(!groups.size)throw new Error('No saved products match these options.');
  // Bound the resulting Windows paths so users can also open their files in Explorer.
  const prefix=join(base,'Oyudent-'+new Date().toISOString().slice(0,10)+'-');
  const budget=245-prefix.length-6-2-16;
  if(budget<27)throw new Error('The folder path is too long. Choose a destination closer to the drive root.');
  const path=await mkdtemp(prefix);
  const result={path,brands:groups.size,products:0,photos:0,missing:0,drafts:0};
  const brandFolders=new Set();
  try{
    for(const rows of groups.values()){
      const brand=value(rows[0].brand)||'Unbranded';
      const groupName=folderName(brand,brandFolders,Math.min(48,Math.floor(budget*.42)));
      const group=join(path,groupName);
      await mkdir(group);
      const overview=[brand,'',rows.length+' products',''];
      const products=new Set(['OVERVIEW.TXT']);
      for(const r of rows){
        const productName=folderName([r.ref,r.title].filter(Boolean).join(' - '),products,Math.min(96,budget-groupName.length));
        const product=join(group,productName);
        await mkdir(product);
        const m=await productFiles(dir,product,r);
        result.products++;result.photos+=m.photos.length;result.missing+=m.missingPhotos;
        if(!r.approved)result.drafts++;
        overview.push(productName,m.status+' · '+m.photos.length+' photos',m.title,m.mnName,
          'REF  '+(m.ref||'—')+'   |   Barcode  '+(m.barcode||'—'),
          'Packaging  '+(m.packaging||'—')+'   |   Dimensions  '+(m.dimensions||'—'),
          m.en,m.mn,m.sourceURL,'');
      }
      await lines(join(group,'Overview.txt'),overview);
    }
  }catch{throw new Error('Export incomplete. Check disk space and permissions. Partial files remain in '+path)}
  return result;
}
export function createExporter(dir,records,{pickFolder=choose,openFolder=reveal}={}){
  let destination,finished,working=false;
  const run=async task=>{
    if(working)throw new Error('A folder action is already in progress.');
    working=true;
    try{return await task()}finally{working=false}
  };
  return {
    pick(){return run(async()=>{
      const path=await pickFolder();
      if(!path)return {cancelled:true};
      destination={...await approvedFolder(path),token:randomUUID()};
      return {cancelled:false,path:destination.path,token:destination.token};
    })},
    export(input={}){return run(async()=>{
      const base=await validate(destination,input.token);
      const result=await build(dir,records(),base,input);
      finished={...await approvedFolder(result.path),token:randomUUID()};
      return {...result,token:finished.token};
    })},
    async open(input={}){
      const path=await validate(finished,input.token);
      await openFolder(path);
      return {ok:true}
    }
  }
}
