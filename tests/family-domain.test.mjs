import test from 'node:test';
import assert from 'node:assert/strict';
import Domain from '../js/family-domain.js';
const day='2026-12-04';
const kid=()=>({tasks:[{id:'task-old',title:'Рюкзак',coins:10,xp:5,status:'AVAILABLE',date:day}],coins:100,xp:0,wishes:[{id:'wish-old',title:'Книга',price:40,hidden:false}],purchases:[],templates:[],skills:[],log:[],rets:[],skippedOccurrences:[],deco:{bought:[],worn:{}}});
const family=()=>({schemaVersion:1,id:'family-a',revision:0,kids:{child1:kid(),child2:kid()},receipts:[]});
const parent={id:'parent-device',familyId:'family-a',role:'parent'},child={id:'child-device',familyId:'family-a',role:'child',kidId:'child1'};
const command=(id,type,revision,payload={},kidId='child1')=>({id,type,kidId,expectedRevision:revision,payload});
const freeze=v=>{if(v&&typeof v==='object'){Object.freeze(v);Object.values(v).forEach(freeze)}return v};

test('Общие правила: одна награда при повторной доставке, новом id и перезапуске',()=>{
 const initial=freeze(family());let result=Domain.execute(initial,child,command('submit-1','task.submit',0,{id:'task-old'}),day);assert.equal(result.ok,true);assert.equal(initial.revision,0);
 const approve=command('approve-1','task.approve',1,{id:'task-old',help:'INDEPENDENT'});result=Domain.execute(freeze(result.state),parent,approve,day);assert.equal(result.ok,true);
 let saved=JSON.parse(JSON.stringify(result.state));const repeat=Domain.execute(freeze(saved),parent,{...approve,expectedRevision:0,payload:{help:'INDEPENDENT',id:'task-old'}},day);
 assert.equal(repeat.replayed,true);assert.equal(repeat.appliedRevision,2);assert.equal(repeat.revision,2);assert.equal(repeat.state,saved);
 assert.equal(Domain.execute(saved,parent,command('approve-2','task.approve',2,{id:'task-old'}),day).code,'INVALID_TRANSITION');
 assert.deepEqual([saved.kids.child1.coins,saved.kids.child1.xp,saved.kids.child1.log.length],[110,5,1]);assert.equal(saved.kids.child2.coins,100);
});

test('Общие правила: роль и семья проверяются до воспроизведения команды',()=>{
 const state=freeze(family());
 for(const actor of [{...child,familyId:'foreign'},{...child,role:'admin'},{...child,kidId:'child2'}])assert.equal(Domain.execute(state,actor,command('cmd','task.submit',0,{id:'task-old'}),day).code,'FORBIDDEN');
 for(const type of ['task.approve','task.return','task.skip','task.create','template.stop','wish.update','purchase.transition'])assert.equal(Domain.execute(state,child,command('cmd',type,0,{id:'task-old'}),day).code,'FORBIDDEN');
 assert.equal(Domain.execute(state,child,command('cmd','task.submit',0,{id:'task-old'},'child2'),day).code,'FORBIDDEN');
 assert.equal(Domain.execute(state,child,{...command('cmd','task.submit',0,{id:'task-old'}),role:'parent'},day).code,'INVALID_COMMAND');
 const accepted=Domain.execute(state,child,command('cmd','task.submit',0,{id:'task-old'}),day).state;
 assert.equal(Domain.execute(accepted,{...child,familyId:'foreign'},command('cmd','task.submit',0,{id:'task-old'}),day).code,'FORBIDDEN');
 assert.equal(state.revision,0);
});

test('Общие правила: конкурирующая версия отклоняется без потери первого изменения',()=>{
 const state=family(),first=Domain.execute(state,parent,command('wish-edit','wish.update',0,{id:'wish-old',title:'Новая книга',price:50}),day);
 const stale=command('submit','task.submit',0,{id:'task-old'});assert.equal(Domain.execute(first.state,child,stale,day).code,'REVISION_CONFLICT');
 const next=Domain.execute(freeze(first.state),child,{...stale,expectedRevision:1},day);assert.equal(next.ok,true);assert.equal(next.state.kids.child1.wishes[0].price,50);assert.equal(next.state.kids.child1.tasks[0].status,'WAITING_APPROVAL');
});

