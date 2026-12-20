import test from 'node:test';
import assert from 'node:assert/strict';
import {fitsQuery,sourceChoices} from '../link-choice.mjs';

const origin='https://supplier.example';
const tray={title:'Porcelain mixing tray',url:origin+'/products/tray'};
test('A full HTTPS product link skips search and invalid or mixed URLs never reach the provider',async()=>{
  let calls=0;
  const opts={search:async()=>{calls++;return []},read:async()=>{calls++}};
  assert.deepEqual(await sourceChoices(tray.url+'#photos',opts),[{url:tray.url,title:''}]);
  assert.equal(fitsQuery(tray.url,{title:'Supplier model'}),true);
  for(const q of ['','Medesy','https://127.0.0.1:8000/','http://supplier.example/a','x https://host.example/','www.supplier.example/secret','user@acme.example','https://u:s@shop.example/p','https://www.google.com/search?q=tray','//site.example','https://shop.example/cart','abc\nxyz']){
    await assert.rejects(sourceChoices(q,opts));
    assert.equal(fitsQuery(q,tray),false);
  }
  assert.equal(calls,0);
});
test('Rank supplier pages with the most evidence first, discard irrelevant links and deduplicate tracked URLs',async()=>{
  let calls=0;
  const cards=await sourceChoices('tray 90 x 260 mm',{search:async(term,mode)=>{
    assert.equal(term,'tray 90 x 260 mm dental');assert.equal(mode,'product');calls++;
    return [{title:'Tray 190 x 260 mm',url:origin+'/wrong'},{title:'Apples',url:origin+'/apple'},
      {...tray,url:tray.url+'?utm_source=fb'},tray,
      {title:'Tray 90 x 260 mm',url:origin+'/p/tray-90'},
      {title:'Tray',url:origin+'/products/catalogue.pdf'},
      {title:'Tray',url:'https://www.bing.com/search?q=tray'},
      {title:'Tray',url:origin+'/checkout'}];
  }});
  assert.equal(calls,1);
  assert.deepEqual(cards,[{title:'Tray 90 x 260 mm',url:origin+'/p/tray-90'},tray]);
  const more=await sourceChoices('tray',{search:async()=>Array.from({length:8},(_,i)=>({title:'Tray',url:origin+'/item/'+i}))});
  assert.equal(more.length,4);
});
test('When web search refuses the request use official catalogue links, not a guessed result',async()=>{
  const calls=[];
  const opts={search:async()=>{throw Error('HTTP 202')},read:async u=>{calls.push(u);throw Error('Offline')}};
  const [card,...others]=await sourceChoices('Renfert lay:art crystal',opts);
  assert.match(card.url,/^https:\/\/www\.renfert\.com\/.*lay-art-crystal$/);
  assert.equal(fitsQuery('Renfert lay:art crystal',card),true);
  assert.deepEqual(others,[]);
  assert.equal(calls.length,1);
  for(const [q,host] of [['Medesy photography mirror','www.medesy.it'],['VITA ENAMIC','www.vita-zahnfabrik.com']]){
    const [selected]=await sourceChoices(q,opts);
    assert.equal(new URL(selected.url).hostname,host);
    assert.equal(fitsQuery(q,selected),true);
  }
  await assert.rejects(sourceChoices('Renfert unknown-product',opts),/supplier|search|URL/);
  await assert.rejects(sourceChoices('Unknown thermoplastic',opts),/search|Google|provider/);
});
test('Stop avoids discovery; a clear official product needs no second lookup',async()=>{
  let visits=0;
  const card={title:'Renfert SILENT XS',url:'https://www.renfert.com/en/products/equipment/dental-suction-units/silent-xs'};
  const opts={search:async()=>[card],read:async()=>{visits++;throw Error()}};
  assert.deepEqual(await sourceChoices('Renfert SILENT XS',opts),[card]);
  assert.deepEqual(await sourceChoices('Renfert SILENT XS',{...opts,stop:()=>true}),[]);
  assert.equal(visits,0);
});
test('A size, pack, article code or brand must match the actual product page, including variants',()=>{
  const item={title:'Self-seal sterilization pouch',brand:'Acme',sku:'P-101',source:'Size 90 × 260 mm. Pack of 200 pieces per box.'};
  assert.equal(fitsQuery('Acme sterilization pouches 90x260 mm 200 pcs',item),true);
  assert.equal(fitsQuery('Sterilization pouch 190x260 mm',item),false);
  assert.equal(fitsQuery('Sterilization pouch 90x260 cm',item),false);
  assert.equal(fitsQuery('Sterilization pouch 20 pcs',item),false);
  assert.equal(fitsQuery('Sterilization pouch 200 pcs',{...item,title:item.title+' 100 pcs'}),false);
  assert.equal(fitsQuery('P-10',item),false);
  assert.equal(fitsQuery('P101',item),true);
  assert.equal(fitsQuery('REF P-101',item),true);
  assert.equal(fitsQuery('VITA LUMEX AC',{title:'Lumex AC',brand:'Renfert'}),false);
  assert.equal(fitsQuery('VITA LUMEX AC',{title:'Lumex AC',brand:'VITA Zahnfabrik'}),true);
  assert.equal(fitsQuery('Glass tray',{title:'Unrelated kit',source:'Glass tray sold separately'}),false);
  assert.equal(fitsQuery('90×260mm',{title:'Pouch 90 x 260 mm'}),true);
  assert.equal(fitsQuery('微毛刷 100支',{title:'一次性微毛刷 100支'}),true);
});
