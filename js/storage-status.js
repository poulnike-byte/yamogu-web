'use strict';
// Сообщение вне перерисовываемого app: ошибка не теряется при переходе между экранами.
function renderStorageStatus(){
  const state=Store.status();let box=document.getElementById('storage-status');
  if(!box){box=document.createElement('aside');box.id='storage-status';box.setAttribute('role','status');box.setAttribute('aria-live','polite');document.body.appendChild(box)}
  box.replaceChildren();box.hidden=!state.pending&&!state.error;if(box.hidden)return;
  const text=document.createElement('p');text.textContent=state.pending?'Сохраняем изменения…':'Изменения не сохранены. Не закрывайте приложение: попробуйте ещё раз или сохраните копию.';box.appendChild(text);
  if(state.error&&!state.pending){
    const retry=document.createElement('button');retry.className='btn sm';retry.textContent='Повторить';retry.onclick=()=>save();box.appendChild(retry);
    const copy=document.createElement('button');copy.className='btn sm soft';copy.textContent='Сохранить копию';copy.onclick=()=>{if(unlocked)exportBackup();else{if(!S.cur)S.cur='kirill';tab='parent';parentPage='hub';S.onb.done=true;render();toast('Для копии нужен вход родителя',true)}};box.appendChild(copy);
  }
}
addEventListener('yamogu-storage',renderStorageStatus);
