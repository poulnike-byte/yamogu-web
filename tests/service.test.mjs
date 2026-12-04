import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { FamilyStore, digest } from '../service/store.mjs';
import { startChannel } from '../service/http.mjs';

const syntheticPassword='Synthetic-test-only!123';
function client(origin){const jar=new Map();let csrf=null;return{
 origin,jar,
 async request(route,{method='GET',data,headers={},rawBody}={}){
  const res=await fetch(this.origin+route,{method,headers:{'X-Yamogu-Client':'1',...(method==='POST'?{'Origin':this.origin,'Content-Type':'application/json'}:{}),...(jar.size?{'Cookie':[...jar].map(([key,value])=>key+'='+value).join('; ')}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...headers},body:method==='POST'?(rawBody??JSON.stringify(data??{})):undefined});
  for(const entry of res.headers.getSetCookie()){const pair=entry.split(';')[0],at=pair.indexOf('=');if(pair.slice(at+1))jar.set(pair.slice(0,at),pair.slice(at+1));else jar.delete(pair.slice(0,at))}
  const body=await res.json();if(body.csrf)csrf=body.csrf;return{status:res.status,body,headers:res.headers};
 },
 async command(type,kidId,payload,options={}){const state=options.revision===undefined?(await this.request('/api/session')).body:null;return this.request('/api/commands',{method:'POST',data:{id:options.id||randomUUID(),type,kidId,expectedRevision:options.revision??state.revision,payload}})}
}}
async function fixture(fn){
 const tempRoot=fs.realpathSync(os.tmpdir()),dir=fs.mkdtempSync(path.join(tempRoot,'yamogu-service-')),file=path.join(dir,'family.sqlite');
 const store=new FamilyStore(file);let parent=await startChannel({store,channel:'parent'}),child=await startChannel({store,channel:'child'});
 const context={store,file,parent:client(parent.origin),child:client(child.origin),
  async restart(){await parent.close();await child.close();this.store.close();this.store=new FamilyStore(file);parent=await startChannel({store:this.store,channel:'parent'});child=await startChannel({store:this.store,channel:'child'});this.parent.origin=parent.origin;this.child.origin=child.origin}
 };
 try{await fn(context)}finally{await parent.close();await child.close();context.store.close();const target=path.resolve(dir);if(!target.startsWith(tempRoot+path.sep)||!path.basename(target).startsWith('yamogu-service-'))throw Error('UNSAFE_TEST_CLEANUP');fs.rmSync(target,{recursive:true,force:true})}
}
async function register(parent,login='synthetic-parent'){const result=await parent.request('/api/register',{method:'POST',data:{login,password:syntheticPassword,timeZone:'Europe/Moscow',children:[{name:'Тест Первый',age:8},{name:'Тест Второй',age:11}]}});assert.equal(result.status,201);const view=(await parent.request('/api/session')).body;return{kidId:Object.keys(view.kids)[0],otherKidId:Object.keys(view.kids)[1],view}}
async function pair(parent,child,kidId){const issued=await parent.request('/api/pairings/create',{method:'POST',data:{kidId}});assert.equal(issued.status,201);assert.match(issued.body.code,/^\d{10}$/);
 const requested=await child.request('/api/pair/request',{method:'POST',data:{code:issued.body.code,label:'Тестовое устройство'}});assert.equal(requested.status,202);
 assert.equal((await child.request('/api/pair/finish',{method:'POST'})).status,409);
 assert.equal((await parent.request('/api/pairings/decide',{method:'POST',data:{id:issued.body.id,approve:true}})).status,200);
 const finished=await child.request('/api/pair/finish',{method:'POST'});assert.equal(finished.status,200);return issued.body;
}
async function worker(file,options={}){
 const process=fork(fileURLToPath(new URL('./helpers/command-worker.mjs',import.meta.url)),[],{stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
 await new Promise((resolve,reject)=>{process.once('message',message=>message.ready?resolve():reject(Error('WORKER_INIT')));process.once('error',reject);process.send({init:true,file,...options})});
 return message=>new Promise((resolve,reject)=>{let response;const timeout=setTimeout(()=>{process.kill();reject(Error('WORKER_TIMEOUT'))},15000);process.once('message',value=>{response=value});process.once('exit',(code,signal)=>{clearTimeout(timeout);resolve({response,code,signal})});process.once('error',reject);process.send(message)});
}

test('Сервис: полный семейный цикл, повтор запроса и перезапуск сохраняют одну награду',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);await pair(f.parent,f.child,kidId);
 const created=await f.parent.command('task.create',kidId,{title:'Собрать рюкзак',coins:30,xp:5});assert.equal(created.status,200);const taskId=created.body.value;
 assert.equal((await f.child.command('task.submit',kidId,{id:taskId})).status,200);
 const commandId=randomUUID(),approved=await f.parent.command('task.approve',kidId,{id:taskId,help:'INDEPENDENT'},{id:commandId});assert.equal(approved.status,200);
 const retry=await f.parent.command('task.approve',kidId,{id:taskId,help:'INDEPENDENT'},{id:commandId,revision:0});assert.equal(retry.body.replayed,true);
 const wish=await f.parent.command('wish.create',kidId,{title:'Книга',price:20});assert.equal(wish.status,200);
 const purchase=await f.child.command('wish.reserve',kidId,{id:wish.body.value});assert.equal(purchase.status,200);
 assert.equal((await f.parent.command('purchase.transition',kidId,{id:purchase.body.value,to:'DELIVERED'})).status,200);
 await f.restart();const view=(await f.child.request('/api/session')).body;assert.deepEqual([view.kids[kidId].coins,view.kids[kidId].xp,view.kids[kidId].log.length],[30,5,1]);assert.equal(view.kids[kidId].purchases[0].status,'DELIVERED');
 assert.equal((await f.parent.command('task.approve',kidId,{id:taskId,help:'INDEPENDENT'},{id:commandId,revision:0})).body.replayed,true);
}));

