import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPDF} from '../pdf.mjs';

function fixture(){
 const op='BT /F1 16 Tf 8 100 Td (Synthetic product 12345) Tj ET\n';
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  ...['200 300','300 200'].map(size=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+size+'] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>'),
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Length '+op.length+' >>\nstream\n'+op+'endstream'
 ];
 let pdf='%PDF-1.4\n',offsets='';
 objects.forEach((body,i)=>{
   offsets+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
   pdf+=(i+1)+' 0 obj\n'+body+'\nendobj\n'
 });
 const start=pdf.length;
 pdf+='xref\n0 7\n0000000000 65535 f \n'+offsets+'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
 return Buffer.from(pdf,'ascii')
}
test('PDF rejects non-PDF, empty, oversized and unknown IDs',async()=>{
 const pdf=createPDF();
 await assert.rejects(pdf.open(Buffer.alloc(0)),/Choose a PDF/);
 await assert.rejects(pdf.open(Buffer.from('not printable')),/Choose a PDF/);
 await assert.rejects(pdf.open(Buffer.alloc(60*1024*1024+1)),/Choose a PDF/);
 await assert.rejects(pdf.page({id:'bad',index:0}),/expired/);
 assert.deepEqual(pdf.close({id:'bad'}),{ok:true})
});
test('Render synthetic portrait and landscape pages, validate indices, release on close',{skip:process.platform!=='win32'},async t=>{
 const pdf=createPDF();t.after(()=>pdf.dispose());
 const {id,count,engine}=await pdf.open(fixture());
 t.diagnostic('PDF engine: '+engine);
 assert.equal(count,2);
 await assert.rejects(pdf.page({id,index:-1}),/Invalid/);
 await assert.rejects(pdf.page({id,index:2}),/Invalid/);
 await assert.rejects(pdf.page({id,index:'0'}),/Invalid/);
 for(const index of [0,1,0]){
  const {width,height,url,text}=await pdf.page({id,index});
  assert.ok(Math.max(width,height)>=2048);
  assert.equal(width<height,index===0);
  assert.match(url,/^data:image\/png;base64,iVBOR/);
  if(engine==='PDFium')assert.match(text,/Synthetic product 12345/)
 }
 pdf.close({id});
 await assert.rejects(pdf.page({id,index:1}),/expired/)
});

test('PDF timeouts terminate the worker; disposal during open does not relaunch fallback',{skip:process.platform!=='win32'},async t=>{
 const timeout=createPDF({deadline:1});t.after(()=>timeout.dispose());
 await assert.rejects(timeout.open(fixture()),/timed out/);
 const pdf=createPDF();t.after(()=>pdf.dispose());
 const pending=pdf.open(fixture());
 pdf.dispose();
 await assert.rejects(pending,/closed/);
 await assert.rejects(pdf.open(fixture()),/closed/);
});

test('Two-document cap, idempotent close and idle worker release',{skip:process.platform!=='win32'},async t=>{
 const pdf=createPDF({idleLimit:500});t.after(()=>pdf.dispose());
 const two=Promise.all([pdf.open(fixture()),pdf.open(fixture())]);
 await assert.rejects(pdf.open(fixture()),/Close another/);
 const [first,second]=await two;
 pdf.close(first);pdf.close(first);
 await assert.rejects(pdf.page({id:first.id,index:0}),/expired/);
 await new Promise(resolve=>setTimeout(resolve,650));
 await assert.rejects(pdf.page({id:second.id,index:0}),/expired/);
});
