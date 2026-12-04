'use strict';
// PIN is a local UI barrier, not encryption or authorization against code running in this origin.
// A session is never persisted or exported. Only the failed-attempt counter survives a reload.
const ParentAccess=(()=>{
  const IDLE_MS=10*60*1000,MAX_MS=60*60*1000,RATE_KEY='yamogu_parent_attempts_v1';
  let session=null,epoch=0,busy=false,rate={failures:0,until:0};
  const context=()=>!!S&&tab==='parent'&&!document.hidden&&Store.canWrite();
  function readRate(){try{const r=JSON.parse(localStorage.getItem(RATE_KEY));if(r&&Number.isInteger(r.failures)&&r.failures>=0&&r.failures<=4&&Number.isFinite(r.until)&&r.until>=0)rate=r}catch{}return rate}
  function writeRate(next){rate=next;try{localStorage.setItem(RATE_KEY,JSON.stringify(next))}catch{}}
  function lock(){epoch++;session=null;if(!S)return;introOpen=false;parentPage='hub';document.querySelectorAll('[data-parent-modal],[data-parent-recovery]').forEach(m=>m.remove())}
  function active(){if(session&&(!context()||Date.now()<session.start||Date.now()-session.last>=IDLE_MS||Date.now()-session.start>=MAX_MS))lock();return !!session}
  function capture(){return active()?Object.freeze({epoch,kid:S.cur,state:S}):null}
  function valid(token){return !replacingState&&active()&&(!token||(token.epoch===epoch&&token.kid===S.cur&&token.state===S))}
  function requireParent(token){if(valid(token))return true;toast('Войдите в кабинет родителя ещё раз',true);return false}
  function touch(e){if(e.isTrusted&&active())session.last=Date.now()}
  function waitMessage(){const r=readRate();return r.until>Date.now()?'Слишком много попыток. Подождите '+Math.ceil((r.until-Date.now())/1000)+' сек.':''}
  async function verify(pin){const wait=waitMessage();if(wait)return {ok:false,message:wait};const credential=S.pin;const ok=typeof pin==='string'&&/^\d{4,6}$/.test(pin)&&!!credential&&await sha(credential.salt+pin)===credential.hash;
    if(ok){writeRate({failures:0,until:0});return{ok:true}}
    const failures=readRate().failures+1;writeRate(failures>=5?{failures:0,until:Date.now()+30000}:{failures,until:0});return{ok:false,message:waitMessage()||'Неверный PIN'};
  }
  async function enter(pin){
    if(busy||replacingState||!context()||!S.pin)return{ok:false,message:'Откройте вход в кабинет родителя'};
    const rev=epoch,state=S,credential=S.pin;busy=true;
    try{const result=await verify(pin);if(rev!==epoch||S!==state||S.pin!==credential||!context())return{ok:false,message:'Вход отменён. Введите PIN ещё раз'};
      if(result.ok)session={start:Date.now(),last:Date.now()};return result;
    }finally{busy=false}
  }
  async function writePin(pin,oldPin){
    if(busy||replacingState||!context()||!/^\d{4,6}$/.test(pin))return{ok:false,message:'PIN: 4–6 цифр'};
    const previous=S.pin,state=S,rev=epoch,token=capture();
    if(previous&&!valid(token))return{ok:false,message:'Сначала войдите в кабинет родителя'};
    busy=true;
    try{
      if(previous){const result=await verify(oldPin||'');if(!result.ok)return result}
      const salt=crypto.randomUUID(),hash=await sha(salt+pin);
      if(rev!==epoch||S!==state||S.pin!==previous||!context()||(previous&&!valid(token)))return{ok:false,message:'Смена PIN отменена: кабинет закрыт'};
      S.pin={salt,hash};const result=await save();
      if(!result.ok&&previous)S.pin=previous;
      // On the very first storage failure keep the in-memory PIN so the adult can rescue a backup.
      if(!previous&&rev===epoch&&context())session={start:Date.now(),last:Date.now()};
      return{ok:result.ok,volatile:!previous&&!result.ok,message:result.ok?'':previous?'Новый PIN не сохранён. Прежний PIN продолжает действовать.':'PIN пока только в памяти. Сохраните копию или повторите запись до закрытия приложения.'};
    }finally{busy=false}
  }
  async function persistReplacement(next){
    if(replacingState||!Store.canWrite())return false;replacingState=true;
    try{const result=await Store.write(next);if(!result.ok)return false;S=next;applyNames();lock();return true}finally{replacingState=false}
  }
  async function replace(next){if(!requireParent())return false;return persistReplacement(next)}
  async function erase(word){
    // Deliberate forgotten-PIN recovery: deletes this local family, never reveals or changes its PIN in place.
    if(!context()||typeof word!=='string'||word.trim().toUpperCase()!=='УДАЛИТЬ')return false;
    const next=normalize({kids:{kirill:blank(),vika:blank()},cur:S.cur,pin:null});if(S.hintHome)next.hintHome=S.hintHome;
    const ok=await persistReplacement(next);if(ok)writeRate({failures:0,until:0});return ok;
  }
  return Object.freeze({active,capture,valid,require:requireParent,lock,enter,writePin,replace,erase,touch,waitMessage});
})();
function parentModal(html){const m=modal(html);m.dataset.parentModal='1';m.parentToken=ParentAccess.capture();
  for(const name of ['click','input','change'])m.addEventListener(name,e=>{if(!parentFormValid(m)){e.preventDefault();e.stopImmediatePropagation()}},true);return m;
}
function parentFormValid(m){return !!m&&m.isConnected&&!!m.parentToken&&ParentAccess.require(m.parentToken)}
function closeParent(){ParentAccess.lock();if(S)render()}
document.addEventListener('visibilitychange',()=>{if(document.hidden)closeParent()});
addEventListener('pagehide',()=>ParentAccess.lock());
addEventListener('pageshow',e=>{if(e.persisted)closeParent()});
for(const name of ['pointerdown','keydown','input'])document.addEventListener(name,ParentAccess.touch,{capture:true,passive:true});
setInterval(()=>{if(S&&tab==='parent'&&!ParentAccess.active()&&document.querySelector('.pnav,[data-act="i_exit"]'))render()},1000);