test('Сервис: ребёнок не вызывает родительские команды и не читает другой профиль',()=>fixture(async f=>{
 const {kidId,otherKidId}=await register(f.parent);await pair(f.parent,f.child,kidId);
 const view=(await f.child.request('/api/session')).body;assert.deepEqual(Object.keys(view.kids),[kidId]);for(const secret of ['receipts','devices','pairings','password_hash','familyId'])assert.equal(view[secret],undefined);
 assert.equal(view.kids[kidId].templates,undefined);
 for(const type of ['task.create','task.approve','wish.update','purchase.transition'])assert.equal((await f.child.command(type,kidId,{id:'anything'})).status,403);
 assert.equal((await f.child.command('task.submit',otherKidId,{id:'anything'})).status,403);
 const spoof=await f.child.request('/api/commands',{method:'POST',data:{id:randomUUID(),type:'task.approve',kidId,expectedRevision:0,payload:{id:'anything'},role:'parent'}});assert.equal(spoof.status,400);
 const stolenRole=client(f.parent.origin);stolenRole.jar.set('yamogu_parent',f.child.jar.get('yamogu_child'));assert.equal((await stolenRole.request('/api/session')).status,401);
 const stranger=client(f.parent.origin);const other=await register(stranger,'synthetic-other');assert.equal((await stranger.command('task.create',kidId,{title:'Чужое',coins:1,xp:1})).status,403);assert.notEqual(other.kidId,kidId);
 assert.equal((await f.parent.request('/api/session')).body.revision,0);
}));

test('Сервис: привязка одноразовая, срок и отзыв проверяются на каждом запросе',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);const issued=await pair(f.parent,f.child,kidId),copy=client(f.child.origin);
 assert.equal((await copy.request('/api/pair/request',{method:'POST',data:{code:issued.code,label:'Повтор'}})).status,400);
 const task=await f.parent.command('task.create',kidId,{title:'Шаг',coins:10,xp:5}),commandId=randomUUID();assert.equal((await f.child.command('task.submit',kidId,{id:task.body.value},{id:commandId})).status,200);
 const view=(await f.parent.request('/api/session')).body;assert.equal(view.devices.length,1);
 assert.equal((await f.parent.request('/api/devices/revoke',{method:'POST',data:{id:view.devices[0].id}})).status,200);
 assert.equal((await f.child.request('/api/session')).status,401);assert.equal((await f.child.command('task.submit',kidId,{id:task.body.value},{id:commandId,revision:0})).status,401);
 const expires=await f.parent.request('/api/pairings/create',{method:'POST',data:{kidId}});const now=Date.now();f.store.now=()=>now+6*60000;
 assert.equal((await copy.request('/api/pair/request',{method:'POST',data:{code:expires.body.code,label:'Просрочено'}})).status,400);
}));

