import test from 'node:test';
import assert from 'node:assert/strict';
import {productSearch} from '../search.mjs';
import {buildPhrase} from '../public/search.js';

test('No brand required for size and packaging searches, matching titles rank above different variants',async()=>{
  const result=await productSearch({query:'sterilization pouches',size:'90 × 260 mm',packaging:'200 pcs / box'},{
    search:async (query,mode)=>{
      assert.equal(mode,'product');
      assert.equal(query,'sterilization pouches 90 × 260 mm 200 pcs / box dental');
      return [
        {url:'https://store.example/p/1',title:'Sterilization pouches 190x260mm 1200 pcs/box'},
        {url:'https://store.example/p/2',title:'Sterilization pouches 90x260mm 200 pieces/box'},
        {url:'https://store.example/p/2',title:'Duplicate'},
        {url:'http://localhost/p/3',title:'No'},
        {url:'https://store.example/manual.pdf',title:'PDF'}
      ]
    }
  });
  assert.equal(result.items.length,2);
  assert.match(result.items[0].url,/p\/2$/);
  assert.deepEqual(result.items[0].matched,['size','packaging']);
  assert.deepEqual(result.items[1].matched,[]);
});

test('Chinese search translates common dental terms without changing REF, manufacturer or dimensions',async()=>{
  const x={query:'Self-seal sterilization pouches',language:'zh',brand:'Acme',ref:'P-101',size:'90x260 mm',packaging:'200 pcs / box'};
  const q=buildPhrase(x);
  assert.equal(q.chinese,true);
  assert.equal(q.phrase,'Acme 自封 灭菌袋 P-101 90x260 mm 200个 / 盒 牙科');
  const data=await productSearch(x,{search:async query=>{
    assert.equal(query,q.phrase);
    return [{url:'https://store.example/p/3',title:'Acme 自封灭菌袋 P-101 90×260毫米 200片/盒'}];
  }});
  assert.deepEqual(data.items[0].matched,['reference','brand','size','packaging']);
  assert.equal(buildPhrase({query:'disposable microbrushes',language:'zh'}).phrase,'一次性 涂药棒 牙科');
  assert.equal(buildPhrase({query:'牙科吸唾管',language:'auto'}).phrase,'牙科吸唾管');
  assert.equal(buildPhrase({query:'unknown model',language:'zh'}).phrase,'unknown model 牙科');
});

test('REF alone works and partial reference numbers are not exact matches',async()=>{
  const data=await productSearch({ref:'P-10'},{search:async query=>{
    assert.equal(query,'P-10 dental');
    return [{url:'https://shop.example/p/1',title:'P-101'},{url:'https://shop.example/p/2',title:'P-10'}];
  }});
  assert.equal(data.items[0].title,'P-10');assert.deepEqual(data.items[1].matched,[]);
});

test('Only validated HTTPS links open directly and invalid input never reaches search',async()=>{
  let calls=0;
  const opts={search:async()=>{calls++;return []}};
  assert.equal((await productSearch({query:'https://store.example/kit#x'},opts)).direct,'https://store.example/kit');
  for(const query of ['http://store.example','https://127.0.0.1/foo','https://a:b@store.example','javascript:alert(1)','data:text/plain,hello','No\nthanks','', 'x'.repeat(300)]){
    await assert.rejects(productSearch({query},opts));
  }
  await assert.rejects(productSearch({query:'bibs',language:'bad'},opts));
  assert.equal(calls,0);
});

test('Network problems, no results and user fallback are distinguished without inventing products',async()=>{
  const empty=await productSearch({query:'bibs'},{search:async()=>[]});
  assert.match(empty.warning,/No readable/);assert.deepEqual(empty.items,[]);
  const failed=await productSearch({query:'bibs'},{search:async()=>{throw new Error('DNS error')}});
  assert.match(failed.warning,/external search/);assert.deepEqual(failed.items,[]);
});