test('Общие правила: один id не используется для другого действия или устройства',()=>{
 const c=command('once','wish.goal',0,{id:'wish-old'}),first=Domain.execute(family(),child,c,day);
 assert.equal(Domain.execute(first.state,child,{...c,type:'wish.reserve'},day).code,'COMMAND_ID_REUSED');
 assert.equal(Domain.execute(first.state,parent,c,day).code,'COMMAND_ID_REUSED');
 assert.equal(Domain.execute(first.state,child,c,day).state.kids.child1.goal,'wish-old','повтор не переключает цель обратно');
});

test('Общие правила: резерв, отложенная выдача и полная отмена используют общий баланс',()=>{
 let state=family();state.kids.child1.deco.bought=[{id:'flag',price:10,at:0}];
 const reserve=command('reserve-1','wish.reserve',0,{id:'wish-old'});let result=Domain.execute(freeze(state),child,reserve,day);assert.equal(result.ok,true);state=result.state;
 assert.equal(Domain.available(state.kids.child1),50);assert.equal(state.kids.child1.coins,100);
 assert.equal(Domain.execute(state,child,command('reserve-2','wish.reserve',1,{id:'wish-old'}),day).code,'ALREADY_OPEN');
 const purchaseId=result.value;result=Domain.execute(state,parent,command('postpone','purchase.transition',1,{id:purchaseId,to:'POSTPONED',note:'В субботу'}),day);state=result.state;assert.equal(Domain.available(state.kids.child1),50);
 result=Domain.execute(state,parent,command('cancel','purchase.transition',2,{id:purchaseId,to:'CANCELLED'}),day);state=result.state;assert.equal(Domain.available(state.kids.child1),90);
 assert.equal(Domain.execute(state,child,reserve,day).replayed,true);assert.equal(Domain.execute(state,child,reserve,day).state.kids.child1.purchases.length,1);
 result=Domain.execute(state,child,command('reserve-3','wish.reserve',3,{id:'wish-old'}),day);state=result.state;
 result=Domain.execute(state,parent,command('deliver','purchase.transition',4,{id:result.value,to:'DELIVERED'}),day);state=result.state;assert.equal(Domain.available(state.kids.child1),50);
 assert.equal(Domain.execute(state,parent,command('undo-delivery','purchase.transition',5,{id:state.kids.child1.purchases[1].id,to:'CANCELLED'}),day).code,'INVALID_TRANSITION');
});

test('Общие правила: недопустимая цена не создаёт денег и ошибка не меняет вход',()=>{
 for(const price of [-1,0,1.5,'40',Infinity]){const original=kid();original.wishes[0].price=price;const before=structuredClone(original);assert.equal(Domain.reduceKid(original,'wish.reserve',{id:'wish-old'},day,'reserve').code,'INVALID_PRICE');assert.deepEqual(original,before)}
 const original=kid();original.coins=20;assert.equal(Domain.reduceKid(freeze(original),'wish.reserve',{id:'wish-old'},day,'reserve').code,'NOT_ENOUGH');
});

test('Общие правила: возвращённая задача видна в следующие дни, исходная дата сохраняется',()=>{
 let current=kid();current.tasks[0].date='2026-12-01';current.tasks[0].status='WAITING_APPROVAL';
 current=Domain.reduceKid(freeze(current),'task.return',{id:'task-old'},'2026-12-02').kid;
 assert.equal(current.tasks[0].returnedFrom,'2026-12-01');assert.equal(Domain.tasksForDay(current,'2026-12-03').length,1);
 current=Domain.reduceKid(current,'task.submit',{id:'task-old'},'2026-12-03').kid;
 current=Domain.reduceKid(current,'task.return',{id:'task-old'},'2026-12-04').kid;assert.equal(current.tasks[0].returnedFrom,'2026-12-01');
 current=Domain.reduceKid(current,'task.submit',{id:'task-old'},'2026-12-05').kid;
 const result=Domain.reduceKid(current,'task.approve',{id:'task-old'},'2026-12-05');assert.equal(result.ok,true);current=result.kid;
 assert.equal(current.tasks[0].date,'2026-12-05');assert.equal(current.tasks[0].returnedFrom,'2026-12-01');assert.equal(Domain.tasksForDay(current,'2026-12-06').length,0);assert.equal(current.log.length,1);assert.equal(current.rets.length,2);
});

