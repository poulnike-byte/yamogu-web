'use strict';
// Правила не обращаются к DOM, сети, часам и хранилищу. День и проверенный actor
// задаёт вызывающий сервис. Для браузера экспортируется FamilyDomain, для Node — CJS.
const FamilyDomain=(()=>{
  const LIMIT=1e12,MAX_RECEIPTS=20000;
  const PARENT=new Set(['task.create','task.return','task.approve','task.skip','template.create','template.stop','wish.create','wish.update','wish.hide','purchase.transition']);
  const COMMON=new Set(['task.submit','task.materialize','wish.reserve','wish.goal']);
  const FIELDS={
    'task.create':['title','desc','coins','xp','date','skill'], 'task.submit':['id'],
    'task.return':['id'], 'task.approve':['id','help'], 'task.skip':['id'], 'task.materialize':[],
    'template.create':['title','desc','coins','xp','rec','skill'], 'template.stop':['id'],
    'wish.create':['title','price'], 'wish.update':['id','title','price'],
    'wish.hide':['id','hidden'], 'wish.reserve':['id'], 'wish.goal':['id'],
    'purchase.transition':['id','to','note']
  };
  const HELP=new Set(['INDEPENDENT','AFTER_REMINDER','SMALL_HELP','TOGETHER','UNKNOWN']);
  const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const fields=(v,allowed)=>record(v)&&Object.keys(v).every(key=>allowed.includes(key));
  const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_:.-]{0,127}$/.test(v)&&!['__proto__','constructor','prototype'].includes(v);
  const integer=(n,min=0,max=LIMIT)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
  const text=(s,min=0,max=5000)=>typeof s==='string'&&s.trim().length>=min&&s.length<=max;
  function validDay(day){
    if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
    const date=new Date(day+'T12:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day;
  }
  const clone=v=>JSON.parse(JSON.stringify(v));
  const openPurchase=p=>p.status==='BOUGHT'||p.status==='POSTPONED';
  const held=k=>(k.purchases||[]).filter(p=>p.status!=='CANCELLED').reduce((n,p)=>n+p.price,0)+(k.deco?.bought||[]).reduce((n,b)=>n+b.price,0);
  const available=k=>Math.max(0,k.coins-held(k));
  const isForDay=(task,day)=>!task.date||task.date===day||!!(task.returnedFrom&&task.status!=='COMPLETED'&&task.date<=day);
  const tasksForDay=(kid,day)=>kid.tasks.filter(task=>isForDay(task,day));
  function occursOn(rec,day){const weekday=new Date(day+'T12:00:00Z').getUTCDay();return rec==='daily'||(rec==='weekdays'&&weekday>=1&&weekday<=5)}
  function materialize(kid,day){
    const excluded=new Set(kid.skippedOccurrences||[]),existing=new Set(kid.tasks.map(t=>t.id));let count=0;
    for(const template of kid.templates||[]){
      const id=template.id+':'+day;
      if(!template.active||!occursOn(template.rec,day)||existing.has(id)||excluded.has(id))continue;
      kid.tasks.push({id,tpl:template.id,date:day,title:template.title,desc:template.desc||'',skill:template.skill||null,coins:template.coins,xp:template.xp,status:'AVAILABLE'});existing.add(id);count++;
    }
    return count;
  }
  // Чистый переход одного ребёнка. Состояние вызывающего не изменяется даже при ошибке.
  function reduceKid(original,type,payload,day,operationId){
    const fail=code=>({ok:false,code,kid:original,changed:false});
    if(!Object.hasOwn(FIELDS,type)||!fields(payload,FIELDS[type])||!validDay(day))return fail('INVALID_COMMAND');
    if(!record(original)||!Array.isArray(original.tasks)||!Array.isArray(original.wishes)||!Array.isArray(original.purchases))return fail('INVALID_STATE');
    if(Object.hasOwn(payload,'id')&&!identifier(payload.id))return fail('INVALID_ID');
    const kid=clone(original);let value=null,changed=true;
    const task=()=>kid.tasks.find(t=>t.id===payload.id);
    switch(type){
      case 'task.materialize':value=materialize(kid,day);changed=value>0;break;
      case 'task.create':case 'template.create':{
        if(!identifier(operationId)||!text(payload.title,1,300)||!integer(payload.coins,0,1e9)||!integer(payload.xp,0,1e9)||payload.desc!==undefined&&!text(payload.desc)||payload.skill!=null&&!identifier(payload.skill))return fail('INVALID_TASK');
        if(payload.skill&&!kid.skills?.some(s=>s.id===payload.skill))return fail('NOT_FOUND');
        const row={id:(type==='task.create'?'task:':'template:')+operationId,title:payload.title.trim(),desc:payload.desc||'',coins:payload.coins,xp:payload.xp,skill:payload.skill||null};
        if(type==='task.create'){
          if(payload.date!==undefined&&!validDay(payload.date))return fail('INVALID_DATE');
          if(kid.tasks.some(t=>t.id===row.id))return fail('ALREADY_EXISTS');
          kid.tasks.push({...row,date:payload.date||day,status:'AVAILABLE'});
        }else{
          if(!['daily','weekdays'].includes(payload.rec))return fail('INVALID_RECURRENCE');
          kid.templates=kid.templates||[];if(kid.templates.some(t=>t.id===row.id))return fail('ALREADY_EXISTS');
          kid.templates.push({...row,rec:payload.rec,active:true});materialize(kid,day);
        }
        value=row.id;break;
      }
      case 'task.submit':{
        const t=task();if(!t)return fail('NOT_FOUND');if(t.status!=='AVAILABLE'||!isForDay(t,day))return fail('INVALID_TRANSITION');
        t.status='WAITING_APPROVAL';t.sub=day;break;
      }
      case 'task.return':{
        const t=task();if(!t)return fail('NOT_FOUND');if(t.status!=='WAITING_APPROVAL')return fail('INVALID_TRANSITION');
        t.returnedFrom=t.returnedFrom||t.date||day;t.date=day;t.status='AVAILABLE';delete t.sub;
        kid.rets=kid.rets||[];kid.rets.push({day,title:t.title});break;
      }
      case 'task.approve':{
        const t=task();if(!t)return fail('NOT_FOUND');if(t.status!=='WAITING_APPROVAL')return fail('INVALID_TRANSITION');
        if(!HELP.has(payload.help===undefined?'UNKNOWN':payload.help)||!integer(t.coins)||!integer(t.xp)||!integer(kid.coins+t.coins)||!integer(kid.xp+t.xp))return fail('INVALID_REWARD');
        t.status='COMPLETED';if(t.returnedFrom)t.date=day;kid.coins+=t.coins;kid.xp+=t.xp;
        kid.log=kid.log||[];kid.log.push({day,title:t.title,skill:t.skill||null,help:payload.help||'UNKNOWN'});
        const todays=tasksForDay(kid,day);if(todays.length&&todays.every(t=>t.status==='COMPLETED'))kid.summit=true;break;
      }
      case 'task.skip':{
        const t=task();if(!t)return fail('NOT_FOUND');if(t.status!=='AVAILABLE')return fail('INVALID_TRANSITION');
        if(t.tpl){kid.skippedOccurrences=kid.skippedOccurrences||[];if(!kid.skippedOccurrences.includes(t.id))kid.skippedOccurrences.push(t.id)}
        kid.tasks=kid.tasks.filter(row=>row.id!==t.id);break;
      }
      case 'template.stop':{
        const t=(kid.templates||[]).find(row=>row.id===payload.id);if(!t)return fail('NOT_FOUND');changed=t.active!==false;t.active=false;break;
      }
      case 'wish.create':case 'wish.update':{
        if(!text(payload.title,2,60)||!integer(payload.price,10,100000))return fail('INVALID_WISH');
        if(type==='wish.create'){
          if(!identifier(operationId))return fail('INVALID_ID');value='wish:'+operationId;if(kid.wishes.some(w=>w.id===value))return fail('ALREADY_EXISTS');
          kid.wishes.push({id:value,title:payload.title.trim(),price:payload.price,hidden:false});
        }else{const wish=kid.wishes.find(w=>w.id===payload.id);if(!wish)return fail('NOT_FOUND');wish.title=payload.title.trim();wish.price=payload.price}
        break;
      }
      case 'wish.hide':{
        const wish=kid.wishes.find(w=>w.id===payload.id);if(!wish)return fail('NOT_FOUND');if(typeof payload.hidden!=='boolean')return fail('INVALID_COMMAND');
        changed=wish.hidden!==payload.hidden;wish.hidden=payload.hidden;if(payload.hidden&&kid.goal===wish.id){kid.goal=null;changed=true}break;
      }
      case 'wish.goal':{
        const wish=kid.wishes.find(w=>w.id===payload.id&&!w.hidden);if(!wish)return fail('NOT_FOUND');kid.goal=kid.goal===wish.id?null:wish.id;break;
      }
      case 'wish.reserve':{
        const wish=kid.wishes.find(w=>w.id===payload.id);if(!wish)return fail('NOT_FOUND');if(wish.hidden)return fail('HIDDEN');
        if(!integer(wish.price,1,100000))return fail('INVALID_PRICE');
        if(kid.purchases.some(p=>p.wishId===wish.id&&openPurchase(p)))return fail('ALREADY_OPEN');
        if(!integer(kid.coins)||!integer(held(kid))||available(kid)<wish.price)return fail('NOT_ENOUGH');
        if(!identifier(operationId))return fail('INVALID_ID');value='purchase:'+operationId;if(kid.purchases.some(p=>p.id===value))return fail('ALREADY_EXISTS');
        kid.purchases.push({id:value,wishId:wish.id,title:wish.title,price:wish.price,status:'BOUGHT',note:'',at:day});break;
      }
      case 'purchase.transition':{
        const p=kid.purchases.find(row=>row.id===payload.id);if(!p)return fail('NOT_FOUND');
        if(!openPurchase(p)||!['POSTPONED','DELIVERED','CANCELLED'].includes(payload.to))return fail('INVALID_TRANSITION');
        if(payload.note!==undefined&&!text(payload.note))return fail('INVALID_NOTE');p.status=payload.to;if(payload.note!==undefined)p.note=payload.note;break;
      }
    }
    return{ok:true,code:'OK',kid:changed?kid:original,changed,value};
  }
  // Отпечаток независим от порядка JSON-ключей. Ревизия не входит: повтор уже
  // принятой команды должен распознаваться и после получения нового снимка.
  function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(record(value))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value)}
  function execute(family,actor,command,day){
    const fail=code=>({ok:false,code,state:family,revision:family?.revision});
    if(!record(family)||family.schemaVersion!==1||!identifier(family.id)||!integer(family.revision)||!record(family.kids)||!Array.isArray(family.receipts))return fail('INVALID_STATE');
    if(!record(actor)||!identifier(actor.id)||actor.familyId!==family.id||!['parent','child'].includes(actor.role))return fail('FORBIDDEN');
    if(!fields(command,['id','type','kidId','expectedRevision','payload'])||!identifier(command.id)||command.id.length>64||!identifier(command.kidId)||!integer(command.expectedRevision)||!record(command.payload))return fail('INVALID_COMMAND');
    if(!Object.hasOwn(family.kids,command.kidId)||actor.role==='child'&&actor.kidId!==command.kidId)return fail('FORBIDDEN');
    if(!COMMON.has(command.type)&&!(actor.role==='parent'&&PARENT.has(command.type)))return fail('FORBIDDEN');
    if(!fields(command.payload,FIELDS[command.type])||!Object.values(command.payload).every(v=>v===null||typeof v==='string'&&v.length<=5000||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)))return fail('INVALID_COMMAND');
    const fingerprint=canonical({type:command.type,kidId:command.kidId,payload:command.payload});
    const receipt=family.receipts.find(row=>row.id===command.id);
    if(receipt){
      if(receipt.actorId!==actor.id||receipt.fingerprint!==fingerprint)return fail('COMMAND_ID_REUSED');
      return{ok:true,code:'OK',state:family,revision:family.revision,appliedRevision:receipt.revision,replayed:true,value:receipt.value};
    }
    if(command.expectedRevision!==family.revision)return fail('REVISION_CONFLICT');
    if(family.receipts.length>=MAX_RECEIPTS||family.revision===LIMIT)return fail('LEDGER_CAPACITY'); // не удалять историю идемпотентности молча
    const result=reduceKid(family.kids[command.kidId],command.type,command.payload,day,command.id);if(!result.ok)return fail(result.code);
    const next={...family,kids:{...family.kids,[command.kidId]:result.kid},revision:family.revision+1,receipts:[...family.receipts,{id:command.id,actorId:actor.id,fingerprint,revision:family.revision+1,value:result.value}]};
    return{ok:true,code:'OK',state:next,revision:next.revision,appliedRevision:next.revision,replayed:false,value:result.value};
  }
  return Object.freeze({reduceKid,execute,held,available,openPurchase,isForDay,tasksForDay,occursOn,validDay});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=FamilyDomain;
