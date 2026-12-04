import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {startApps} from '../service/dev.mjs';
let apps,browser,dir,tempRoot,serial=0;
const password='Synthetic-a11y-only!123';
before(async()=>{tempRoot=fs.realpathSync(os.tmpdir());dir=fs.mkdtempSync(path.join(tempRoot,'yamogu-a11y-'));browser=await chromium.launch({...process.env.YAMOGU_BROWSER_PATH?{executablePath:process.env.YAMOGU_BROWSER_PATH}:{channel:'msedge'},headless:true})});
after(async()=>{await browser?.close();if(dir){const target=path.resolve(dir);if(!target.startsWith(tempRoot+path.sep)||!path.basename(target).startsWith('yamogu-a11y-'))throw Error('UNSAFE_TEST_CLEANUP');fs.rmSync(target,{recursive:true,force:true})}});
async function fixture(t,{register=true,viewport={width:1280,height:900}}={}){
 apps=await startApps({file:path.join(dir,'family-'+(++serial)+'.sqlite')});const fixtureApps=apps;t.after(()=>fixtureApps.close());
 const errors=[],context=await browser.newContext({viewport,serviceWorkers:'block'}),parent=await context.newPage();parent.on('pageerror',e=>errors.push(String(e)));t.after(async()=>{await context.close();assert.deepEqual(errors,[])});await parent.goto(apps.parent.origin);const login='a11y-'+serial;
 if(register){await parent.getByLabel('Логин',{exact:true}).fill(login);await parent.getByLabel(/Пароль/).fill(password);await parent.getByLabel('Имя ребёнка',{exact:true}).fill('Тест Доступности');await parent.locator('#auth-form button[type=submit]').press('Enter');await parent.getByRole('heading',{name:'Тест Доступности: дела на сегодня',exact:true}).waitFor();await focused(parent,'h1')}
 return {parent,context,login,errors};
}
async function focused(page,selector){await page.waitForFunction(selector=>document.activeElement?.matches(selector),selector,{timeout:5000})}
async function nav(page,id){await page.locator('nav [data-id="'+id+'"]').press('Enter');await focused(page,'main h1')}
async function newTask(parent,title='Собрать рюкзак',coins=10){await nav(parent,'tasks');await parent.locator('[data-action=new-task]').press('Enter');await focused(parent,'#editor-title');await parent.getByLabel('Что нужно сделать?',{exact:true}).fill(title);await parent.getByLabel('Монеты',{exact:true}).fill(String(coins));await parent.locator('#editor button[type=submit]').press('Enter');await parent.locator('#editor').waitFor({state:'hidden'});await focused(parent,'[data-action=new-task]')}
async function pair(t,parent){
 await nav(parent,'devices');await parent.locator('[data-action=pair-create]').press('Enter');const code=await parent.getByTestId('pair-code').textContent();const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),child=await context.newPage();t.after(()=>context.close());await child.goto(apps.child.origin);await child.getByLabel('Код из приложения взрослого',{exact:true}).fill(code);await child.getByLabel('Название этого устройства',{exact:true}).fill('Тест клавиатуры');await child.locator('#auth-form button[type=submit]').press('Enter');await child.getByRole('heading',{name:'Почти готово',exact:true}).waitFor();await focused(child,'main h1');await parent.locator('[data-action=pair-approve]').waitFor();await parent.locator('[data-action=pair-approve]').press('Enter');await child.getByRole('heading',{name:'Сегодня я могу',exact:true}).waitFor();await focused(child,'main h1');return child;
}
async function capture(name,page){if(!process.env.YAMOGU_A11Y_CAPTURE_DIR)return;const target=path.resolve(process.env.YAMOGU_A11Y_CAPTURE_DIR);fs.mkdirSync(target,{recursive:true});await page.screenshot({path:path.join(target,name+'.png'),fullPage:!(await page.locator('dialog[open]').count())})}

