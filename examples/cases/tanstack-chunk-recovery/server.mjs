import http from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';

export async function openFixture(tag) {
  if (!/^(original|patched)-[AB]$/.test(tag)) throw new Error(`Invalid build ${tag}`);
  const dir = path.join(import.meta.dirname,'builds',tag);
  const files = await readdir(path.join(dir,'assets'));
  const fileMap = new Map(files.map(name=>['/assets/'+name, path.join(dir,'assets',name)]));
  const server = http.createServer(async (req,res)=>{
    const { pathname } = new URL(req.url,'http://127.0.0.1');
    const isPage = pathname==='/' || pathname==='/settings';
    const file = isPage ? path.join(dir,'index.html') : fileMap.get(pathname);
    if (!['GET','HEAD'].includes(req.method)) {res.writeHead(405);res.end();return;}
    if (!file) {res.writeHead(404,{'Cache-Control':'no-cache','Content-Type':'text/plain','x-fixture-build':tag});res.end('not found');return;}
    try {
      const content = await readFile(file);
      res.writeHead(200,{ 'Content-Type':isPage?'text/html; charset=utf-8':'application/javascript; charset=utf-8','Cache-Control':isPage?'no-cache':'public, max-age=31536000, immutable','Content-Length':content.length,'x-fixture-build':tag });
      res.end(req.method==='HEAD'?undefined:content);
    } catch {res.writeHead(500);res.end();}
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  return {origin:`http://127.0.0.1:${server.address().port}`,tag,files,close:()=>new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()))};
}

// Tiny independent baseline, not the production toolkit. No fallback/cache tricks.
export async function baselineSwitch(from,to) {
  let active=from; const events=[];
  const server=http.createServer((req,res)=>{
    const target=new URL(active);
    const selected=active===from?'from':'to';
    const proxy=http.request({hostname:target.hostname,port:target.port,method:req.method,path:req.url,headers:{...req.headers,host:target.host}}, upstream=>{
      events.push({version:selected,path:new URL(req.url,'http://127.0.0.1').pathname,status:upstream.statusCode});
      res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);
    });
    proxy.on('error',()=>{res.writeHead(502);res.end();});req.pipe(proxy);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin=`http://127.0.0.1:${server.address().port}`;
  return {origin,switchTo:version=>{if(version!=='to'&&version!=='from')throw new Error('bad version');active=version==='to'?to:from;}, evidence:()=>events.slice(),close:()=>new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()))};
}
