import {publicURL,searchLinks,searchWeb} from './web.mjs';
import {buildPhrase} from './public/search.js';

const compact=s=>s.normalize('NFKC').toLowerCase().replace(/[×*]/g,'x').replace(/[^\p{L}\p{N}]/gu,'');
const tokens=s=>s.normalize('NFKC').replace(/[×*]/g,'x').replace(/(?<=\d),(?=\d)/g,'.')
  .replace(/(\d)\s*x\s*(?=\d)/gi,'$1 x ').toLowerCase()
  .replace(/毫米/g,' mm ').replace(/厘米/g,' cm ').replace(/毫升/g,' ml ')
  .replace(/[支个只片]/g,' pcs ').replace(/\b(?:pc|pieces?)\b/g,'pcs')
  .replace(/盒/g,' box ').replace(/袋/g,' bag ').replace(/包/g,' pack ')
  .match(/\p{L}+|\d+(?:[.]\d+)?/gu)||[];
function includesGroup(text,needle){
  const words=tokens(needle);
  if(!words.length)return false;
  return text.some((_,i)=>words.every((word,j)=>text[i+j]===word));
}
function relevance(item,x,chinese){
  const text=tokens(item.title),flat=compact(item.title);
  const matched=[];
  let score=0;
  if(x.ref&&includesGroup(text,x.ref)){score+=10;matched.push('reference')}
  if(x.brand&&compact(x.brand)&&flat.includes(compact(x.brand))){score+=3;matched.push('brand')}
  if(x.size&&includesGroup(text,x.size)){score+=6;matched.push('size')}
  if(x.packaging&&includesGroup(text,x.packaging)){score+=4;matched.push('packaging')}
  if(chinese&&/\p{Script=Han}/u.test(item.title))score+=2;
  if(x.query&&compact(x.query)&&flat.includes(compact(x.query)))score+=3;
  return {...item,matched,score};
}
export async function productSearch(input,{search=searchWeb}={}){
  if(!input||typeof input!=='object')throw new Error('Enter a product or reference.');
  const x={};
  for(const [key,max] of Object.entries({query:2048,brand:50,ref:50,size:40,packaging:40,language:8})){
    const raw=input[key]??'';
    if(typeof raw!=='string'||raw.length>max||/[\u0000-\u001f\u007f]/.test(raw))throw new Error('Check the '+key+' field.');
    x[key]=raw.trim();
  }
  if(/^[a-z][\w+.-]*:\/\//i.test(x.query)){
    return {direct:publicURL(x.query).href,items:[],warning:'',phrase:''};
  }
  if(/^(?:javascript:|data:|file:|mailto:|https?:|\/\/)/i.test(x.query)||Object.values(x).some(v=>v.includes('://')))
    throw new Error('Paste only a complete public HTTPS link in the product field.');
  if(!['zh','en','auto',''].includes(x.language))throw new Error('Choose a supported search language.');
  if(!/[\p{L}\p{N}]/u.test(x.query+x.ref))throw new Error('Enter a product name or reference. No brand is required.');
  const {phrase,chinese}=buildPhrase(x);
  if(phrase.length>200)throw new Error('Please shorten the search to 200 characters.');
  let found;
  try{found=await search(phrase,'product')}
  catch(err){
    return {items:[],phrase,fallback:'google',warning:err?.fallback==='google'?err.message:
      err?.status===202?'Automated search is temporarily paused. Choose Google or paste a supplier product link.':
      'In-app search is unavailable. Use an external search above and paste a product link.'}
  }
  const items=searchLinks(found).filter(item=>!/\.(pdf|xls[x]?|doc[x]?|zip|jpg|png)$/i.test(new URL(item.url).pathname))
    .map(item=>relevance(item,x,chinese)).sort((a,b)=>b.score-a.score)
    .map(({score,...item})=>item);
  return {items,phrase,...(!items.length?{fallback:'google'}:{}),warning:items.length?'Check each listing’s dimensions, pack count and manufacturer before approving.':'No readable product links were found. Try fewer terms or use an external search above.'};
}
