// Review hints only. Never change the draft, sign off a translation or infer product facts.
const text = s => typeof s === 'string' ? s.normalize('NFKC').trim().toLowerCase() : '';
const units = {
  mm: 'mm мм millimeter millimeters millimetre millimetres миллиметр',
  cm: 'cm см centimeter centimeters centimetre centimetres сантиметр',
  m: 'm м meter meters metre metres метр',
  'µm': 'μm um мкм micron microns micrometer micrometers micrometre micrometres микрон микрометр',
  nm: 'nm нм nanometer nanometers nanometre nanometres нанометр',
  in: 'inches inch инч ″', mg: 'mg мг milligram milligrams миллиграмм',
  g: 'g gr г гр gram grams грамм', kg: 'kg кг kilogram kilograms килограмм',
  mL: 'ml мл milliliter milliliters millilitre millilitres миллилитр',
  'µL': 'μl ul мкл microliter microliters microlitre microlitres микролитр',
  L: 'l л liter liters litre litres литр', '%': '% percent хувь',
  '°C': '°c °с ℃', '°F': '°f ℉', V: 'v в volt volts вольт',
  W: 'w вт watt watts ватт', Hz: 'hz гц герц', MPa: 'mpa мпа мегапаскаль'
};
const aliases = new Map();
for (const [label, list] of Object.entries(units)) {
  for (const word of list.split(' ')) aliases.set(text(word), label);
}
const unit = [...aliases.keys()].sort((a,b) => b.length - a.length).join('|');
const number = String.raw`(?:\d+(?:[.,]\d+)?|[.,]\d+)`;
const separator = String.raw`\s*(?:[xх×✕*–—-]|by|to)\s*`;
// Require a unit, including after the last component of a dimension or range.
// A model, catalogue number, shade code or phone number on its own is not a measurement.
const measurement = new RegExp(
  '(?<![\\p{L}\\p{N}_])(?<!\\d[.,])(' + number + '(?:' + separator + number + '){0,3})' +
  '\\s*[-‐‑]?\\s*(' + unit + ')(?:ийн|ын|тэй|тай|аар|ээр|ээс|ээсээ)?(?![\\p{L}\\p{N}_])', 'gu');
const numeric = new RegExp(number,'g');

function measures(value, ref) {
  let input = text(typeof value === 'string' ? value.replace(/\b3M\b/g,' ') : '')
    .replace(/\b(?:ref(?:erence)?|sku|model|barcode|item\s*(?:number|no\.?))\b\s*[:#.]?\s*[\w./-]+[,;]?/gu, ' ')
    .replace(/°\s+([cсf])/gu, '°$1')
    .replace(/(\d)\s*(?:["”″]|′′)/gu, '$1 inch');
  if (ref.length >= 3 && /\p{L}/u.test(ref)) input = input.replaceAll(ref, ' ');
  input = input.replace(/(\d(?:mm|мм|cm|см|ml|мл|g|г)?)\s*[xх×✕*]\s*(?=\d)/gu, '$1 × ');
  const result = [];
  for (const [_, group, key] of input.matchAll(measurement)) {
    const label = aliases.get(key);
    for (const n of group.match(numeric)) {
      const amount = Number(n.replace(',', '.'));
      if (Number.isFinite(amount)) result.push(amount + ' ' + label);
    }
  }
  return result;
}

function compare(original, translated, lang) {
  const left = original.slice(), added = [];
  for (const value of translated) {
    const index = left.indexOf(value);
    if (index === -1) added.push(value);
    else left.splice(index,1);
  }
  if (!left.length && !added.length) return '';
  const show = list => list.slice(0,3).join(', ') + (list.length > 3 ? ' …' : '');
  if (!left.length) return lang + ' adds ' + show(added) + '. Check the source.';
  if (!added.length) return lang + ' is missing ' + show(left) + '.';
  return 'Check ' + lang + ' measurements. Source has ' + show(left) + ', draft has ' + show(added) + '.';
}

export function qualityChecks(item = {}) {
  const {source, title, ref, en, mn, mnName} = item || {};
  const facts = text(source), name = text(mnName), reference = text(ref);
  const expected = measures(source, reference), hints = [];
  const warn = (code,message) => hints.push({code,message});
  if (!name) warn('missing-mn-name','Add the Mongolian product name.');
  for (const [key, language, content, script] of [
    ['en','English',text(en),/[a-z]/u], ['mn','Mongolian',text(mn),/[а-яёөү]/u]
  ]) {
    if (!content) {
      warn('missing-'+key, 'Add the ' + language + ' description.');
      continue;
    }
    if (!script.test(content)) warn('script-'+key, key === 'mn'
      ? 'Check the Mongolian description. No Cyrillic text detected.'
      : 'Check the English description. No Latin text detected.');
    if (facts) {
      const message = compare(expected,measures(key === 'en' ? en : mn,reference),language);
      if (message) warn('measurements-'+key,message);
    }
  }
  if (/\bglass\b/u.test(facts + ' ' + text(title) + ' ' + text(en)) &&
      /(?:^|[^\p{L}])(?:глазын|глазны|глазан|гласс|глассын|глассан)(?!\p{L})/u.test(name + ' ' + text(mn))) {
    warn('glass-mn','Check “glass” in Mongolian. For a glass tray, use “шилэн хавтан”.');
  }
  return hints;
}
