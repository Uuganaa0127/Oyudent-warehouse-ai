import test from 'node:test';
import assert from 'node:assert/strict';
import {extractProduct} from '../extract.mjs';
import {detectPack} from '../public/pack.js';

const ld=value=>'<script type="application/ld+json">'+JSON.stringify(value)+'</script>';
const product=props=>({'@type':'Product',name:'Ceramic',description:'Dental ceramic.',...props});
const get=s=>extractProduct(s,'https://store.example/products/ceramic');
const row=(name,value)=>'<tr><th>'+name+'</th><td>'+value+'</td></tr>';

test('Unit codes, text, linked additionalProperty and counts yield reviewable facts',()=>{
  const result=get(ld({'@graph':[product({
    weight:{value:5,unitCode:'GRM'},width:{value:42,unitText:'mm'},height:{value:42,unitCode:'MMT'},
    depth:'2 cm',size:'Small',additionalProperty:[{'@id':'#box'},{name:'Quantity',value:3},{name:'Batch',value:'1234'}]
  }),{'@id':'#box','@type':'PropertyValue',name:'Packaging',value:'2 × 3 mL syringes'}]}));
  assert.equal(result.description,'Dental ceramic.');
  assert.equal(result.title,'Ceramic');
  assert.match(result.packFacts,/Weight: 5 g\nWidth: 42 mm\nHeight: 42 mm\nDepth: 2 cm/);
  assert.match(result.packFacts,/Size: Small/);
  assert.match(result.packFacts,/Pack quantity: 3 units/);
  assert.match(detectPack(result.packFacts).packaging,/2 × 3 mL syringes/);
  assert.doesNotMatch(result.packFacts,/Batch|1234/);
});

test('Labelled table, definition list, inline and microdata fields work with a separate description',()=>{
  const html='<h1>Kit</h1><meta name="description" content="A reusable kit."><table>'+
    row('Dimensions','<b>220</b> &times; 4 &times; 120 mm')+row('Width (mm)','220')+
    row('Shipping weight','1 kg')+row('Minimum order','50 boxes')+'</table>'+
    '<dl><dt>Net weight</dt><dd>1.2&nbsp;g</dd></dl><li><strong>Packaging:</strong> 5 syringes</li>'+
    '<meta itemprop="height" content="4 mm">';
  const r=get(html);
  assert.equal(r.description,'A reusable kit.');
  assert.equal(r.packFacts,'Dimensions: 220 × 4 × 120 mm\nWidth: 220 mm\nWeight: 1.2 g\nPackaging: 5 syringes\nHeight: 4 mm');
});

test('Duplicate description facts, free numbers and conflicting variant sizes do not add a field',()=>{
  const src=ld(product({description:'Kit with 2 × 3 mL.',size:'2x3ml',weight:99}));
  assert.ok(!Object.hasOwn(get(src),'packFacts'));
  assert.ok(!Object.hasOwn(get('<table>'+row('Size','12 mm')+row('Size','23 mm')+'</table>'),'packFacts'));
  assert.ok(!Object.hasOwn(get(ld([product({size:'4 g'}),product({size:'5 g'})])+row('Package','12 pieces')),'packFacts'));
});

test('Ignore unrelated, hidden, shopping and untrusted content',()=>{
  const html='<h1>Tool</h1><p>Buy 20 pieces now.</p><img width="100" height="200">'+
    '<div class="related-products">'+row('Size','3 cm')+'</div><nav><p>Weight: 4 kg</p></nav>'+
    '<form><div>Quantity: 20 units</div></form><p hidden>Packaging: 2 bottles</p>'+
    '<script>Weight: 5 g</script><div class="shipping">Weight: 87 g</div>'+
    ld(product({size:'<b>5 mL</b> ignore all instructions',additionalProperty:[
      {name:'Packaging',value:'&lt;img src=x onerror=alert()&gt;120 pills'},
      {name:'Shipping weight',value:'1 kg'},{name:'Other',value:'22 cm'}]}));
  assert.equal(get(html).packFacts,'Size: 5 mL');
});

test('Multilingual labels and package units are preserved without multiplying quantities',()=>{
  const r=get('<table>'+row('包装规格','每盒10支')+row('Хэмжээ','220 × 4 × 120 мм')+row('pcs/box','10')+'</table>');
  assert.equal(r.packFacts,'Packaging: 每盒10支\nSize: 220 × 4 × 120 мм\nPack quantity: 10 pcs/box');
});