test('Сервис: origin, CSRF, служебные файлы и размер запроса ограничены',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);const route='/api/pairings/create',data={kidId};
 assert.equal((await f.parent.request(route,{method:'POST',data,headers:{Origin:f.child.origin}})).status,403);
 assert.equal((await f.parent.request(route,{method:'POST',data,headers:{'X-CSRF-Token':'wrong'}})).status,403);
 assert.equal((await f.parent.request(route,{method:'POST',data,headers:{'X-CSRF-Token':'á'.repeat(43)}})).status,403);
 assert.equal((await f.parent.request('/api/session',{headers:{'X-Yamogu-Client':''}})).status,403);
 assert.equal((await f.parent.request('/api/session',{headers:{Origin:'https://example.invalid'}})).status,403);
 const hostStatus=await new Promise((resolve,reject)=>{http.get(f.parent.origin+'/api/health',{headers:{Host:'evil.invalid'}},res=>{res.resume();resolve(res.statusCode)}).on('error',reject)});assert.equal(hostStatus,421); // fetch нормализует Host; здесь нужен настоящий подменённый HTTP-заголовок
 for(const file of ['/.git/config','/service/store.mjs','/.local-family-data/family.sqlite'])assert.equal((await f.parent.request(file)).status,404);
 assert.equal((await f.parent.request(route,{method:'POST',data,headers:{'Content-Type':'text/plain'}})).status,415);
 assert.equal((await f.parent.request(route,{method:'POST',rawBody:'{"x":"'+'a'.repeat(40000)+'"}'})).status,413);
 assert.equal((await f.parent.request('/api/session')).body.revision,0);
}));

test('Сервис: пароль и токен не сохраняются открыто, cookie HttpOnly, выход закрывает сессию',()=>fixture(async f=>{
 const registration=await f.parent.request('/api/register',{method:'POST',data:{login:'synthetic-parent',password:syntheticPassword,children:[{name:'Тест',age:8}]}});assert.equal(registration.status,201);
 const cookies=registration.headers.getSetCookie().join(';');assert.match(cookies,/HttpOnly/);assert.match(cookies,/SameSite=Strict/);assert.equal(registration.body.token,undefined);
 const account=f.store.db.prepare('SELECT * FROM accounts').get(),raw=f.parent.jar.get('yamogu_parent'),session=f.store.db.prepare('SELECT * FROM sessions').get();assert.notEqual(account.password_hash,syntheticPassword);assert.match(account.password_hash,/^[0-9a-f]{64}$/);assert.equal(session.token_hash,digest(raw));assert.notEqual(session.token_hash,raw);
 assert.equal((await f.parent.request('/api/logout',{method:'POST'})).status,200);assert.equal((await f.parent.request('/api/session')).status,401);
 assert.equal((await f.parent.request('/api/login',{method:'POST',data:{login:'synthetic-parent',password:syntheticPassword}})).status,200);
 const fresh=f.parent.jar.get('yamogu_parent');assert.notEqual(fresh,raw);
 const replay=client(f.parent.origin);replay.jar.set('yamogu_parent',raw);assert.equal((await replay.request('/api/session')).status,401);
}));

test('Сервис: перебор привязки и пароля ограничен, чужая семья не подтверждает устройство',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);const stranger=client(f.parent.origin);await register(stranger,'synthetic-stranger');
 const code=(await f.parent.request('/api/pairings/create',{method:'POST',data:{kidId}})).body;await f.child.request('/api/pair/request',{method:'POST',data:{code:code.code,label:'Тест'}});
 assert.equal((await stranger.request('/api/pairings/decide',{method:'POST',data:{id:code.id,approve:true}})).status,409);
 for(let i=0;i<4;i++)assert.equal((await f.child.request('/api/pair/request',{method:'POST',data:{code:'0000000000',label:'Неверно'}})).status,400);
 assert.equal((await f.child.request('/api/pair/request',{method:'POST',data:{code:'0000000000',label:'Лимит'}})).status,429);
 const guest=client(f.parent.origin);for(let i=0;i<6;i++)assert.equal((await guest.request('/api/login',{method:'POST',data:{login:'synthetic-parent',password:'incorrect-password'}})).status,401);
 assert.equal((await guest.request('/api/login',{method:'POST',data:{login:'synthetic-parent',password:'incorrect-password'}})).status,429);
}));

