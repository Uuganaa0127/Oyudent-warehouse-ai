import {test} from 'node:test';
import assert from 'node:assert/strict';

test('Only completed exports can open, using the new folder token, with auto open and manual retry',async t=>{
  const controls=new Map();
  const get=key=>{
    if(!controls.has(key))controls.set(key,{
      querySelector:get,isConnected:true,childNodes:[],replaceChildren(){},focus(){},classList:{toggle(){}}
    });
    return controls.get(key);
  };
  const field=name=>get('[data-ex-'+name+']');
  const dialog=get('#modal');
  dialog.showModal=()=>{dialog.open=true};
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;delete globalThis.document;delete globalThis.window});
  globalThis.document={querySelector:get};
  globalThis.window={addEventListener(){}};
  let cancelled=true,refuse=false,openError=false;
  const calls=[];
  globalThis.fetch=async(url,options)=>{
    const req=JSON.parse(options.body);
    calls.push(req);
    const {action}=req;
    if(action==='pickFolder')return {ok:true,json:()=>({cancelled,token:'parent',path:'parent'})};
    if(action==='exportFolder')return {ok:!refuse,json:()=>refuse?{error:'Destination changed'}:
      {token:'finished',path:'parent/export & files',products:1,brands:1,photos:3}};
    if(action==='openExport')return {ok:!openError,json:()=>({error:'Explorer unavailable'})};
    throw Error('Unexpected request');
  };
  const {showExport}=await import('../public/exporter.js');
  const show=()=>{
    field('brand').value='all';field('drafts').checked=false;
    showExport({records:[{brand:'Tools',approved:true},{brand:'Tools',approved:false}]});
  };
  const openings=()=>calls.filter(x=>x.action==='openExport');
  show();
  assert.equal(field('auto').checked,true);
  await field('pick').onclick();
  assert.equal(field('run').disabled,true);
  assert.equal(openings().length,0);
  cancelled=false;
  await field('pick').onclick();
  openError=true;
  await Promise.all([field('run').onclick(),field('run').onclick()]);
  assert.equal(calls.find(x=>x.action==='exportFolder').includeDrafts,false);
  assert.deepEqual(openings(),[{action:'openExport',token:'finished'}]);
  assert.match(field('output').innerHTML,/Export saved.*could not open/);
  assert.match(field('output').innerHTML,/parent\/export &amp; files/);
  assert.match(field('output').innerHTML,/class="primary" data-ex-open.*Open folder/);
  openError=false;
  await get('button').onclick();
  assert.equal(openings().length,2);
  assert.doesNotMatch(field('output').innerHTML,/could not open/);
  field('auto').checked=false;field('auto').onchange();
  await field('run').onclick();
  assert.equal(openings().length,2);
  show();
  assert.equal(field('auto').checked,false);
  assert.match(field('output').innerHTML,/Last export/);
  await field('pick').onclick();
  refuse=true;field('auto').checked=true;field('auto').onchange();
  await field('run').onclick();
  assert.equal(openings().length,2);
  assert.equal(get('#modalError').textContent,'Destination changed');
  assert.match(field('output').innerHTML,/Last export/);
});
