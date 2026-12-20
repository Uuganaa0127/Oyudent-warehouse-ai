import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverBrand} from '../discover.mjs';

const catalogURL='https://shop.example/catalog';
const fixture=(text)=>({read:async url=>({url,text})});

test('Brand discovery validates names and blocks unsafe catalogue URLs before requesting them',async()=>{
  let calls=0;
  const f=async()=>{calls++};
  for(const brand of ['',null,'#','https://redirect.example','x'.repeat(101)])
    await assert.rejects(discoverBrand({brand},{read:f,search:f}));
  for(const bad of ['http://store.example','https://localhost','https://10.0.0.5','https://user:pw@example.com']){
    await assert.rejects(discoverBrand({brand:'Test',catalogURL:bad},{read:f,search:f}));
  }
  assert.equal(calls,0);
});

test('Renfert discovers official category items, skips navigation and tracks batched sections',async()=>{
  const origin='https://www.renfert.com';
  const sections=['mixing-trays','brushes','polishers','magnifiers'];
  const links=sections.map(s=>'<a href="/en/products/instruments/'+s+'">'+s+'</a>').join('');
  const calls=[];
  const read=async url=>{
    calls.push(url);
    assert.ok(!url.includes('#'));
    if(url===origin+'/en/products')return {url,text:links};
    return {url,text:links+'<a href="'+url+'/item"><h3>Product</h3></a><a href="/en/products/equipment/dental-suction-units/silent-xs">From nav</a>'};
  };
  const res=await discoverBrand({brand:' RENFERT '},{read});
  assert.equal(res.items.length,3);
  assert.equal(calls.length,4);
  assert.ok(res.nextURL);
  const second=await discoverBrand({brand:'Renfert',catalogURL:res.nextURL},{read});
  assert.deepEqual(second.items,[{title:'Product',url:origin+'/en/products/instruments/magnifiers/item'}]);
  assert.equal(second.nextURL,'');
  assert.equal(calls.length,6);
});

test('Medesy category redirect to a product retains the official product page',async()=>{
  const res=await discoverBrand({brand:'Medesy'},{read:async url=>url.endsWith('/category/products/')?
    {url,text:'<a href="/en/categories/bone-curette-kit/">Bone curette kit</a><a href="/en/categories/blocked/">Other</a>'}:
    url.includes('blocked')?Promise.reject(new Error('Unavailable')):{url:'https://www.medesy.it/en/products/bone-curette-kit/',text:''}});
  assert.deepEqual(res.items,[{title:'Bone curette kit',url:'https://www.medesy.it/en/products/bone-curette-kit/'}]);
  assert.match(res.warning,/could not be read/);
});

test('VITA accepts catalogue entries and removes tracked duplicates, non-product pages and language switches',async()=>{
  const res=await discoverBrand({brand:'VITA Zahnfabrik'},fixture(
    '<a href="/en/Press-technique/Pressing-material/VITA-AMBRIA-87934,27568.html">VITA AMBRIA</a>'+
    '<a href="/en/Press-technique/Pressing-material/VITA-AMBRIA-87934%2C27568.html?markierung=x">VITA AMBRIA</a>'+
    '<a href="/de/VITA-ENAMIC-24970,27568.html">Deutsch</a>'+
    '<a href="/en/VITA-Zahnfabrik-This-is-how-prosthetics-are-made-88384.html">Home</a>'));
  assert.equal(res.source,'https://www.vita-zahnfabrik.com/index_en.html');
  assert.deepEqual(res.items.map(v=>v.title),['VITA AMBRIA']);
});

test('Explicit listing accepts JSON-LD and product links, rejects off-site links and mismatched brands, preserves next page',async()=>{
  const list={'@graph':[{'@type':'CollectionPage',mainEntity:{'@type':'ItemList',itemListElement:[
    {item:{'@type':'Product',brand:{name:'My Brand'},name:'Set A',url:'/set-A'}},
    {item:{'@type':'Product',brand:'Other',name:'Other',url:'/products/other'}},
    {item:{'@type':'CollectionPage',name:'Category',url:'/catalog/other'}},
    {item:{'@type':'Product',name:'Elsewhere',url:'https://elsewhere.example/products/a'}},
    {'@type':'ListItem',name:'Set B',url:'/set-B'}
  ]}}]};
  const text='<link rel=next href="?page=2&amp;sort=title">'+
    '<script type="application/ld+json">'+JSON.stringify(list)+'</script>'+
    '<a href="/products/other">Other brand</a>'+
    '<a href="/products/kit/?utm_source=x"><img alt="Cup &amp; Kit"></a><a href="/products/kit">Kit</a>'+
    '<a href="/products/kit.pdf">PDF</a><a href="javascript:alert(1)">JS</a>'+
    '<a href="/products/nosale?add-to-cart=2">Buy</a><a href="/collections/all">All</a>';
  const res=await discoverBrand({brand:'My Brand',catalogURL},fixture(text));
  assert.deepEqual(res.items.map(x=>x.title),['Set A','Set B','Cup & Kit']);
  assert.equal(res.items[2].url,'https://shop.example/products/kit/');
  assert.equal(res.nextURL,catalogURL+'?page=2&sort=title');
  assert.match(res.warning,/other brands/);
});

test('Large directories paginate without dropping items or making more than one request per batch',async()=>{
  const text=Array.from({length:103},(_,i)=>'<a href="/products/ref'+i+'">Kit '+i+'</a>').join('');
  const first=await discoverBrand({brand:'Test',catalogURL},fixture(text));
  const next=await discoverBrand({brand:'Test',catalogURL:first.nextURL},fixture(text));
  assert.equal(first.items.length,100);
  assert.equal(next.items.length,3);
  assert.equal(next.items[0].title,'Kit 100');
  assert.equal(next.nextURL,'');
});

test('Unlisted makers use a limited brand-specific search and avoid category results',async()=>{
  const search=async(term,mode)=>{
    assert.match(term,/Acme/);assert.equal(mode,'warehouse');
    return [{title:'Product 123 Acme',url:'https://example.com/products/123'},
      {title:'Acme store',url:'https://example.com/collections/acme'},
      {title:'News 2026 Acme',url:'https://example.com/news/2026'},
      {title:'Other',url:'https://example.com/products/324'}];
  };
  const res=await discoverBrand({brand:'Acme'},{search});
  assert.equal(res.source,'Web search');assert.equal(res.items.length,1);assert.match(res.warning,/Web matches/);
});

test('Saved manufacturer links are labelled on network failure, custom URLs never trigger unrelated fallback',async()=>{
  const read=async()=>{throw new Error('Offline')};
  for(const brand of ['renfert','medesy','VITA dental']){
    const res=await discoverBrand({brand},{read});
    assert.ok(res.items.length>=4);assert.match(res.warning,/saved manufacturer links/);
    assert.ok(res.items.every(i=>new URL(i.url).host===new URL(res.source).host));
    await assert.rejects(discoverBrand({brand,catalogURL},{read}),/Offline/);
  }
});