test('Сервис: ошибка между состоянием и квитанцией откатывает обе записи',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);const before=(await f.parent.request('/api/session')).body,commandId=randomUUID();f.store.beforeReceipt=()=>{throw Error('SYNTHETIC_WRITE_FAILURE')};
 const failed=await f.parent.command('task.create',kidId,{title:'Не записывать частично',coins:10,xp:5},{id:commandId});assert.equal(failed.status,500);assert.deepEqual(failed.body,{error:'SERVICE_ERROR'});
 f.store.beforeReceipt=null;const after=(await f.parent.request('/api/session')).body;assert.equal(after.revision,before.revision);assert.equal(after.kids[kidId].tasks.length,0);assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM receipts').get().n,0);
 await f.restart();assert.equal((await f.parent.command('task.create',kidId,{title:'Не записывать частично',coins:10,xp:5},{id:commandId,revision:0})).status,200);
 assert.equal((await f.parent.request('/api/session')).body.kids[kidId].tasks.length,1);
}));

test('Сервис: два процесса не теряют обновления и распознают повтор одной команды',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);await pair(f.parent,f.child,kidId);const one=(await f.parent.command('task.create',kidId,{title:'Первое',coins:10,xp:5})).body.value,two=(await f.parent.command('task.create',kidId,{title:'Второе',coins:10,xp:5})).body.value;
 const runners=await Promise.all([worker(f.file,{holdMs:150}),worker(f.file,{holdMs:150})]),raw=f.child.jar.get('yamogu_child');
 const results=await Promise.all(runners.map((run,i)=>run({token:raw,role:'child',command:{id:randomUUID(),type:'task.submit',kidId,expectedRevision:2,payload:{id:i?two:one}}})));
 assert.equal(results.filter(r=>r.response?.ok).length,1);assert.equal(results.filter(r=>r.response?.error==='REVISION_CONFLICT').length,1);
 const view=(await f.child.request('/api/session')).body;assert.equal(view.revision,3);const pending=view.kids[kidId].tasks.find(t=>t.status==='AVAILABLE').id;
 const duplicate={id:randomUUID(),type:'task.submit',kidId,expectedRevision:3,payload:{id:pending}},again=await Promise.all([worker(f.file,{holdMs:150}),worker(f.file,{holdMs:150})]);
 const repeats=await Promise.all(again.map(run=>run({token:raw,role:'child',command:duplicate})));assert.equal(repeats.filter(r=>r.response?.replayed===false).length,1);assert.equal(repeats.filter(r=>r.response?.replayed===true).length,1);assert.equal((await f.child.request('/api/session')).body.revision,4);
}));

test('Сервис: остановка процесса до commit не оставляет частичную награду',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);await pair(f.parent,f.child,kidId);const task=(await f.parent.command('task.create',kidId,{title:'Проверка сбоя',coins:10,xp:5})).body.value;await f.child.command('task.submit',kidId,{id:task});
 const command={id:randomUUID(),type:'task.approve',kidId,expectedRevision:2,payload:{id:task,help:'INDEPENDENT'}},run=await worker(f.file,{crash:true});const crash=await run({token:f.parent.jar.get('yamogu_parent'),role:'parent',command});assert.notEqual(crash.code,0);assert.equal(crash.response,undefined);
 await f.restart();const current=(await f.parent.request('/api/session')).body;assert.equal(current.revision,2);assert.deepEqual([current.kids[kidId].coins,current.kids[kidId].log.length,current.kids[kidId].tasks[0].status],[0,0,'WAITING_APPROVAL']);
 const retry=await f.parent.request('/api/commands',{method:'POST',data:command});assert.equal(retry.status,200);assert.equal(retry.body.replayed,false);assert.equal((await f.parent.request('/api/session')).body.kids[kidId].coins,10);
}));

test('Сервис: истёкшая родительская сессия и детский доступ не продлеваются чтением',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);await pair(f.parent,f.child,kidId);const now=Date.now();f.store.now=()=>now+31*60000;
 assert.equal((await f.parent.request('/api/session')).status,401);assert.equal((await f.child.request('/api/session')).status,200);
 f.store.now=()=>now+8*86400000;assert.equal((await f.child.request('/api/session')).status,401);
}));

