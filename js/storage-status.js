'use strict';
// Сообщение вне перерисовываемого app: ошибка не теряется при переходе между экранами.
function renderStorageStatus(){
  const state=Store.status();let box=document.getElementById('storage-status');
  if(!box){box=document.createElement('aside');box.id='storage-status';box.setAttribute('role','status');box.setAttribute('aria-live','polite');document.body.appendChild(box)}
  box.replaceChildren();box.hidden=!state.pending&&!state.error&&state.editing.active;if(box.hidden)return;
  document.getElementById('app').inert=!state.editing.active;
  if(!state.editing.active){
    const note=document.createElement('p');note.textContent=state.editing.requesting?'Открываем актуальные данные…':state.editing.supported?'Редактирование открыто в другой вкладке. Здесь данные доступны только для просмотра.':'Этот браузер не поддерживает безопасное редактирование в нескольких вкладках. Откройте приложение в актуальном браузере.';box.appendChild(note);
    if(state.editing.supported){const take=document.createElement('button');take.id='take-editor';take.className='btn sm';take.textContent='Работать в этой вкладке';take.disabled=state.editing.requesting;take.onclick=async()=>{take.disabled=true;if(!await Store.takeControl())toast('Сохраните изменения и закройте открытые формы в другой вкладке. Если она не отвечает — закройте её и попробуйте снова.',true)};box.appendChild(take)}return;
  }
  const text=document.createElement('p');text.textContent=state.pending?'Сохраняем изменения…':'Изменения не сохранены. Не закрывайте приложение: попробуйте ещё раз или сохраните копию.';box.appendChild(text);
  if(state.error&&!state.pending){
    const retry=document.createElement('button');retry.className='btn sm';retry.textContent='Повторить';retry.onclick=()=>save();box.appendChild(retry);
    const copy=document.createElement('button');copy.className='btn sm soft';copy.textContent='Сохранить копию';copy.onclick=()=>{if(ParentAccess.active())exportBackup();else{if(!S.cur)S.cur='kirill';tab='parent';parentPage='hub';S.onb.done=true;render();toast('Для копии нужен вход родителя',true)}};box.appendChild(copy);
  }
}
addEventListener('yamogu-storage',renderStorageStatus);
