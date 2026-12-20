import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { makeWarehouse } from '../warehouse.mjs';
import { defaultID } from '../studio.mjs';

const brand = 'Northwind', origin = 'https://catalogue.example', catalogURL = origin + '/catalogue';
const tray = {title:'Glass tray', url:origin + '/products/tray'};
const tool = {title:'Mixing tool', url:origin + '/products/tool'};
const front = origin + '/media/tray.jpg', side = origin + '/media/side.jpg';
const translation = {en:'A glass tray, 4 mm thick.', mn:'4 мм зузаантай шилэн хавтан.', mnName:'Шилэн хавтан'};
const file = 'a'.repeat(64) + '.jpg';
function page(item, extra = {}) {
  const product = {'@type':'Product', url:item.url, name:item.title, brand:{name:brand},
    description:'Glass, 4 mm thick.', sku:'STORE-12', image: [front], ...extra};
  return {url:item.url, text:'<script type="application/ld+json">' + JSON.stringify(product) + '</script>'};
}
function fixture(t, overrides = {}) {
  const root = resolve(tmpdir()), dir = mkdtempSync(join(root,'catalogue-job-test-'));
  t.after(() => {
    assert.equal(dirname(dir), root);
    rmSync(dir, {recursive:true});
  });
  const calls = {reads:[], pictures:[], model:[], searches:[]};
  const deps = {
    pause:0,
    async read(url) {
      calls.reads.push(url);
      if (overrides.read) return overrides.read(url);
      if (url === catalogURL) return {url, text:
        '<a href="/products/tray?utm_campaign=old">Glass tray</a>' +
        '<a href="/products/tray">Duplicate</a>' +
        '<a href="/products/tool">Mixing tool</a><a href="/cart">Cart</a>'};
      if (url === tray.url) return page(tray);
      if (url === tool.url) return page(tool, {description:'Mixing tool in stainless steel.', image:[]});
      throw new Error('Unknown mock page');
    },
    async saveImage(folder,url) {
      calls.pictures.push({folder,url});
      if (overrides.saveImage) return overrides.saveImage(folder,url);
      return {file,url};
    },
    async search(query,mode) {
      calls.searches.push({query,mode});
      return [{title:brand + ' Glass tray',url:tray.url},{title:'Other brand',url:tool.url}];
    }
  };
  async function call(route,body) {
    calls.model.push({route,body});
    if (overrides.call) return overrides.call(route,body);
    if (route === '/models') return {data:[{id:defaultID,loaded:true}]};
    if (route === '/chat/completions') return {choices:[{message:{content:JSON.stringify(translation)}}]};
    throw new Error('Unknown mock endpoint');
  }
  const open = () => makeWarehouse(dir,call,deps);
  return {app:open(), calls, dir, open, readFile:name => readFileSync(join(dir,name),'utf8')};
}
async function finished(app) {
  for(let i=0;i<100;i++) {
    const status = await app.act('batchStatus',{});
    if(!status.running) return status;
    await wait(5);
  }
  assert.fail('Import did not finish');
}
async function run(app, items, options = {}) {
  const status = await app.act('beginImport',{brand,items,...options});
  assert.equal(status.total,items.length);
  return finished(app);
}

