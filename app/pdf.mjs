// One local worker per open document. Bytes enter over stdin, never as command
// arguments or filenames. The worker accepts only zero-based integer pages.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, dirname, isAbsolute } from 'node:path';

const maxBytes=60*1024*1024, maxPNG=32*1024*1024, maxText=256000;
const readError='Cannot open this PDF. Check for a password, damaged file or unsupported PDF.';
const rendererError='Local PDF rendering is unavailable. Use Windows 10/11 with Windows PowerShell or a local Python with pypdfium2 and Pillow.';
const pageError='Could not render this page. Close the PDF and try opening it again.';

// Protocol: 32-bit LE lengths. Emit count, then [text length, PNG length,
// UTF-8 text, PNG] on every page request. Never run embedded PDF actions.
const python=String.raw`
import sys, io, math, struct
try:
    import pypdfium2 as pdf
    from PIL import Image
except Exception:
    sys.exit(10)
source=sys.stdin.buffer
sink=sys.stdout.buffer
def number():
    b=source.read(4)
    if len(b)!=4: sys.exit(0)
    return struct.unpack("<I",b)[0]
try:
    doc=pdf.PdfDocument(source.read(number()))
    sink.write(struct.pack("<I",len(doc)))
    sink.flush()
except Exception:
    sys.exit(11)
while True:
    idx=number()
    page=doc[idx]
    try:
        width,height=page.get_size()
        if not all(math.isfinite(x) and x>0 for x in (width,height)): sys.exit(12)
        text=b""
        try:
            lines=page.get_textpage()
            try:
                text=lines.get_text_range(0,min(lines.count_chars(),60000)).encode("utf-8",errors="replace")
            finally:
                lines.close()
        except Exception:
            pass
        scale=2600.0/max(width,height)
        if not math.isfinite(scale) or scale<=0: sys.exit(12)
        bmp=page.render(scale=scale,draw_annots=False)
        try:
            result=io.BytesIO()
            bmp.to_pil().save(result,format="PNG",compress_level=2)
            data=result.getbuffer()
            sink.write(struct.pack("<II",len(text),len(data)))
            sink.write(text)
            sink.write(data)
            sink.flush()
        finally:
            bmp.close()
    finally:
        page.close()
`;

