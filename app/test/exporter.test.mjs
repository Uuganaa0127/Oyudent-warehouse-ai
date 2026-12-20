import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,realpath,rm,rename,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,basename} from 'node:path';
import {createExporter} from '../exporter.mjs';
import {storeBytes} from '../photos.mjs';

const base={brand:'Renfert',title:'Glass tray',mnName:'Шилэн хавтан',ref:'0099',barcode:'001122',
 category:'Шаазан',packaging:'1 piece',dimensions:'220 × 4 × 120 mm',approved:'2026-12-20',
 source:'Glass, packaged singly.',url:'https://example.org/item',en:'Glass mixing tray.',mn:'Шаазан зуурах шилэн хавтан.'};
async function fixture(t,rows=[base]){
 const work=resolve(tmpdir());
 const root=await mkdtemp(join(work,'oy-e-'));
 t.after(async()=>{
   assert.equal(dirname(root),work);assert.match(basename(root),/^oy-e-[a-zA-Z0-9]{6}$/);
   await rm(root,{recursive:true,force:true});
 });
 const dir=join(root,'data'),out=join(root,'out');
 await mkdir(dir);await mkdir(out);
 const calls=[];
 const make=(pickFolder=async()=>out)=>createExporter(dir,()=>rows,{pickFolder,openFolder:async p=>calls.push(p)});
 return {root,dir,out,make,calls,app:make()}
}
const text=path=>readFile(path,'utf8');
const directories=async path=>(await readdir(path,{withFileTypes:true})).filter(item=>item.isDirectory()).map(item=>item.name);
test('Product folders include verified photo bytes, bilingual text and export metadata',async t=>{
 const r={...base};
 const {app,dir,out,calls}=await fixture(t,[r,{...base,title:'Draft',approved:null}]);
 const jpg=Buffer.from('ffd8ff00112233445566778899ffd9','hex');
 r.photos=[await storeBytes(dir,'image/jpeg',jpg,'https://example.org/photo.jpg')];
 const target=await app.pick();
 assert.equal(target.path,await realpath(out));
 const result=await app.export({token:target.token,path:dir});
 assert.equal(dirname(result.path),target.path);
 assert.deepEqual([result.products,result.drafts,result.photos,result.brands,result.missing],[1,0,1,1,0]);
 const brand=join(result.path,'Renfert');
 const product=join(brand,'0099 - Glass tray');
 assert.match(await text(join(brand,'Overview.txt')),/Glass tray/);
 assert.match(await text(join(product,'Mongolian.txt')),/Шаазан зуурах шилэн хавтан/);
 assert.match(await text(join(product,'English.txt')),/Glass mixing tray/);
 const json=JSON.parse(await text(join(product,'Metadata.json')));
 for(const key of ['brand','ref','barcode','packaging','dimensions','mnName','en','mn','source'])assert.equal(json[key],base[key]);
 assert.equal(json.status,'Approved');
 assert.equal(json.sourceURL,base.url);
 assert.equal(json.photos[0].sourceURL,'https://example.org/photo.jpg');
 assert.deepEqual(await readFile(join(product,json.photos[0].file)),jpg);
 await app.open({token:result.token,path:dir});
 assert.deepEqual(calls,[result.path]);
 const another=await app.export({token:target.token});
 assert.notEqual(another.path,result.path);
 assert.equal((await directories(out)).length,2);
 assert.deepEqual(await readFile(join(product,json.photos[0].file)),jpg);
});
test('Draft opt-in is explicit, brand filters distinguish an empty brand from a literal Unbranded',async t=>{
 const {app}=await fixture(t,[base,{...base,brand:' RE NF  ',approved:null},{...base,brand:'Renfert',approved:null},
   {...base,brand:'  ',title:'No brand'},{...base,brand:'Unbranded',title:'Named brand'}]);
 const {token}=await app.pick();
 assert.equal((await app.export({token,brand:'renfert',includeDrafts:'true'})).products,1);
 const result=await app.export({token,brand:'RENFERT ',includeDrafts:true});
 assert.equal(result.products,2);assert.equal(result.drafts,1);
 assert.match(await text(join(result.path,'Renfert','Overview.txt')),/Draft/);
 const without=await app.export({token,brand:''});
 assert.equal(without.products,1);
 assert.match(await text(join(without.path,'Unbranded','Overview.txt')),/No brand/);
 const named=await app.export({token,brand:'Unbranded'});
 assert.equal(named.products,1);
 assert.match(await text(join(named.path,'Unbranded','Overview.txt')),/Named brand/);
 await assert.rejects(app.export({token,brand:'Unknown'}),/No saved products/);
});
test('Invalid brand and product names stay in the selected folder without collisions or traversal',async t=>{
 const common={...base,ref:'',brand:'../../ACME',photos:[{file:'../private.jpg'},{file:'f'.repeat(64)+'.png'}]};
 const rows=['a:b','a/b','CON','NUL.txt','Overview.txt','..',' ','LPT1','😀'.repeat(150),'😀'.repeat(150)].map(title=>({...common,title}));
 rows.push({...common,title:'Example',brand:'ACME'});
 const {app,dir}=await fixture(t,rows);
 await writeFile(join(dir,'private.jpg'),'do not export');
 const result=await app.export(await app.pick());
 assert.equal(result.products,rows.length);assert.equal(result.missing,rows.length*2);assert.equal(result.photos,0);
 const brands=await directories(result.path);
 assert.equal(brands.length,2);
 let count=0;
 for(const name of brands){
   const group=join(result.path,name);
   const dirs=await directories(group);
   count+=dirs.length;
   assert.equal(new Set(dirs.map(s=>s.toUpperCase())).size,dirs.length);
   for(const d of dirs){
     assert.doesNotMatch(d,/^(?:CON|LPT1|NUL)(?:\.|$)|[<>:"/\\|?*]|[. ]$/i);
     assert.equal((await readdir(join(group,d,'Photos'))).length,0);
   }
 }
 assert.equal(count,rows.length);
});
test('Cancelled picker, fabricated path, stale token and replaced directory grant no write or open access',async t=>{
 const {app,make,dir,out,root,calls}=await fixture(t);
 assert.deepEqual(await make(async()=>null).pick(),{cancelled:true});
 await assert.rejects(app.export({path:out}),/Select your destination/);
 await assert.rejects(app.open({path:dir}),/Select your destination/);
 const stale=await app.pick(),current=await app.pick();
 await assert.rejects(app.export(stale),/Select your destination/);
 await assert.rejects(make().export(current),/Select your destination/);
 await assert.rejects(app.open(current),/Select your destination/);
 await rename(out,join(root,'previous'));
 await mkdir(out);
 await assert.rejects(app.export(current),/changed/);
 assert.deepEqual(await readdir(out),[]);assert.deepEqual(calls,[]);
});
test('A pending picker blocks overlapping picker calls',async t=>{
 const {make}=await fixture(t);
 let close;
 const app=make(()=>new Promise(resolve=>{close=resolve}));
 const pending=app.pick();
 await assert.rejects(app.pick(),/in progress/);
 close(null);
 assert.deepEqual(await pending,{cancelled:true});
});