test('Общие правила: пропуск экземпляра устойчив к повтору, остановка не стирает историю',()=>{
 let current=kid();current.tasks=[];current.templates=[{id:'daily',title:'Зубы',coins:10,xp:5,rec:'daily',active:true}];
 current=Domain.reduceKid(current,'task.materialize',{},day).kid;assert.equal(current.tasks.length,1);
 current=Domain.reduceKid(current,'task.skip',{id:'daily:'+day},day).kid;current=JSON.parse(JSON.stringify(current));
 assert.equal(Domain.reduceKid(current,'task.materialize',{},day).changed,false);assert.equal(current.templates[0].active,true);
 current=Domain.reduceKid(current,'task.materialize',{},'2026-12-05').kid;assert.equal(current.tasks.length,1);
 current=Domain.reduceKid(current,'task.submit',{id:'daily:2026-12-05'},'2026-12-05').kid;current=Domain.reduceKid(current,'task.approve',{id:'daily:2026-12-05'},'2026-12-05').kid;
 current=Domain.reduceKid(current,'template.stop',{id:'daily'},'2026-12-05').kid;assert.equal(Domain.reduceKid(current,'task.materialize',{},'2026-12-06').changed,false);
 assert.equal(current.tasks[0].status,'COMPLETED');assert.equal(current.log.length,1);assert.equal(current.coins,110);assert.equal(current.skippedOccurrences.length,1);
});

test('Общие правила: создание, скрытие и календарь проверяются единым контрактом',()=>{
 let state=family();let r=Domain.execute(state,parent,command('create','task.create',0,{title:'Новый шаг',coins:12,xp:4}),day);assert.equal(r.ok,true);state=r.state;assert.equal(state.kids.child1.tasks.at(-1).id,r.value);
 r=Domain.execute(state,parent,command('template','template.create',1,{title:'Будни',coins:5,xp:1,rec:'weekdays'}),day);assert.equal(r.ok,true);assert.equal(r.state.kids.child1.templates.length,1);state=r.state;
 assert.equal(Domain.occursOn('weekdays','2026-12-05'),false);assert.equal(Domain.validDay('2026-02-29'),false);assert.equal(Domain.validDay('2028-02-29'),true);
 r=Domain.execute(state,parent,command('new-wish','wish.create',2,{title:'Бассейн',price:30}),day);state=r.state;const id=r.value;
 state=Domain.execute(state,child,command('goal','wish.goal',3,{id}),day).state;state=Domain.execute(state,parent,command('hide','wish.hide',4,{id,hidden:true}),day).state;
 assert.equal(state.kids.child1.goal,null);assert.equal(Domain.execute(state,child,command('buy-hidden','wish.reserve',5,{id}),day).code,'HIDDEN');
});

test('Общие правила: повреждённые команды отклоняются до изменения состояния',()=>{
 const state=freeze(family()),good=command('submit','task.submit',0,{id:'task-old'});
 for(const bad of [{...good,id:'<script>'},{...good,expectedRevision:-1},{...good,payload:{id:['task-old']}},{...good,payload:{id:'task-old',coins:1000}},{...good,payload:{id:{a:{b:{c:1}}}}},{...good,kidId:'__proto__'}]){const result=Domain.execute(state,child,bad,day);assert.equal(result.ok,false);assert.equal(result.state,state)}
 assert.equal(Domain.execute(state,child,good,'not-day').code,'INVALID_COMMAND');
 const full=family();full.receipts=Array.from({length:20000},(_,i)=>({id:'past-'+i}));assert.equal(Domain.execute(full,child,good,day).code,'LEDGER_CAPACITY');assert.equal(full.receipts.length,20000);
});
