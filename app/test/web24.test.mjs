import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {mkdtempSync,rmSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pendingPage,checkPage} from '../web.mjs';
import {googleURL} from '../public/source.js';
import {makeWarehouse} from '../warehouse.mjs';
import {collectPhotos} from '../importer.mjs';

const url='https://tools.example/products/dental-tray';
const image='https://img.example/photos/brush.jpg';
const html='<h1>Dental tray</h1><meta name="description" content="Tray for colour mixing."><div class="product-gallery"><img data-original="'+image+'"></div>';
const never=()=>{throw Error('Unexpected operation')};
function fixture(t,extra={}){
  const root=resolve(tmpdir()),dir=mkdtempSync(join(root,'oy-web24-'));
  const images=[],reads=[];
  const app=makeWarehouse(dir,never,{pause:0,read:u=>{reads.push(u);return {url:u,text:html}},
    saveImage:(folder,url)=>{images.push(url);return {url,file:'b'.repeat(64)+'.jpg'}},...extra});
  t.after(()=>{app.shutdown();assert.equal(dirname(dir),root);rmSync(dir,{recursive:true})});
  return {app,reads,images}
}

test('Google search terms stay a single parameter, including Chinese terms, reference and pack size',()=>{
  const terms='牙科 & white + 100 pcs / 0.5ml #3';
  const web=new URL(googleURL(terms)),pictures=new URL(googleURL(terms,true));
  assert.equal(web.hostname,'www.google.com');
  assert.equal(web.searchParams.get('q'),terms);
  assert.equal(pictures.searchParams.get('udm'),'2');
  assert.equal(pictures.searchParams.get('q'),terms);
  assert.throws(()=>googleURL('  '),/product/);
});
test('One bounded 202 retry can yield a real supplier page',async()=>{
  let calls=0,delay;
  const response=await pendingPage(()=>++calls===1?{pending:true,after:'2'}:{text:html},new URL(url),false,ms=>delay=ms);
  assert.equal(delay,2000);assert.equal(calls,2);assert.equal(response.text,html)
});
test('Blocked provider, long Retry-After and challenge responses never become products',async()=>{
  let calls=0;
  await assert.rejects(()=>pendingPage(()=>{calls++;return {pending:true}},new URL('https://html.duckduckgo.com/'),false,()=>{}),/Search provider.*HTTP 202.*Google/);
  assert.equal(calls,2);
  await assert.rejects(()=>pendingPage(()=>({pending:true,after:'90'}),new URL(url),false,never),/HTTP 202/);
  await assert.rejects(()=>pendingPage(()=>({pending:true,preview:'<form id="challenge-form">'}),new URL(image),true,never),/Photo host.*202/);
  assert.throws(()=>checkPage('<html><title>Just a moment...</title></html>'),/verification/);
  assert.doesNotThrow(()=>checkPage('<script src="https://tools.example/recaptcha.js"></script><h1>Dental tray</h1>'));
});
test('Using a browser selection avoids re-downloading the page, prioritizes highlighted facts and can find the image',async t=>{
  const {app,reads,images}=fixture(t);
  const page={url,html,title:'Tray',selection:'Glass, 40 mm, 5 per box'};
  const info=await app.act('readProduct',{url,page});
  assert.equal(info.description,page.selection);
  const result=await app.act('getPhotos',{url,scan:info.scan});
  assert.equal(result.photos[0].url,image);assert.deepEqual(images,[image]);assert.deepEqual(reads,[]);
  assert.deepEqual(app.state().records,[]);
  await assert.rejects(()=>app.act('readProduct',{url,page:{...page,url:'https://wrong.example'}}),/supplier/);
  const google='https://www.google.com/search?q=test';
  await assert.rejects(()=>app.act('readProduct',{url:google,page:{...page,url:google}}),/supplier/);
});
test('The normal product flow reuses a single page read, only for that URL',async t=>{
  const {app,reads}=fixture(t);
  const info=await app.act('readProduct',{url});
  await app.act('getPhotos',{url,scan:info.scan});
  await app.act('getPhotos',{url:url+'-b',scan:info.scan});
  assert.deepEqual(reads,[url,url+'-b']);
});
test('Photo retries stop at one alternate success and skip a host that asks for a pause',async()=>{
  const seen=[];
  const r=await collectPhotos('',[image,image+'?z=1'],async (dir,u)=>{
    seen.push(u);
    if(u===image)throw Object.assign(Error('Please pause'),{status:429});
    return {file:'a',url:u}
  },undefined,[image,'https://other.example/high.jpg','https://other.example/low.jpg']);
  assert.deepEqual(seen,[image,'https://other.example/high.jpg']);assert.equal(r.photos.length,1)
});
test('Rendered catalogue links can be chosen without re-reading a blocked catalogue',async t=>{
  const {app,reads}=fixture(t);
  const catalogURL='https://tools.example/collection';
  const page={url:catalogURL,html:'<a href="/products/dental-tray">Dental tray</a>'};
  const catalogue=await app.act('readCatalogue',{brand:'Tools',page,catalogURL});
  assert.equal(catalogue.items[0].url,url);assert.deepEqual(reads,[]);
});
test('A product without a description still imports its photo with a draft warning',async t=>{
  const {app}=fixture(t,{read:u=>({url:u,text:'<h1>Tray</h1><meta property="og:image" content="'+image+'">'})});
  await app.act('beginImport',{brand:'Tools',items:[{title:'Dental tray',url}],photos:true,translate:true});
  let job;
  for(let i=0;i<50;i++){job=await app.act('batchStatus',{});if(!job.running)break;await new Promise(done=>setTimeout(done,5))}
  assert.equal(job.rows[0].status,'imported');
  const [draft]=app.state().records;
  assert.equal(draft.photos[0].url,image);assert.equal(draft.source,'');assert.equal(draft.approved,null);
  assert.match(draft.importNote,/description/);
});
