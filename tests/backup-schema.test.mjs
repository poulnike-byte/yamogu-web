import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context=vm.createContext({ TextEncoder, document:{addEventListener(){}}, Date });
for(const name of ['state-schema','backup'])vm.runInContext(fs.readFileSync(new URL('../js/'+name+'.js',import.meta.url),'utf8'),context);
const validate=vm.runInContext('StateSchema.validate',context),parse=vm.runInContext('parseBackup',context);
const kid=()=>({tasks:[],xp:0,coins:100,wishes:[],purchases:[],goals:[],templates:[],skills:[],log:[],rets:[],deco:{bought:[],worn:{}}});
const data=()=>({kids:{kirill:kid(),vika:kid()},cur:'kirill'});
const file=d=>JSON.stringify({app:'yamogu-web',format:1,exported:'2026-12-04T00:00:00.000Z',data:d});
const task=(id='t1')=>({id,title:'Собрать рюкзак',desc:'Проверить тетради',coins:10,xp:5,status:'AVAILABLE',date:'2026-12-04'});

test('Копия: нормальная семья, старые необязательные поля и незавершённая анкета восстанавливаются без изменения входа',()=>{
  const d=data();d.kids.kirill.tasks.push(task());d.kids.kirill.name='<b>Аня</b>';
  d.kids.vika={tasks:[],coins:30,spent:[{title:'Прогулка',price:10}]};
  d.intro={step:21,done:false,wk:'kirill',family:{q1:['0','2'],q2:['NONE']},wish:{kirill:{w3_txt:['Поездка']}},draft:[{title:'Поездка',price:-1.5,source:'мечта ребёнка',tag:'цену назначаете вы',on:true}]};
  const before=JSON.stringify(d),r=parse(file(d));assert.equal(r.err,undefined);
  assert.equal(r.data.kids.kirill.name,'<b>Аня</b>','текст сохраняется буквально; экранирование выполняет интерфейс');
  assert.equal(r.data.kids.vika.log.length,0);assert.equal(r.data.kids.vika.xp,0);assert.equal(r.data.intro.draft[0].price,-1.5);
  assert.equal(JSON.stringify(d),before);r.data.kids.kirill.coins=0;assert.equal(d.kids.kirill.coins,100);
});

test('Копия: версия обязательна, неизвестная версия и неверные даты отклоняются; PIN и метка времени не переносятся',()=>{
  for(const format of [undefined,null,0,-1,'1',1.5,2]){const o=JSON.parse(file(data()));if(format===undefined)delete o.format;else o.format=format;assert.ok(parse(JSON.stringify(o)).err,String(format))}
  for(const exported of ['',null,'not-a-date','2026-02-31T00:00:00.000Z','<b>date</b>']){const o=JSON.parse(file(data()));o.exported=exported;assert.ok(parse(JSON.stringify(o)).err,String(exported))}
  const d=data();d.pin={salt:'device-salt',hash:'a'.repeat(64)};d._t=1796342400000;
  const r=parse(file(d));assert.equal(r.err,undefined);assert.equal(r.data.pin,undefined);assert.equal(r.data._t,undefined);
  const old=JSON.parse(file(data()));delete old.exported;assert.equal(parse(JSON.stringify(old)).err,undefined,'дата отсутствовала в старых копиях');
});

