import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { join } from 'node:path';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { start,here } from '../local.mjs';
for(const mode of ['watch','warehouse']){
 if(!existsSync(join(here,mode+'.mjs')))continue;
 test(mode+' HTTP · UI assets, access checks and end-to-end sample',async t=>{
   const dir=mkdtempSync(join(tmpdir(),'local-products-'));
   let price=500;
   const app=mode==='watch'?(await import('../watch.mjs')).makeWatch(dir,async url=>({title:'Sample',price,currency:'USD',url,sku:'X-5',availability:'InStock',priceSource:'Test'})):
     (await import('../warehouse.mjs')).makeWarehouse(dir,async route=>route==='/models'?{data:[{id:'oyudent-translator'}]}:{choices:[{message:{content:JSON.stringify({en:'Porcelain mixing tray',mn:'Шаазан зуурах хавтан',mnName:'Хавтан'})}}]});
   const port=mode==='watch'?39876:39877;
   const origin='http://127.0.0.1:'+port;
   const server=start(app,mode,port);
   t.after(()=>{server.close();rmSync(dir,{recursive:true,force:true})});
   await once(server,'listening');
   const load=async()=>await(await fetch(origin+'/api/state')).json();
   const snapshot=await load();assert.ok(snapshot.token);
   for(const file of ['/','/style.css','/common.js','/app.js','/brand.js','/brand.css','/review.css','/gallery.js','/quality.js','/library.js','/gallery.css','/library.css']){
     const res=await fetch(origin+file);assert.equal(res.status,200);
     const body=await res.text();assert.ok(!body.includes('@MODE@'));assert.ok(body.length>300);
   }
   assert.equal((await fetch(origin+'/Products.json')).status,404);
   const post=(body,site=origin,key=snapshot.token)=>fetch(origin+'/api',{method:'POST',headers:{'Content-Type':'application/json',origin:site,'X-Local-Token':key},body:JSON.stringify(body)});
   assert.equal((await post({action:'export'},'https://other.example')).status,403);
   assert.equal((await post({action:'export'},origin,'')).status,403);
   assert.equal((await post({action:'inspect',url:'https://127.0.0.1/'})).status,400);
   if(mode==='watch'){
     let res=await post({action:'add',title:snapshot.sample.title,url:snapshot.sample.url,target:490,interval:1,currency:'USD'});
     assert.equal(res.status,200);const {id}=await res.json();
     assert.equal((await load()).alerts.length,0);
     price=480;
     assert.equal((await post({action:'check',id})).status,200);
     assert.equal((await load()).alerts[0].price,480);
   }else{
     assert.match(snapshot.sample.mn,/хавтан/);
     const draft=await(await post({...snapshot.sample,action:'translate'})).json();
     assert.equal(draft.mn,'Шаазан зуурах хавтан');
     const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
     const upload=(token,content)=>fetch(origin+'/api/photo',{method:'POST',headers:{origin,'X-Local-Token':token,'Content-Type':'image/png'},body:content});
     assert.equal((await upload('',image)).status,403);
     assert.equal((await upload(snapshot.token,Buffer.from('<svg>bad</svg>'))).status,400);
     const p=await(await upload(snapshot.token,image)).json();
     assert.match(p.file,/^[0-9a-f]{64}\.png$/);
     const saved=await fetch(origin+'/photos/'+p.file);
     assert.equal(saved.headers.get('content-type'),'image/png');
     assert.deepEqual(Buffer.from(await saved.arrayBuffer()),image);
     assert.equal((await post({...snapshot.sample,...draft,photoFiles:[p.file],action:'approve',confirmed:true})).status,200);
     assert.equal((await load()).records[0].photos[0].file,p.file);
     assert.match((await load()).records[0].request,/Лавлах дугаар \(REF\) · 10430000/);
   }
 });
}
