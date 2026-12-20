// Shared by the local server and the browser so the preview matches the submitted terms.
// These are search synonyms only. They never become claims in the saved product record.
const dentalTerms=[
  [/\b(?:dental )?(?:micro ?brush(?:es)?|micro ?applicators?|applicator brushes?)\b/gi,'涂药棒'],
  [/\b(?:sterili[sz]ation|autoclave|sterile) (?:pouch(?:es)?|bags?)\b/gi,'灭菌袋'],
  [/\b(?:sterili[sz]ation|autoclave) rolls?\b/gi,'灭菌卷袋'],
  [/\b(?:saliva ejectors?|saliva suction tubes?)\b/gi,'吸唾管'],
  [/\b(?:suction tubes?|suction tips?|aspirator tips?)\b/gi,'吸引管'],
  [/\b(?:air[ -]?water|three[ -]?way|3[ -]?way) syringe tips?\b/gi,'三用枪头'],
  [/\b(?:glass mixing (?:slabs?|plates?|trays?)|mixing glass)\b/gi,'玻璃调拌板'],
  [/\b(?:porcelain|ceramic) (?:mixing )?(?:trays?|palettes?)\b/gi,'调瓷板'],
  [/\b(?:mixing tips?|mixing nozzles?)\b/gi,'混合头'],
  [/\b(?:impression trays?|dental trays?)\b/gi,'印模托盘'],
  [/\bimpression materials?\b/gi,'印模材料'],
  [/\b(?:mouth|dental) mirrors?\b/gi,'口镜'],
  [/\b(?:cheek|lip|mouth) retractors?\b/gi,'开口器'],
  [/\b(?:dental )?bibs?\b/gi,'牙科围巾'],
  [/\b(?:barrier|protective) films?\b/gi,'保护膜'],
  [/\b(?:cotton rolls?|cotton wool rolls?)\b/gi,'棉卷'],
  [/\b(?:cotton pellets?|cotton balls?)\b/gi,'棉球'],
  [/\b(?:cotton swabs?|cotton buds?)\b/gi,'棉签'],
  [/\b(?:gauze pads?|gauze swabs?|gauze)\b/gi,'纱布'],
  [/\b(?:rubber|dental) dams?\b/gi,'橡皮障'],
  [/\b(?:gingival )?retraction cords?\b/gi,'排龈线'],
  [/\b(?:dental )?floss\b/gi,'牙线'],
  [/\binterdental brush(?:es)?\b/gi,'牙间刷'],
  [/\b(?:diamond burs?|diamond drills?)\b/gi,'金刚砂车针'],
  [/\b(?:tungsten )?carbide burs?\b/gi,'钨钢车针'],
  [/\b(?:dental )?burs?\b/gi,'车针'],
  [/\b(?:polishing|polisher) (?:discs?|disks?)\b/gi,'抛光片'],
  [/\bpolishing paste\b/gi,'抛光膏'],
  [/\b(?:root canal|endo(?:dontic)?) files?\b/gi,'根管锉'],
  [/\b(?:composite resin|resin composite|composites?)\b/gi,'复合树脂'],
  [/\b(?:zirconia|zro2) (?:discs?|disks?|blocks?|blanks?)\b/gi,'氧化锆瓷块'],
  [/\b(?:shade guides?|shade tabs?)\b/gi,'比色板'],
  [/\b(?:mouth rinsing cups?|rinsing cups?|paper cups?)\b/gi,'漱口杯'],
  [/\b(?:denture|retainer|aligner) (?:box(?:es)?|cases?)\b/gi,'假牙盒'],
  [/\borthodontic brackets?\b/gi,'正畸托槽'],
  [/\b(?:dental )?(?:wedges?|interdental wedges?)\b/gi,'牙间楔'],
  [/\b(?:dental )?handpieces?\b/gi,'牙科手机'],
  [/\b(?:dental )?curing lights?\b/gi,'光固化机'],
  [/\b(?:nitrile gloves?)\b/gi,'丁腈手套'],
  [/\b(?:stainless steel)\b/gi,'不锈钢'],
  [/\b(?:non[ -]?woven)\b/gi,'无纺布'],
  [/\b(?:disposable|single[ -]use)\b/gi,'一次性'],
  [/\bself[ -]seal(?:ing)?\b/gi,'自封'],
  [/\bplastic\b/gi,'塑料'],[/\bsilicone\b/gi,'硅胶'],[/\btransparent\b/gi,'透明'],
  [/\bblue\b/gi,'蓝色'],[/\bwhite\b/gi,'白色'],[/\bpink\b/gi,'粉色'],
  [/\bdental\b/gi,'牙科'],[/\b(?:orthodontic|ortho)\b/gi,'正畸'],
  [/(\d+)\s*(?:pieces?|pcs?)\b/gi,'$1个'],[/\b(?:box|boxes)\b/gi,'盒'],[/\b(?:bag|bags)\b/gi,'袋'],
  [/\b(?:packs?|packets?)\b/gi,'包']
];
const zhTerms=v=>dentalTerms.reduce((s,[re,word])=>s.replace(re,word),v);
const clean=v=>String(v??'').normalize('NFKC').replace(/\s+/g,' ').trim();
export function buildPhrase(input){
  const term=clean(input.query),brand=clean(input.brand),ref=clean(input.ref),size=clean(input.size),pack=clean(input.packaging);
  const chinese=input.language==='zh'||(input.language!=='en'&&/\p{Script=Han}/u.test(term+brand+pack));
  const product=chinese?zhTerms(term):term;
  const context=chinese?(/牙科|口腔|齿科/.test(product)?'':'牙科'):(/dental|orthodontic|dentistry/i.test(product)?'':'dental');
  const phrase=[brand,product,ref,size,chinese?zhTerms(pack):pack,context].filter(Boolean).join(' ');
  return {phrase,chinese};
}