test('Доступность: связанные ошибки входа и привязки, исправление без потери подсказки',async t=>{
 const {parent}=await fixture(t,{register:false});await parent.locator('[data-action=auth-login]').press('Enter');await focused(parent,'#login');assert.equal(await parent.locator('[data-action=auth-login]').getAttribute('aria-pressed'),'true');
 await parent.getByLabel('Логин',{exact:true}).fill('missing-a11y');await parent.getByLabel('Пароль',{exact:true}).fill(password);await parent.locator('#auth-form button[type=submit]').press('Enter');await parent.getByRole('alert').filter({hasText:'Логин или пароль'}).waitFor();await focused(parent,'#login');
 for(const field of ['login','password']){assert.equal(await parent.locator('#'+field).getAttribute('aria-invalid'),'true');assert.match(await parent.locator('#'+field).getAttribute('aria-describedby'),/auth-error/)}
 await capture('01-login-error-after',parent);await parent.getByLabel('Логин',{exact:true}).fill('fixed-a11y');assert.equal(await parent.locator('#login').getAttribute('aria-invalid'),null);assert.equal(await parent.locator('#login').getAttribute('aria-describedby'),'login-hint');assert.equal(await parent.locator('#auth-error').textContent(),'');
 await parent.goto(apps.child.origin);await parent.getByLabel('Название этого устройства',{exact:true}).press('Enter');await focused(parent,'#pair-code');assert.equal(await parent.locator('#pair-code').getAttribute('aria-invalid'),'true');assert.match(await parent.locator('#auth-error').textContent(),/Код из приложения взрослого/);
 await parent.getByLabel('Код из приложения взрослого',{exact:true}).fill('0000000000');await parent.locator('#auth-form button[type=submit]').press('Enter');await parent.getByRole('alert').filter({hasText:'Код не подошёл'}).waitFor();await focused(parent,'#pair-code');assert.match(await parent.locator('#pair-code').getAttribute('aria-describedby'),/pair-hint auth-error/);
});

test('Доступность: диалог удерживает Tab, Escape возвращает фокус, ошибка связана с полем',async t=>{
 const {parent}=await fixture(t);await nav(parent,'tasks');await parent.locator('[data-action=new-task]').press('Enter');await focused(parent,'#editor-title');assert.equal(await parent.getByRole('dialog',{name:'Новое дело',exact:true}).count(),1);
 await parent.keyboard.press('Shift+Tab');await focused(parent,'#editor [data-close]:last-child');await parent.keyboard.press('Tab');await focused(parent,'#editor .dialog-head button');await parent.keyboard.press('Shift+Tab');await focused(parent,'#editor .actions [data-close]');
 for(let i=0;i<14;i++){await parent.keyboard.press('Tab');assert.equal(await parent.evaluate(()=>document.getElementById('editor').contains(document.activeElement)),true)}
 await parent.keyboard.press('Escape');await focused(parent,'[data-action=new-task]');await parent.locator('[data-action=new-task]').press('Enter');await parent.getByLabel('Что нужно сделать?',{exact:true}).fill('   ');await parent.locator('#editor button[type=submit]').press('Enter');await parent.getByRole('alert').filter({hasText:'Проверьте название'}).waitFor();await focused(parent,'#task-title');assert.equal(await parent.locator('#task-title').getAttribute('aria-describedby'),'editor-error');await capture('02-task-error-after',parent);
 await parent.getByLabel('Что нужно сделать?',{exact:true}).fill('Убрать книги');await parent.locator('#editor button[type=submit]').press('Enter');await parent.locator('#editor').waitFor({state:'hidden'});await focused(parent,'[data-action=new-task]');assert.equal(await parent.getByRole('heading',{name:'Убрать книги',level:2}).count(),1);
});

test('Доступность: ребёнок отправляет дело клавиатурой, подтверждение объявляется без перехвата фокуса',async t=>{
 const {parent}=await fixture(t);await newTask(parent);const child=await pair(t,parent);await child.locator('[data-action=submit]').press('Enter');await child.getByText('Ждёт взрослого',{exact:true}).waitFor();await focused(child,'[data-task] h2');await child.waitForFunction(()=>document.querySelector('#announcer').textContent.includes('Отправлено взрослому'));
 await child.locator('nav [data-id=wishes]').focus();await nav(parent,'tasks');await parent.locator('[data-action=review]').press('Enter');await focused(parent,'#editor-title');assert.equal(await parent.getByRole('radiogroup',{name:'Какая помощь понадобилась?'}).count(),1);
 await parent.keyboard.press('Tab');await parent.keyboard.press('Tab');await focused(parent,'input[type=radio]');await parent.keyboard.press('Space');await parent.keyboard.press('ArrowDown');await parent.keyboard.press('Tab');await focused(parent,'#editor button[type=submit]');await capture('03-approval-after',parent);await parent.keyboard.press('Enter');await parent.locator('#editor').waitFor({state:'hidden'});await focused(parent,'[data-task] h2');
 await child.waitForFunction(()=>document.querySelector('#announcer').textContent.includes('Доступно 10 монет'));await focused(child,'nav [data-id=wishes]');assert.equal(await child.locator('[data-task] .tag').textContent(),'Подтверждено');assert.equal(await child.locator('.wallet').textContent(),'10 мон.');await capture('04-child-confirmed-after',child);
 // The next unchanged poll must not replace the status with noise or steal focus.
 const announcement=await child.locator('#announcer').textContent();await child.evaluate(()=>refresh());assert.equal(await child.locator('#announcer').textContent(),announcement);await focused(child,'nav [data-id=wishes]');
});

