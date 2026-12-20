import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { photoURLs,savePhoto } from '../photos.mjs';
import { readRaster,photoByteLimit } from '../web.mjs';
const base='https://maker.example/p/porcelain-tray';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lVwAAAAASUVORK5CYII=','base64');

test('JSON-LD product and ImageObject references take precedence, deduplicate and resolve paths',()=>{
  const html='<meta property="og:image" content="//cdn.example/hero.jpg?format=jpg&amp;size=600">'+
    '<script type="application/ld+json">{"@graph":[{"@id":"#primary","@type":"ImageObject","contentUrl":"/full.jpg"},'+
    '{"@type":"https://schema.org/Product","image":[{"@id":"#primary"},"./tray.png","/full.jpg#dup"]}]}</script>'+
    '<meta name="twitter:image" content="/full.jpg"><img src="/products/another-product.png">';
  assert.deepEqual(photoURLs(html,base),['https://maker.example/full.jpg','https://maker.example/p/tray.png','https://cdn.example/hero.jpg?format=jpg&size=600']);
});

test('Lazy-loaded product galleries exclude decorative, small, unsupported and private candidates',()=>{
  const html='<script>"<img itemprop=image src=/script.jpg>"</script><!--<img itemprop=image src=/comment.jpg>-->'+
    '<div class="product-gallery"><img data-large_image="/zoom.jpg" src="/tiny.jpg"><img data-srcset="/1.jpg 250w, /2.jpg 1000w">'+
    '<img src="/logo.png"><img src="/sale.jpg" height="32"><img src="/icon.svg"><img src="http://bad.example/a.png">'+
    '<img src="//localhost/private"><img src="//127.0.0.1/img.jpg"><img src="//user@cloud.example/secret">'+
    '<img src="data:image/png;base64,junk"><img src="/x.svg"><div class="related-products"><img src="/other.jpg"></div></div>';
  assert.deepEqual(photoURLs(html,base),['https://maker.example/zoom.jpg','https://maker.example/2.jpg']);
});

test('No arbitrary image from a list of products, fallback includes up to five likely product paths',()=>{
  const html='<script type="application/ld+json">[{"@type":"Product","image":"a.jpg"},{"@type":"Product","image":"b.jpg"}]</script>';
  assert.deepEqual(photoURLs(html,base),[]);
  const items=Array.from({length:7},(_,i)=>'<img src="/products/item-'+i+'.jpg">').join('');
  const urls=photoURLs(items,base);
  assert.equal(urls.length,5);
  assert.equal(urls[4],'https://maker.example/products/item-4.jpg');
});

test('Raster photo save uses content-based names and reuses identical files',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'agent-photos-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const reader=async url=>({url,type:'image/png; charset=binary',bytes:png});
  const a=await savePhoto(dir,base+'/img.png',reader);
  assert.match(a.file,/^[0-9a-f]{64}\.png$/);
  assert.equal(a.url,base+'/img.png');
  const b=await savePhoto(dir,base+'/another.png',reader);
  assert.equal(a.file,b.file);
  assert.deepEqual(await readdir(join(dir,'Photos')),[a.file]);
  assert.deepEqual(await readFile(join(dir,'Photos',a.file)),png);
});

test('Reject SVG, wrong magic, wrong MIME, oversized and private images before saving',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'agent-photos-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const response of [{type:'image/svg+xml',bytes:Buffer.from('<svg></svg>')},
      {type:'image/jpeg',bytes:png},{type:'image/png',bytes:Buffer.from('<!DOCTYPE html>')},
      {type:'image/png',bytes:Buffer.alloc(photoByteLimit+1)},{type:'image/png',bytes:png,url:'https://192.168.1.1/'}]){
    await assert.rejects(savePhoto(dir,base,async()=>response));
  }
  let ran=false;
  await assert.rejects(savePhoto(dir,'http://maker.example',async()=>{ran=true}));
  assert.equal(ran,false);
  await assert.rejects(readRaster('https://localhost/photo.jpg'));
  assert.deepEqual(await readdir(dir),[]);
});
