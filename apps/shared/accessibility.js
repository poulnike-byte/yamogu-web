'use strict';
// Shared DOM accessibility behavior. No family data or credentials are persisted.
const AppAccessibility=(()=>{
 const contextAttributes=['data-task','data-wish','data-purchase','data-device','data-pairing'];
 const controlSelector='button,input:not([type=hidden]),select,textarea,a[href],[tabindex="0"]';
 function visible(node){return !!node&&node.isConnected&&!node.matches(':disabled')&&!node.closest('[inert]')&&node.getClientRects().length>0}
 function focus(node,{preventScroll=false}={}){if(!visible(node))return false;if(!node.matches(controlSelector)&&!node.hasAttribute('tabindex'))node.tabIndex=-1;node.focus({preventScroll});return document.activeElement===node}
 function remember(){
  const node=document.activeElement;if(!node||node===document.body||!node.closest('#app,#editor'))return null;
  let selector=node.id?'#'+CSS.escape(node.id):null;
  if(!selector&&node.dataset.action)selector='[data-action="'+CSS.escape(node.dataset.action)+'"]'+(node.hasAttribute('data-id')?'[data-id="'+CSS.escape(node.dataset.id)+'"]':'');
  let context=null;
  for(const attr of contextAttributes){const card=node.closest('['+attr+']');if(card){context='['+attr+'="'+CSS.escape(card.getAttribute(attr))+'"]';break}}
  if(selector&&!context&&node.closest('nav'))selector='nav '+selector;
  const selection=typeof node.selectionStart==='number'?[node.selectionStart,node.selectionEnd,node.selectionDirection]:null;
  return {node,selector,context,selection};
 }
 function main(){return focus(document.querySelector('#app main h1'))}
 function restore(saved){
  if(!saved)return false;
  const scope=saved.context?document.querySelector(saved.context):document;
  const node=visible(saved.node)?saved.node:(saved.selector&&scope?.querySelector(saved.selector));
  if(focus(node,{preventScroll:true})){if(saved.selection&&typeof node.setSelectionRange==='function')node.setSelectionRange(...saved.selection);return true}
  if(saved.context&&focus(scope?.querySelector('h2,h3'),{preventScroll:true}))return true;
  return main();
 }
 let announcement=0;
 function announce(text){const box=document.getElementById('announcer'),ticket=++announcement;if(!box)return;box.textContent='';requestAnimationFrame(()=>{if(ticket===announcement)box.textContent=text})}
 function clearError(form){
  const box=form.querySelector('.form-error');if(!box)return;
  form.querySelectorAll('[data-form-error]').forEach(field=>{field.removeAttribute('aria-invalid');const ids=(field.getAttribute('aria-describedby')||'').split(/\s+/).filter(id=>id&&id!==box.id);if(ids.length)field.setAttribute('aria-describedby',ids.join(' '));else field.removeAttribute('aria-describedby');field.removeAttribute('data-form-error')});box.textContent='';
 }
 function formError(form,text,names=[]){
  clearError(form);const box=form.querySelector('.form-error');if(!box)return null;box.textContent=text;
  const fields=[...form.querySelectorAll('input,select,textarea')].filter(field=>names.includes(field.name));
  for(const field of fields){field.setAttribute('aria-invalid','true');field.dataset.formError='';const ids=new Set((field.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean));ids.add(box.id);field.setAttribute('aria-describedby',[...ids].join(' '))}
  return fields[0]||box;
 }
 function prepareForm(form){
  if(!form)return;form.addEventListener('input',()=>clearError(form));
  form.addEventListener('invalid',event=>{const field=event.target;if(!form.querySelector('.form-error').textContent){const label=field.labels?.[0]?.textContent.trim()||'Поле';formError(form,label+': '+field.validationMessage,[field.name])}},true);
 }
 function trapDialog(event){
  if(event.key!=='Tab')return;const dialog=event.currentTarget;
  const controls=[...dialog.querySelectorAll(controlSelector)].filter(visible).filter(node=>{
   if(node.type!=='radio'||!node.name)return true;
   const group=[...dialog.querySelectorAll('input[type=radio]')].filter(r=>r.name===node.name&&visible(r));return node===(group.find(r=>r.checked)||group[0]);
  });
  const active=document.activeElement,first=controls[0],last=controls.at(-1);
  if(!controls.length){event.preventDefault();focus(dialog.querySelector('h2'));return}
  if(!controls.includes(active)||(event.shiftKey&&active===first)||(!event.shiftKey&&active===last)){event.preventDefault();focus(event.shiftKey?last:first)}
 }
 return {remember,restore,focus,main,announce,clearError,formError,prepareForm,trapDialog};
})();