test('Discovered products become reviewable drafts with local photos and bilingual text, never automatic approvals', async t => {
  const {app,calls,dir,readFile,open} = fixture(t);
  const discovery = await app.act('discover',{brand,catalogURL});
  assert.deepEqual(discovery.items,[tray,tool]);
  assert.equal(app.state().records.length,0);
  const job = await run(app,discovery.items);
  assert.equal(job.done,2);
  assert.deepEqual(job.rows.map(r=>r.status),['imported','imported']);
  assert.deepEqual(calls.reads,[catalogURL,tray.url,tool.url]);
  assert.deepEqual(calls.pictures,[{folder:dir,url:front}]);
  const drafts = app.state().records;
  assert.ok(drafts.every(r=>!r.approved && r.revision===1));
  const imported = drafts.find(r=>r.id===job.rows[0].id);
  assert.equal(imported.title,tray.title);
  assert.equal(imported.source,'Glass, 4 mm thick.');
  assert.equal(imported.ref,''); // A merchant's SKU need not be a manufacturer's reference.
  assert.match(imported.importNote,/STORE-12/);
  assert.deepEqual(imported.photos,[{file,url:front}]);
  assert.equal(job.rows[0].photo,file);
  assert.equal(imported.mn,translation.mn);
  const completions = calls.model.filter(c=>c.route==='/chat/completions');
  assert.equal(completions.length,2);
  assert.equal(JSON.parse(completions[0].body.messages.at(-1).content).source,imported.source);
  assert.deepEqual(JSON.parse(readFile('Approved.json')),[]);
  assert.equal(readFile('Approved-training.jsonl'),'');
  await app.act('approve',{...imported,ref:'REF-12',confirmed:true});
  const approved = JSON.parse(readFile('Approved.json'));
  assert.equal(approved.length,1);
  assert.deepEqual(approved[0].photos,imported.photos);
  assert.ok(readFile('Approved.csv').includes('Photos/'+file));
  assert.deepEqual(JSON.parse(readFile('Approved-training.jsonl')).messages.map(m=>m.role),['system','user','assistant']);
  const reopened = open();
  const retry = await run(reopened,[{...tray,url:tray.url+'/'},tool]);
  assert.deepEqual(retry.rows.map(r=>r.status),['skipped','skipped']);
  assert.deepEqual(retry.rows.map(r=>r.id),job.rows.map(r=>r.id));
  assert.deepEqual(calls.reads,[catalogURL,tray.url,tool.url]);
  assert.equal(calls.pictures.length,1);
  assert.equal(reopened.state().records.length,2);
  assert.ok(reopened.state().records.find(r=>r.id===imported.id).approved);
});

test('Web discovery can import only the selected source, without invoking model or downloading photos', async t => {
  const {app,calls} = fixture(t);
  const found = await app.act('discover',{brand});
  assert.equal(calls.searches.length,1);
  assert.deepEqual(found.items.map(i=>i.url),[tray.url]);
  const job = await run(app,found.items,{photos:false,translate:false});
  assert.equal(job.rows[0].status,'imported');
  assert.equal(calls.pictures.length,0);
  assert.equal(calls.model.length,0);
  const [row] = app.state().records;
  assert.equal(row.en,'');
  assert.equal(row.mn,'');
  assert.deepEqual(row.photos,[]);
  assert.deepEqual(row.pendingPhotos,[front]);
});

test('Per-page errors do not stop a batch, partial photo failures can be retried and model errors preserve the source', async t => {
  const bad = ['down','mismatch','missing'].map(title=>({title,url:origin+'/products/'+title}));
  let failed=true;
  const {app,calls} = fixture(t,{
    read(url) {
      if(url===bad[0].url)throw new Error('Server unavailable');
      if(url===bad[1].url)return page(bad[1],{brand:{name:'Other maker'}});
      if(url===bad[2].url)return {url,text:'<h1>Missing facts</h1>'};
      return page(tray,{image:[front,side]});
    },
    saveImage(dir,url) {
      if(url===side && failed) throw new Error('Offline');
      return {url,file:url===side?'b'.repeat(64)+'.jpg':file};
    },
    call(route) {
      if(route==='/models')return {data:[{id:defaultID}]};
      throw new Error('Local model busy');
    }
  });
  const job = await run(app,[...bad,tray]);
  assert.deepEqual(job.rows.map(r=>r.status),['error','error','error','imported']);
  assert.match(job.rows[0].note,/unavailable/);
  assert.match(job.rows[1].note,/brand/i);
  assert.match(job.rows[2].note,/description/i);
  assert.match(job.rows[3].note,/translation/i);
  assert.equal(app.state().records.length,1);
  const [row]=app.state().records;
  assert.equal(row.source,'Glass, 4 mm thick.');
  assert.equal(row.mn,'');
  assert.deepEqual(row.pendingPhotos,[side]);
  assert.deepEqual(row.photos,[{file,url:front}]);
  failed=false;
  const retry=await app.act('getPhotos',{id:row.id,url:row.url,retry:true});
  assert.equal(retry.failed,0);
  assert.deepEqual(calls.pictures.map(p=>p.url),[front,side,side]);
  await app.act('approve',{...row,...translation,photoFiles:[file,retry.photos[0].file],confirmed:true});
  const [approved]=app.state().records;
  assert.deepEqual(approved.pendingPhotos,[]);
  assert.deepEqual(approved.photos.map(p=>p.url),[front,side]);
});

