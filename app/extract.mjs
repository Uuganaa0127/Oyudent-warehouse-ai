// Static HTML only. No DOM, script execution, URL resolution or remote JSON-LD contexts.
import { detectPack } from './public/pack.js';
const entities = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  trade: '™', reg: '®', copy: '©', euro: '€', pound: '£', yen: '¥', cent: '¢', dollar: '$',
  times: '×', plusmn: '±', deg: '°', micro: 'µ', sup2: '²', sup3: '³', middot: '·',
  eacute: 'é', auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß', bull: '•', frac12: '½'
};
export function decode(s) {
  return s.replace(/&(#x[\da-f]{1,8}|#\d{1,9}|[a-z][a-z0-9]{1,30});/gi, (raw, ref) => {
    if (ref[0] !== '#') return Object.hasOwn(entities, ref) ? entities[ref] : raw;
    const n = ref[1].toLowerCase() === 'x' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '�';
  });
}
const clean = s => decode(s).replace(/[\u0000-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim();
const block = /^(?:p|h[1-6]|li|br|hr|div|td|tr|section|article|header|footer|ul|ol|main|table)$/;
const skip = /^(?:script|style|noscript|template|iframe|svg|canvas)$/;
const voidTag = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
const maxHTML = 6 * 1024 * 1024;

// A bounded scanner tolerates '>' in quoted attributes and skips raw script bodies.
export function* tokens(html) {
  let i = 0;
  const open = /<(\/?)([a-z][\w:-]{0,80})(?=[\s/>])/iy;
  while (i < html.length) {
    const pos = html.indexOf('<', i);
    if (pos === -1) { yield html.slice(i); break; }
    if (pos > i) yield html.slice(i, pos);
    if (html.startsWith('<!--', pos)) {
      const end = html.indexOf('-->', pos + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    open.lastIndex = pos;
    const match = open.exec(html);
    if (!match) {
      if (html[pos + 1] === '!') {
        const end = html.indexOf('>', pos + 2);
        if (end < 0) break;
        i = end + 1;
      } else { yield '<'; i = pos + 1; }
      continue;
    }
    const tag = match[2].toLowerCase(), closing = !!match[1];
    let end = open.lastIndex, quote = '';
    for (; end < html.length; end++) {
      const c = html[end];
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
      else if (c === '<') break;
    }
    if (end === html.length) break;
    if (html[end] === '<') { i = end; continue; }
    i = end + 1;
    if (closing) { yield {tag, closing}; continue; }
    const attrs = Object.create(null);
    const raw = html.slice(open.lastIndex, Math.min(end, pos + 65536));
    for (const m of raw.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)) {
      attrs[m[1].toLowerCase()] ??= m[2] ?? m[3] ?? m[4] ?? '';
    }
    if (skip.test(tag)) {
      const close = new RegExp('</' + tag + '\\s*>', 'ig');
      close.lastIndex = i;
      const finish = close.exec(html);
      if (!finish) break;
      if (tag === 'script') yield {tag, attrs, body: html.slice(i, finish.index)};
      i = close.lastIndex;
    } else yield {tag, attrs};
  }
}

export function plainText(html) {
  if (typeof html !== 'string' && typeof html !== 'number') return '';
  let text = '';
  for (const t of tokens(String(html).slice(0, maxHTML))) {
    if (typeof t === 'string') text += t;
    else if (block.test(t.tag)) text += ' ';
  }
  return clean(text);
}

// Collect explicitly labelled rows separately from the visible description.
// No free-form page-wide number mining or inference from images and prices.
function specifications(){
  const pairs=[],captures=[];
  let skipAt=null,row=null,term='';
  function put(label,value){
    if(pairs.length<128 && label && value && label.length<=50 && value.length<=160)pairs.push([label,value]);
  }
  function token(t,depth,text){
    const {tag,attrs:a}=t;
    if(t.closing){
      if(skipAt!==null && depth<=skipAt)skipAt=null;
      while(captures.length && captures.at(-1).depth>=depth){
        const c=captures.pop();
        if(c.skip||c.tag!==tag||text.length-c.start>230)continue;
        const value=clean(text.slice(c.start));
        if(c.prop)put(c.prop,value);
        else if(tag==='td'||tag==='th'){if(row&&row.length<3)row.push(value)}
        else if(tag==='dt')term=value;
        else if(tag==='dd'){put(term,value);term=''}
        else {
          const m=/^([^:：]{1,48})[:：]\s*(.{1,160})$/u.exec(value);
          if(m)put(m[1],m[2]);
        }
      }
      if(tag==='tr'){if(row?.length===2)put(...row);row=null}
      if(tag==='dl')term='';
      return;
    }
    if(skipAt!==null || pairs.length>=128)return;
    if(/^(?:footer|nav|aside|form|select|button|header)$/.test(tag)||a.hidden!=null||a['aria-hidden']==='true'||
      /\b(?:related|recommendations?|upsells?|cross-sell|cart|reviews?|shipping|accessories|comparison|compare)\b/i.test((a.id||'')+' '+(a.class||''))){
      if(!voidTag.test(tag)){skipAt=depth;for(const c of captures)c.skip=true}
      return;
    }
    if(tag==='tr')row=[];
    if(tag==='dl')term='';
    const prop=/^(?:size|weight|width|length|height|depth|volume|diameter)$/i.test(a.itemprop)?a.itemprop:'';
    if(prop&&a.content)put(prop,clean(a.content.slice(0,200)));
    else if((prop||/^(?:dt|dd|td|th|p|li|div|span)$/.test(tag))&&!voidTag.test(tag)&&captures.length<40)
      captures.push({tag,depth,start:text.length,prop});
  }
  return {pairs,token};
}
function readPage(html) {
  const json = [], fields = new Map(), captures = [];
  const specs=specifications();
  let text = '', productCount = 0, unsafePrice = html.length > maxHTML;
  function add(key, raw) {
    const value = clean(raw);
    if (!value) return;
    if (!fields.has(key)) fields.set(key, []);
    const values = fields.get(key);
    if (values.length < 128) values.push(value);
    else if (key.includes('price')) unsafePrice = true;
  }
  let depth = 0;
  for (const t of tokens(html.slice(0, maxHTML))) {
    if (typeof t === 'string') { text += t; continue; }
    const {tag, attrs: a} = t;
    if (block.test(tag)) text += ' ';
    if (t.closing) {
      depth = Math.max(0, depth - 1);
      specs.token(t,depth,text);
      while (captures.length && captures.at(-1).depth >= depth) {
        const c = captures.pop();
        if (c.tag === tag) add(c.key, text.slice(c.start, c.start + 6000));
      }
      continue;
    }
    if (tag === 'script') {
      if (/^\s*application\/ld\+json(?:\s*;.*)?\s*$/i.test(a.type)) {
        try { json.push(JSON.parse(t.body.trim())); } catch { /* ignore non-JSON scripts */ }
      }
      continue;
    }
    specs.token(t,depth,text);
    if (/\/Product\/?$/i.test(a.itemtype)) productCount++;
    if (/\/ProductGroup\/?$/i.test(a.itemtype)) unsafePrice = true;
    const key = (a.property || a.name || '').toLowerCase().trim();
    if (tag === 'meta' && key && a.content) add(key, a.content);
    function capture(k) {
      if (!voidTag.test(tag) && captures.length < 64) captures.push({key: k, tag, start: text.length, depth});
    }
    if (tag === 'h1' || tag === 'title' || (tag === 'p' && !fields.has('description'))) capture(tag);
    if (/(^|\s)(?:product[-_]?description|product[-_]short[-_]description|description)(\s|$)/i.test((a.class || '') + ' ' + (a.id || ''))) capture('details');
    for (const prop of (a.itemprop || '').toLowerCase().split(/\s+/)) {
      if (!/^(?:price|pricecurrency|lowprice|highprice|availability|description|name|sku|brand)$/.test(prop)) continue;
      const value = a.content ?? a.href ?? a.value;
      if (value != null) add('item:' + prop, value);
      else capture('item:' + prop);
    }
    if (!voidTag.test(tag)) depth++;
  }
  const all = (...keys) => keys.flatMap(k => fields.get(k) || []);
  return {json, all, specs:specs.pairs, unsafePrice: unsafePrice || productCount > 1};
}

const list = v => v == null ? [] : Array.isArray(v) ? v : [v];
const isType = (obj, type) => list(obj?.['@type']).some(x => typeof x === 'string' && x.length < 256 && x.split(/[/:#]/).pop().toLowerCase() === type);
function graph(roots) {
  const products = [], byId = new Map(), pending = roots.slice();
  let unsafe = false, count = 0;
  while (pending.length && ++count <= 40000) {
    const obj = pending.pop();
    if (!obj || typeof obj !== 'object') continue;
    if (isType(obj, 'product')) products.push(obj);
    if (isType(obj, 'productgroup')) unsafe = true;
    if (typeof obj['@id'] === 'string' && Object.keys(obj).length > 1) {
      if (byId.has(obj['@id'])) unsafe = true;
      byId.set(obj['@id'], obj);
    }
    for (const v of Object.values(obj)) if (v && typeof v === 'object') pending.push(v);
  }
  const resolve = v => byId.get(v?.['@id']) ?? v;
  return {product: products.length === 1 ? products[0] : null, resolve, unsafe: unsafe || !!pending.length || products.length > 1};
}

const currencies = new Set(Intl.supportedValuesOf('currency'));
const symbolCodes = {'€': ['EUR'], '£': ['GBP'], '₮': ['MNT'], '¥': ['JPY', 'CNY'], '$': ['USD', 'CAD', 'AUD', 'NZD', 'HKD', 'SGD', 'TWD', 'MXN']};
function amount(raw, currency) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let s = String(raw).trim().toUpperCase();
  if (!s || s.length > 48) return null;
  if (s.startsWith(currency)) s = s.slice(3).trim();
  if (s.endsWith(currency)) s = s.slice(0, -3).trim();
  const sym = s.match(/^[€£₮¥$]|[€£₮¥$]$/)?.[0];
  if (sym && !symbolCodes[sym].includes(currency)) return null;
  if (sym) s = s.replace(sym, '').trim();
  if (/^\d{1,3}(?:\s\d{3})+(?:[.,]\d{1,2})?$/.test(s)) s = s.replace(/\s/g, '');
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(s)) s = s.replaceAll(',', '');
  else if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(s)) s = s.replaceAll('.', '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  if (!/^\d{1,12}(?:\.\d{1,2}|\.\d{1,2}0{1,3})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function availability(values) {
  const statuses = ['InStock', 'OutOfStock', 'PreOrder', 'PreSale', 'BackOrder', 'SoldOut', 'Discontinued', 'LimitedAvailability', 'OnlineOnly', 'InStoreOnly'];
  const found = new Set();
  for (const v of values) {
    if (typeof v !== 'string' || v.length > 256) continue;
    const key = v.split('/').pop().replace(/[\s_-]/g, '').toLowerCase();
    const status = statuses.find(x => x.toLowerCase() === key);
    if (status) found.add(status);
  }
  return found.size === 1 ? [...found][0] : '';
}

const measureCodes={MMT:'mm',CMT:'cm',MTR:'m',INH:'inch',GRM:'g',KGM:'kg',MGM:'mg',MLT:'mL',LTR:'L',ONZ:'oz',H87:'pcs',C62:'units',EA:'units'};
const labels=[
  ['Pack quantity',/^(?:quantity|(?:pack(?:age)?|box|item package|unit) (?:qty|quantity|count)|(?:pieces|units|qty|quantity|items) per (?:pack(?:age)?|box)|number of (?:items|pieces|units)|unit count|pcs\/box|数量|тоо ширхэг)$/iu],
  ['Packaging',/^(?:(?:package|pack|packing|box|kit|packaging)(?: size| contents?| details| format| unit)?|presentation|scope of delivery|contents?|包装|包装规格|савлагаа|савлалт)$/iu],
  ['Weight',/^(?:(?:net|product|item|packaged?) )?weight$|^(?:净重|重量|жин|цэвэр жин)$/iu],
  ['Net contents',/^(?:(?:net |fill )?(?:volume|contents?|capacity)|净含量|容量|эзлэхүүн)$/iu],
  ['Dimensions',/^(?:(?:pack(?:age)? |product |item |overall )?dimensions?(?: \(w [x×] h [x×] d\))?|尺寸)$/iu],
  ['Size',/^(?:(?:product |item )?size|规格|大小|хэмжээ)$/iu],
  ...['Width','Height','Length','Depth','Diameter','Thickness'].map(k=>[k,new RegExp('^(?:product |item )?'+k+'$','i')])
];
function packagingFacts(p,resolve,specs,description){
  const key=s=>s.toLowerCase().replace(/\s+/g,'').replace(/(?<=\d)[×✕*х](?=\d)/gu,'x');
  const values=text=>Object.values(detectPack(text)).flatMap(s=>s?s.split(' · '):[]);
  const known=new Set(values(description).map(key));
  const facts=[],candidates=new Map();
  function offer(rawLabel,rawValue,unit=''){
    if(typeof rawLabel!=='string'||rawLabel.length>60||!['string','number'].includes(typeof rawValue)||String(rawValue).length>180)return;
    const label=clean(rawLabel).replace(/[:：]$/,'').replace(/[-_]+/g,' ').trim();
    const suffix=/\s*[\[(]([a-zA-Zµμ]{1,8})[\])]$/.exec(label);
    const match=labels.find(([,pattern])=>pattern.test(suffix?label.slice(0,suffix.index):label));
    if(!match)return;
    const name=match[0];
    let val=plainText(rawValue);
    if(!val||/[<>{}=]|https?:|javascript:|(?:^|\s)(?:sku|ref|barcode|model)\b/i.test(val))return;
    const u=unit||suffix?.[1];
    if(/^\d+(?:[.,]\d+)?$/.test(val)){
      if(typeof u==='string'&&/^[\p{L}]{1,20}$/u.test(u))val+=' '+u;
      else if(/^[1-9]\d{0,4}$/.test(val)&&
        (name==='Pack quantity'||/^(?:pack|package|box) size$/i.test(label))){
        if(/^quantity$/i.test(label))return;
        val+=/^(?:pcs\/box|pieces per box)$/i.test(label)?' pcs/box':/ per box$/i.test(label)?' units/box':/ per pack(?:age)?$/i.test(label)?' units/pack':' units';
      }else return;
    }
    const parts=values(val);
    if(name==='Size'&&/^(?:XXS|XS|S|M|L|XL|XXL|small|medium|large)$/i.test(val)&&
      !description.toLowerCase().split(/\W+/).includes(val.toLowerCase()))parts.push(val);
    if(!parts.length)return;
    const set=candidates.get(name)||new Map();
    set.set(parts.map(key).join('|'),parts);
    candidates.set(name,set);
  }
  function read(name,node){
    const v=resolve(node);
    if(!v||typeof v!=='object'){offer(name,v);return}
    const code=typeof v.unitCode==='string'?v.unitCode.split('/').pop().toUpperCase():'';
    const unit=v.unitText||(Object.hasOwn(measureCodes,code)?measureCodes[code]:'');
    if(code&&!unit&&/^\d+$/.test(v.value))return;
    offer(name,v.value??v.name,unit);
  }
  if(p){
    for(const key of ['size','weight','width','height','depth','length','diameter','thickness','volume'])
      for(const v of list(p[key]).slice(0,12))read(key,v);
    for(const v of list(p.additionalProperty).slice(0,80)){
      const prop=resolve(v);
      if(typeof prop?.name!=='string')continue;
      const label=/^quantity$/i.test(prop.name)?'Pack quantity':prop.name;
      if(typeof prop.value==='object')read(label,prop.value);
      else read(label,prop);
    }
  }
  for(const [label,value] of specs)offer(label,value);
  for(const [name,alternatives] of candidates){
    // Conflicting rows for the same field often belong to different variants.
    if(alternatives.size!==1)continue;
    const parts=alternatives.values().next().value.filter(v=>!known.has(key(v)));
    if(!parts.length)continue;
    const line=name+': '+parts.join(' · ');
    if(facts.join('\n').length+line.length>=600)break;
    facts.push(line);
  }
  return facts.join('\n');
}
export function extractProduct(html, url) {
  // Supplied URL is provenance only. A URL match cannot safely select among variants.
  const {json, all, specs, unsafePrice} = readPage(typeof html === 'string' ? html : '');
  const {product: p, resolve, unsafe} = graph(json);
  const prices = [], codes = new Set(), stocks = all('product:availability', 'og:availability', 'item:availability');
  let ambiguous = unsafePrice || unsafe;
  function code(v) {
    if (typeof v !== 'string' || !currencies.has(v.trim().toUpperCase())) ambiguous = true;
    else codes.add(v.trim().toUpperCase());
  }
  // Limit reference expansion independently of JSON size. An offer can refer to itself.
  const expanded = new WeakSet();
  let offerCount = 0;
  function addOffer(value, depth = 0) {
    const o = resolve(value);
    if (!o || typeof o !== 'object' || depth > 5 || expanded.has(o) || ++offerCount > 512) {
      ambiguous = true;
      return;
    }
    expanded.add(o);
    if (o.priceCurrency != null) code(o.priceCurrency);
    if (o.availability) stocks.push(o.availability);
    if (o.lowPrice != null || o.highPrice != null) {
      if (o.lowPrice == null || o.highPrice == null) ambiguous = true;
      prices.push([o.lowPrice, 'JSON-LD'], [o.highPrice, 'JSON-LD']);
    }
    if (o.price != null) prices.push([o.price, 'JSON-LD']);
    for (const children of [o.priceSpecification, o.offers]) {
      for (const child of list(children)) {
        if (offerCount > 512) return;
        addOffer(child, depth + 1);
      }
    }
  }
  if (p) addOffer(p);
  for (const c of all('product:price:currency', 'og:price:currency', 'item:pricecurrency', 'pricecurrency')) code(c);
  for (const v of all('product:price:amount', 'og:price:amount', 'product:price', 'og:price')) prices.push([v, 'meta']);
  for (const v of all('item:price')) prices.push([v, 'microdata']);
  if (all('item:lowprice', 'item:highprice').length) ambiguous = true;
  const currency = codes.size === 1 ? [...codes][0] : '';
  const price = currency && prices.length && !ambiguous ? amount(prices[0][0], currency) : null;
  const ok = price !== null && prices.every(([v]) => amount(v, currency) === price);
  const first = (...keys) => all(...keys)[0] || '';
  const brand = resolve(list(p?.brand)[0]);
  const description=(plainText(p?.description) || first('item:description', 'og:description', 'description', 'twitter:description', 'details') || all('p').find(s => s.length >= 30) || '').slice(0, 5000);
  const packFacts=unsafe||unsafePrice||(!p&&!specs.length)?'':packagingFacts(p,resolve,specs,description);
  return {
    title: (plainText(p?.name) || first('og:title', 'twitter:title', 'h1', 'title', 'item:name')).slice(0, 320),
    description,
    ...(packFacts?{packFacts}:{}),
    brand: (plainText(brand?.name ?? brand) || first('product:brand', 'og:brand', 'item:brand')).slice(0, 160),
    sku: (plainText(p?.sku) || first('product:retailer_item_id', 'product:sku', 'item:sku')).slice(0, 160),
    price: ok ? price : null,
    currency: ok ? currency : '',
    availability: availability(stocks),
    priceSource: ok ? prices[0][1] : ''
  };
}
