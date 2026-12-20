import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWebSearch} from '../web.mjs';
import {productSearch} from '../search.mjs';
import {sourceChoices} from '../link-choice.mjs';
import {discoverBrand} from '../discover.mjs';

const tray={title:'Dental tray',url:'https://supplier.example/products/tray'};
const success={text:'<a class="result__a" href="'+tray.url+'">'+tray.title+'</a>'};
const blocked=status=>Object.assign(Error('Untrusted search provider response'),{status});

test('One HTTP 202 pauses subsequent searches but leaves direct and catalogue links usable',async()=>{
  let calls=0,now=0;
  const service=createWebSearch({envKey:'',clock:()=>now,read:async()=>{
    if(++calls===1)throw blocked(202);
    return success;
  }});
  const {search}=service;
  const first=await productSearch({query:'Dental tray'},{search});
  assert.equal(first.fallback,'google');
  assert.match(first.warning,/temporarily paused.*Google.*paste/);
  assert.doesNotMatch(first.warning,/HTTP 202|html\.duckduckgo/);
  assert.equal(service.status().paused,true);
  await assert.rejects(sourceChoices('Dental mirror',{search}),e=>e.fallback==='google');
  const brand=await discoverBrand({brand:'Example Dental'},{search});
  assert.equal(brand.fallback,'google');
  assert.equal(brand.items.length,0);
  assert.match(brand.warning,/paused.*Google.*catalogue/);
  assert.equal((await sourceChoices(tray.url,{search}))[0].url,tray.url);
  const read=async url=>({url,text:'<a href="/en/products/equipment/dental-suction-units/silent-xs">SILENT XS</a>'});
  const [match]=await sourceChoices('Renfert lay:art crystal',{search,read});
  assert.match(match.url,/^https:\/\/www\.renfert\.com\/.*\/lay-art-crystal$/);
  assert.equal(calls,1);
  now=30*60_000;
  assert.deepEqual(await search('Dental tray','product'),[tray]);
  assert.equal(calls,2);
});

test('Challenges and Retry-After are respected. Empty results alone do not pause search',async()=>{
  let calls=0,now=0;
  const service=createWebSearch({envKey:'',clock:()=>now,read:async()=>{
    if(++calls===1)return {text:'<title>Just a moment</title>'};
    if(calls===2)throw Object.assign(blocked(429),{retryAfterMs:2_000_000});
    if(calls===3)return {text:'No results'};
    return success;
  }});
  const attempt=()=>service.search('Dental tray','product');
  await assert.rejects(attempt(),/temporarily paused/);
  await assert.rejects(attempt(),/temporarily paused/);
  assert.equal(calls,1);
  now=1_800_000;
  await assert.rejects(attempt(),/temporarily paused/);
  now+=1_900_000;
  await assert.rejects(attempt(),/temporarily paused/);
  assert.equal(calls,2);
  now+=100_000;
  await assert.rejects(attempt(),e=>e.fallback==='google');
  assert.equal(service.status().paused,false);
  assert.deepEqual(await attempt(),[tray]);
});

test('Session credentials go only in the Brave header. Resetting preserves a prior DuckDuckGo pause',async()=>{
  const requests=[];
  const key='unit-test-token';
  const service=createWebSearch({envKey:'',read:async(url,headers)=>{
    requests.push({url,headers});
    if(!headers)throw blocked(202);
    if(headers['X-Subscription-Token']===key)
      throw Object.assign(Error('Rejected '+key),{status:401});
    const reflected={title:'Unexpected response',url:'https://shop.example/'+headers['X-Subscription-Token']};
    return {text:JSON.stringify({web:{results:[reflected,tray]}})};
  }});
  const attempt=()=>service.search('Dental tray & mirror','product');
  await assert.rejects(attempt(),/paused/);
  assert.throws(()=>service.configure('fake\nvalue'),/key/);
  assert.deepEqual(service.configure(key),{provider:'Brave',sessionKey:true,paused:false});
  await assert.rejects(attempt(),e=>e.fallback==='google'&&/rejected the key/.test(e.message)&&!e.message.includes(key));
  assert.equal(service.status().paused,true);
  assert.equal(service.configure('replacement').paused,false);
  assert.deepEqual(await attempt(),[tray]);
  assert.deepEqual(service.configure(''),{provider:'DuckDuckGo',sessionKey:false,paused:true});
  await assert.rejects(attempt(),/paused/);
  assert.equal(requests.length,3);
  assert.equal(requests[0].headers,undefined);
  assert.equal(requests[1].headers['X-Subscription-Token'],key);
  assert.equal(requests[2].headers['X-Subscription-Token'],'replacement');
  for(const {url} of requests.slice(1)){
    assert.equal(new URL(url).origin,'https://api.search.brave.com');
    assert.equal(new URL(url).searchParams.get('q'),'Dental tray & mirror');
    assert.equal(url.includes(key),false);
  }
});

test('Clearing the session override restores an existing environment key',async()=>{
  const keys=[];
  const service=createWebSearch({envKey:'environment',read:async(url,headers)=>{
    keys.push(headers['X-Subscription-Token']);
    return {text:JSON.stringify({web:{results:[tray]}})};
  }});
  service.configure('session');
  await service.search('Dental tray','product');
  assert.deepEqual(service.configure(''),{provider:'Brave',sessionKey:false,paused:false});
  await service.search('Dental tray','product');
  assert.deepEqual(keys,['session','environment']);
});