test('A duplicate final URL skips a redirected product and an unavailable model leaves manual review possible', async t => {
  const {app,calls}=fixture(t,{read:()=>page(tray),call:()=>({data:[]})});
  const job=await run(app,[tray,tool]);
  assert.deepEqual(job.rows.map(row=>row.status),['imported','skipped']);
  assert.equal(job.rows[0].id,job.rows[1].id);
  assert.match(job.rows[0].note,/offline/i);
  assert.deepEqual(calls.model.map(c=>c.route),['/models']);
  assert.equal(app.state().records.length,1);
  assert.equal(app.state().records[0].approved,null);
});

test('A running job rejects overlap and cancellation prevents writes and subsequent reads', async t => {
  let finish;
  const gate = new Promise(resolve=>{finish=resolve});
  const {app,calls}=fixture(t,{read:()=>gate});
  const input={brand,items:[tray,tool]};
  const first=await app.act('beginImport',input);
  assert.equal(first.running,true);
  assert.equal((await app.act('batchStatus',{})).done,0);
  await assert.rejects(app.act('beginImport',input),/already running/);
  assert.equal((await app.act('cancelImport',{})).cancelled,true);
  finish(page(tray));
  const job=await finished(app);
  assert.equal(job.cancelled,true);
  assert.ok(job.done<job.total);
  assert.deepEqual(calls.reads,[tray.url]);
  assert.equal(calls.pictures.length,0);
  assert.equal(calls.model.length,0);
  assert.equal(app.state().records.length,0);
  const next=await run(app,[tray]);
  assert.equal(next.cancelled,false);
  assert.equal(next.rows[0].status,'imported');
});

test('Offline Renfert discovery and imports label prepared examples and leave unavailable photos pending', async t => {
  const offline=()=>{throw new Error('Network unavailable')};
  const {app,calls,readFile}=fixture(t,{read:offline,saveImage:offline,call:offline});
  const found=await app.act('discover',{brand:'Renfert'});
  assert.match(found.warning,/saved|offline/i);
  const selected=['crystal','oasis','tropic'].map(slug=>found.items.find(i=>i.url.endsWith('lay-art-'+slug)));
  assert.ok(selected.every(Boolean));
  const job=await run(app,selected,{brand:'Renfert'});
  assert.deepEqual(job.rows.map(r=>r.status),['imported','imported','imported']);
  assert.equal(calls.model.length,0);
  assert.equal(calls.pictures.length,3);
  assert.equal(calls.searches.length,0);
  const rows=app.state().records;
  assert.deepEqual(rows.map(r=>r.ref).sort(),['10430000','10441000','10455000']);
  for(const row of rows) {
    assert.ok(row.example && row.en && row.mn && row.mnName && !row.approved);
    assert.match(row.importNote,/example/i);
    assert.deepEqual(row.photos,[]);
    assert.equal(row.pendingPhotos.length,1);
    assert.equal(new URL(row.pendingPhotos[0]).hostname,'www.renfert.com');
  }
  assert.equal(readFile('Unsloth-train.jsonl'),'');
  assert.equal(readFile('Unsloth-eval.jsonl'),'');
});

test('Malformed batches are rejected before any page request or record write', async t => {
  const {app,calls}=fixture(t);
  for(const input of [
    {brand:'',items:[tray]}, {brand,items:[]}, {brand,items:Array(101).fill(tray)},
    {brand,items:[tray,{url:'https://127.0.0.1/secret'}]}
  ])await assert.rejects(app.act('beginImport',input));
  assert.equal(calls.reads.length,0);
  assert.equal(app.state().records.length,0);
});
