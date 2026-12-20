import test from 'node:test';
import assert from 'node:assert/strict';
import {detectPack, mountPack} from '../public/pack.js';

test('Distinguishes containers, contents, counts and lengths without inventing totals', () => {
  assert.deepEqual(detectPack('2 x 3 ml, 5 mL/syringe, 10 pcs/box, 1.2 g, size 220 x 4 x 120 mm'), {
    packaging:'2 x 3 ml · 5 mL/syringe · 10 pcs/box · 1.2 g',
    dimensions:'220 x 4 x 120 mm'
  });
  assert.deepEqual(detectPack('2 × 3 mL syringes, pack of 10. Width: 2 x 3 mm'), {
    packaging:'2 × 3 mL syringes · pack of 10',dimensions:'2 x 3 mm'
  });
  assert.equal(detectPack('5 mL per syringe, 3/pack. 10ml x 2 bottles').packaging,
    '5 mL per syringe · 3/pack · 10ml x 2 bottles');
});

test('Preserves multiple alternatives, mixed units, repeated dimensions and decimal punctuation', () => {
  const result=detectPack('0,5 ml, 1.2 g, 3, 5 and 10 mL. 3/5/7 mm or 220mm × 4mm × 120mm.');
  assert.equal(result.packaging,'0,5 ml · 1.2 g · 3, 5 and 10 mL');
  assert.equal(result.dimensions,'3/5/7 mm · 220mm × 4mm × 120mm');
  assert.equal(detectPack('2.5–5 cm and 50 µm').dimensions,'2.5–5 cm · 50 µm');
});

test('Chinese and Mongolian product evidence remains in its original language', () => {
  assert.deepEqual(detectPack('包装：每盒10支，每支３毫升，1.2克。规格：220×4×120毫米'),{
    packaging:'每盒10支 · 每支3毫升 · 1.2克',dimensions:'220×4×120毫米'
  });
  assert.deepEqual(detectPack('2支×3毫升/支，10个/盒，尺寸 20 厘米'),{
    packaging:'2支×3毫升/支 · 10个/盒',dimensions:'20 厘米'
  });
  assert.deepEqual(detectPack('2 х 3 мл, 5 мл/тариур, 10 ширхэг/хайрцаг, 1.2 г. Хэмжээ 220 х 4 х 120 мм'),{
    packaging:'2 х 3 мл · 5 мл/тариур · 10 ширхэг/хайрцаг · 1.2 г',dimensions:'220 х 4 х 120 мм'
  });
  assert.equal(detectPack('Багц нь 5 ширхэгтэй.').packaging,'5 ширхэгтэй');
});

test('Ignores bare numbers, references, shade names and duplicate title evidence', () => {
  for (const source of [null,'','Renfert REF 10430000, A2, model 28G','RX-24G, SKU: 10ML, 100 × 200, 3M']) {
    assert.deepEqual(detectPack(source),{packaging:'',dimensions:''});
  }
  assert.deepEqual(detectPack('2 × 3 mL\n2x3ml, 1.2 g.\n220×4×120mm. 220 x 4 x 120 mm.'),{
    packaging:'2 × 3 mL · 1.2 g',dimensions:'220×4×120mm'
  });
});

test('Bounds each field to complete candidates rather than cutting a unit in half', () => {
  const list=Array.from({length:200},(_,i)=>(i+1)+' g. '+(i+1)+' mm.').join('\n');
  const {packaging,dimensions}=detectPack(list);
  assert.ok(packaging.length<=400 && packaging.endsWith(' g'));
  assert.ok(dimensions.length<=400 && dimensions.endsWith(' mm'));
});

test('Suggestions refresh live or programmatically but only an explicit click replaces an edit', () => {
  // Tiny DOM scaffold to cover the editor interaction without launching a browser.
  const nodes=[];
  const ownerDocument={createElement(tag){
    const element={tag,appendChild(){},focus(){}};
    nodes.push(element);
    return element;
  }};
  const host={ownerDocument,replaceChildren(){},appendChild(){}};
  const fields={title:{name:'title',value:'Glass, 3 g'}, source:{name:'source',value:'220 mm wide.'}};
  let input, edits=0, searches=0;
  const form={
    elements:{namedItem:name=>fields[name]},
    addEventListener(name,fn){if(name==='input')input=fn}
  };
  const refresh=mountPack({host,form,item:{packaging:'Manual entry'},edit:()=>edits++,search:()=>searches++});
  const [pack,size]=nodes.filter(n=>n.tag==='input');
  const [search,applyPack,applySize]=nodes.filter(n=>n.tag==='button');
  assert.deepEqual([pack.name,size.name,pack.maxLength,size.maxLength],['packaging','dimensions',400,400]);
  assert.equal(pack.value,'Manual entry');
  assert.equal(size.value,'');
  assert.ok(nodes.filter(n=>n.tag==='button').every(b=>b.type==='button'));
  fields.title.value='Glass, 4 g';
  input({target:fields.title});
  assert.ok(applyPack.textContent.includes('4 g'));
  assert.equal(pack.value,'Manual entry');
  fields.source.value='150 mm wide.';
  refresh();
  assert.equal(edits,0);
  applyPack.onclick();
  applySize.onclick();
  assert.deepEqual([pack.value,size.value,edits],['4 g','150 mm',2]);
  assert.ok(applyPack.hidden && applySize.hidden);
  search.onclick();
  assert.equal(searches,1);
});
