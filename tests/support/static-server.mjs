import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const DEFAULT_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.ico':'image/x-icon','.wav':'audio/wav','.woff2':'font/woff2','.webmanifest':'application/manifest+json'};
const inside=(root,file)=>{const relative=path.relative(root,file);return relative!==''&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)};
function safeRelative(value){
 const pathname=value.split('?')[0];if(pathname==='./')return 'index.html';
 if(!pathname||pathname.includes('\\')||path.isAbsolute(pathname)||path.win32.isAbsolute(pathname))throw Error('INVALID_STATIC_ENTRY');
 const parts=pathname.split('/');
 if(parts.some(part=>!part||part.startsWith('.'))||parts.slice(0,-1).some(part=>/^(node_modules|fixtures_private)$/i.test(part)||/BACKUP|PREVIOUS|токкен|токен|secret/i.test(part)))throw Error('INVALID_STATIC_ENTRY');
 if(!TYPES[path.extname(pathname)])throw Error('UNSUPPORTED_STATIC_ENTRY');return pathname;
}
export async function startStaticServer({root=DEFAULT_ROOT,port=0}={}){
 const canonical=await fs.realpath(root),source=await fs.readFile(path.join(canonical,'sw.js'),'utf8');
 const literal=source.match(/\bconst\s+FILES\s*=\s*\[([^\]]*)\]\s*;/)?.[1];
 // Read only a list of quoted paths. Never evaluate repository JavaScript on the host.
 if(!literal||literal.replace(/"[^"\\]*"|'[^'\\]*'/g,'').replace(/[\s,]/g,''))throw Error('INVALID_STATIC_MANIFEST');
 const files=new Map();for(const match of literal.matchAll(/"([^"\\]*)"|'([^'\\]*)'/g)){const file=safeRelative(match[1]??match[2]);files.set('/'+file,file)}
 files.set('/','index.html');files.set('/sw.js','sw.js');let origin;
 const server=http.createServer(async(req,res)=>{
  const end=(status,body='')=>{res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(req.method==='HEAD'?'':body)};
  if(req.headers.host!==new URL(origin).host)return end(403,'Host is not allowed');
  if(!['GET','HEAD'].includes(req.method))return end(405,'Method is not allowed');
  let pathname;try{pathname=decodeURIComponent(new URL(req.url,origin).pathname)}catch{return end(400,'Invalid path')}
  if(pathname==='/__test_health'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(req.method==='HEAD'?'':JSON.stringify({name:'yamogu-static-test-server',mode:'local-synthetic-only'}))}
  const relative=files.get(pathname);if(!relative)return end(404);
  try{
   const target=await fs.realpath(path.join(canonical,relative));if(!inside(canonical,target))return end(404);
   const stat=await fs.stat(target);if(!stat.isFile())return end(404);
   const bytes=req.method==='HEAD'?null:await fs.readFile(target);
   res.writeHead(200,{'Content-Type':TYPES[path.extname(relative)],'Content-Length':stat.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(bytes);
  }catch{if(!res.headersSent)end(404);else res.destroy()}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolve()})});
 origin='http://127.0.0.1:'+server.address().port;
 let closing;return {origin,address:()=>server.address(),close:()=>closing||(closing=new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())))};
}
