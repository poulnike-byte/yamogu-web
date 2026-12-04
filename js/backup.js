'use strict';
// Резервная копия данных. Данные веб-версии лежат только в браузере телефона: очистка Safari или новый телефон = потеря,
// поэтому родитель может сохранить копию в файл (через «Поделиться»: Файлы, почта, мессенджер) и восстановить её.
// Файл — JSON {app,format,exported,data}. PIN в копию НЕ входит: короткий PIN по файлу легко подобрать; при восстановлении
// остаётся PIN этого устройства (если его нет — родитель задаёт новый).
const BACKUP_FORMAT=1,BACKUP_MAX=5*1024*1024,BACKUP_NAG_DAYS=14;

function buildBackup(){
  if(!ParentAccess.require())throw new Error('Нужен вход родителя');
  const d=JSON.parse(JSON.stringify(S));delete d.pin;delete d._t;
  return JSON.stringify({app:'yamogu-web',format:BACKUP_FORMAT,exported:new Date().toISOString(),data:d},null,1);
}
// Проверка файла; возвращает {data,exported} или {err:'понятный текст'}
function parseBackup(text){
  if(typeof text!=='string'||new TextEncoder().encode(text).byteLength>BACKUP_MAX)return{err:'Файл слишком большой или повреждён'};
  let o;try{o=JSON.parse(text)}catch(e){return{err:'Это не файл копии ЯмогУ!'}}
  if(!o||Array.isArray(o)||o.app!=='yamogu-web'||!o.data||typeof o.data!=='object'||Object.keys(o).some(k=>!['app','format','exported','data'].includes(k)))return{err:'Это не файл копии ЯмогУ!'};
  if(Number.isInteger(o.format)&&o.format>BACKUP_FORMAT)return{err:'Копия сделана более новой версией приложения. Обновите приложение.'};
  if(o.format!==BACKUP_FORMAT)return{err:'Неизвестный формат копии. Нужен файл, сохранённый в ЯмогУ!'};
  if(o.exported!==undefined&&(typeof o.exported!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(o.exported)||!Number.isFinite(Date.parse(o.exported))||new Date(o.exported).toISOString()!==o.exported))return{err:'В копии неверно указана дата сохранения'};
  try{const data=StateSchema.validate(o.data);delete data.pin;delete data._t;return{data,exported:o.exported}}
  catch(e){return{err:e.message||'Файл копии повреждён'}};
}
async function restoreBackup(d){
  if(!ParentAccess.require())throw new Error('Нужен вход родителя');
  const next=normalize(StateSchema.validate(d));next.pin=S.pin||null;
  // Восстановление не является новым экспортом. Дата последнего экспорта относится к этому устройству.
  if(S.lastBackup)next.lastBackup=S.lastBackup;else delete next.lastBackup;
  next.lastRestore=dayStr();
  if(!await replaceState(next))throw new Error('Не удалось сохранить копию. Прежние данные не изменены.');
  introOpen=false;parentPage='hub';wishPage='main';
}
function markBackup(token){if(!ParentAccess.require(token))return;S.lastBackup=dayStr();save()}
async function exportBackup(){
  if(!ParentAccess.require())return;const token=ParentAccess.capture();
  const text=buildBackup(),name='yamogu-backup-'+dayStr()+'.json',file=new File([text],name,{type:'application/json'});
  try{if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:'Копия данных ЯмогУ!'});markBackup(token);render();return}}
  catch(e){if(e&&e.name==='AbortError')return}   // закрыл окно «Поделиться» — копия не сделана
  if(!ParentAccess.require(token))return;
  const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=name;document.body.appendChild(a);a.click();
  setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500);markBackup(token);toast('Скачивание копии начато. Проверьте файл в загрузках.',true);render();
}
const daysSinceBackup=()=>S.lastBackup?Math.max(0,daysBetween(S.lastBackup,dayStr())):null;
const hasWork=()=>Object.values(S.kids).some(k=>k.log.length||k.coins||k.tasks.length||k.wishes.length);

