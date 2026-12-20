import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {existsSync} from 'node:fs';

const unavailable='Windows OCR is unavailable. Use Windows 10 or 11 with Windows PowerShell and a language pack, or enter the printed facts manually.';
const noLanguage='That OCR language is unavailable. Install its OCR language pack in Windows language settings or choose an installed language.';
const badImage='Windows could not decode this supplier photo. Try another JPEG or PNG. WebP requires its Windows codec.';
const failed='Could not read the label. Try a clearer supplier photo or enter the printed facts manually.';

// Windows PowerShell 5.1 exposes the WinRT APIs on Windows 10/11. The
// command is constant. Only length-prefixed data passes through stdin.
// The native decoder reads bytes directly, never a filename or URI.
const native=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
  [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.BitmapTransform,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
  $operation=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'} | Select-Object -First 1
  function Wait-Result($operationTask,[type]$resultType) {
    return $operation.MakeGenericMethod($resultType).Invoke($null,@($operationTask)).GetAwaiter().GetResult()
  }
  $reader=[System.IO.BinaryReader]::new([Console]::OpenStandardInput())
  $language=[System.Text.Encoding]::ASCII.GetString($reader.ReadBytes($reader.ReadInt32()))
  $length=$reader.ReadInt32()
  $available=[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
  $reply=@{text='';language='';languages=@(foreach($entry in $available){@{tag=$entry.LanguageTag;name=$entry.DisplayName}})}
  if ($length -gt 0) {
    $bytes=$reader.ReadBytes($length)
    if ($bytes.Length -ne $length) {exit 12}
    $engine=$null
    if ($language -eq 'auto') {
      $engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
      if ($null -eq $engine -and $available.Count -gt 0) {
        $engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($available[0])
      }
    } else {
      foreach ($entry in $available) {
        if ($entry.LanguageTag -eq $language) {
          $engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($entry)
          break
        }
      }
    }
    if ($null -eq $engine) {exit 11}
    $reply.language=$engine.RecognizerLanguage.LanguageTag
    try {
      $file=[System.IO.MemoryStream]::new($bytes,$false)
      $stream=[System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($file)
      $decoder=Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $w=[double]$decoder.PixelWidth
      $h=[double]$decoder.PixelHeight
      $max=[Math]::Max($w,$h)
      if ($w -lt 1 -or $h -lt 1 -or $max -gt 16000 -or $w*$h -gt 50000000) {exit 13}
      $limit=[Math]::Min(3600.0,[double][Windows.Media.Ocr.OcrEngine]::MaxImageDimension)
      $scale=[Math]::Min($limit/$max,[Math]::Max(1.0,[Math]::Min(2.0,1500.0/$max)))
      $transform=[Windows.Graphics.Imaging.BitmapTransform]::new()
      $transform.ScaledWidth=[uint32][Math]::Max(1.0,[Math]::Round($w*$scale))
      $transform.ScaledHeight=[uint32][Math]::Max(1.0,[Math]::Round($h*$scale))
      $job=$decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore,$transform,[Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,[Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)
      $bitmap=Wait-Result $job ([Windows.Graphics.Imaging.SoftwareBitmap])
    } catch { exit 12 }
    try {
      $recognized=Wait-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $reply.text=(@(foreach ($line in $recognized.Lines){$line.Text}) -join [char]10).Trim()
      if ($reply.text.Length -gt 32000){exit 14}
    } finally {
      $bitmap.Dispose()
      $stream.Dispose()
    }
  }
  $result=[System.Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $reply -Depth 4 -Compress))
  $sink=[Console]::OpenStandardOutput()
  $sink.Write($result,0,$result.Length)
  $sink.Flush()
} catch {exit 10}
`;
const tag=/^(?:[a-z]{2,3})(?:-[a-z0-9]{1,8})*$/i;

async function recognize(bytes,language){
  const executable=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  if(process.platform!=='win32'||!existsSync(executable))throw Error(unavailable);
  const request=Buffer.alloc(8+language.length);
  request.writeInt32LE(language.length);
  request.write(language,4,'ascii');
  request.writeInt32LE(bytes.length,4+language.length);
  return new Promise((resolve,reject)=>{
    const child=execFile(executable,['-NoLogo','-NoProfile','-NonInteractive','-Command',native],{
      windowsHide:true,timeout:20000,maxBuffer:256*1024,encoding:'utf8',
      env:{SystemRoot:process.env.SystemRoot,Path:process.env.PATH,USERPROFILE:process.env.USERPROFILE,
        TEMP:process.env.TEMP,TMP:process.env.TMP,LOCALAPPDATA:process.env.LOCALAPPDATA}
    },(error,out)=>{
      if(error){
        const messages={10:unavailable,11:noLanguage,12:badImage,13:'This photo is too large for OCR. Choose a smaller supplier image.',14:'Too much text on the photo. Choose a closer view of the label.'};
        return reject(Error(error.killed?'Windows OCR timed out. Retry with a smaller supplier photo.':messages[error.code]||failed));
      }
      try {
        const result=JSON.parse(out);
        if(typeof result.text!=='string'||typeof result.language!=='string'||!Array.isArray(result.languages))throw Error();
        resolve(result);
      }catch{reject(Error(failed))}
    });
    child.stdin.on('error',()=>{}); // Process exit reports the relevant decoder error.
    child.stdin.write(request);
    child.stdin.end(bytes);
  });
}

export async function ocrLanguages(){
  return (await recognize(Buffer.alloc(0),'auto')).languages;
}

export async function readLabel(bytes,language='auto'){
  if(!Buffer.isBuffer(bytes)||bytes.length<16||bytes.length>8000000)
    throw Error('Use a supplier photo up to 8 MB.');
  if(language!=='auto'&&(typeof language!=='string'||language.length>40||!tag.test(language)))throw Error(noLanguage);
  if(!(bytes.readUIntBE(0,3)===0xffd8ff&&bytes.readUInt16BE(bytes.length-2)===0xffd9||
       bytes.length>=33&&bytes.toString('hex',0,8)==='89504e470d0a1a0a'&&bytes.toString('ascii',12,16)==='IHDR'||
       bytes.length>=20&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.readUInt32LE(4)+8===bytes.length&&
       /^WEBPVP8[ XL]$/.test(bytes.toString('ascii',8,16))))throw Error(badImage);
  return recognize(bytes,language);
}
