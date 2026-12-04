import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {startStaticServer} from './support/static-server.mjs';
async function fixture(t,manifest="const FILES=['index.html','app.js','backup.js','styles.css','photo.webp','sound.wav'];"){
 const tempRoot=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(tempRoot,'yamogu-static-')),root=path.join(dir,'site');await fs.mkdir(root);await fs.writeFile(path.join(root,'sw.js'),manifest);for(const file of ['index.html','app.js','backup.js','styles.css','photo.webp','sound.wav','private.json'])await fs.writeFile(path.join(root,file),'synthetic '+file);
 t.after(async()=>{const target=await fs.realpath(dir);if(!target.startsWith(tempRoot+path.sep)||!path.basename(target).startsWith('yamogu-static-'))throw Error('UNSAFE_TEST_CLEANUP');await fs.rm(target,{recursive:true,force:true})});return {root,dir};
}
function request(origin,pathname,options={}){return new Promise((resolve,reject)=>{const req=http.request(origin,{path:pathname,...options},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')}))});req.on('error',reject);req.end()})}

test('Тестовый сервер: только loopback, явные ресурсы, MIME и закрытие',async t=>{
 const f=await fixture(t),server=await startStaticServer({root:f.root});t.after(()=>server.close());assert.equal(server.address().address,'127.0.0.1');
 for(const [url,type]of [['/','text/html'],['/app.js?v=1','text/javascript'],['/backup.js','text/javascript'],['/photo.webp','image/webp'],['/sound.wav','audio/wav']]){const r=await request(server.origin,url);assert.equal(r.status,200);assert.ok(r.headers['content-type'].startsWith(type));assert.equal(r.headers['x-content-type-options'],'nosniff')}
 const head=await request(server.origin,'/app.js',{method:'HEAD'});assert.equal(head.status,200);assert.equal(head.body,'');assert.equal((await request(server.origin,'/app.js',{method:'POST'})).status,405);await server.close();await assert.rejects(request(server.origin,'/'));
});
test('Тестовый сервер: служебные файлы, traversal и чужой Host не выдаются',async t=>{
 const f=await fixture(t),server=await startStaticServer({root:f.root});t.after(()=>server.close());
 for(const url of ['/private.json','/.git/config','/AGENTS.md','/service/store.mjs','/node_modules/playwright-core/package.json','/js/music.js','/../private.json','/%2e%2e/private.json','/%2egit/config','/app.js/../../private.json']){const r=await request(server.origin,url);assert.equal(r.status,404,url)}
 assert.equal((await request(server.origin,'/app.js',{headers:{Host:'example.com'}})).status,403);assert.equal((await request(server.origin,'/%xx')).status,400);
});
test('Тестовый сервер: ссылка за корень и исполняемый manifest отклоняются',async t=>{
 const f=await fixture(t,"const FILES=['index.html','linked/escape.js'];");const outside=path.join(f.dir,'outside');await fs.mkdir(outside);await fs.writeFile(path.join(outside,'escape.js'),'synthetic outside');await fs.symlink(outside,path.join(f.root,'linked'),process.platform==='win32'?'junction':'dir');const server=await startStaticServer({root:f.root});t.after(()=>server.close());assert.equal((await request(server.origin,'/linked/escape.js')).status,404);
 await fs.writeFile(path.join(f.root,'sw.js'),"const FILES=['index.html',process.cwd()];");await assert.rejects(startStaticServer({root:f.root}),/INVALID_STATIC_MANIFEST/);await fs.writeFile(path.join(f.root,'sw.js'),"const FILES=['index.html','../outside/escape.js'];");await assert.rejects(startStaticServer({root:f.root}),/INVALID_STATIC_ENTRY/);
});
