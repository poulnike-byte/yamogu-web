'use strict';
// Один редактор локального семейного снимка на origin. BroadcastChannel только
// просит передать управление; право записи даёт исключительно браузерный Web Lock.
const EditorLease=(()=>{
  const NAME='yamogu-v2-editor',sender=crypto.randomUUID();
  let held=null,channel=null,supported=!!navigator.locks?.request,canRelease=async()=>false,taking=null,releasing=false,denied=false;
  const state=()=>({active:!!held,supported,requesting:!!taking});
  const emit=()=>window.dispatchEvent(new CustomEvent('yamogu-editor-mode',{detail:state()}));
  function release(expected=held){if(!expected||held!==expected)return;held=null;expected.resolve();emit()}
  function acquire(){
    if(held)return Promise.resolve(true);if(!supported)return Promise.resolve(false);
    return new Promise(resolve=>{
      try{navigator.locks.request(NAME,{mode:'exclusive',ifAvailable:true},async lock=>{
        if(!lock){resolve(false);return}
        let unlock;const waiting=new Promise(r=>unlock=r),token={resolve:unlock};held=token;resolve(true);emit();
        await waiting;if(held===token){held=null;emit()}
      }).catch(()=>{supported=false;resolve(false);emit()})}catch{supported=false;resolve(false);emit()}
    });
  }
  function connect(){
    try{channel=new BroadcastChannel(NAME);channel.onmessage=async({data})=>{
      if(!data||data.sender===sender)return;
      if(data.type==='busy'&&data.to===sender){denied=true;return}
      if(data.type!=='request'||!held||releasing)return;
      const token=held;releasing=true;
      try{if(await canRelease()&&held===token)release(token);else channel.postMessage({type:'busy',sender,to:data.sender})}finally{releasing=false}
    }}catch{channel=null}
  }
  return{
    async init(options){canRelease=options.canRelease;connect();await acquire();emit()},
    state,
    active:()=>!!held,
    async takeControl(){
      if(held)return true;if(taking)return taking;
      taking=(async()=>{
        if(await acquire())return true;if(!supported||!channel)return false;
        denied=false;channel.postMessage({type:'request',sender});
        // Нет принудительного steal: неотвечающая вкладка может сохранять данные.
        for(let i=0;i<20&&!denied;i++){await new Promise(r=>setTimeout(r,80));if(await acquire())return true}
        return false;
      })();emit();try{return await taking}finally{taking=null;emit()}
    },
    releaseAfter(promise){const token=held;return Promise.resolve(promise).finally(()=>release(token))}
  };
})();
