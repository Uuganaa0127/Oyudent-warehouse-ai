import {detectPack} from './pack.js';

// Values are proposals only. Keep the label transcript separate, including lot
// and expiry data that must never become the manufacturer's reference.
const labels={
  title:/\b(?:product name|product(?=\s*:)|item name|trade name)\b|产品名称|商品名称|产品名|品名|Бүтээгдэхүүний нэр|Барааны нэр/iu,
  brand:/\bbrand(?: name)?\b|品牌|商标|Брэнд/iu,
  maker:/\b(?:manufacturer|manufactured by|made by|mfr)\b|生产厂家|生产企业|制造商|生产商|Үйлдвэрлэгч/iu,
  ref:/\b(?:ref(?:erence)?|cat(?:alog(?:ue)?)?\.? (?:no|number)|cat(?=\.?\s*#)|item (?:no|number))\b|货号|产品编号|目录号|Артикул/iu,
  barcode:/\b(?:bar ?code|gtin(?:-?(?:8|12|13|14))?|ean(?:-?(?:8|13))?|upc(?:-a)?)\b|条形码|条码|Баркод|\(01\)/iu,
  reserved:/\b(?:lot|batch|serial|sn|expiry|expiration|expires?|exp|use by|best before|mfg|mfd|manufacturing date|sku|model|shade|date|tel|phone)\b|批号|生产日期|有效期|失效日期|型号|色号|Цуврал|Дуусах огноо/iu,
  content:/\b(?:size|dimensions?|contents?|packaging|qty|quantity|net(?: wt| weight)?|weight|volume|length|width)\b|规格|尺寸|包装|净含量|数量|Хэмжээ|Савлагаа/iu
};
const fields=Object.keys(labels);
const marker=new RegExp(fields.map(k=>'('+labels[k].source+')').join('|'),'giu');
const date=/^(?:\d{4}[-./]\d{1,2}(?:[-./]\d{1,2})?|\d{1,2}[-./]\d{1,2}[-./]\d{2,4})$/;
const one=set=>set.size===1?[...set][0]:'';
const clean=s=>s.replace(/^[\s:.\-#\]】]+/u,'').replace(/[\s,;，；【\[]+$/u,'').trim();
const codePrefix=/^(?:no|number|code|id)(?=[ .:#-]|$)[ .:#-]*/i;
const standalone=new RegExp('^[\\s【\\[]*(?:'+Object.values(labels).map(p=>p.source).join('|')+')[\\s:）.\\]】#]*$','iu');

export function labelFields(text){
  const input=(typeof text==='string'?text:'').slice(0,32000)
    .replace(/[！-～]/g,x=>String.fromCharCode(x.charCodeAt(0)-0xfee0))
    .replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g,' ')
    .replace(/[ \u00a0\u202f\u3000]+/g,' ');
  const values=Object.fromEntries(fields.map(k=>[k,new Set()]));
  const evidence=[];
  const lines=input.split(/[\r\n|;；]+/);
  for(let j=0;j<lines.length;j++){
    let line=lines[j].trim();
    // OCR engines sometimes put the heading above its value.
    if(standalone.test(line)&&lines[j+1]&&!standalone.test(lines[j+1]))line+=' '+lines[++j];
    const hits=[...line.matchAll(marker)];
    evidence.push(line.slice(0,hits[0]?.index));
    for(let i=0;i<hits.length;i++){
      const hit=hits[i],key=fields[hit.slice(1).findIndex(x=>x!==undefined)];
      let piece=clean(line.slice(hit.index+hit[0].length,hits[i+1]?.index));
      if(!piece)continue;
      if(key==='content'){evidence.push(piece);continue}
      if(key==='barcode'){
        // Read printed digits only. Do not guess OCR substitutions or decode bars.
        const digits=piece.match(/^[\d -]+/)?.[0].replace(/\D/g,'')||'';
        if([8,12,13,14].includes(digits.length))values.barcode.add(digits);
        continue;
      }
      if(key==='ref'||key==='reserved'){
        piece=piece.replace(codePrefix,'');
        const [first='',...rest]=piece.split(/[ ,，]+/);
        const code=first.replace(/\.$/,'');
        if(key==='ref'&&/^[a-z0-9][a-z0-9._/-]{0,63}$/i.test(code)&&/\d/.test(code)&&!date.test(code))
          values.ref.add(code);
        evidence.push(rest.join(' '));
        continue;
      }
      const name=piece.split(/(?:\s+|,)(?=\d+(?:[.,]\d+)?\s*(?:[x×*]|ml|mg|g|mm|cm|pcs?|支|毫升|克)\b)/i)[0].trim();
      if(key==='title')evidence.push(piece);
      else if(name.length<piece.length)evidence.push(piece.slice(name.length));
      if(name.length<=160 && /\p{L}/u.test(name) && !/[<>]|https?:\/\//i.test(name))values[key].add(name);
    }
  }
  const source=evidence.join('\n')
    .replace(/(\d)\s+([mc])\s+([lm])\b/gi,'$1 $2$3')
    .replace(/\b(?:19|20)\d{2}[-./]\d{1,2}(?:[-./]\d{1,2})?\b/g,' ');
  return {
    title:one(values.title),brand:one(values.brand.size?values.brand:values.maker),
    ref:one(values.ref),barcode:one(values.barcode),...detectPack(source)
  };
}
