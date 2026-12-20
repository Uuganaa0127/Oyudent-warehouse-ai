import {$,api,esc,modal,popup,openFolder} from './common.js';

const titles={train:'Training',history:'Corrections',compare:'Accuracy',versions:'Models',transfer:'Transfer'};
const fields={en:'English',mn:'Монгол тайлбар',mnName:'Монгол нэр',title:'Product',source:'Source facts',ref:'Reference',packURL:'Packaging source',dimensions:'Dimensions',packaging:'Packaging',barcode:'Barcode',brand:'Brand',category:'Category'};
const when=iso=>iso?new Date(iso).toLocaleString('en-GB',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
const disabled=value=>value?' disabled':'';
const running=s=>!!(s.sync?.running||s.preparing||s.baseCache?.running||s.training.running||s.evaluation.running||s.model.switching);
const action=(key,name,off=false,style='')=>`<button class="${style}" type="button" data-lrn="${key}"${disabled(off)}>${name}</button>`;
const note=text=>`<p class="lr-note">${esc(text)}</p>`;
const metric=(title,value)=>`<div><span>${title}</span><b>${value}</b></div>`;
const percent=n=>Number.isFinite(n)?n+'%':'—';
const blank=(h,t)=>`<div class="lr-empty"><strong>${esc(h)}</strong><p>${esc(t)}</p></div>`;
const header=(h,t,button='')=>`<div class="lr-head"><div><h3>${esc(h)}</h3><p>${esc(t)}</p></div>${button}</div>`;
let current,timer,request=0;
const adapterPrefix='Oyudent LoRA / ';
const isAdapter=label=>label?.startsWith(adapterPrefix);
const baseName=size=>size==='8b'?'Qwen3 8B':'Qwen3 4B';
const baseFor=run=>baseName(run?.size||(/Qwen3-8B\b/i.test(run?.model)?'8b':'4b'));
const portableSize=label=>label?.match(/^Portable Qwen3 ([48]B)\b/i)?.[1].toLowerCase();
function modelLabel(s,label){
 if(!isAdapter(label))return label;
 const v=s.model.versions.find(v=>label===adapterPrefix+v.name);
 return v?baseFor(v)+' · '+label:label;
}
export function trainingSize(s,choice){
 const preferred=s.training.running?s.training.size:choice??s.portableSize??s.recommendedSize;
 return preferred==='8b'?'8b':'4b';
}
const loadHint=size=>size==='8b'
 ?'8B needs at least 9 GiB of free VRAM. Allow about 7.5 GB for the separate Unsloth download plus space for the training cache.'
 :'4B uses less GPU memory. Unsloth may download several GB the first time you train this size.';
export function trainingPrompt(s,choice){
 const size=trainingSize(s,choice);
 return {size,message:'Train '+baseName(size)+' on '+s.train+' approved local examples?\n\n'+loadHint(size)+
   '\n\nThe portable translator will pause. Warehouse saves a separate adapter and copies of the training and test sets on this PC.'};
}
const selectedSet=(s,choice)=>s.model.adapter||(choice==null?s.model.versions[0]?.name:choice)||'';
// A baseline result has a set ID but no adapter name. Remember which saved set
// the user explicitly chose until a trained run establishes that link on disk.
const testedSets=new Map();
let pendingTest;
function recordTest(s){
 const e=s.evaluation;
 if(!pendingTest||e.running)return;
 const latest=e.runs[0],test=pendingTest;
 pendingTest=null;
 if(!e.cancelled&&!e.error&&latest?.model===test.model&&latest.date!==test.previous)
   testedSets.set(test.version,{dataset:latest.dataset,model:test.model});
}
function translatorBar(s){
 const busy=s.preparing||s.training.running||s.model.switching;
 return `<div class="lr-active"><div><small>${busy?'Selected translator · paused':'Active translator'}</small>
   <b>${esc(modelLabel(s,s.model.active))}</b></div>${action('tab:versions','Manage models',false,'ghost')}</div>`;
}
function signal(active){
 window.chrome?.webview?.postMessage(active?'learning-running':'learning-complete');
 const button=$('#memory');
 if(button)button.textContent=active?'Learning • In progress':'Learning';
}
function monitor(s){
 clearTimeout(timer);
 recordTest(s);
 const active=running(s);signal(active);
 if(!active)return;
 const tick=async()=>{
   const version=request;
   try{
     const next=await api('learning');
     if(version!==request)return;
     monitor(next);
     current?.update(next);
     if(!running(next))await current?.refresh();
   }catch{timer=setTimeout(tick,3500)}
 };
 timer=setTimeout(tick,1900)
}
export function trainPanel(s,choice){
 const t=s.training, size=trainingSize(s,choice);
 const locked=running(s)||!!s.model.adapter;
 return header('Train a translation model','Each run starts from the selected Qwen3 base and saves a separate LoRA adapter.')+
    (s.sync?.enabled?header('Automatic sync',s.sync.message||'After successful training',action('tab:transfer','Open Transfer')):'')+
    `<div class="lr-trainer"><div class="lr-run"><label>Training base<select id="lrSize" aria-describedby="lrRequirements"${disabled(locked)}>
      <option value="4b"${size==='4b'?' selected':''}>Qwen3 4B · Lower memory use</option>
      <option value="8b"${size==='8b'?' selected':''}>Qwen3 8B · 9 GiB free VRAM required</option>
    </select></label>
    ${action('train','Start training',locked||!s.train||!t.available,'primary')}</div>
    <p id="lrRequirements">${loadHint(size)} Training uses its own model files. Choosing a size leaves your active translator unchanged.</p></div>`+
    `<div class="lr-panel">
      <div class="row between"><b>${esc(s.preparing?'Releasing GPU memory':t.state==='idle'?'Local Unsloth':t.state.charAt(0).toUpperCase()+t.state.slice(1))}</b>
        <span class="lr-pill">${t.available?'Python environment found':'Setup required'}</span></div>
      <p>${esc(t.state==='idle'?t.setup:t.message)}</p>
      ${t.run?`<small class="lr-model-id" title="${esc(t.model)}">${baseFor(t)} · ${esc(t.run)} · ${Number(t.examples)} input examples</small>`:''}
      ${t.running?`<div class="lr-progress"><progress max="100" value="${t.progress}"></progress><b>${t.progress}%</b>${action('cancelTraining','Cancel job',t.state==='cancelling')}</div>`:''}
      ${t.logs?.length?`<details><summary>Training log</summary><pre>${esc(t.logs.join('\n'))}</pre></details>`:''}
      ${t.state==='completed'?`<div class="row">${action('compareLatest','Compare this version',running(s),'primary') }${action('tab:versions','View new model')}</div>`:''}
    </div>`+
    (!s.train?note('Approve English and Mongolian descriptions to create your first training examples.'):'')+
    (s.model.adapter?note('Switch to the default model in Models before starting another training run.'):'')+
    `<div class="lr-pair"><div><h4>What you teach</h4><p>Correct the Mongolian name and both descriptions, then approve the product. Training uses the latest approved text for each training example. Drafts, previous edits and held-out answers stay out.</p></div>
    <div><h4>What changes</h4><p>The adapter guides the wording of new translations after you load it. Website search, product imports and photo retrieval work independently. Existing products stay unchanged.</p></div></div>
    <p>Before training, translation memory can already reuse approved wording or show up to two similar examples. The glossary also guides new drafts.</p>`+
    (!s.eval?note('Approve five distinct product groups to set aside examples for comparison. A run without a test set cannot be scored here.'):'')+
    note('Training runs once over eligible examples and saves a local copy of the training and test sets. Close other GPU models and keep Warehouse open.')+
    `<div class="row">${action('folder','Open data folder')}${action('tab:compare','Compare results')}</div>`;
}
function historyPanel(s,query){
 const list=s.corrections.filter(r=>[r.title,...r.changes.flatMap(c=>[c.before,c.after,fields[c.field]])].join(' ').toLowerCase().includes(query.toLowerCase()));
 return header('Correction history','Saved edits since version 2.3. Only approved wording is used for training.')+
 `<input id="lrQuery" type="search" placeholder="Search product, previous or corrected wording" aria-label="Search corrections" value="${esc(query)}">
 <div class="lr-corrections">${list.map(r=>`<details class="lr-panel"><summary><b>${esc(r.title)}</b><small>${esc(when(r.date))} · r${Number(r.revision)} · ${r.approved?'Approved':'Draft'}</small></summary>
 ${r.changes.map(c=>`<div class="lr-diff"><h4>${esc(fields[c.field]||c.field)}</h4><div class="lr-pair"><div><small>Before</small><p>${esc(c.before||'—')}</p></div><div><small>After</small><p>${esc(c.after||'—')}</p></div></div></div>`).join('')}</details>`).join('')||blank(query?'No matching edits':'No saved corrections yet','Change a saved product and save or approve it. Your edits will appear here.')}</div>`+
 (s.count>s.corrections.length?note('Showing the latest '+s.corrections.length+' of '+s.count+' saved edits.'):'');
}
const valid=(n)=>Number.isFinite(n)&&n>=0&&n<=100;
function score(r,key){
 if(!r||!valid(r[key])||r.failed===r.total)return null;
 if(key==='numbers'&&!(r.numericTotal>0&&r.numericTotal<=r.total))return null;
 return r[key];
}
// A trained model can only be tested on its own frozen set. Match full set IDs,
// version and sample count. Never pair two baselines, even when scores look similar.
export function comparison(s,version,known){
 const {model,evaluation:{runs}}=s;
 const trained=version?adapterPrefix+version:'';
 const after=trained?runs.find(r=>r.model===trained&&(!known?.dataset||r.dataset===known.dataset)):null;
 const id=known?.dataset||after?.dataset;
 const baseline=!model.adapter?model.active:
   [model.previous,known?.model].find(label=>label&&!isAdapter(label))||
   (id&&runs.find(r=>r.dataset===id&&!isAdapter(r.model))?.model)||'';
 const before=baseline&&id?runs.find(r=>r.model===baseline&&r.dataset===id):null;
 return paired(before,after,id,baseline,trained);
}
function paired(before,after,id,baseline,trained){
 const same=!!(before&&after&&id&&before.total>0&&before.total===after.total&&
    (before.scoringVersion||1)===(after.scoringVersion||1));
 const complete=same&&before.failed===0&&after.failed===0;
 const scores=[['exact','Exact match'],['numbers','Number consistency'],['tokens','Word overlap']].map(([key,label])=>{
   const first=score(before,key),last=score(after,key);
   const comparable=complete&&first!=null&&last!=null&&(key!=='numbers'||before.numericTotal===after.numericTotal);
   return {key,label,first,last,delta:comparable?Math.round((last-first)*10)/10:null};
 });
 return {before,after,baseline,trained,id,same,complete,scores};
}
function change(n){
 if(n===null)return '<span class="lr-missing">—</span>';
 return `<b class="${n>0?'lr-up':n<0?'lr-down':''}">${n>0?'+':''}${n} pp</b>`;
}
function baseScores(runs){
 const latest=runs.find(r=>portableSize(r.model)&&r.dataset);
 if(!latest)return '';
 const onSet=size=>runs.find(r=>r.dataset===latest.dataset&&portableSize(r.model)===size);
 const small=onSet('4b'),large=onSet('8b');
 if(!small||!large)return note('To compare the portable models, test the same set with Qwen3 4B and 8B. Change size in System check and restart between tests. The most recent portable set is '+latest.dataset+'.');
 return scorePanel(paired(small,large,latest.dataset,small.model,large.model),true);
}
function scorePanel(pair,portable=false){
 const {before,after,id,same,complete,scores}=pair;
 if(!before&&!after)return '';
 const changedCount=complete&&before.numericTotal!==after.numericTotal;
 const problem=(before?.failed||after?.failed)?'Some translations failed. Retry those tests to compare both models without failures.':
    before&&after&&!same?'The test size or scoring method differs. Retest both models on the same saved set.':
    changedCount?'Different numbers of products contributed to the numeric scores. Their change is hidden.':'';
 const status=(r)=>!r?'Untested':r.failed===r.total?'No output':r.failed?Number(r.failed)+' failed':Number(r.total)+' tested';
 return `<section class="lr-panel lr-scores">
   <div class="row between"><h3>${portable?'Portable Qwen3 · 4B vs 8B':'Before and after'}</h3><small>Set ${esc(id)}</small></div>
   <div class="lr-table"><table><thead><tr><th>Measure</th><th>${portable?'4B':'Before'}<small>${status(before)}</small></th>
     <th>${portable?'8B':'After'}<small>${status(after)}</small></th><th>Change</th></tr></thead>
   <tbody>${scores.map(r=>`<tr><td>${r.label}</td><td>${percent(r.first)}</td><td>${percent(r.last)}</td><td>${change(r.delta)}</td></tr>`).join('')}</tbody></table></div>
   ${problem?note(problem):''}
   ${(after||before).scoringVersion===2?`<p>${Number((after||before).numericReferenceTotal)} of ${Number((after||before).total)} approved examples contain numbers. All tested products count toward number consistency.</p>`:''}
   <p>${complete?'Change is measured in percentage points (pp). Check names, units and warnings in the samples below.':'Only completed tests on the same set can show a change.'}</p>
 </section>`;
}
function steps(s,version,pair){
 const {baseline,trained,before,after}=pair;
 const status=r=>!r?'Untested':r.failed?'Retry test':'Tested';
 const off=running(s);
 const index=s.model.versions.findIndex(v=>v.name===version);
 const restore=baseline&&s.model.previous===baseline;
 const beforeAction=s.model.adapter?action(restore?'modelRollback':'disconnectStudio',restore?'Restore baseline':'Use default',off):
     action('evaluate',before?'Retest baseline':'Test baseline',off||(!version&&!s.eval),'primary');
 const afterAction=!version?action(s.model.versions.length?'tab:versions':'tab:train',s.model.versions.length?'Choose a model':'Open training',off):
    s.model.adapter?action('evaluate',after?'Retest trained model':'Test trained model',off,'primary'):
    action('load:'+index,'Load trained model',off||index<0,before&&!before.failed?'primary':'');
 return `<div class="lr-pair lr-steps">
  <div><div class="row between"><h4>1 · Baseline</h4><small>${status(before)}</small></div>
  <b>${esc(baseline||'Default translator')}</b>
  <p>${s.model.adapter?'Switch back to test the original translator. The saved set stays selected.':'Test the current translator on the set above. Keep that set selected when you switch.'}</p>${beforeAction}</div>
  <div><div class="row between"><h4>2 · Trained version</h4><small>${status(after)}</small></div>
  <b>${esc(modelLabel(s,trained)||'No saved version selected')}</b>
  <p>${!version?'Choose a saved version above or train a new one.':s.model.adapter?'Test the loaded version. Its own saved set is locked for comparison.':'Load this adapter, then select Test trained model. Review the two scores below.'}</p>${afterAction}</div>
 </div>`;
}
export function comparePanel(s,dataset){
 const e=s.evaluation;
 const list=s.model.versions;
 const active=selectedSet(s,dataset);
 const pair=comparison(s,active,testedSets.get(active));
 const selected=list.find(v=>v.name===active);
 const size=portableSize(pair.baseline);
 const scores=e.runs.map(r=>`<tr><td><b>${esc(modelLabel(s,r.model))}</b><small>${esc(when(r.date))} · ${Number(r.total)} tested · ${Number(r.failed)} failed</small></td>
 <td><span class="lr-pill${r.dataset!==pair.id?' lr-dim':''}" title="${esc(r.dataset)}">${esc(r.dataset.slice(0,7))}</span></td>
 <td>${percent(score(r,'exact'))}</td><td>${percent(score(r,'numbers'))}</td><td>${percent(score(r,'tokens'))}</td></tr>`).join('');
 return header('Compare translators','Choose a saved training run to test both models on up to ten products held out from that run. Each model sees the same facts without approved answers or translation memory.')+
 `<div class="lr-run"><label>Test set<select id="lrSet"${disabled(running(s)||!!s.model.adapter)}><option value="" ${!active?'selected':''}>Current library · ${s.eval} held out</option>
 ${list.map(v=>`<option value="${esc(v.name)}" ${v.name===active?'selected':''}>${baseFor(v)} · ${esc(v.name)}</option>`).join('')}</select></label>
 ${action('tab:versions','View models')}</div>
 ${!active&&!s.eval?note('Approve at least five distinct product groups to create a held-out set.'):''}
 ${steps(s,active,pair)}
 ${selected&&size&&baseName(size)!==baseFor(selected)?note('This compares a '+baseName(size)+' baseline with a trained '+baseFor(selected)+' model. The change can reflect both model size and training.'):''}
 ${selected&&pair.baseline?.startsWith('Unsloth Studio /')?note('This compares your Studio model with a trained Qwen3 version. The starting models may differ, so the score change can reflect both model choice and training.'):''}
 ${e.running?`<div class="lr-progress"><progress value="${e.done}" max="${e.total}"></progress><b>${e.done} / ${e.total}</b>${action('cancelEvaluation','Stop test',e.cancelled)}</div><p>${esc(e.current)}</p>`:''}
 ${e.error?note(e.error):e.cancelled?note('Test cancelled. No partial score was saved.'):''}
 ${active?scorePanel(pair):''}
 ${baseScores(e.runs)}
 ${!pair.before&&!pair.after&&active?blank('No matching scores yet','Test the baseline and the trained version on this saved set. Other test results stay in the history below.'):''}
 <details class="lr-panel"><summary>How to read the scores</summary>
 <p>Exact match requires the approved Mongolian name and both descriptions after whitespace cleanup. Word overlap averages token F1 across those fields.</p>
 <p>Number consistency checks figures and supported units on every product. If neither text contains numbers, they match. Older tests used only products with figures and failures. A dash means no comparable result.</p>
 <p>Failed translations score zero. A small test can reveal wording or measurement errors. Review the product meaning yourself before relying on a model.</p></details>
 ${scores?`<details class="lr-panel" ${active?'':'open'}><summary>Recent test history · ${e.runs.length}</summary><div class="lr-table"><table><thead><tr><th>Translator</th><th>Set ID</th><th>Exact</th><th>Numbers</th><th>Words</th></tr></thead><tbody>${scores}</tbody></table></div></details>`:''}
 ${e.runs.slice(0,2).filter(r=>r.samples?.length).map(r=>`<details class="lr-panel"><summary>Review samples · ${esc(r.model)} · ${esc(when(r.date))}</summary><p>Set ${esc(r.dataset)} · Up to three examples per test. Long answers are shortened.</p>${r.samples.map(item=>`<div class="lr-diff"><h4>${esc(item.title)}</h4>${item.error?note(item.error):`<div class="lr-pair">${['expected','actual'].map(k=>`<div><small>${k==='expected'?'Approved':'Model output'}</small><p>${esc([item[k].mnName,item[k].en,item[k].mn].join('\n'))}</p></div>`).join('')}</div>`}</div>`).join('')}</details>`).join('')}`
}
function versionPanel(s){
 const m=s.model;
 return header('Active translator',modelLabel(s,m.active),action('disconnectStudio','Use default',running(s)))+
 `<div class="lr-panel">${header('Previous model',modelLabel(s,m.previous)||'No switch yet this session.',action('modelRollback','Roll back',!m.previous||running(s),'primary'))}</div>
 <p>Rollback restores the preceding translator in this session. After reopening Warehouse, the default model starts. All completed versions stay available below.</p>
 ${s.baseCache&&m.versions.length?note(s.baseCache.available?'For a transferred adapter, prepare its matching Unsloth base first. This checks the cache and downloads missing files.':'Install Unsloth Studio on this PC and restart Warehouse to prepare a base and use adapters.'):''}
 ${s.baseCache?.message?note(s.baseCache.message):''}
 ${s.baseCache?.running?action('cancelBase','Cancel download'):''}
 <div class="row between"><h3>Saved adapters</h3>${action('studio','Connect Unsloth Studio',running(s))}</div>
 ${m.versions.map((v,i)=>`<div class="lr-panel">${header(baseFor(v)+' · '+v.name,when(v.finishedAt)+' · '+v.examples+' input examples',v.name===m.adapter?'<span class="lr-pill">Active</span>':action('load:'+i,'Load model',running(s)))}${s.baseCache&&v.name!==m.adapter?action('prepare:'+i,'Prepare base',running(s)||!s.baseCache.available):''}${v.model?`<small class="lr-model-id">${esc(v.model)}</small>`:''}</div>`).join('')||blank('No local adapters yet','A completed training run adds a version here. Load one to try it, then use Accuracy to compare results.')}
 <div class="row">${action('tab:compare','Go to accuracy') }${action('folder','Open data folder')}</div>`
}
const githubRepo='Uuganaa0127/Oyudent-warehouse-ai-data';
const transferAction=key=>key.startsWith('transfer')||key==='githubOut'||key==='githubPreview';
function confirmBackup(photos){
 return confirm('Back up this PC to the private GitHub repository '+githubRepo+'?\n\n'+
   'This uploads approved products and corrections, glossary terms and completed adapters with training and test sets'+
   (photos?', including product photos.':'. Product photos are excluded.')+
   '\n\nThis replaces the latest snapshot. GitHub retains earlier versions in its history. Data on both PCs stays unchanged.');
}
function transferSummary(title,result,controls=''){
 const labels={products:'Products',photos:'Photos',corrections:'Corrections',terms:'Glossary terms',runs:'Adapters'};
 return `<section class="lr-panel lr-transfer-result" id="lrTransferResult" tabindex="-1" aria-label="${esc(title)}">
   <h4>${esc(title)}</h4>
   ${result.commit?`<p class="lr-transfer-path">${githubRepo} · Commit ${esc(result.commit)}</p>`:
     result.path?`<p class="lr-transfer-path">${esc(result.path)}</p>`:''}
   <dl>${Object.entries(labels).map(([key,name])=>`<div><dt>${name}</dt><dd>${Number(result[key])}</dd></div>`).join('')}</dl>
   ${result.skipped?note('Skipped '+Number(result.skipped)+(result.skipped===1?' item.':' items.')+' Warehouse skips duplicates, unavailable files and changed or unsupported entries.'):''}
   ${controls}
 </section>`;
}
function syncPanel(s){
 const m=s.sync;
 if(!m)return '';
 const locked=running(s);
 const issues=(m.conflicts||[]).map((item,i)=>`<div class="lr-panel"><h4>${esc(item.name)}</h4>
 ${item.fields.map(([field,a,b])=>`<strong>${esc(field)}</strong><div class="lr-pair"><p>This PC<br>${esc(a||'—')}</p><p>GitHub<br>${esc(b||'—')}</p></div>`).join('')}
 <label>Keep this version<select id="syncChoice${i}"><option value="">Choose a version</option><option value="local">This PC</option><option value="remote">GitHub</option></select></label></div>`).join('');
 return `<section class="lr-panel">${header('Automatic sync · '+(m.enabled?'On':'Off'),m.message||'Share approved changes and completed models between trusted PCs.',action('setSync',m.enabled?'Turn off':'Enable auto-sync',locked))}
 ${note('After successful training, Warehouse syncs approved products, photos, glossary terms and completed adapters. It checks for changes every 3 minutes while open. Deletions stay local.')}
 ${m.last?note('Last sync '+when(m.last)+' · '+m.commit.slice(0,8)):''}
 ${issues}
 ${m.enabled?action('syncNow',issues?'Apply choices and sync':'Sync now',locked,'primary'):''}</section>`;
}
export function transferPanel(s,t={photos:true}){
 const locked=running(s),github=s.githubData===true;
 const {preview,exported,imported}=t;
 return header('Move learning between PCs','Transfer approved products and their approved correction history, glossary terms and completed LoRA adapters with saved training and test sets. Draft products, API keys and base models stay on this PC.')+
 syncPanel(s)+
 `<div class="lr-pair lr-steps lr-transfer-options">
   <div><h4>1 · On the sending PC</h4>
     <p>${Number(s.approved||0)} approved products and ${Number(s.model?.versions?.length||0)} completed adapters on this PC. You can transfer examples before training.</p>
     <label class="check"><input id="lrPhotos" type="checkbox"${t.photos?' checked':''}${disabled(locked)}>Include product photos</label>
     <div class="row">${action('transferOut','Export for another PC',locked,'primary')}
     ${github&&!s.sync?.enabled?action('githubOut','Back up to GitHub',locked):''}</div></div>
   <div><h4>2 · On the receiving PC</h4><p>Review the contents before importing. This is a one-time copy.</p>
     <p>Existing products and terms stay unchanged, even if edited on the other PC.</p>
     <div class="row">${action('transferPreview','Choose transfer folder',locked,'primary')}
     ${github?action('githubPreview','Get from GitHub',locked):''}</div></div>
 </div>
 <div class="lr-transfer-help">
   <p><b>Folder or USB</b> · Copy the entire exported folder using an encrypted drive or a trusted local folder.</p>
   ${github?`<p><b>GitHub</b> · ${githubRepo} must be private. On each PC, sign in with GitHub CLI using <code>gh auth login --web</code>.</p>`:''}
 </div>
 ${locked?note('Wait for the current job to finish before transferring.'):''}
 ${preview?transferSummary(preview.commit?'Review this GitHub backup':'Review this transfer',preview,`
   <label class="check"><input id="lrTrusted" type="checkbox"${disabled(locked)}>${preview.commit?'I trust this GitHub repository and the files in this backup.':'I trust the PC and the files in this folder.'}</label>
   <div class="row">${action('transferIn','Import to this PC',true,'primary')}${action('transferDismiss','Cancel')}</div>`):
   imported?transferSummary('Added to this PC',imported):
   exported?transferSummary(exported.commit?'Private GitHub backup complete':'Export complete. Copy this entire folder.',exported):''}
 <div class="lr-head"><div><h4>Use an imported adapter</h4>
   <p>Install Unsloth on the receiving PC. In Models, select Prepare base if needed, then Load model. An 8B adapter requires the same trainable Qwen3 8B base.</p>
 </div>${action('tab:versions','Open Models')}</div>`;
}
export async function showLearning({refresh,modelHelp}){
 popup('Learning dashboard','<div class="lr"><p>Reading approved examples and model history…</p></div>');
 const root=$('.lr');
 const owns=()=>modal.open&&root.isConnected;
 let s,tab='train',query='',dataset,choice,working=false;
 const transfer={photos:true};
 function error(e){if(owns())$('#modalError').textContent=e?.message||String(e)}
 function render(){
   if(!owns()||!s)return;
   const pos=modal.scrollTop;
   root.innerHTML=`${translatorBar(s)}<div class="lr-metrics">${metric('Approved',s.approved)}${metric('Saved edits',s.count)}${metric('Training examples',s.train)}${metric('Held out',s.eval)}</div>
   <nav>${Object.entries(titles).filter(([k])=>k!=='transfer'||s.transfer===true).map(([k,v])=>action('tab:'+k,v,false,tab===k?'current':'')).join('')}</nav>
   <div class="lr-content">${tab==='train'?trainPanel(s,choice):tab==='history'?historyPanel(s,query):tab==='compare'?comparePanel(s,dataset):tab==='transfer'&&s.transfer===true?transferPanel(s,transfer):versionPanel(s)}</div>`;
   if($('#lrPhotos'))$('#lrPhotos').onchange=e=>{transfer.photos=e.target.checked};
   if($('#lrTrusted'))$('#lrTrusted').onchange=e=>{root.querySelector('[data-lrn="transferIn"]').disabled=working||running(s)||!e.target.checked};
   if($('#lrSize'))$('#lrSize').onchange=e=>{choice=e.target.value;render();$('#lrSize').focus({preventScroll:true})};
   if($('#lrSet'))$('#lrSet').onchange=e=>{dataset=e.target.value;render()};
   if($('#lrQuery'))$('#lrQuery').oninput=e=>{
     query=e.target.value;
     const page=document.createElement('div');page.innerHTML=historyPanel(s,query);
     root.querySelector('.lr-corrections').replaceWith(page.querySelector('.lr-corrections'));
   };
   modal.scrollTop=pos;
 }
 current={refresh,update(next){s=next;if(owns()&&!working&&tab!=='history')render()}};
 const owner=current;
 modal.addEventListener('close',()=>{if(owner===current)current=null},{once:true});
 async function go(action,body={}){
   if(working)return;
   const version=++request;working=true;
   const transferring=transferAction(action);
   const previewing=action==='transferPreview'||action==='githubPreview';
   if(previewing)transfer.preview=null;
   const keepOpen=e=>e.preventDefault();
   let showResult=false;
   const out=$('#modalError');if(out)out.textContent='';
   if(action!=='learning'){
     signal(true);
     root.querySelectorAll('button,select,input').forEach(el=>el.disabled=true);
     if(transferring){
       $('.close').disabled=true;
       modal.addEventListener('cancel',keepOpen);
     }
     const message=action==='syncNow'||action==='setSync'?'Updating private sync. Keep Warehouse open.':action==='githubOut'?'Backing up to private GitHub. Keep Warehouse open.':
       action==='githubPreview'?'Downloading the GitHub backup for review. Keep Warehouse open.':
       action==='transferPreview'?'Reading the transfer folder for review.':transferring?'Transferring data. Keep Warehouse open.':'Updating the local model. Keep Warehouse open.';
     root.insertAdjacentHTML('afterbegin','<p class="lr-note" role="status">'+message+'</p>');
   }
   try{
     let result=await api(action,body);
     if(transferring){
       if(result.cancelled)return;
       showResult=true;
       if(previewing){transfer.preview=result;return}
       const commit=transfer.preview?.commit;
       transfer.preview=null;
       if(action!=='transferIn'){transfer.exported=result;transfer.imported=null;return}
       transfer.imported={...result,commit};
     }
     if(!result.training)result=await api('learning');
     if(version!==request)return;
     if(action==='evaluate')pendingTest={model:s.model.active,version:body.run,previous:s.evaluation.runs[0]?.date};
     recordTest(result);
     s=result;
     if(action!=='learning'&&!running(s))await refresh();
   }catch(err){
     if(action==='transferIn')transfer.preview=null;
     error(err);
     try{s=await api('learning')}catch{}
   }finally{
     if(transferring){
       modal.removeEventListener('cancel',keepOpen);
       if(owns())$('.close').disabled=false;
     }
     working=false;
     if(version===request&&s){render();monitor(s)}
     if(showResult&&owns())$('#lrTransferResult')?.focus();
   }
 }
 root.onclick=e=>{
   const btn=e.target.closest('[data-lrn]');if(!btn||working)return;
   const [key,value]=btn.dataset.lrn.split(':');
   if(key==='tab'){tab=value;$('#modalError').textContent='';render();modal.scrollTop=0;return}
   if(key==='setSync'){
     const enabled=!s.sync.enabled;
     if(confirm(enabled?'Trust the private Warehouse GitHub repository and sync now? This PC will automatically send and receive approved records, photos, corrections, terms and completed adapters. Keep Warehouse open until sync finishes.':'Turn off automatic sync on this PC?'))return go(key,{enabled,confirmed:true});
     return;
   }
   if(key==='syncNow'){
     const choices={};
     for(const [i,c] of s.sync.conflicts.entries()){
       const select=$('#syncChoice'+i);
       if(!select.value){select.focus();error(Error('Choose a version for each conflict.'));return}
       choices[c.token]=select.value;
     }
     if(s.sync.conflicts.length&&!confirm('Use the selected versions on this PC and in the shared backup?'))return;
     return go(key,{choices});
   }
   if(transferAction(key)){
     if(tab!=='transfer'||s.transfer!==true)return;
     if(key==='transferDismiss'){transfer.preview=null;render();return}
     if(running(s))return;
     if(key==='transferOut')return go(key,{photos:transfer.photos});
     if(key==='transferPreview')return go(key);
     if(key==='githubPreview'&&s.githubData===true)return go(key);
     if(key==='githubOut'&&s.githubData===true&&confirmBackup(transfer.photos))
       return go(key,{photos:transfer.photos,confirmed:true});
     if(key==='transferIn'&&transfer.preview?.token&&$('#lrTrusted')?.checked)
       return go(key,{token:transfer.preview.token,confirmed:true});
     return;
   }
   if(key==='compareLatest'){
     dataset=s.model.versions.find(v=>v.name===s.training.run)?.name;
     tab='compare';render();modal.scrollTop=0;return
   }
   if(key==='folder')return openFolder();
   if(key==='studio')return modelHelp();
   if(key==='train'){
     const prompt=trainingPrompt(s,choice);
     if(confirm(prompt.message))go('train',{confirmed:true,size:prompt.size});
     return
   }
   if(key==='evaluate')return go(key,{run:selectedSet(s,dataset)});
   if((key==='modelRollback'||key==='disconnectStudio')&&s.model.adapter)dataset=s.model.adapter;
   if(key==='prepare'){
     const version=s.model.versions[Number(value)];
     if(version&&confirm('Check the '+baseFor(version)+' Unsloth base on this PC and download missing files from Hugging Face? This may use several GB of internet data and disk space.'))return go('prepareBase',{run:version.name,confirmed:true});
     return;
   }
   if(key==='load'){
     const version=s.model.versions[Number(value)],run=version?.name;
     if(run&&confirm('Load '+baseFor(version)+' adapter '+run+' for new translations? Existing products stay unchanged.')){dataset=run;go('useAdapter',{run})}
     return
   }
   if(key==='cancelTraining'&&!confirm('Cancel this training run? Completed models will be kept.'))return;
   go(key);
 };
 await go('learning')
}