const invalid=[
 ['coins as HTML',d=>d.kids.kirill.coins='<img src=x>'],['negative money',d=>d.kids.kirill.coins=-1],
 ['fractional money',d=>d.kids.kirill.coins=1.5],['huge money',d=>d.kids.kirill.coins=Number.MAX_SAFE_INTEGER+1],
 ['log object',d=>d.kids.kirill.log={}],['log null',d=>d.kids.kirill.log=null],['missing child',d=>delete d.kids.vika],
 ['extra child',d=>d.kids.other=kid()],['invalid selection',d=>d.cur='missing'],['name object',d=>d.kids.kirill.name={}],
 ['negative wish',d=>d.kids.kirill.wishes=[{id:'w1',title:'Поездка',price:-100}]],
 ['string wish',d=>d.kids.kirill.wishes=[{id:'w1',title:'Поездка',price:'10'}]],
 ['fractional wish',d=>d.kids.kirill.wishes=[{id:'w1',title:'Поездка',price:10.2}]],
 ['duplicate task',d=>d.kids.kirill.tasks=[task(),task()]],['HTML id',d=>d.kids.kirill.tasks=[task('x" onclick="bad')]],
 ['bad task state',d=>d.kids.kirill.tasks=[{...task(),status:'PAID'}]],
 ['bad calendar day',d=>d.kids.kirill.tasks=[{...task(),date:'2026-02-31'}]],
 ['template reference',d=>d.kids.kirill.tasks=[{...task(),tpl:'missing'}]],
 ['skill reference',d=>d.kids.kirill.tasks=[{...task(),skill:'missing'}]],
 ['wrong recurrence',d=>d.kids.kirill.templates=[{...task(),date:undefined,rec:'every-minute',active:true}]],
 ['negative purchase',d=>d.kids.kirill.purchases=[{id:'p1',wishId:'w1',title:'Книга',price:-10,status:'BOUGHT'}]],
 ['overspend',d=>d.kids.kirill.purchases=[{id:'p1',wishId:'w1',title:'Книга',price:101,status:'DELIVERED'}]],
 ['duplicate open purchase',d=>d.kids.kirill.purchases=['p1','p2'].map(id=>({id,wishId:'w1',title:'Книга',price:10,status:'BOUGHT'}))],
 ['bad help enum',d=>d.kids.kirill.log=[{day:'2026-12-04',title:'Рюкзак',help:'PUNISH'}]],
 ['bad goal target',d=>d.kids.kirill.goals=[{id:'g1',title:'Читать',target:0,status:'ACTIVE'}]],
 ['bad decoration',d=>d.kids.kirill.deco.bought=[{id:'flag_blue',price:'100',at:1}]],
 ['bad onboarding',d=>d.onb={done:false,step:999,child:'kirill',name:'',age:null,skills:[]}],
 ['bad intro reference',d=>d.intro={step:21,done:false,wk:null,family:{},wish:{},draft:[]}],
 ['bad question array',d=>d.intro={step:1,done:false,wk:null,family:{q1:'0'},wish:{},draft:null}],
 ['unknown root property',d=>d.injected={anything:true}],
];
for(const [name,change]of invalid)test('Копия отклоняется: '+name,()=>{const d=data();change(d);const r=parse(file(d));assert.equal(typeof r.err,'string');assert.equal(r.data,undefined)});

test('Копия: защита от prototype pollution, чрезмерной вложенности и лимит именно UTF-8 байтов',()=>{
  const poisoned=file(data()).replace('"coins":100','"__proto__":{"polluted":true},"coins":100');assert.ok(parse(poisoned).err);assert.equal({}.polluted,undefined);
  const d=data();d.deep={};let cursor=d.deep;for(let i=0;i<30;i++)cursor=cursor.next={};assert.throws(()=>validate(d));
  const over=JSON.stringify({app:'yamogu-web',format:1,data:data(),padding:'я'.repeat(3*1024*1024)});
  assert.ok(over.length<5*1024*1024);assert.match(parse(over).err,/слишком большой/);
});

test('Копия: историческая покупка живёт после удаления желания, отменённая не резервирует монеты',()=>{
  const d=data();d.kids.kirill.purchases=[{id:'p1',wishId:'old',title:'Книга',price:50,status:'DELIVERED'},{id:'p2',wishId:'old',title:'Книга',price:1000,status:'CANCELLED'}];
  assert.equal(parse(file(d)).err,undefined);
});

test('Копия: длинные тексты из прежней формы без maxlength не теряются при миграции',()=>{
  const d=data(),title='А'.repeat(2500);d.kids.kirill.tasks=[{...task(),title,desc:'Б'.repeat(21000)}];
  d.kids.kirill.log=[{day:'2026-12-04',title}];d.kids.kirill.rets=[{day:'2026-12-03',title}];
  const r=parse(file(d));assert.equal(r.err,undefined);assert.equal(r.data.kids.kirill.tasks[0].desc.length,21000);assert.equal(r.data.kids.kirill.log[0].title,title);
});
