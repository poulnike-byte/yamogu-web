'use strict';
// DOM-only accessibility helpers. No family data or credentials are persisted here.
const LegacyA11y=(()=>{
  let sequence=0;
  const keys=['data-act','data-id','data-tab','data-q','data-dir','data-help','data-tpl','data-pick','data-free','data-price'];
  const visible=e=>!!e&&e.isConnected&&!e.closest('[inert]')&&e.getClientRects().length>0&&!e.disabled;
  const heading=()=>document.querySelector('#app .top .hello b,#app main h1,#app main h2');
  const pageKey=()=>[heading()?.textContent,document.querySelector('#app main h2')?.textContent].join('|');
  function remember(){
    const e=document.activeElement,attrs=keys.filter(k=>e?.hasAttribute(k)).map(k=>[k,e.getAttribute(k)]);
    return {element:e,id:e?.id,attrs,page:pageKey(),hadFocus:!!e&&e!==document.body,selection:typeof e?.selectionStart==='number'?[e.selectionStart,e.selectionEnd]:null};
  }
  function find(saved){
    if(!saved)return null;
    if(visible(saved.element))return saved.element;
    const selector=saved.id?'#'+CSS.escape(saved.id):saved.attrs?.length?saved.attrs.map(([k,v])=>'['+k+'="'+CSS.escape(v)+'"]').join(''):'';
    return selector?[...document.querySelectorAll(selector)].find(visible):null;
  }
  function focus(e){if(!visible(e))return false;if(!e.matches('button,input,textarea,select,a[href],[tabindex]'))e.tabIndex=-1;e.focus({preventScroll:true});e.scrollIntoView({block:'nearest'});return document.activeElement===e}
  function restore(saved){const target=find(saved);if(focus(target)){if(saved.selection&&target.setSelectionRange)try{target.setSelectionRange(...saved.selection)}catch{}return}focus(heading())}
  function afterRender(saved){
    const title=heading();if(title){title.setAttribute('role','heading');title.setAttribute('aria-level','1');title.tabIndex=-1}
    if(document.querySelector('dialog.modal[open]'))return;
    if(saved.page!==pageKey()||saved.hadFocus){if(saved.page!==pageKey())focus(title);else restore(saved)}
  }
  function announcer(root=document.body){
    let el=root.querySelector(':scope > [data-announcer]');
    if(!el){el=document.createElement('div');el.dataset.announcer='1';el.className='sr-only';el.setAttribute('role','status');el.setAttribute('aria-live','polite');el.setAttribute('aria-atomic','true');root.appendChild(el)}return el;
  }
  function announce(message){const root=[...document.querySelectorAll('dialog.modal[open]')].at(-1)||document.body,el=announcer(root);el.textContent='';setTimeout(()=>{if(el.isConnected)el.textContent=message},20)}
  function clearError(root){
    root.querySelectorAll('[data-form-error]').forEach(note=>{
      root.querySelectorAll('[aria-describedby]').forEach(field=>{const ids=field.getAttribute('aria-describedby').split(/\s+/).filter(x=>x!==note.id);if(ids.length)field.setAttribute('aria-describedby',ids.join(' '));else field.removeAttribute('aria-describedby');if(field.dataset.errorId===note.id){field.removeAttribute('aria-invalid');delete field.dataset.errorId}});note.remove();
    });
  }
  function error(root,ids,message){
    if(!root?.isConnected)return;
    const fields=ids.map(id=>root.querySelector('#'+CSS.escape(id))).filter(visible);if(ids.length&&!fields.length)return;
    clearError(root);const note=document.createElement('p');note.className='form-error';note.dataset.formError='1';note.id='form-error-'+(++sequence);note.setAttribute('role','alert');note.tabIndex=-1;note.textContent=message;
    if(fields[0])fields[0].insertAdjacentElement('afterend',note);else(root.querySelector('.sheet')||root).appendChild(note);
    for(const field of fields){field.setAttribute('aria-invalid','true');field.dataset.errorId=note.id;field.setAttribute('aria-describedby',[field.getAttribute('aria-describedby'),note.id].filter(Boolean).join(' '))}focus(fields[0]||note);return false;
  }
  function dialog(html){
    const saved=remember(),m=document.createElement('dialog');m.className='modal';m.innerHTML='<div class="sheet">'+html+'</div>';
    const sheet=m.querySelector('.sheet'),title=sheet.querySelector('h1,h2,h3');
    if(title){title.id='dialog-title-'+(++sequence);title.tabIndex=-1;m.setAttribute('aria-labelledby',title.id)}else m.setAttribute('aria-label','Окно ЯмогУ!');
    m.setAttribute('aria-modal','true');
    const close=document.createElement('button');close.type='button';close.className='btn sm soft modal-close';close.textContent='Закрыть окно';sheet.appendChild(close);
    let removed=false;
    m.remove=()=>{const connected=m.isConnected;if(m.open)m.close();Element.prototype.remove.call(m);if(removed||!connected)return;removed=true;restore(saved);queueMicrotask(()=>{if(!document.querySelector('dialog.modal[open]')&&document.activeElement===document.body)restore(saved)})};
    const dismiss=()=>{if(m.dataset.busy){announce('Дождитесь завершения операции');return}m.remove()};
    close.onclick=dismiss;m.addEventListener('cancel',e=>{e.preventDefault();dismiss()});m.addEventListener('click',e=>{if(e.target===m)dismiss()});
    m.addEventListener('keydown',e=>{
      if(e.key!=='Tab')return;
      const items=[...m.querySelectorAll('button,input:not([type=hidden]),textarea,select,a[href],[tabindex]')].filter(el=>el.tabIndex>=0&&visible(el));
      const first=items[0],last=items.at(-1),active=document.activeElement;
      if(!first){e.preventDefault();focus(title);return}
      if(e.shiftKey&&(active===first||!items.includes(active))){e.preventDefault();focus(last)}else if(!e.shiftKey&&(active===last||!items.includes(active))){e.preventDefault();focus(first)}
    });
    document.body.appendChild(m);announcer(m);m.showModal();focus(title||close);return m;
  }
  document.addEventListener('keydown',e=>{
    const el=e.target.closest?.('[role="button"]');
    if(e.defaultPrevented||!el||e.target!==el||el.matches('button,input,a[href]')||!visible(el)||el.getAttribute('aria-disabled')==='true'||!['Enter',' '].includes(e.key))return;
    e.preventDefault();if(!e.repeat)el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
  });
  document.addEventListener('input',e=>{if(e.target.dataset.errorId)clearError(e.target.closest('.modal')||document.getElementById('app'))});
  document.addEventListener('change',e=>{if(e.target.dataset.errorId)clearError(e.target.closest('.modal')||document.getElementById('app'))});
  announcer();return Object.freeze({remember,afterRender,announce,error,dialog});
})();
