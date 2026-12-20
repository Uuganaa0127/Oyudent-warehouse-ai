import test from 'node:test';
import assert from 'node:assert/strict';
import {qualityChecks} from '../public/quality.js';

const tray = Object.freeze({
  title:'Renfert lay:art crystal', brand:'Renfert', ref:'10430000',
  source:'Glass mixing tray. REF 10430000. Dimensions: 220 × 4 × 120 mm.',
  en:'The glass tray measures 220 x 4 x 120 mm.',
  mnName:'Шилэн хавтан', mn:'Хэмжээ: 220х4х120 мм.', photos:[]
});
const codes = extra => qualityChecks({...tray,...extra}).map(h=>h.code);

test('Valid dimensions and a Latin brand are accepted without mutating the draft or requesting photos', () => {
  assert.deepEqual(qualityChecks(tray),[]);
  assert.deepEqual(codes({en:'220mmx4mmx120mm glass plate.',mn:'Хэмжээ 220 мм × 4 мм × 120 мм.'}),[]);
  assert.deepEqual(codes({en:'This tray is 220 by 4 by 120 millimetres.',mn:'Хэмжээ 220*4*120 миллиметр.'}),[]);
});

test('Missing descriptions, missing Mongolian name and wrong scripts get distinct hints', () => {
  assert.deepEqual(codes({en:' ',mn:null,mnName:''}).sort(),['missing-en','missing-mn','missing-mn-name']);
  assert.deepEqual(codes({mn:tray.en}),['script-mn']);
  assert.deepEqual(codes({en:tray.mn}),['script-en']);
  for(const hint of qualityChecks(null)) {
    assert.deepEqual(Object.keys(hint).sort(),['code','message']);
    assert.ok(hint.message.trim());
  }
});

test('Changed, missing and added measurements are attributed to the respective language', () => {
  assert.deepEqual(codes({en:'The tray is 220 × 14 × 120 mm.'}),['measurements-en']);
  assert.deepEqual(codes({mn:'Хавтангийн хэмжээ 220 × 120 мм.'}),['measurements-mn']);
  assert.deepEqual(codes({en:'This tray is 220 × 4 × 120 cm.',mn:'Шилэн хавтан.'}),
    ['measurements-en','measurements-mn']);
  assert.deepEqual(codes({mn:tray.mn+' 20 г.'}),['measurements-mn']);
  const [hint]=qualityChecks({...tray,mn:'Шилэн хавтан 220 × 4 × 130 мм.'});
  assert.match(hint.message,/120 mm/);
  assert.match(hint.message,/130 mm/);
  assert.deepEqual(codes({source:'A 20 × 20 mm tray.',en:'A 20 mm tray.',mn:'Хавтан 20 х 20 мм.'}),['measurements-en']);
});

test('Decimal commas, leading zeroes, ranges, percentages and Mongolian unit suffixes are recognized', () => {
  assert.deepEqual(codes({
    source:'Volume: 0.50 mL. Weight: 2–3 grams, 37% concentration.',
    en:'A .5ml volume, 2 to 3 g, 37 percent.',
    mn:'0,5 мл-ийн багтаамжтай, 2-3 гр, 37 хувь.'
  }),[]);
  assert.deepEqual(codes({
    source:'Thickness: 50 µm. Heat to 100 °C.',
    en:'Thickness: 50 microns. Heat to 100°C.',
    mn:'Зузаан 50 мкм. 100 °С хүртэл халаана.'
  }),[]);
});

test('Catalogue references, model suffixes, shade numbers and product codes are not measurements', () => {
  assert.deepEqual(codes({
    source:'3M. REF: 630G. SKU 23ML. Shade A2, product RX220. Serial no. 2020-12-01.',
    en:'A tray.',mn:'Хавтан.'
  }),[]);
  assert.deepEqual(codes({source:'REF 10430000,220 mm wide.',en:'Width 220 mm.',mn:'Өргөн 220 мм.'}),[]);
});

test('Specific glass mistranslation is flagged in either Mongolian field, not in unrelated products', () => {
  assert.deepEqual(codes({mnName:'Глазын хавтан'}),['glass-mn']);
  assert.deepEqual(codes({mn:'ГЛАЗЫН хавтан 220 × 4 × 120 мм.'}),['glass-mn']);
  assert.deepEqual(codes({mnName:'Глазын',source:'Glaze',title:'Glaze',en:'Glaze.',mn:'Паалан.'}),[]);
});
