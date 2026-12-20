import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { inspect, searchWeb } from './web.mjs';
export const here=import.meta.dirname;
export const now=()=>new Date().toISOString();
export function write(path, data) {
  const temp=path+'.'+randomUUID()+'.tmp';
  writeFileSync(temp,data,{encoding:'utf8',flush:true});
  renameSync(temp,path);
}
export function database(dir,filename,initial) {
  mkdirSync(dir,{recursive:true});
  const path=join(dir,filename);
  let state=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):initial;
  if(!existsSync(path))write(path,JSON.stringify(state,null,2));
  return {get:()=>structuredClone(state),update(fn){
    const next=structuredClone(state);
    const result=fn(next);
    write(path,JSON.stringify(next,null,2));state=next;
    return result
  }}
}
export function start(app,mode,port,ready) {
  const origin='http://127.0.0.1:'+port;
  const files={'/':['index.html','text/html'],'/app.js':[mode+'.js','text/javascript'],'/style.css':['style.css','text/css'],'/common.js':['common.js','text/javascript']};
  const token=randomUUID();
  files['/brand.js']=['brand.js','text/javascript'];
  files['/brand.css']=['brand.css','text/css'];
  files['/review.css']=['review.css','text/css'];
  const modules=['gallery','paste','crop','library','learning','pdf','search','exporter','pack'];
  for (const mod of ['quality','renderer','source',...modules]) files['/'+mod+'.js']=[mod+'.js','text/javascript'];
  for (const mod of modules) files['/'+mod+'.css']=[mod+'.css','text/css'];
  const server=createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    function json(status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
    try{
      if(req.headers.host!=='127.0.0.1:'+port || (req.headers.origin&&req.headers.origin!==origin))return json(403,{error:'Use the local app link.'});
      const photo=/^\/photos\/([0-9a-f]{64})\.(jpg|png|webp)$/.exec(req.url);
      if(req.method==='GET'&&photo){
        const path=join(app.dir,'Photos',photo[1]+'.'+photo[2]);
        if(!existsSync(path))return json(404,{error:'Photo not found.'});
        const contents=readFileSync(path);
        res.writeHead(200,{'Content-Type':'image/'+(photo[2]==='jpg'?'jpeg':photo[2]),'Cross-Origin-Resource-Policy':'same-origin'});
        return res.end(contents);
      }
      if(req.method==='GET' && Object.hasOwn(files,req.url)){
        const [name,type]=files[req.url];
        const page=readFileSync(join(here,'public',name),'utf8');
        res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});
        return res.end(name==='index.html'?page.replaceAll('@MODE@',mode).replaceAll('@TITLE@',app.title):page);
      }
      if(req.method==='GET' && req.url==='/api/state')return json(200,{...app.state(),token,folder:app.dir,search:process.env.BRAVE_SEARCH_API_KEY?'Brave':'DuckDuckGo'});
      if(req.method==='POST'&&req.url==='/api/pdf'){
        if(req.headers['x-local-token']!==token||req.headers.origin!==origin)return json(403,{error:'Reopen the local app.'});
        if(req.headers['content-type']!=='application/pdf')return json(415,{error:'Select a PDF catalogue.'});
        const chunks=[];let size=0;
        for await(const b of req){if((size+=b.length)>60*1024*1024)throw new Error('Choose a PDF up to 60 MB.');chunks.push(b)}
        return json(200,await app.openPDF(Buffer.concat(chunks)));
      }
      if(req.method==='POST'&&req.url==='/api/photo'){
        const type=req.headers['content-type'];
        if(req.headers['x-local-token']!==token||req.headers.origin!==origin)return json(403,{error:'Reopen the local app.'});
        if(!['image/png','image/jpeg','image/webp'].includes(type))return json(415,{error:'Choose a JPEG, PNG or WebP photo.'});
        const chunks=[];let size=0;
        for await(const b of req){if((size+=b.length)>8000000)throw new Error('Choose a photo under 8 MB.');chunks.push(b)}
        return json(200,await app.upload(type,Buffer.concat(chunks)));
      }
      if(req.method!=='POST' || req.url!=='/api')return json(404,{error:'Unknown route.'});
      if(req.headers['x-local-token']!==token || req.headers.origin!==origin || req.headers['content-type']!=='application/json')
        return json(403,{error:'Please reopen the local app to refresh your session.'});
      let body='';
      req.setEncoding('utf8');
      const limit=req.headers['x-source-page']==='1'?6500000:320000;
      for await (const chunk of req){body+=chunk;if(body.length>limit)throw new Error('Request too large.')}
      const {action,...input}=JSON.parse(body);
      if(action==='search')return json(200,await (app.search||searchWeb)(input.query,mode));
      if(action==='inspect')return json(200,await inspect(input.url,mode));
      if(action==='folder' && process.platform==='win32'){
        const proc=spawn(join(process.env.SystemRoot,'explorer.exe'),[app.dir],{detached:true,stdio:'ignore'});
        proc.once('error',()=>{});proc.unref();
        return json(200,{ok:true})
      }
      json(200,await app.act(action,input))
    }catch(e){
      if(e.syscall && e.path) return json(500,{error:'Could not write local files. Check disk space and close any open exported files, then reload.'});
      json(400,{error:e instanceof SyntaxError?'Unrecognized data. Check the source.':e.message})
    }
  });
  server.on('error',err=>{console.error(err.code==='EADDRINUSE'?'Port is in use. If the app is already running, visit '+origin:err.message);process.exitCode=1});
  server.listen(port,'127.0.0.1',()=>{
    console.log(app.title+'  '+origin+'\nData folder: '+app.dir+(process.env.OY_DESKTOP_HOST==='1'?'':'\nKeep this window running. Press Ctrl+C to stop.'));
    ready?.();
    if(process.platform==='win32'&&process.argv.includes('--open')){
      const child=spawn(join(process.env.SystemRoot,'explorer.exe'),[origin],{detached:true,stdio:'ignore'});
      child.on('error',()=>console.log('Open '+origin+' in your browser.'));child.unref()
    }
  });
  return server
}
