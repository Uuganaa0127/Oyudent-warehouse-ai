import test from 'node:test';
import assert from 'node:assert/strict';
import {photoURLs,photoCandidates} from '../photos.mjs';

const host='https://manufacturer.example';
const base=host+'/products/ceramic-tray';
const picks=html=>photoURLs(html,base);
const options=html=>photoCandidates(html,base);

test('Responsive image keeps its largest supported candidate and reserves fallback assets for retries',()=>{
  const html='<section class="product__gallery"><picture>'+
    '<source type="image/avif" srcset="/bad.avif 2000w">'+
    '<source type="image/webp" data-srcset="/small.webp 240w,/best.webp 1400w">'+
    '<img data-lazy-src="/real.jpg" src="/placeholder.png"></picture>'+
    '<img data-src="/second.jpg" data-srcset="/thumb.png 1x, /large.png 2x"></section>';
  assert.deepEqual(picks(html),[host+'/best.webp',host+'/large.png']);
  const links=options(html);
  assert.deepEqual(links.slice(0,2),picks(html));
  assert.ok(links.includes(host+'/real.jpg')&&links.includes(host+'/second.jpg'));
  assert.ok(!links.some(u=>/bad|placeholder/.test(u)));
});

test('Lightbox, lazy attributes, inline background and noscript fallback work without scripts',()=>{
  const html='<figure class="detail__pic">'+
    '<a data-fancybox="product" href="/one.png"><img src="/thumb.png" width="40"></a>'+
    '<div style="background: white url(&quot;/two.jpeg&quot;) no-repeat center"></div>'+
    '<div data-background-image="/three.jpg"></div>'+
    '<img data-lazy="true" data-image-src="//cdn.example/four.jpg?size=5&amp;view=front">'+
    '<noscript><img src="/five.jpg"></noscript></figure>';
  assert.deepEqual(picks(html),[host+'/one.png',host+'/two.jpeg',host+'/three.jpg','https://cdn.example/four.jpg?size=5&view=front',host+'/five.jpg']);
  assert.ok(!options(html).includes(host+'/thumb.png'));
});

test('One credible unmarked main image, slug and meaningful product alt are recognized',()=>{
  assert.deepEqual(picks('<header><img src="/shop.jpg"></header><main><img src="/a3.jpg"></main>'),[host+'/a3.jpg']);
  assert.deepEqual(picks('<h1>Renfert Lay:Art</h1><img src="/a.jpg" alt="Renfert Lay Art in box"><img src="/b.jpg" alt="Help center">'),[host+'/a.jpg']);
  assert.deepEqual(picks('<img src="/media/ceramic_tray_side.jpg"><img src="/media/guide.jpg">'),[host+'/media/ceramic_tray_side.jpg']);
  assert.deepEqual(picks('<img src="/a.jpg" width="800"><img src="/b.jpg" width="110">'),[host+'/a.jpg']);
  assert.deepEqual(picks('<main><img src="/aaa.png"><img src="/bbb.png"></main>'),[]);
});

test('Next.js, Shopify, Magento and HTML-encoded product data yield product photos only',()=>{
  const next={props:{pageProps:{product:{title:'Brush',images:[{url:'/brush.jpg'},{image_url:'/handle.jpg'}]},recommendations:{product:{image:'/bad.png'}}}}};
  assert.deepEqual(picks('<script id="__NEXT_DATA__" type="application/json">'+JSON.stringify(next)+'</script>'),[host+'/brush.jpg',host+'/handle.jpg']);
  assert.deepEqual(picks('<script>window.product = {"media":[{"media_type":"video","src":"/v.jpg"},{"media_type":"image","src":"/s.jpg"}]};</script>'),[host+'/s.jpg']);
  const mage={'[data-gallery-role=gallery-placeholder]':{'mage/gallery/gallery':{data:[{thumb:'/thumb.jpg',full:'/original.jpg'}]}}};
  assert.deepEqual(picks('<script type="text/x-magento-init">'+JSON.stringify(mage)+'</script>'),[host+'/original.jpg']);
  assert.deepEqual(picks('<div data-product="{&quot;featured_image&quot;:&quot;/full.png&quot;}"></div>'),[host+'/full.png']);
});

test('Nested recommendations, logos, tiny pixels, private links, arbitrary JS and disguised art are rejected',()=>{
  const html='<div class="product-gallery"><section class="relatedProducts"><section>Other</section><img src="/wrong.jpg"></section>'+
    '<img src="/logo-main.png"><img src="/logo42.png"><img src="https://127.0.0.1/secret.jpg">'+
    '<img width="1" src="/tracking-fake.png"><img data-original="javascript:bad()" src="data:image/png,bad">'+
    '<div style="background-image:url(http://example.com/bad.jpg)"></div>'+
    '<script>window.product = {"images":["/bad.jpg"]};doSomething()</script></div>';
  assert.deepEqual(options(html),[]);
});

test('Primary picks are always first, followed by deduplicated HTTPS alternatives up to 12',()=>{
  const html='<div class="product-gallery">'+Array.from({length:16},(_,i)=>'<img data-full="/'+i+'.jpg" src="/fallback.jpg">').join('')+'</div>';
  const links=options(html);
  assert.deepEqual(links.slice(0,5),picks(html));
  assert.equal(links.length,12);
  assert.equal(new Set(links).size,links.length);
  assert.ok(links.every(v=>v.startsWith('https://')));
});