// ---- интерфейс (Настройки родителя) ----
function backupBlock(){
  const d=daysSinceBackup();
  return`<div class="sec"><h2>Резервная копия</h2></div><p class="small" style="margin:0 4px 8px">Данные хранятся только на этом телефоне. Сохраните копию в файл (например, в «Файлы» или на почту): если телефон потеряется или браузер очистят, данные можно будет вернуть. PIN в копию не входит.</p>
   <p class="small" style="margin:0 4px 8px;font-weight:800">${S.lastBackup?'Последний экспорт: '+S.lastBackup.split('-').reverse().join('.')+(d?` (${d} ${plural(d,'день','дня','дней')} назад)`:' (сегодня)'):'Копия ещё не экспортировалась'}</p>
   <p class="small">Дата экспорта означает передачу файла браузеру. Убедитесь, что файл появился в выбранной папке.</p>
   <div class="row" style="margin-bottom:12px"><button class="btn sm" data-act="backup">Сохранить копию</button><button class="btn sm soft" data-act="restore">Восстановить из файла</button></div>
   <input type="file" id="bk-file" accept=".json,application/json" hidden>`;
}
// Мягкое напоминание на главной странице кабинета: есть что терять, а копии давно нет
function backupNag(){
  if(!hasWork())return'';const d=daysSinceBackup();
  if(d!==null&&d<BACKUP_NAG_DAYS)return'';
  return`<div class="card c0" data-act="pp" data-id="settings" role="button" tabindex="0" style="cursor:pointer"><b>Сделайте копию данных</b><div class="small">${d===null?'Копия ещё не делалась.':'Последней копии '+d+' '+plural(d,'день','дня','дней')+'.'} Нажмите, чтобы сохранить её в файл: так данные не пропадут.</div></div>`;
}
function confirmRestore(text){
  if(!ParentAccess.require())return;
  const r=parseBackup(text);if(r.err)return toast(r.err);
  const d=r.data,cnt=id=>d.kids[id].tasks.length+' '+plural(d.kids[id].tasks.length,'задание','задания','заданий')+', монет '+(d.kids[id].coins||0);
  const when=r.exported?new Date(r.exported).toLocaleDateString('ru-RU'):'неизвестно';
  const m=parentModal(`<h3>Восстановить данные?</h3><p class="ip">Копия от ${esc(when)}:<br>Кирилл: ${esc(cnt('kirill'))}<br>Вика: ${esc(cnt('vika'))}</p>
    <p class="ip"><b>Все данные на этом телефоне будут заменены данными из копии.</b> PIN останется прежним.</p>
    <button class="btn full red" id="rs-ok">Заменить данные</button><button class="btn full soft" id="rs-no" style="margin-top:8px">Отмена</button>`);
  m.querySelector('#rs-no').onclick=()=>m.remove();
  m.querySelector('#rs-ok').onclick=async()=>{if(!parentFormValid(m)||m.dataset.busy)return;m.dataset.busy='1';m.setAttribute('aria-busy','true');m.querySelector('#rs-ok').textContent='Восстанавливаем…';m.querySelectorAll('button').forEach(b=>b.disabled=true);try{await restoreBackup(d);m.remove();toast('Данные восстановлены');tab='parent';render()}catch(e){toast(e.message||'Не удалось восстановить копию',true)}finally{delete m.dataset.busy;m.removeAttribute('aria-busy');m.querySelector('#rs-ok').textContent='Заменить данные';m.querySelectorAll('button').forEach(b=>b.disabled=false)}};
}
document.addEventListener('change',async e=>{
  if(!e.target||e.target.id!=='bk-file'||!e.target.files||!e.target.files[0])return;
  if(!ParentAccess.require())return;const token=ParentAccess.capture();
  const f=e.target.files[0];e.target.value='';
  if(f.size>BACKUP_MAX)return toast('Файл слишком большой');
  try{const text=await f.text();if(ParentAccess.require(token))confirmRestore(text)}catch(err){toast('Не удалось прочитать файл')}
});