// Windows.Data.Pdf ships with Windows 10 and 11. This path needs no Python.
// Windows.Data.Pdf renders the visual page but has no selectable-text API.
const native=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
try {
 Add-Type -AssemblyName System.Runtime.WindowsRuntime
 [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime] | Out-Null
 [Windows.Data.Pdf.PdfPageRenderOptions,Windows.Data.Pdf,ContentType=WindowsRuntime] | Out-Null
 [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
 [Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
 $methods=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1}
 $load=($methods | Where-Object {$_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'} | Select-Object -First 1).MakeGenericMethod([Windows.Data.Pdf.PdfDocument])
 $render=$methods | Where-Object {$_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'} | Select-Object -First 1
 $reader=[System.IO.BinaryReader]::new([Console]::OpenStandardInput())
 $writer=[System.IO.BinaryWriter]::new([Console]::OpenStandardOutput())
 $file=[System.IO.MemoryStream]::new($reader.ReadBytes($reader.ReadInt32()),$false)
 $stream=[System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($file)
} catch {exit 10}
try {
 $pending=[Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($stream)
 $doc=$load.Invoke($null,@($pending)).GetAwaiter().GetResult()
 $writer.Write([int]$doc.PageCount)
 $writer.Flush()
} catch {exit 11}
while ($true) {
 try {$index=$reader.ReadInt32()} catch {break}
 try {
  $page=$doc.GetPage([uint32]$index)
  $options=New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $size=$page.Size
  $scale=2600.0/[Math]::Max([double]$size.Width,[double]$size.Height)
  $options.DestinationWidth=[uint32][Math]::Max(1.0,[Math]::Round($size.Width*$scale))
  $options.DestinationHeight=[uint32][Math]::Max(1.0,[Math]::Round($size.Height*$scale))
  $output=New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $job=$page.RenderToStreamAsync($output,$options)
  $null=$render.Invoke($null,@($job)).GetAwaiter().GetResult()
  $output.Seek(0)
  $png=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($output)
  $writer.Write([int]0)
  $writer.Write([int]$output.Size)
  $png.CopyTo($writer.BaseStream)
  $writer.Flush()
  $png.Dispose()
  $page.Dispose()
 } catch {exit 12}
}
`;

function engines(){
  const available=[];
  const custom=process.env.OY_PDF_PYTHON;
  const bundled=join(dirname(process.execPath),'..','..','python','python.exe');
  // Only look next to the signed Codex runtime or at a configured interpreter.
  const py=custom||(/\\WindowsApps\\OpenAI\.CodexPrimaryRuntime[^\\]+\\dependencies\\node\\bin\\node\.exe$/i.test(process.execPath)?bundled:'');
  if(py&&isAbsolute(py)&&existsSync(py))available.push([py,['-I','-B','-u','-c',python],'PDFium']);
  if(process.platform==='win32'){
    const ps=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    if(existsSync(ps))available.push([ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',native],'Windows PDF']);
  }
  return available;
}
function number(n){const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
function worker([file,args,name],onStop,deadline,idleLimit) {
  const child=spawn(file,args,{windowsHide:true,stdio:['pipe','pipe','ignore'],shell:false,
    env:{SystemRoot:process.env.SystemRoot,Path:process.env.PATH,USERPROFILE:process.env.USERPROFILE,TEMP:process.env.TEMP,TMP:process.env.TMP,LOCALAPPDATA:process.env.LOCALAPPDATA}});
  let active,stopped=false,timeout,idle;
  function stop(error){
    if(stopped)return;
    stopped=true;
    clearTimeout(idle);clearTimeout(timeout);
    child.stdin.destroy();
    if(child.exitCode===null)child.kill();
    if(active)active.reject(error||new Error('PDF closed. Open it again to continue.'));
    active=null;
    onStop()
  }
  child.once('error',()=>stop(new Error(rendererError)));
  child.once('close',code=>stop(new Error(code===10?rendererError:active?.opening?readError:pageError)));
  child.stdin.on('error',()=>{}); // Process exit reports the real error.
  child.stdout.on('error',()=>stop(new Error(pageError)));
  child.stdout.on('data',chunk=>{
    const task=active;
    if(!task){stop();return}
    const n=Math.min(task.target.length-task.offset,chunk.length);
    chunk.copy(task.target,task.offset,0,n);task.offset+=n;
    if(task.offset!==task.target.length)return;
    let result;
    if(task.opening){
      const count=task.target.readUInt32LE(0);
      if(count<1||count>10000||chunk.length!==n){stop(new Error('Choose a PDF with 1 to 10,000 pages.'));return}
      result={count,engine:name};
    }else{
      if(!task.payload){
        task.text=task.target.readUInt32LE(0);
        const png=task.target.readUInt32LE(4);
        if(task.text>maxText||png<33||png>maxPNG){stop(new Error(pageError));return}
        task.target=Buffer.alloc(task.text+png);task.payload=true;task.offset=0;
        if(chunk.length-n>task.target.length){stop(new Error(pageError));return}
        task.offset=chunk.copy(task.target,0,n);
        if(task.offset!==task.target.length)return
      }else if(n!==chunk.length){stop(new Error(pageError));return}
      const data=task.target.subarray(task.text);
      const width=data.readUInt32BE(16),height=data.readUInt32BE(20);
      if(data.toString('hex',0,8)!=='89504e470d0a1a0a'||!width||!height||Math.max(width,height)>2604){
        stop(new Error(pageError));return
      }
      result={width,height,url:'data:image/png;base64,'+data.toString('base64'),text:task.target.toString('utf8',0,task.text).replace(/\0/g,'')};
    }
    active=null;clearTimeout(timeout);
    idle=setTimeout(()=>stop(),idleLimit);idle.unref();
    task.resolve(result)
  });
  function send(value,opening=false){
    return new Promise((resolve,reject)=>{
      if(stopped)return reject(new Error('PDF expired. Open the file again.'));
      if(active)return reject(new Error('Wait for the current page to finish.'));
      clearTimeout(idle);
      active={opening,resolve,reject,target:Buffer.alloc(opening?4:8),offset:0};
      timeout=setTimeout(()=>stop(new Error('PDF processing timed out. Try a smaller document.')),deadline);
      if(opening){child.stdin.write(number(value.length));child.stdin.write(value)}
      else child.stdin.write(number(value))
    })
  }
  return {send,stop}
}

export function createPDF({deadline=45000,idleLimit=15*60_000}={}){
  const docs=new Map();
  let disposed=false;
  return {
    async open(bytes){
      if(disposed)throw new Error('PDF reader closed.');
      if(!Buffer.isBuffer(bytes)||bytes.length>maxBytes||!bytes.subarray(0,1024).includes('%PDF-'))
        throw new Error('Choose a PDF up to 60 MB.');
      if(docs.size>=2)throw new Error('Close another open PDF before adding one.');
      const id=randomUUID();
      let error=new Error(rendererError);
      for(const engine of engines()){
        const session=worker(engine,()=>docs.delete(id),deadline,idleLimit);
        docs.set(id,session);
        try{
          const meta=await session.send(bytes,true);
          session.count=meta.count;
          return {id,...meta}
        }catch(e){
          session.stop();error=e;
          if(disposed||e.message.includes('timed out'))break;
        }
      }
      throw error
    },
    async page({id,index}){
      const session=docs.get(id);
      if(!session?.count)throw new Error('PDF closed or expired. Open the file again.');
      if(!Number.isInteger(index)||index<0||index>=session.count)throw new Error('Invalid PDF page number.');
      return session.send(index)
    },
    close({id}){docs.get(id)?.stop();return {ok:true}},
    dispose(){disposed=true;for(const session of docs.values())session.stop()}
  }
}
