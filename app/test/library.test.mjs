import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeWarehouse} from '../warehouse.mjs';
async function library(){
 globalThis.document={querySelector:()=>null};
 globalThis.window={addEventListener:()=>{}};
 try{return await import('../public/library.js')}finally{delete globalThis.document;delete globalThis.window}
}
const tray={id:'1',title:'Glass tray 11',brand:'Renfert',ref:'RF-02',barcode:'007890',category:'Porcelain',mnName:'Шилэн хавтан',en:'Glass tray, 120 mm wide.',mn:'120 мм өргөн шилэн хавтан.',source:'Glass tray, 120 mm wide.'};
const records=[tray,{...tray,id:'2',title:'Glass tray 2',brand:'Example',ref:'ABC',mn:'12 мм шилэн хавтан.',photos:[{file:'image.jpg'}]},{...tray,id:'3',title:'Glass tray 3',approved:'2026-12-20',barcode:'12345'}];
test('The library counts drafts, flagged translations, photos and approved products independently',async()=>{
 const {queue,openDraft}=await library();
 assert.deepEqual(queue(records).counts,{all:3,draft:2,photo:2,flag:1,done:1});
 assert.deepEqual(queue(records,{filter:'flag'}).visible.map(r=>r.id),['2']);
 assert.deepEqual(queue(records,{filter:'photo'}).visible.map(r=>r.id),['1','3']);
 assert.deepEqual(queue(records,{sort:'az'}).visible.map(r=>r.id),['2','3','1']);
 assert.equal(openDraft(records,tray).id,'2');
 assert.equal(openDraft(records,records[1]).id,'1');
 assert.equal(openDraft([tray,records[2]],tray),undefined);
 assert.equal(records[0].id,'1');
});
test('Library search combines Cyrillic, brand, barcode and reference filters',async()=>{
 const {queue}=await library();
 assert.equal(queue(records,{query:'хавтан RF-02',brand:'Renfert',filter:'draft'}).visible[0].id,'1');
 assert.equal(queue(records,{query:'EXAMPLE 007890'}).visible[0].id,'2');
 assert.equal(queue(records,{query:'12345'}).visible[0].id,'3');
 assert.equal(queue(records,{query:'absent'}).visible.length,0);
});
test('Glossary corrections persist and reach new model requests without mutating approvals',async t=>{
 const root=mkdtempSync(join(tmpdir(),'warehouse-terms-flow-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const calls=[];
 function open(){return makeWarehouse(root,async(route,body)=>{
   calls.push(body.messages);
   return {choices:[{message:{content:JSON.stringify({en:tray.en,mn:tray.mn,mnName:tray.mnName})}}]};
 })}
 const app=open(); assert.equal(app.state().desktopVersion,'2.8.1');
 const {id,...input}=tray;
 await app.act('approve',{...input,confirmed:true});
 const before=app.state().records;
 await app.act('saveTerm',{en:'glass tray',mn:'Шилэн суурь'});
 const next=open();assert.ok((await next.act('terms')).some(term=>term.mn==='Шилэн суурь'));
 await next.act('translate',tray);assert.equal(calls.length,0);
 await next.act('translate',{...tray,fresh:true});assert.ok(calls[0][0].content.includes('Шилэн суурь'));
 await next.act('translate',{...tray,title:'Unrelated',source:'This is a brush.'});assert.ok(!calls[1][0].content.includes('Шилэн суурь'));
 assert.deepEqual(next.state().records,before);
});

