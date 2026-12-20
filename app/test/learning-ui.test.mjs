import test from 'node:test';
import assert from 'node:assert/strict';

// Import the rendering helpers without opening the dashboard or starting a model.
const added=[];
for(const [key,stub] of Object.entries({window:{addEventListener(){}},document:{querySelector:()=>null}})){
 if(key in globalThis)continue;
 globalThis[key]=stub;
 added.push(key);
}
const {comparison,comparePanel,trainingSize,trainingPrompt,trainPanel}=await import('../public/learning.js').finally(()=>{
 for(const key of added)delete globalThis[key];
});

const version='2026-12-20-17-07-31-abcdef';
const adapter='Oyudent LoRA / '+version;

test('Only matched 4B and 8B portable results produce a portable model comparison',()=>{
 const four={...first,model:'Portable Qwen3 4B / oyudent-translator'};
 const eight={...last,model:'Portable Qwen3 8B / oyudent-translator'};
 const paired=comparePanel(state([eight,four]),'');
 assert.match(paired,/Portable Qwen3 · 4B vs 8B/);
 assert.match(paired,/\+20 pp/);
 assert.doesNotMatch(comparePanel(state([eight,{...four,dataset:four.dataset+'9'}]),''),/4B vs 8B/);
 assert.doesNotMatch(comparePanel(state([{...eight,failed:1},four]),''),/\+20 pp/);
});
const active='Portable Qwen3 / oyudent-translator';
const first={model:active,exact:50,numbers:95,tokens:67.7,numericTotal:10,total:10,failed:0,dataset:'abcd1234001',scoringVersion:2,numericReferenceTotal:7};
const last={...first,model:adapter,exact:70,numbers:90,tokens:67.9};
function state(runs,loaded=false){
 return {model:{active:loaded?adapter:active,adapter:loaded?version:'',previous:loaded?active:'',versions:[{name:version}]},
   training:{running:false},evaluation:{runs,running:false},eval:10};
}

test('Comparison uses the newest matching baseline, full set identity and the selected adapter',()=>{
 const s=state([last,{...first,model:'Studio / other'},{...first,dataset:'abcd1234002'},first,{...first,exact:20}],true);
 const pair=comparison(s,version);
 assert.equal(pair.complete,true);
 assert.equal(pair.before,first);
 assert.deepEqual(pair.scores.map(r=>r.delta),[20,-5,0.2]);
 const markup=comparePanel(s);
 assert.match(markup,/\+20 pp/);
 assert.match(markup,/-5 pp/);
 assert.match(markup,/7 of 10 approved examples/);
 assert.match(markup,/Test trained model|Retest trained model/);
 assert.match(markup,/Restore baseline/);
});

test('Mismatched products, versions, score definitions and failures suppress deltas',()=>{
 for(const baseline of [
   {...first,dataset:'abcd1234002'}, {...first,total:9}, {...first,failed:1},
   {...first,scoringVersion:1}, {...first,model:'Oyudent LoRA / another'},
   {...first,model:'Other model'}
 ]){
   const pair=comparison(state([last,baseline]),version);
   assert.equal(pair.complete,false);
   assert.ok(pair.scores.every(m=>m.delta===null));
 }
 const noOutput=comparison(state([first,{...last,failed:10}]),version);
 assert.ok(noOutput.scores.every(row=>row.last===null));
 const missingNumbers=comparison(state([{...first,numericTotal:0},last]),version);
 assert.deepEqual(missingNumbers.scores.map(r=>r.delta),[20,null,0.2]);
});

test('Untested and partial states do not guess which set an unrelated baseline used',()=>{
 const s=state([first]);
 assert.equal(comparison(s,version).before,null);
 assert.match(comparePanel(s),/No matching scores yet/);
 assert.match(comparePanel(s),/Test baseline/);
 const pair=comparison(s,version,{dataset:first.dataset,model:active});
 assert.equal(pair.before,first);
 assert.equal(pair.complete,false);
 assert.ok(pair.scores.every(m=>m.last===null && m.delta===null));
 const old={...last,dataset:'legacy',scoringVersion:1};
 const upgraded=comparison(state([first,old]),version,{dataset:first.dataset,model:active});
 assert.equal(upgraded.before,first);
 assert.ok(!upgraded.after);
 assert.equal(upgraded.complete,false);
 const loaded=state([last],true);
 assert.match(comparePanel(loaded),/Untested/);
 assert.doesNotMatch(comparePanel(loaded),/\d pp/);
});

test('Current library and empty states preserve available actions and escape model labels',()=>{
 const s=state([]);
 s.eval=0;
 s.model.versions=[];
 s.model.active='<script>demo</script>';
 const markup=comparePanel(s);
 assert.match(markup,/five distinct product groups/);
 assert.match(markup,/data-lrn="evaluate" disabled/);
 assert.match(markup,/Open training/);
 assert.doesNotMatch(markup,/<script>/);
 assert.match(markup,/&lt;script&gt;/);
});

test('Training choice follows configured translator before the hardware recommendation and allows manual changes',()=>{
 const s=state([]);
 s.train=7;
 s.training={state:'idle',available:true,running:false,size:'4b'};
 assert.equal(trainingSize(s),'4b');
 s.recommendedSize='8b';
 assert.equal(trainingSize(s),'8b');
 s.portableSize='4b';
 assert.equal(trainingSize(s),'4b');
 assert.match(trainPanel(s),/value="4b" selected/);
 assert.match(trainPanel(s,'8b'),/value="8b" selected/);
 const large=trainingPrompt(s,'8b');
 assert.equal(large.size,'8b');
 assert.match(large.message,/Qwen3 8B on 7 approved/);
 assert.match(large.message,/9 GiB of free VRAM/);
 assert.match(large.message,/separate Unsloth download/);
 s.portableSize='8b';
 s.recommendedSize='4b';
 assert.equal(trainingSize(s),'8b');
 const small=trainingPrompt(s,'4b');
 assert.equal(small.size,'4b');
 assert.match(small.message,/Qwen3 4B/);
 assert.doesNotMatch(small.message,/9 GiB/);
});

test('Running training locks its real size, and completed adapters retain size labels',()=>{
 const s=state([]);
 s.portableSize='4b';
 s.training={state:'running',running:true,available:true,run:version,size:'8b',examples:5,
   progress:40,model:'unsloth/Qwen3-8B-unsloth-bnb-4bit'};
 const markup=trainPanel(s,'4b');
 assert.match(markup,/id="lrSize"[^>]+disabled/);
 assert.match(markup,/value="8b" selected/);
 assert.match(markup,/Qwen3-8B-unsloth-bnb-4bit/);
 assert.match(markup,/Cancel job/);
 s.model.active='Portable Qwen3 4B / oyudent-translator';
 s.model.versions[0].size='8b';
 s.training.running=false;
 const compare=comparePanel(s);
 assert.match(compare,/Qwen3 8B · Oyudent LoRA/);
 assert.match(compare,/both model size and training/);
 s.model.active='Portable Qwen3 8B / oyudent-translator';
 assert.doesNotMatch(comparePanel(s),/both model size and training/);
});

test('A 4B baseline cannot be mistaken for an 8B baseline',()=>{
 const s=state([last,{...first,model:'Portable Qwen3 4B / oyudent-translator'}]);
 s.model.active='Portable Qwen3 8B / oyudent-translator';
 assert.equal(comparison(s,version).complete,false);
 s.evaluation.runs.push({...first,model:s.model.active});
 assert.equal(comparison(s,version).complete,true);
});