export async function findProducts(chosen,initial={}){
  const {api,esc,modal,popup,resultLink}=await import('./common.js');
  const {googleURL,insideBrowser,pickSource,safeURL}=await import('./source.js');
  if(typeof initial==='string')initial={query:initial};
  popup('Find a product',
    '<div class="ps-panel"><p>Use the product name, a reference number or a public product link. A brand is optional.</p>'+
    '<form id="psForm"><label>Product or HTTPS link<input name="query" maxlength="2048" placeholder="Disposable microbrush or 一次性涂药棒"></label>'+
    '<div class="ps-filters"><label>Brand (optional)<input name="brand" maxlength="50" placeholder="Any manufacturer"></label>'+
    '<label>Reference / model<input name="ref" maxlength="50" placeholder="REF or model number"></label>'+
    '<label>Size or dimensions<input name="size" maxlength="40" placeholder="90 × 260 mm"></label>'+
    '<label>Packaging<input name="packaging" maxlength="40" placeholder="100 pcs / box"></label>'+
    '<label>Search language<select name="language"><option value="auto">Automatic</option><option value="zh">Chinese · 中文</option><option value="en">English</option></select></label>'+
    '<button type="button" data-ps-demo>Try a Chinese example</button></div>'+
    '<div class="ps-preview" hidden><small></small><b></b></div>'+
    '<div class="ps-actions"><button type="submit" class="primary">Search Google</button><button type="button" data-ps-quick>Quick results</button></div></form>'+
    '<div class="ps-links"></div><div class="ps-status" role="status"></div>'+
    '<div class="ps-assist" hidden><button type="button" data-ps-retry class="primary">Search Google</button>'+
    '<span>or</span><input type="url" data-ps-link aria-label="Paste a supplier product link" maxlength="2048" autocomplete="off" placeholder="Paste supplier link">'+
    '<button type="button" data-ps-use>Use link</button></div><div class="ps-items"></div></div>');
  const panel=modal.querySelector('.ps-panel'),form=panel.querySelector('form'),fields=form.elements;
  const submit=panel.querySelector('button[type=submit]'),links=panel.querySelector('.ps-links'),preview=panel.querySelector('.ps-preview');
  const results=panel.querySelector('.ps-items'),status=panel.querySelector('.ps-status'),filters=panel.querySelector('.ps-filters');
  const quick=panel.querySelector('[data-ps-quick]');
  const assist=panel.querySelector('.ps-assist'),supplier=panel.querySelector('[data-ps-link]');
  const retry=panel.querySelector('[data-ps-retry]');
  const owns=()=>modal.open&&panel.isConnected;
  const values=()=>Object.fromEntries(new FormData(form));
  let request=0;
  function change(){
    request++;
    assist.hidden=true;
    supplier.value='';
    const x=values(),direct=/^[a-z][\w+.-]*:\/\//i.test(x.query.trim());
    const term=!!(x.query.trim()||x.ref.trim()),{phrase,chinese}=buildPhrase(x);
    filters.hidden=direct;preview.hidden=direct||!term;links.hidden=preview.hidden;
    submit.textContent=direct?'Use product link':'Search Google';submit.disabled=!term;
    quick.textContent=direct?'Open in browser':'Quick results';quick.disabled=!term;
    status.textContent='';results.replaceChildren();links.replaceChildren();
    if(preview.hidden)return;
    preview.querySelector('small').textContent=chinese?'Chinese query · edit any field to refine':'Search query';
    preview.querySelector('b').textContent=phrase;
    const q=encodeURIComponent(phrase);
    links.innerHTML='<small>'+(insideBrowser()?'Choose a supplier in Google, then select Use this page. Highlight a description first to import just that text.':'Google opens in a new tab. Paste the supplier URL into the product field above.')+'</small>'+
      '<span>Other options</span>'+resultLink(googleURL(phrase),'External Google')+resultLink(googleURL(phrase,true),'Google Images')+
      resultLink('https://www.bing.com/search?q='+q,'Bing')+(chinese?resultLink('https://www.baidu.com/s?wd='+q,'Baidu'):'');
  }
  form.addEventListener('input',change);
  form.addEventListener('change',e=>{if(e.target.tagName==='SELECT')change()});
  async function browse(){
    const x=values(),id=++request;
    try{
      const url=filters.hidden?x.query.trim():googleURL(buildPhrase(x).phrase);
      status.textContent=insideBrowser()?'Choose the product in the browser window.':'Paste the supplier URL in the product field above.';
      const page=await pickSource(url);
      if(owns()&&id===request){
        if(page)chosen(page.url,page.title,page);
        else if(insideBrowser())status.textContent='';
        else if(!assist.hidden){status.textContent='Paste the supplier link below, then choose Use link.';supplier.focus()}
      }
    }catch(e){if(owns()&&id===request)status.textContent=e.message}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    if(!submit.disabled)return filters.hidden?resultsHere():browse();
  };
  quick.onclick=()=>filters.hidden?browse():resultsHere();
  retry.onclick=()=>browse();
  function useLink(){
    let url;
    try{url=safeURL(supplier.value.trim())}
    catch(err){status.textContent=err.message;supplier.focus();return}
    request++;
    chosen(url,'');
  }
  panel.querySelector('[data-ps-use]').onclick=useLink;
  supplier.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();useLink()}};
  async function resultsHere(){
    const id=++request;
    quick.disabled=submit.disabled=true;
    assist.hidden=true;
    status.textContent=filters.hidden?'Checking the link…':'Searching product pages…';
    results.replaceChildren();
    try{
      const response=await api('productSearch',values());
      if(!owns()||id!==request)return;
      if(response.direct){chosen(response.direct,'');return}
      status.textContent=response.warning||'';
      if(!response.items?.length){
        status.textContent=/html\.duckduckgo\.com.*HTTP 202/i.test(response.warning||'')?
          'Quick results are unavailable. Your search terms are ready for Google.':response.warning||'No matching results. Try Google or paste a supplier link.';
        assist.hidden=false;
        return;
      }
      results.innerHTML=response.items.map((item,i)=>
        '<div class="ps-result"><div><strong>'+esc(item.title)+'</strong><br>'+resultLink(item.url)+
        (item.matched.length?'<small>Title mentions '+esc(item.matched.join(' · '))+'</small>':'')+
        '</div><button type="button" data-ps-pick="'+i+'">Review</button></div>').join('');
      results.querySelectorAll('button').forEach(button=>button.onclick=()=>{
        const row=response.items[Number(button.dataset.psPick)];
        if(owns()&&id===request)chosen(row.url,row.title);
      });
    }catch(err){if(owns()&&id===request){status.textContent=err.message;assist.hidden=filters.hidden}}
    finally{if(owns()&&id===request)quick.disabled=submit.disabled=false}
  };
  function fill(x){
    fields.query.value=x.query??x.title??'';
    for(const k of ['brand','ref','size','packaging'])fields[k].value=x[k]??'';
    fields.language.value=['zh','en'].includes(x.language)?x.language:'auto';
    change();fields.query.focus();
  }
  panel.querySelector('[data-ps-demo]').onclick=()=>fill({query:'Self-seal sterilization pouches',size:'90 × 260 mm',packaging:'200 pcs / box',language:'zh'});
  fill(initial);modal.scrollTop=0;
}
