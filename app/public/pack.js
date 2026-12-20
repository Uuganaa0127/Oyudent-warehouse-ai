// Extract only evidence present in the source. Never multiply pack counts or infer
// a box size from a single dose. The same code runs in the browser and on import.
const number = /(?:\d{1,9}(?:[.,]\d{1,6})?|[.,]\d{1,6})/.source;
const edge = /(?<![\p{Script=Latin}\p{Script=Cyrillic}\d_])(?<!\d[.,])(?<![a-z]-)/.source;
const end = /(?![\p{Script=Latin}\p{Script=Cyrillic}\d_])/.source;
const join = /[ \t]*(?:[×✕*xхＸ＊–−—~-]|by|to|至)[ \t]*/.source;
const alternatives = /[ \t]*(?:[,，、/]|and|or|ба|эсвэл|和|或)[ \t]*/.source;
const sizes = /(?:millimet(?:er|re)s?|centimet(?:er|re)s?|micromet(?:er|re)s?|microns?|мм|см|мкм|миллиметр|сантиметр|микрон|mm|cm|[µμu]m|inches|inch|инч|毫米|厘米|微米|英寸|公分|″)/.source;
const amounts = /(?:milli(?:liter|litre|gram)s?|kilograms?|micrograms?|grams?|lit(?:er|re)s?|ounces?|fl\.?[ \t]*oz|oz|ml|[μµu]l|mg|[μµu]g|kg|gr|g|l|миллилитр|миллиграмм|килограмм|грамм|литр|мл|мкл|мг|мкг|кг|гр|г|л|毫升|微升|千克|公斤|毫克|微克|克|升)/.source;
const counts = /(?:pcs?\.?|pieces?|counts?|ct|kits?|sets?|units?|packs?|packages?|pairs?|box(?:es)?|bags?|bottles?|tips?|syringes?|tubes?|capsules?|cartridges?|vials?|sachets?|refills?|discs?|rolls?|sheets?|tablets?|ampou?les?|ширхэг|шх|ш|хос|багц|иж[ \t]+бүрдэл|сав|хайрцаг|боодол|уут|флакон|тариур|гуурс|шил|капсул|个|個|支|片|枚|套|根|包|袋|盒|箱|瓶|罐|管|件|对|雙|双|粒|卷|板|张|組|组|本|针|針)/.source;
const space = /[ \t]*[-‐‑]?[ \t]*/.source;
const perUnit = '[ \\t]*(?:[/／]|per\\b)[ \\t]*(?:' + number + '[ \\t]*)?' + counts + end;
const per = '(?:' + perUnit + '){0,2}';
const suffix = '(?:тай|тэй|ийн|аар|ээр|ээс)?';
const unit = '(?:' + amounts + '|' + counts + ')';
const prefix = '(?:' + counts + '[ \\t]+of[ \\t]+|每' + counts + '[ \\t]*(?:装|含)?)?';
const group = u => '(?:' + number + '(?:' + space + u + ')?' + join + '){0,3}' +
  '(?:' + number + alternatives + '){0,5}' + number + space + u;
const dimensions = new RegExp(edge + group(sizes) + suffix + end, 'giu');
const packaging = new RegExp(edge + prefix + '(?:' +
  group(unit) + suffix + end + '(?:[ \\t]+' + counts + end + ')?' + per +
  '(?:' + join + number + end + '(?![ \\t]*' + sizes + '))?' +
  '|' + number + perUnit +
  '|' + counts + '[ \\t]+of[ \\t]+' + number + end + ')', 'giu');

function collect(line, pattern, found) {
  for (const hit of line.matchAll(pattern)) {
    const value = hit[0].trim().replace(/[ \t]+/g,' ');
    if (value.length > 400) continue;
    const key = value.toLowerCase().replace(/\s/g,'').replace(/(?<=\d)[×✕*х](?=\d)/gu,'x');
    if (!found.has(key)) found.set(key,value);
  }
}
function joinValues(found) {
  let result = '';
  for (const value of found.values()) {
    const next = result ? result + ' · ' + value : value;
    if (next.length > 400) break;
    result = next;
  }
  return result;
}
export function detectPack(text) {
  const packs = new Map(), lengths = new Map();
  if (typeof text === 'string') {
    const input = text.replace(/[\u00a0\u2007\u202f]/g,' ')
      .replace(/[０-９]/g, d=>String(d.charCodeAt(0)-0xff10))
      .replace(/\b(?:ref|sku|barcode|model|item number)\b[ \t]*[:#.]?[ \t]*[\w./-]+/gi,' ');
    for (const line of input.split(/[\r\n]+/)) {
      collect(line,packaging,packs);
      collect(line,dimensions,lengths);
    }
  }
  return {packaging:joinValues(packs), dimensions:joinValues(lengths)};
}

export function mountPack({host,form,item={},edit,search}) {
  const doc = host.ownerDocument;
  function node(tag, parent, label) {
    const element = doc.createElement(tag);
    if (label) element.textContent = label;
    parent.appendChild(element);
    return element;
  }
  host.replaceChildren();
  const panel = node('section',host);
  panel.className = 'packPanel';
  const header = node('div',panel);
  header.className = 'row between';
  node('h3',header,'Packaging and size');
  const online = node('button',header,'Search online');
  online.type = 'button';
  online.title = 'Look up packaging and dimensions for this product';
  online.onclick = () => search();
  const wrapper = node('div',panel);
  wrapper.className = 'packFields';
  const entries = [];
  for (const [name,label,placeholder] of [
    ['packaging','Packaging / net contents','e.g. 2 × 3 mL'],
    ['dimensions','Dimensions','e.g. 220 × 4 × 120 mm']
  ]) {
    const block = node('div',wrapper);
    const input = node('input',node('label',block,label));
    input.name = name;
    input.maxLength = 400;
    input.value = item[name] || '';
    input.placeholder = placeholder;
    const button = node('button',block);
    button.type = 'button';
    button.className = 'packApply';
    button.hidden = true;
    const entry = {name,input,button,value:''};
    entries.push(entry);
    button.onclick = () => {
      if (!entry.value || input.value === entry.value) return;
      input.value = entry.value;
      edit();
      refresh();
      input.focus();
    };
  }
  function refresh() {
    const read = name => form.elements.namedItem(name)?.value ?? item[name] ?? '';
    const proposal = detectPack(read('title') + '\n' + read('source'));
    for (const entry of entries) {
      const {name,input,button} = entry;
      entry.value = proposal[name];
      button.hidden = !entry.value || input.value.trim() === entry.value;
      button.textContent = (input.value.trim() ? 'Replace with ' : 'Apply ') + entry.value;
    }
  }
  form.addEventListener('input', e=>{
    if (['title','source','packaging','dimensions'].includes(e.target.name)) refresh();
  });
  refresh();
  return refresh;
}
