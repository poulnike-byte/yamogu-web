'use strict';
// Снимок сохраняется целиком. Успех означает запись хотя бы в одно хранилище;
// IndexedDB подтверждается событием transaction.complete, а не выдачей запроса put.
// Два хранилища этого браузера не заменяют внешнюю резервную копию.
const Store=(()=>{
  const KEY='yamogu_v2',DB='yamogu',OS='kv',IDB_KEY='state';
  let db=null,idbState=null,lastJson='',queue=Promise.resolve({ok:true}),pending=0,lastStamp=0;
  let lastResult={ok:true,localStorage:false,indexedDB:false},error=null;
  const parse=json=>{try{const s=JSON.parse(json);return s&&s.kids?s:null}catch{return null}};
  const clone=s=>s?JSON.parse(JSON.stringify(s)):null;
  const status=()=>({pending,error,lastResult:{...lastResult}});
  const emit=()=>window.dispatchEvent(new CustomEvent('yamogu-storage',{detail:status()}));
  const openDb=()=>new Promise(resolve=>{
    let settled=false;const finish=value=>{if(settled){if(value)value.close();return}settled=true;clearTimeout(timer);resolve(value)};
    const timer=setTimeout(()=>finish(null),1500);
    try{const req=indexedDB.open(DB,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(OS))req.result.createObjectStore(OS)};req.onsuccess=()=>finish(req.result);req.onerror=req.onblocked=()=>finish(null)}catch{finish(null)}
  });
  const idbGet=()=>new Promise(resolve=>{
    if(!db)return resolve(null);let done=false;const finish=v=>{if(done)return;done=true;clearTimeout(timer);resolve(v)};
    const timer=setTimeout(()=>finish(null),1500);
    try{const req=db.transaction(OS,'readonly').objectStore(OS).get(IDB_KEY);req.onsuccess=()=>finish(req.result||null);req.onerror=()=>finish(null)}catch{finish(null)}
  });
  const idbPut=json=>new Promise(resolve=>{
    if(!db)return resolve(false);let tx,timer,done=false;
    const finish=ok=>{if(done)return;done=true;clearTimeout(timer);resolve(ok)};
    try{
      tx=db.transaction(OS,'readwrite');
      tx.oncomplete=()=>finish(true);tx.onabort=()=>finish(false);tx.onerror=()=>{}; // ошибка запроса завершится abort; не считать put успехом
      timer=setTimeout(()=>{try{tx.abort()}catch{/* complete/abort уже поставлен в очередь событий */}},3000);
      tx.objectStore(OS).put(json,IDB_KEY);
    }catch{if(tx)try{tx.abort()}catch{}finish(false)}
  });
  async function persist(snapshot){
    const json=JSON.stringify(snapshot);
    if(json===lastJson&&lastResult.ok)return{...lastResult};
    let ls=false;
    try{
      localStorage.setItem(KEY,json);ls=true;
    }catch{}
    const idb=await idbPut(json),ok=ls||idb;
    if(idb)idbState=JSON.parse(json);
    if(ok)lastJson=json;
    return{ok,localStorage:ls,indexedDB:idb,code:ok?null:'STORAGE_UNAVAILABLE'};
  }
  return{
    async init(){
      db=await openDb();if(db)db.onversionchange=()=>{db.close();db=null};
      idbState=parse(await idbGet());
      try{Promise.resolve(navigator.storage?.persist?.()).catch(()=>{})}catch{}
      const current=this.read();lastStamp=current?current._t||0:0;
    },
    read(){
      let local=null;try{local=parse(localStorage.getItem(KEY))}catch{}
      const best=local&&idbState?((idbState._t||0)>(local._t||0)?idbState:local):local||idbState;
      return clone(best); // вызывающий код не меняет подтверждённый снимок по ссылке
    },
    write(state){
      let snapshot;
      try{snapshot=clone(state);snapshot._t=lastStamp=Math.max(Date.now(),lastStamp+1)}catch{return Promise.resolve({ok:false,code:'INVALID_STATE'})}
      pending++;error=null;emit();
      const operation=queue.then(()=>persist(snapshot)).catch(()=>({ok:false,localStorage:false,indexedDB:false,code:'STORAGE_UNAVAILABLE'})).then(result=>{
        pending--;lastResult=result;error=result.ok?null:result.code;emit();return result;
      });
      queue=operation;return operation;
    },
    // Все принятые write уже в очереди; повторный flush не создаёт ещё одну запись.
    flush(){return queue},
    status
  };
})();
addEventListener('pagehide',()=>Store.flush());
document.addEventListener('visibilitychange',()=>{if(document.hidden)Store.flush()});
