import {portableSize} from './portable.mjs';
export const defaultID=process.env.UNSLOTH_MODEL||'oyudent-translator';
const defaultURL=process.env.UNSLOTH_BASE_URL||'http://127.0.0.1:18772/v1';
function apiClient(endpoint,key,studio) {
  if(!/^http:\/\/127\.0\.0\.1:\d{2,5}\/v1\/?$/.test(endpoint))throw new Error('Use an API on 127.0.0.1 with /v1.');
  return async function call(route,body){
    const url=new URL(endpoint.replace(/\/$/,'')+route);
    const headers={'Content-Type':'application/json'};
    if(key)headers.Authorization='Bearer '+key;
    const request=async payload=>{
      let res;
      try{res=await fetch(url,{signal:AbortSignal.timeout(payload?160000:4000),redirect:'error',headers,method:payload?'POST':'GET',body:payload?JSON.stringify(payload):undefined})}
      catch{throw new Error('Translator unavailable. Start Unsloth Studio with a loaded model, or run Setup-Translator.cmd and restart.')}
      if(res.status===401||res.status===403)throw new Error('Access denied. Check the Studio API key and port.');
      if(!res.ok){
        if(studio&&payload?.response_format&&[400,422].includes(res.status)&&/response_format|json_object|structured output/i.test((await res.text()).slice(0,4000))){
          const {response_format,...other}=payload;return request(other)
        }
        throw new Error('Translator returned HTTP '+res.status+'. Check the loaded model.')
      }
      return res.json()
    };
    return request(studio&&body?{...body,enable_tools:false,enable_thinking:false}:body)
  }
}
export function provider(override,client=apiClient) {
  const standard={id:defaultID,label:process.env.UNSLOTH_BASE_URL?'Local API':'Portable Qwen3 '+portableSize().toUpperCase(),call:override||client(defaultURL,process.env.UNSLOTH_API_KEY,!!process.env.UNSLOTH_BASE_URL)};
  let current=standard;
  return {
    current:()=>current,
    use(value){current=value},
    reset(){current=standard},
    async connect({port,key,modelID}){
      if(!/^\d{4,5}$/.test(String(port))||Number(port)<1024||Number(port)>65535)throw new Error('Choose the local Studio port from 1024 to 65535.');
      const call=client('http://127.0.0.1:'+port+'/v1',String(key||'').trim(),true);
      const list=await call('/models');
      const loaded=(list?.data||[]).filter(m=>typeof m.id==='string'&&m.id&&m.loaded!==false);
      const selected=modelID?loaded.find(m=>m.id===modelID):loaded.length===1?loaded[0]:null;
      if(!selected){
        if(!loaded.length)throw new Error('Load a local text model in Studio first. Then reconnect.');
        throw new Error('Enter an exact model ID. Available IDs include '+loaded.slice(0,5).map(m=>m.id).join(', '));
      }
      current={id:selected.id,call,label:'Unsloth Studio'};
      return {model:selected.id}
    }
  }
}
