import {createHash} from 'node:crypto';
import {database} from './local.mjs';
import {qualityChecks} from './public/quality.js';

const inputs=['title','brand','ref','source','packaging','dimensions'];
const targets=['en','mn','mnName'];
const scoringVersion=2;
const clean=s=>typeof s==='string'?s.normalize('NFC').replace(/\s+/gu,' ').trim():'';
const pick=(row,keys)=>Object.fromEntries(keys.map(k=>[k,clean(row?.[k])]));
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const percent=(n,d)=>d?Math.round(1000*n/d)/10:0;

function select(rows) {
  // Select by source identity, independently of library order, model and predictions.
  const unique=new Map();
  for(const row of rows) {
    const input=pick(row,inputs), expected=pick(row,targets);
    if(!input.source || !input.title || targets.some(k=>!expected[k]))continue;
    const key=digest(input), previous=unique.get(key);
    if(previous && digest(previous.expected)!==digest(expected))
      throw new Error('Two references disagree for the same product. Review the approved descriptions first.');
    unique.set(key,{input,expected});
  }
  return [...unique.keys()].sort().slice(0,10).map(key=>unique.get(key));
}
const words=s=>s.normalize('NFKC').toLowerCase().match(/\p{L}+|\d+/gu)||[];
function tokenF1(reference,answer){
  const a=words(reference), b=words(answer), counts=new Map();
  for(const w of a)counts.set(w,(counts.get(w)||0)+1);
  let matched=0;
  for(const w of b)if(counts.get(w)>0){
    matched++;
    counts.set(w,counts.get(w)-1);
  }
  return 2*matched/(a.length+b.length||1);
}
// Retain digit order and multiplicity, including catalogue IDs. Preserve precision
// by normalizing decimal separators and trailing zeroes without converting to Number.
function numbers(s) {
  return (s.normalize('NFKC').match(/\d+(?:[.,]\d+)?|[.,]\d+/g)||[])
    .map(n=>n.replace(',','.').replace(/^\./,'0.').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'')).join('|');
}
function score(expected,actual) {
  let tokens=0,exact=true,correct=true;
  for(const k of targets) {
    const a=expected[k], b=actual[k];
    tokens+=tokenF1(a,b);
    if(a!==b)exact=false;
    const ref=numbers(a), got=numbers(b);
    if(!ref&&!got)continue;
    if(ref!==got || qualityChecks({source:a,en:b}).some(h=>h.code==='measurements-en'))correct=false;
  }
  return {tokens:tokens/targets.length,exact,correct};
}
const short=s=>s.length>230?s.slice(0,229)+'…':s;
const preview=obj=>Object.fromEntries(targets.map(k=>[k,short(obj[k])]));

export function createEvaluation(dir) {
  const db=database(dir,'Evaluation.json',{runs:[]});
  let job={running:false,cancelled:false,done:0,total:0,current:'',error:''};
  function status(){
    // Keep only recent comparison details in the UI. Full run history stays local.
    const runs=db.get().runs.slice(0,12).map((r,i)=>i<2?r:{...r,samples:[]});
    return {...job,runs};
  }
  async function execute(model,selected,generate) {
    // Scores computed using a different definition must not share a comparison ID.
    const dataset=digest(['warehouse-evaluation-v'+scoringVersion,selected]).slice(0,16);
    const total=selected.length, samples=[];
    // All products count, even those whose reference contains no figures. Adding a
    // fictitious measurement is an error; omitting all output also scores zero.
    const numericReferenceTotal=selected.filter(({expected})=>targets.some(k=>numbers(expected[k]))).length;
    let exact=0,correct=0,tokens=0,failed=0;
    try{
      for(const {input,expected} of selected) {
        if(job.cancelled)return;
        job.current=input.title;
        let actual=pick(null,targets),error='',rank=0;
        try{
          // Never send references, review metadata or saved record IDs to the generator.
          actual=pick(await generate({...input}),targets);
          if(job.cancelled)return;
          if(targets.some(k=>!actual[k]))throw new Error();
          const scored=score(expected,actual);
          tokens+=scored.tokens;
          if(scored.exact)exact++;
          if(scored.correct)correct++;
          rank=!scored.correct?2:scored.exact?0:1;
        }catch{
          if(job.cancelled)return;
          // Avoid saving provider error strings that could contain credentials.
          error='Translation failed or returned incomplete text.';
          failed++;rank=3;
        }
        samples.push({rank,title:short(input.title),expected:preview(expected),actual:preview(actual),error});
        job.done++;
      }
      const run={date:new Date().toISOString(),model,dataset,scoringVersion,total,failed,
        exact:percent(exact,total),numbers:percent(correct,total),numericTotal:total,numericReferenceTotal,tokens:percent(tokens,total),
        samples:samples.sort((a,b)=>b.rank-a.rank).slice(0,3).map(({rank,...row})=>row)};
      db.update(data=>{data.runs.unshift(run)});
    }catch{
      job.error='The evaluation could not be saved. Check the product folder and try again.';
    }finally{job.running=false;job.current=''}
  }
  return {status,
    start({model,rows,generate}={}){
      if(job.running)throw new Error('An evaluation is already running.');
      const selected=select(Array.isArray(rows)?rows:[]);
      if(!selected.length)throw new Error('No complete held-out examples. Approve more distinct products before evaluation.');
      if(typeof generate!=='function'||!clean(model))throw new Error('Choose a local translator first.');
      job={running:true,cancelled:false,done:0,total:selected.length,current:'',error:''};
      // Even a synchronous generator failure must not block the start response.
      void Promise.resolve().then(()=>execute(clean(model).slice(0,240),selected,generate));
      return status();
    },
    cancel(){if(job.running)job.cancelled=true;return status()}
  };
}
