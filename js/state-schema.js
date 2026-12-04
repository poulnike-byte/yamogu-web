'use strict';
// Версия 1: проверяем недоверенную копию до normalize, рендера и записи.
// Отсутствующие необязательные коллекции старых копий получают явные значения по умолчанию.
const StateSchema=(()=>{
  const KIDS=['kirill','vika'],MAX_MONEY=1000000000000,MAX_TEXT=5*1024*1024;
  const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const own=(v,k)=>Object.prototype.hasOwnProperty.call(v,k);
  const bad=p=>{throw new Error('В копии неверно заполнено поле: '+p)};
  const obj=(v,p)=>{if(!record(v))bad(p);return v};
  const keys=(v,allowed,p)=>{obj(v,p);for(const k of Object.keys(v))if(!allowed.includes(k))bad(p+'.'+k)};
  const str=(v,p,max=1000,min=0)=>{if(typeof v!=='string'||v.length<min||v.length>max)bad(p);return v};
  const int=(v,p,min=0,max=MAX_MONEY)=>{if(!Number.isSafeInteger(v)||v<min||v>max)bad(p);return v};
  const bool=(v,p)=>{if(typeof v!=='boolean')bad(p);return v};
  const choice=(v,values,p)=>{if(!values.includes(v))bad(p);return v};
  const id=(v,p,empty=false)=>{str(v,p,128,empty?0:1);if(v&&!/^[A-Za-z0-9][A-Za-z0-9_:.-]*$/.test(v))bad(p);return v};
  const day=(v,p)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))bad(p);const d=new Date(v+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)bad(p);return v};
  const optional=(v,k,fn,p)=>{if(own(v,k)&&v[k]!==null)fn(v[k],p+'.'+k)};
  const list=(v,p,max=10000)=>{if(!Array.isArray(v)||v.length>max)bad(p);return v};
  const unique=(rows,p)=>{const seen=new Set();for(const r of rows){if(seen.has(r.id))bad(p+'.id (повтор)');seen.add(r.id)}};
  function safeTree(v,p,depth=0,budget={left:100000}){
    if(depth>16||--budget.left<0)bad(p+' (слишком сложная структура)');
    if(v===null||typeof v==='boolean'||typeof v==='string')return;
    if(typeof v==='number'){if(!Number.isFinite(v))bad(p);return}
    if(typeof v!=='object')bad(p);
    for(const k of Object.keys(v)){if(['__proto__','constructor','prototype'].includes(k))bad(p+'.'+k);safeTree(v[k],p+'.'+k,depth+1,budget)}
  }
  const ref=(v,p)=>{if(v!==null)id(v,p)};
  function questionMap(v,p){obj(v,p);for(const [k,a]of Object.entries(v)){
    if(!/^[qw](?:[1-9]|10)(?:_txt)?$/.test(k))bad(p+'.'+k);
    list(a,p+'.'+k,20).forEach((x,i)=>str(x,p+'.'+k+'.'+i,k.endsWith('_txt')?1000:12));
  }}
  function validate(data){
    safeTree(data,'data');
    // JSON clone гарантирует, что проверка/нормализация не меняют переданный объект.
    const s=JSON.parse(JSON.stringify(data));
    keys(s,['kids','cur','pin','_t','intro','onb','interests','sound','shopOff','hintHome','lastBackup','lastRestore'],'data');
    keys(s.kids,KIDS,'kids');if(!KIDS.every(k=>own(s.kids,k)))bad('kids');
    if(!own(s,'cur'))s.cur=null;if(s.cur!==null)choice(s.cur,KIDS,'cur');
    optional(s,'_t',(v,p)=>int(v,p,0,8640000000000000),'data');optional(s,'lastBackup',day,'data');optional(s,'lastRestore',day,'data');
    optional(s,'sound',bool,'data');optional(s,'shopOff',bool,'data');
    if(own(s,'hintHome')&&![0,1,false,true].includes(s.hintHome))bad('hintHome');
    if(own(s,'pin')&&s.pin!==null){keys(s.pin,['salt','hash'],'pin');str(s.pin.salt,'pin.salt',128,1);if(!/^[a-f0-9]{64}$/.test(s.pin.hash))bad('pin.hash')}
    for(const kid of KIDS){const k=s.kids[kid],p='kids.'+kid;
      keys(k,['tasks','xp','coins','wishes','purchases','spent','goals','log','templates','skills','rets','deco','name','age','goal','summit','skippedOccurrences'],p);
      list(k.tasks,p+'.tasks');
      for(const field of ['xp','coins']){if(!own(k,field))k[field]=0;int(k[field],p+'.'+field)}
      optional(k,'name',(v,p)=>str(v,p,30),p);optional(k,'age',(v,p)=>int(v,p,6,12),p);optional(k,'goal',(v,p)=>id(v,p,true),p);optional(k,'summit',bool,p);
      for(const field of ['wishes','purchases','goals','log','templates','skills','rets','skippedOccurrences']){if(!own(k,field))k[field]=[];list(k[field],p+'.'+field,field==='log'||field==='rets'?30000:10000)}
      for(const [i,t]of k.tasks.entries()){
        const q=p+'.tasks.'+i;keys(t,['id','title','desc','coins','xp','status','date','tpl','skill','sub','returnedFrom'],q);id(t.id,q+'.id');str(t.title,q+'.title',MAX_TEXT,1);
        optional(t,'desc',(v,p)=>str(v,p,MAX_TEXT),q);int(t.coins,q+'.coins',0,1000000000);int(t.xp,q+'.xp',0,1000000000);
        choice(t.status,['AVAILABLE','WAITING_APPROVAL','COMPLETED'],q+'.status');for(const f of ['date','sub','returnedFrom'])optional(t,f,day,q);for(const f of ['tpl','skill'])optional(t,f,ref,q);
      }unique(k.tasks,p+'.tasks');
      for(const [i,t]of k.templates.entries()){
        const q=p+'.templates.'+i;keys(t,['id','title','desc','coins','xp','rec','active','skill'],q);id(t.id,q+'.id');str(t.title,q+'.title',MAX_TEXT,1);optional(t,'desc',(v,p)=>str(v,p,MAX_TEXT),q);
        int(t.coins,q+'.coins',0,1000000000);int(t.xp,q+'.xp',0,1000000000);choice(t.rec,['daily','weekdays'],q+'.rec');bool(t.active,q+'.active');optional(t,'skill',ref,q);
      }unique(k.templates,p+'.templates');
      for(const [i,w]of k.wishes.entries()){
        const q=p+'.wishes.'+i;keys(w,['id','title','price','hidden'],q);id(w.id,q+'.id');str(w.title,q+'.title',60,1);int(w.price,q+'.price',1,100000);if(!own(w,'hidden'))w.hidden=false;bool(w.hidden,q+'.hidden');
      }unique(k.wishes,p+'.wishes');
      const open=new Set();
      for(const [i,b]of k.purchases.entries()){
        const q=p+'.purchases.'+i;keys(b,['id','wishId','title','price','status','note','at'],q);id(b.id,q+'.id');id(b.wishId,q+'.wishId',true);str(b.title,q+'.title',MAX_TEXT,1);int(b.price,q+'.price',1,100000);
        choice(b.status,['BOUGHT','POSTPONED','DELIVERED','CANCELLED'],q+'.status');optional(b,'note',(v,p)=>str(v,p,MAX_TEXT),q);optional(b,'at',day,q);
        if(['BOUGHT','POSTPONED'].includes(b.status)){if(!b.wishId||open.has(b.wishId))bad(q+'.wishId (повтор покупки)');open.add(b.wishId)}
        // Покупка хранит снимок названия/цены; исходное желание могло быть удалено или заменено анкетой.
      }unique(k.purchases,p+'.purchases');
      if(own(k,'spent')){list(k.spent,p+'.spent').forEach((b,i)=>{const q=p+'.spent.'+i;keys(b,['id','title','price','at'],q);str(b.title,q+'.title',MAX_TEXT,1);int(b.price,q+'.price',1,100000);optional(b,'id',id,q);optional(b,'at',day,q)})}
      for(const [i,g]of k.goals.entries()){
        const q=p+'.goals.'+i;keys(g,['id','title','target','status','created','skill'],q);id(g.id,q+'.id');str(g.title,q+'.title',MAX_TEXT,1);int(g.target,q+'.target',1,7);choice(g.status,['ACTIVE','ARCHIVED'],q+'.status');optional(g,'created',day,q);optional(g,'skill',ref,q);
      }unique(k.goals,p+'.goals');
      for(const [i,g]of k.skills.entries()){
        const q=p+'.skills.'+i;keys(g,['id','title','stage','since','status'],q);id(g.id,q+'.id');str(g.title,q+'.title',60,1);choice(g.stage,['LEARNING','PRACTICING','INDEPENDENT','HABIT'],q+'.stage');choice(g.status,['ACTIVE','ARCHIVED'],q+'.status');optional(g,'since',day,q);
      }unique(k.skills,p+'.skills');
      for(const field of ['log','rets'])k[field].forEach((e,i)=>{const q=p+'.'+field+'.'+i;keys(e,field==='log'?['day','title','skill','help']:['day','title'],q);day(e.day,q+'.day');str(e.title,q+'.title',MAX_TEXT,1);optional(e,'skill',ref,q);optional(e,'help',(v,p)=>choice(v,['INDEPENDENT','AFTER_REMINDER','SMALL_HELP','TOGETHER','UNKNOWN'],p),q)});
      k.skippedOccurrences.forEach((v,i)=>id(v,p+'.skippedOccurrences.'+i));if(new Set(k.skippedOccurrences).size!==k.skippedOccurrences.length)bad(p+'.skippedOccurrences');
      if(!own(k,'deco'))k.deco={bought:[],worn:{}};keys(k.deco,['bought','worn'],p+'.deco');list(k.deco.bought,p+'.deco.bought',100);
      k.deco.bought.forEach((b,i)=>{const q=p+'.deco.bought.'+i;keys(b,['id','price','at'],q);id(b.id,q+'.id');int(b.price,q+'.price',1,100000);int(b.at,q+'.at',0,8640000000000000)});unique(k.deco.bought,p+'.deco.bought');
      keys(k.deco.worn,['FLAG','TRAIL','TREES','RING'],p+'.deco.worn');for(const [slot,v]of Object.entries(k.deco.worn))id(v,p+'.deco.worn.'+slot);
      const templateIds=new Set(k.templates.map(t=>t.id)),skillIds=new Set(k.skills.map(t=>t.id));
      for(const t of k.tasks)if(t.tpl&&!templateIds.has(t.tpl))bad(p+'.tasks.tpl (шаблон не найден)');
      for(const row of [...k.tasks,...k.templates,...k.goals])if(row.skill&&!skillIds.has(row.skill))bad(p+'.skill (навык не найден)');
      const held=k.purchases.filter(b=>b.status!=='CANCELLED').reduce((n,b)=>n+b.price,0)+k.deco.bought.reduce((n,b)=>n+b.price,0)+(k.spent||[]).reduce((n,b)=>n+b.price,0);
      if(!Number.isSafeInteger(held)||held>k.coins)bad(p+'.coins (покупки превышают заработанное)');
    }
    if(own(s,'interests'))list(s.interests,'interests',100).forEach((v,i)=>str(v,'interests.'+i,60,1));
    if(own(s,'onb')){const o=s.onb;keys(o,['done','step','child','name','age','skills'],'onb');bool(o.done,'onb.done');int(o.step,'onb.step',0,2);choice(o.child,KIDS,'onb.child');str(o.name,'onb.name',1000);if(o.age!==null)int(o.age,'onb.age',6,12);list(o.skills,'onb.skills',10).forEach((v,i)=>str(v,'onb.skills.'+i,60,1))}
    if(own(s,'intro')){const x=s.intro;keys(x,['step','done','family','wish','wk','draft'],'intro');int(x.step,'intro.step',0,22);bool(x.done,'intro.done');questionMap(x.family,'intro.family');keys(x.wish,KIDS,'intro.wish');for(const [key,v]of Object.entries(x.wish))questionMap(v,'intro.wish.'+key);
      if(x.wk!==null)choice(x.wk,KIDS,'intro.wk');if(x.step>=11&&x.wk===null)bad('intro.wk');
      if(x.draft!==null)list(x.draft,'intro.draft',100).forEach((r,i)=>{const q='intro.draft.'+i;keys(r,['title','price','source','tag','on'],q);str(r.title,q+'.title',60,1);if(typeof r.price!=='number'||!Number.isFinite(r.price)||Math.abs(r.price)>MAX_MONEY)bad(q+'.price');str(r.source,q+'.source',1000);str(r.tag,q+'.tag',1000);bool(r.on,q+'.on')});
      if(x.step===21&&x.draft===null)bad('intro.draft');
    }
    return s;
  }
  return Object.freeze({validate});
})();
