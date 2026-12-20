import test from 'node:test';
import assert from 'node:assert/strict';
import {labelFields} from '../public/label-data.js';

const empty={title:'',brand:'',ref:'',barcode:'',packaging:'',dimensions:''};
test('Labeled English product, REF and printed barcode are distinct from batch and expiration',()=>{
  const source='Product name: Composite resin\nBrand: Acme  REF: A-071/2 LOT 45G EXP 2028-03\n2 × 3 mL syringes\nSize 30 × 90 mm\nEAN-13: 6 901234 567890';
  assert.deepEqual(labelFields(source),{title:'Composite resin',brand:'Acme',ref:'A-071/2',barcode:'6901234567890',packaging:'2 × 3 mL syringes',dimensions:'30 × 90 mm'});
});
test('Chinese dental labels preserve quantities and distinguish batch identifiers',()=>{
  assert.deepEqual(labelFields('【品名】牙科材料【品牌】口腔【货号】A-005\n批号 20G 有效期 2028-01-01\n规格：２支×３毫升/支\n尺寸：90×260毫米'),{
    ...empty,title:'牙科材料',brand:'口腔',ref:'A-005',packaging:'2支×3毫升/支',dimensions:'90×260毫米'
  });
});
test('Rejects ambiguous identifiers, lot numbers, dates and unlabeled digit strings',()=>{
  for(const text of [null,{},'','LOT 5ML EXP 2027-11-01\n00123456789012','REF A-1 | REF A-2\nModel 22G','EXP: 2028/04; SKU 20ML; Batch 15mm','REF: 2028-03-01','REF LOT 55G','barcode: 1234O67890123'])assert.deepEqual(labelFields(text),empty);
});
test('A maker is a fallback if no brand is printed. Never invent totals.',()=>{
  assert.deepEqual(labelFields('Manufacturer: Factory Inc.\nNet wt 0.5 g\n100 pcs/box\n5 m L'),{
    ...empty,brand:'Factory Inc.',packaging:'0.5 g · 100 pcs/box · 5 mL'
  });
  assert.equal(labelFields('Manufacturer: Factory Inc.\nBrand: Oyudent').brand,'Oyudent');
});
test('GS1 identifier prefix, Mongolian headings and hard output limits',()=>{
  assert.deepEqual(labelFields('Барааны нэр: Шүдний толь\nБрэнд: Oyudent\n(01)01234567890123(17)270521\nХэмжээ 15 см\nСавлагаа 10 ширхэг'),{
    ...empty,title:'Шүдний толь',brand:'Oyudent',barcode:'01234567890123',packaging:'10 ширхэг',dimensions:'15 см'
  });
  assert.equal(labelFields('Brand: '+'a'.repeat(170)).brand,'');
});
test('OCR split headings, compact REF punctuation and count sharing a brand line',()=>{
  assert.deepEqual(labelFields('Brand:\nAcme 100 pcs/box\nREF\n00731\nBarcode:\n12345678\nLOT\n21G\nEXP\n2027-09'),{
    ...empty,brand:'Acme',ref:'00731',barcode:'12345678',packaging:'100 pcs/box'
  });
  assert.equal(labelFields('REF No.010').ref,'010');
  assert.equal(labelFields('Product description: A long description.').title,'');
});
