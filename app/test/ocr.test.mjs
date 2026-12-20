import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {ocrLanguages,readLabel} from '../ocr.mjs';

const windows={skip:process.platform!=='win32'};
const fake=Buffer.from('not-a-supplier-image-<svg>');

test('OCR rejects oversized, unsupported inputs and invalid language names before launch',async()=>{
  for(const input of [null,{},'https://example.org/data.jpg',Buffer.alloc(5),Buffer.alloc(8000001)])
    await assert.rejects(readLabel(input),/8 MB/);
  await assert.rejects(readLabel(fake),/decode/);
  for(const bad of [null,[],false,'','auto; exit','en-US\n','a'.repeat(90)])
    await assert.rejects(readLabel(fake,bad),/language/);
});

// Keep both the label generator and the recognizer in memory. No warehouse
// photos, production data or network access are needed.
function label(format){
  const ps=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const generate=String.raw`
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Drawing
    $canvas=[System.Drawing.Bitmap]::new(1000,240)
    $g=[System.Drawing.Graphics]::FromImage($canvas)
    $g.Clear([System.Drawing.Color]::White)
    $font=[System.Drawing.Font]::new('Arial',46)
    $g.DrawString('DENTAL MATERIAL',$font,[System.Drawing.Brushes]::Black,30,20)
    $g.DrawString('Volume 25 ml',$font,[System.Drawing.Brushes]::Black,30,125)
    $buf=[System.IO.MemoryStream]::new()
    $canvas.Save($buf,[System.Drawing.Imaging.ImageFormat]::`+format+String.raw`)
    $buf.WriteTo([Console]::OpenStandardOutput())
  `;
  return execFileSync(ps,['-NoProfile','-NonInteractive','-Command',generate],{windowsHide:true,timeout:15000});
}

test('Windows OCR detects the English synthetic packaging label in PNG and JPEG',windows,async t=>{
  const langs=await ocrLanguages();
  assert.ok(langs.every(l=>l.tag&&l.name));
  const english=langs.find(l=>/^en\b/i.test(l.tag));
  if(!english){t.skip('No English Windows OCR language installed');return}
  for(const format of ['Png','Jpeg']){
    const image=label(format);
    const result=await readLabel(image,format==='Png'&&langs.length===1?'auto':english.tag);
    t.diagnostic(format+' · '+result.language+' · '+result.text);
    assert.equal(result.language,english.tag);
    assert.deepEqual(result.languages,langs);
    assert.match(result.text,/DENTAL MATERIAL/i);
    assert.match(result.text,/25\s*ml/i);
  }
});
test('An uninstalled language and corrupt label return specific errors',windows,async()=>{
  const bytes=Buffer.alloc(40);
  bytes.write('89504e470d0a1a0a','hex');bytes.write('IHDR',12);
  await assert.rejects(readLabel(bytes,'zz-ZZ'),/language/);
  if((await ocrLanguages()).length)await assert.rejects(readLabel(bytes),/decode/);
});