test('Доступность: фоновое изменение сохраняет форму, конфликт сообщает о причине и сохраняет ввод',async t=>{
 const {parent,context}=await fixture(t);await nav(parent,'tasks');await parent.locator('[data-action=new-task]').press('Enter');await parent.getByLabel('Что нужно сделать?',{exact:true}).fill('Мой незавершённый ввод');await parent.getByLabel('Что нужно сделать?',{exact:true}).press('ArrowLeft');const other=await context.newPage();await other.goto(apps.parent.origin);await other.getByRole('heading',{name:'Тест Доступности: дела на сегодня'}).waitFor();await newTask(other,'Другое дело');await parent.evaluate(()=>refresh());await focused(parent,'#task-title');assert.equal(await parent.inputValue('#task-title'),'Мой незавершённый ввод');
 await parent.locator('#editor button[type=submit]').press('Enter');await parent.getByRole('alert').filter({hasText:'Данные изменились'}).waitFor();await focused(parent,'#editor-error');assert.equal(await parent.inputValue('#task-title'),'Мой незавершённый ввод');assert.equal(await parent.locator('#task-title').getAttribute('aria-invalid'),null);await parent.keyboard.press('Escape');await focused(parent,'[data-action=new-task]');assert.equal(await parent.getByRole('heading',{name:'Другое дело',exact:true}).count(),1);
});

test('Доступность: ошибка сети остаётся до исправления, кнопка после повтора сохраняет фокус',async t=>{
 const {parent}=await fixture(t);await nav(parent,'wishes');await parent.locator('[data-action=new-wish]').press('Enter');await parent.getByLabel('Название',{exact:true}).fill('Совместная игра');await parent.getByLabel('Цена в монетах',{exact:true}).fill('10');await parent.locator('#editor button[type=submit]').press('Enter');await parent.locator('#editor').waitFor({state:'hidden'});
 await parent.route('**/api/commands',route=>route.abort());await parent.locator('[data-action=hide-wish]').press('Enter');await parent.locator('#notice.error').waitFor();await focused(parent,'[data-action=hide-wish]');assert.equal(await parent.locator('#app').getAttribute('aria-busy'),'false');await parent.waitForTimeout(5700);assert.equal(await parent.locator('#notice.error').isVisible(),true);await parent.unroute('**/api/commands');await parent.locator('[data-action=hide-wish]').press('Enter');await parent.getByText('Скрыто от ребёнка',{exact:true}).waitFor();await focused(parent,'[data-action=hide-wish]');
});

function luminance(rgb){const linear=rgb.map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4});return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722}
function contrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
async function metrics(page){return page.evaluate(()=>{
 const rgb=s=>s.match(/[\d.]+/g).slice(0,3).map(Number),visible=e=>e.getClientRects().length&&!e.closest('[hidden]');
 const targets=[...document.querySelectorAll('button,input,select,textarea,a[href]')].filter(e=>visible(e)&&!e.closest('dialog:not([open])')).map(e=>{const target=e.type==='radio'?e.closest('label'):e,r=target.getBoundingClientRect();return {name:e.textContent.trim()||e.labels?.[0]?.textContent.trim(),width:r.width,height:r.height}});
 const pairs=[...document.querySelectorAll('button:not(:disabled),.muted,.tag,.reward,.wallet,input')].filter(visible).filter(e=>!e.closest('dialog:not([open])')).map(e=>{const s=getComputedStyle(e);let ancestor=e,bg=s.backgroundColor;while(bg==='rgba(0, 0, 0, 0)'&&ancestor.parentElement){ancestor=ancestor.parentElement;bg=getComputedStyle(ancestor).backgroundColor}return {name:e.tagName+':'+(e.textContent||e.id).trim().slice(0,40),foreground:rgb(s.color),background:rgb(bg),border:e.tagName==='INPUT'?rgb(s.borderColor):null}});
 const a=document.activeElement,s=getComputedStyle(a);return {width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,targets,pairs,focus:{color:rgb(s.outlineColor),width:parseFloat(s.outlineWidth),style:s.outlineStyle}};
})}