test('Сервис: повтор появляется по семейному дню один раз, пропуск сохраняется после перезапуска',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);await pair(f.parent,f.child,kidId);const created=await f.parent.command('template.create',kidId,{title:'Каждый день',coins:10,xp:5,rec:'daily'});assert.equal(created.status,200);
 const current=(await f.parent.request('/api/session')).body,first=current.kids[kidId].tasks[0];await f.parent.command('task.skip',kidId,{id:first.id});await f.restart();assert.equal((await f.child.request('/api/session')).body.kids[kidId].tasks.length,0);
 const now=Date.now();f.store.now=()=>now+86400000;
 // Новая родительская сессия; детская остаётся действующей. Пробуждение происходит при чтении ребёнком.
 const tomorrow=(await f.child.request('/api/session')).body;assert.equal(tomorrow.kids[kidId].tasks.length,1);assert.notEqual(tomorrow.kids[kidId].tasks[0].date,first.date);
 const revision=tomorrow.revision;assert.equal((await f.child.request('/api/session')).body.revision,revision);
 const receipts=f.store.db.prepare("SELECT count(*) AS n FROM receipts WHERE actor_id='system-calendar'").get().n;assert.equal(receipts,1);
}));


test('Сервис: предел квитанций не стирает историю, повтор команды остаётся доступен',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);await pair(f.parent,f.child,kidId);const commandId=randomUUID();
 const created=await f.parent.command('template.create',kidId,{title:'Повтор при заполнении',coins:10,xp:5,rec:'daily'},{id:commandId});assert.equal(created.status,200);
 const familyId=f.store.db.prepare('SELECT id FROM families').get().id;
 f.store.transaction(()=>{const insert=f.store.db.prepare('INSERT INTO receipts(family_id,id,actor_id,fingerprint,revision,value) VALUES(?,?,?,?,?,?)');for(let i=1;i<20000;i++)insert.run(familyId,'synthetic-capacity-'+i,'synthetic','{}',1,'null')});
 const before=(await f.parent.request('/api/session')).body;
 const refused=await f.parent.command('task.create',kidId,{title:'Не потерять старое',coins:1,xp:1});assert.equal(refused.status,409);assert.equal(refused.body.error,'LEDGER_CAPACITY');
 assert.equal((await f.parent.command('template.create',kidId,{title:'Повтор при заполнении',coins:10,xp:5,rec:'daily'},{id:commandId,revision:0})).body.replayed,true);
 const now=Date.now();f.store.now=()=>now+86400000;
 const after=(await f.child.request('/api/session')).body;assert.equal(after.calendarBlocked,true);assert.equal(after.revision,before.revision);assert.deepEqual(after.kids[kidId].tasks,before.kids[kidId].tasks);assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM receipts').get().n,20000);
}));

test('Сервис: удаление семьи требует пароль и свежую ревизию, атомарно отзывает все доступы',()=>fixture(async f=>{
 const {kidId}=await register(f.parent);await pair(f.parent,f.child,kidId);const familyId=f.store.db.prepare('SELECT id FROM families').get().id;
 const stranger=client(f.parent.origin);await register(stranger,'synthetic-preserved');
 const data={password:syntheticPassword,confirmation:'УДАЛИТЬ',expectedRevision:0};
 assert.equal((await f.child.request('/api/family/delete',{method:'POST',data})).status,404);
 assert.equal((await f.parent.request('/api/family/delete',{method:'POST',data:{...data,familyId:'spoof'}})).status,400);
 assert.equal((await f.parent.request('/api/family/delete',{method:'POST',data:{...data,password:'incorrect-password'}})).status,401);
 await f.parent.command('task.create',kidId,{title:'История перед удалением',coins:10,xp:5});
 assert.equal((await f.parent.request('/api/family/delete',{method:'POST',data})).status,409);
 data.expectedRevision=1;
 f.store.db.exec("CREATE TRIGGER synthetic_delete_failure BEFORE DELETE ON receipts BEGIN SELECT RAISE(ABORT,'synthetic delete failure'); END;");
 assert.equal((await f.parent.request('/api/family/delete',{method:'POST',data})).status,500);
 assert.equal((await f.parent.request('/api/session')).body.kids[kidId].tasks.length,1);assert.equal((await f.child.request('/api/session')).status,200);
 f.store.db.exec('DROP TRIGGER synthetic_delete_failure');
 assert.equal((await f.parent.request('/api/family/delete',{method:'POST',data})).status,200);
 for(const table of ['accounts','sessions','receipts','pairings'])assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM '+table+' WHERE family_id=?').get(familyId).n,0,table);
 assert.equal(f.store.db.prepare('SELECT count(*) AS n FROM families WHERE id=?').get(familyId).n,0);
 assert.equal((await f.child.request('/api/session')).status,401);assert.equal((await f.parent.request('/api/session')).status,401);assert.equal((await stranger.request('/api/session')).status,200);
 await f.restart();assert.equal((await f.parent.request('/api/login',{method:'POST',data:{login:'synthetic-parent',password:syntheticPassword}})).status,401);
}));
