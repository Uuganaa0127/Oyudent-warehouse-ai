import test from 'node:test';
import assert from 'node:assert/strict';
import {spellingIssue, pickSource} from '../public/source.js';

test('Mongolian spelling edits preserve package sizes and Latin references',()=>{
 const before='Шүдний сойзз REF A-3, 2.5 мл';
 const after=before.replace('сойзз','сойз');
 assert.equal(spellingIssue(before,after,160),'');
 for(const bad of ['','x'.repeat(1201),after+'\n',after.replace('мл','мг'),after.replace('2.5','25'),after.replace('A-3','A-4')])
   assert.ok(spellingIssue(before,bad,160));
});

test('desktop spell request sends only the chosen text and retrieves plain text',async t=>{
 let receive,request;
 globalThis.window={chrome:{webview:{
   addEventListener:(_,fn)=>receive=fn, removeEventListener:()=>receive=null,
   postMessage:m=>{request=m;receive({data:m.id+'\n'+JSON.stringify({text:'Шүдний сойз'})})}
 }}};
 t.after(()=>delete globalThis.window);
 const url='https://spellcheck.mn/',draft='Шүдний сойзз';
 assert.deepEqual(await pickSource(url,'spell',draft),{text:'Шүдний сойз'});
 assert.deepEqual(request,{id:request.id,mode:'spell',url,draft});
 assert.equal(receive,null);
});