test('Доступность: размеры целей, измеренный контраст, фокус и отсутствие горизонтального переполнения',async t=>{
 const {parent}=await fixture(t,{viewport:{width:390,height:844}});await newTask(parent);const child=await pair(t,parent);const measurements=[];
 for(const page of [parent,child])for(const width of [320,390,1280]){
  await page.setViewportSize({width,height:900});await page.locator('nav button').first().press('Enter');await page.keyboard.press('Tab');const m=await metrics(page);assert.equal(m.overflow,false,'viewport '+width);for(const target of m.targets)assert.ok(target.width>=24&&target.height>=24,JSON.stringify(target));for(const p of m.pairs){p.contrast=contrast(p.foreground,p.background);assert.ok(p.contrast>=4.5,JSON.stringify(p));if(p.border)assert.ok(contrast(p.border,p.background)>=3,'input border '+JSON.stringify(p))}assert.ok(m.focus.width>=3&&m.focus.style==='solid');m.focus.contrastOnWhite=contrast(m.focus.color,[255,255,255]);assert.ok(m.focus.contrastOnWhite>=3);measurements.push({app:page===parent?'parent':'child',...m});if(width===390)await capture((page===parent?'05-parent':'06-child')+'-390-after',page);
 }
 await parent.locator('[data-action=new-task]').press('Enter');await parent.getByLabel('Что нужно сделать?',{exact:true}).focus();const dialogMetrics=await metrics(parent);for(const p of dialogMetrics.pairs.filter(p=>p.border))assert.ok(contrast(p.border,p.background)>=3);measurements.push({app:'parent-dialog',...dialogMetrics});
 if(process.env.YAMOGU_A11Y_CAPTURE_DIR)fs.writeFileSync(path.join(path.resolve(process.env.YAMOGU_A11Y_CAPTURE_DIR),'measurements.json'),JSON.stringify({baselineFocusOnWhite:contrast([213,152,0],[255,255,255]),measurements},null,2));
});

test('Доступность: Escape во время сохранения и потеря сессии не оставляют фокус в удалённом диалоге',async t=>{
 const {parent,context}=await fixture(t);await nav(parent,'tasks');await parent.locator('[data-action=new-task]').press('Enter');await parent.getByLabel('Что нужно сделать?',{exact:true}).fill('Сохранить один раз');
 let release;const gate=new Promise(resolve=>{release=resolve});let started;const arrived=new Promise(resolve=>{started=resolve});await parent.route('**/api/commands',async route=>{started();await gate;await route.continue()});
 await parent.locator('#editor button[type=submit]').press('Enter');await arrived;await focused(parent,'#editor-title');await parent.keyboard.press('Escape');assert.equal(await parent.locator('#editor').isVisible(),false);release();await parent.getByRole('heading',{name:'Сохранить один раз',exact:true}).waitFor();await focused(parent,'[data-action=new-task]');assert.equal(await parent.locator('[data-task]').count(),1);await parent.unroute('**/api/commands');
 await parent.locator('[data-action=new-task]').press('Enter');await parent.getByLabel('Что нужно сделать?',{exact:true}).fill('Не сохранять после выхода');const other=await context.newPage();await other.goto(apps.parent.origin);await other.locator('[data-action=logout]').waitFor();await other.locator('[data-action=logout]').press('Enter');await other.locator('#login').waitFor();await parent.evaluate(()=>refresh());await parent.locator('#login').waitFor();await focused(parent,'main h1');assert.equal(await parent.locator('#editor').isVisible(),false);assert.equal(await parent.locator('#task-title').count(),0);assert.equal(await parent.getByText('Сохранить один раз',{exact:true}).count(),0);
});
