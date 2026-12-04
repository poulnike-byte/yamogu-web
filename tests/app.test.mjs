// Автопроверки ЯмогУ! в настоящем браузере (Edge/Chrome, отдельный браузер не скачивается).
// Запуск: npm install && npm test. Каждая проверка идёт в чистом профиле браузера.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startStaticServer } from './support/static-server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Браузер для проверок: по умолчанию установленный Microsoft Edge (как раньше).
// YAMOGU_BROWSER_PATH задаёт путь к другому Chromium-браузеру.
const BROWSER = process.env.YAMOGU_BROWSER_PATH ? { executablePath: process.env.YAMOGU_BROWSER_PATH } : { channel: 'msedge' };
let server, base;
test.before(async () => {
  server=await startStaticServer({root});
  base=server.origin+'/';
});

test.after(() => server?.close());

// Чистый профиль; s.reopen() закрывает и снова открывает браузер с теми же данными (проверка сохранения)
async function session(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yamogu-e2e-'));
  const open = async () => {
    const ctx = await chromium.launchPersistentContext(dir, { ...BROWSER, headless: true, viewport: { width: 420, height: 900 } });
    const page = ctx.pages()[0] || await ctx.newPage();
    page.on('pageerror', e => { throw e; });
    await page.goto(base);
    await page.waitForFunction(() => typeof S !== 'undefined' && S);
    return { ctx, page };
  };
  let cur = await open();
  const api = {
    get page() { return cur.page; },
    reopen: async () => { await cur.page.evaluate(() => Store.flush()); await cur.ctx.close(); cur = await open(); },
  };
  try { await fn(api); } finally { await cur.ctx.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); }
}
// После перезапуска выбранный ребёнок сохраняется — тогда экран выбора не показывается
const asKirill = async p => { await p.waitForFunction(() => S.onb); await p.evaluate(() => { if (!S.onb.done) { S.onb.done = true; save(); render(); } });   // онбординг проверяется отдельным тестом
  await p.waitForSelector('nav,[data-act=who]'); if (await p.isVisible('[data-act=who][data-id=kirill]')) await p.click('[data-act=who][data-id=kirill]'); await p.waitForSelector('nav'); };
// Из кабинета в детский режим — только через «Выйти из кабинета» (в родительской навигации четыре пункта по спецификации)
const kidMode = async p => { if (await p.isVisible('[data-act=pn][data-id=hub]')) { await p.click('[data-act=pn][data-id=hub]'); await p.click('[data-act=lock]'); } };
const toParent = async (p, pin, page) => {
  await p.click('[data-tab=home]'); await p.click('[data-act=toparent]');
  await p.fill('#pin', pin); await p.click('[data-act=newpin],[data-act=unlock]');
  await exitIntro(p); if (page) await p.click(`[data-act=pp][data-id=${page}]`);
};
// У нового родителя после PIN открывается «Знакомство»: в проверках из него выходим
const exitIntro = async p => { if (await p.waitForSelector('[data-act=i_exit],[data-act=addtask]', { timeout: 3000 }).then(e => e.getAttribute('data-act')).catch(() => '') === 'i_exit') await p.click('[data-act=i_exit]'); };

test('PIN: задаётся, переживает перезапуск, неверный не пускает', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468');
  await p.waitForSelector('text=Моя семья');
  await s.reopen(); p = s.page; await asKirill(p);
  await p.click('[data-tab=home]'); await p.click('[data-act=toparent]'); await p.fill('#pin', '1111'); await p.click('[data-act=unlock]');
  await p.waitForSelector('.form-error');   // Ошибка остаётся возле PIN до исправления ввода.
  assert.ok(!await p.isVisible('text=Моя семья'));
  await p.fill('#pin', '2468'); await p.click('[data-act=unlock]'); await exitIntro(p);
  await p.waitForSelector('text=Моя семья');
}));

test('«Забыли PIN?»: нужно слово УДАЛИТЬ, потом новый PIN', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468');
  await p.evaluate(() => { ParentAccess.lock(); render(); });
  await p.click('[data-act=forgot]'); await p.fill('#fg-w', 'нет'); await p.click('#fg-ok');
  assert.equal(await p.evaluate(() => !!S.pin), true, 'без слова ничего не удаляется');
  await p.fill('#fg-w', 'удалить'); await p.click('#fg-ok');
  await p.waitForSelector('#fg-ok',{state:'detached'}); // сброс завершается после подтверждённой записи, не сразу после click
  assert.equal(await p.evaluate(() => S.pin), null);
  await p.fill('#pin', '1357'); await p.click('[data-act=newpin]'); await exitIntro(p); await p.waitForSelector('text=Моя семья');
}));

test('Задание: ребёнок отправляет, родитель подтверждает — награда один раз', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468', 'tasks');
  await p.click('[data-act=addtask]'); await p.fill('#f-t', 'Собрать портфель'); await p.fill('#f-c', '20'); await p.fill('#f-x', '10');
  await p.selectOption('#f-s', '+Самоорганизация'); await p.click('#f-ok');
  await kidMode(p); await p.click('[data-tab=home]'); await p.click('[data-act=submit]');
  await p.click('[data-act=toparent]'); await p.fill('#pin', '2468'); await p.click('[data-act=unlock]'); await exitIntro(p); await p.click('[data-act=pp][data-id=review]');
  await p.click('[data-act=review]');
  assert.ok(await p.isDisabled('#rv-ok'), 'без выбора помощи подтвердить нельзя');
  await p.click('[data-help=INDEPENDENT]'); await p.click('#rv-ok');
  assert.deepEqual(await p.evaluate(() => [K().coins, K().xp, K().log.length, K().log[0].help, !!K().log[0].skill]), [20, 10, 1, 'INDEPENDENT', true]);
  await p.evaluate(() => approve(K().tasks[0].id));   // повторное подтверждение не платит
  assert.equal(await p.evaluate(() => K().coins), 20);
}));

test('Повторы: задание на сегодня создаётся один раз и после перезапуска', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468', 'tasks');
  await p.click('[data-act=addtask]'); await p.fill('#f-t', 'Зубы'); await p.selectOption('#f-r', 'daily'); await p.click('#f-ok');
  const n = () => p.evaluate(() => todays(K()).filter(t => t.title === 'Зубы').length);
  assert.equal(await n(), 1);
  await s.reopen(); p = s.page; await asKirill(p);
  assert.equal(await n(), 1, 'после перезапуска дубля быть не должно');
  assert.equal(await p.evaluate(() => occursOn('weekdays', '2026-11-01')), false);   // воскресенье
}));

test('Цели: ставятся, считаются по подтверждённым, неверные значения отклоняются', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468', 'goals');
  await p.click('[data-act=addgoal]'); await p.fill('#g-t', 'ab'); await p.click('#g-ok');
  assert.equal(await p.evaluate(() => K().goals.length), 0);
  await p.fill('#g-t', 'Рюкзак с вечера'); await p.fill('#g-n', '2'); await p.click('#g-ok');
  await p.evaluate(() => { for (let i = 0; i < 2; i++) { K().tasks.push({ id: 'z' + i, title: 'З', desc: '', coins: 1, xp: 1, status: 'AVAILABLE' }); submit('z' + i); approve('z' + i, 'INDEPENDENT'); } });
  await kidMode(p); await p.click('[data-tab=goals]'); await p.waitForSelector('text=Цель недели достигнута');
}));

test('Прогресс: неделя по дням, навыки, достижения', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p,'2468');
  await p.evaluate(() => { const sk = addSkill(K(), 'Порядок'); K().log.push({ day: dayStr(), title: 'x', skill: sk.id, help: 'INDEPENDENT' }); K().tasks.push({ id: 'w', title: 'W', desc: '', coins: 1, xp: 1, status: 'AVAILABLE' }); submit('w'); render(); });
  await kidMode(p);await p.click('[data-tab=progress]');
  for (const t of ['Моя неделя', 'Последние 4 недели', 'Мои навыки', 'достижение']) assert.ok(await p.isVisible(`text=${t}`), t);
  assert.equal(await p.locator('[role=img][aria-label*="сегодня"]').count(), 1);
}));

test('Звук: играет при подтверждении, родитель может выключить, файл доступен', async () => session(async s => {
  let p = s.page; await asKirill(p);
  const wav = await p.evaluate(async () => { const r = await fetch('sounds/ok.wav'); return [r.status, (await r.arrayBuffer()).byteLength]; });
  assert.equal(wav[0], 200); assert.ok(wav[1] > 50000, 'файл звука не пустой');
  assert.equal(await p.evaluate(() => typeof Howl), 'function');
  await p.evaluate(() => { window.__plays = 0; Howl.prototype.play = function () { window.__plays++; return 0; }; });   // слышать звук тест не может — считаем вызовы
  await toParent(p,'2468');
  const approveOne = async id => {
    await p.evaluate(i => { K().tasks.push({ id: i, title: i, desc: '', coins: 1, xp: 1, status: 'AVAILABLE' }); submit(i); tab = 'parent'; parentPage = 'review'; render(); }, id);
    await p.click(`[data-act=review][data-id=${id}]`); await p.click('[data-help=INDEPENDENT]'); await p.click('#rv-ok');
  };
  await approveOne('a1'); assert.equal(await p.evaluate(() => window.__plays), 1, 'при подтверждении звук играет');
  await p.evaluate(() => { tab = 'parent'; parentPage = 'settings'; render(); });
  await p.click('[data-act=sound]'); assert.equal(await p.evaluate(() => S.sound), false); assert.ok(await p.isVisible('text=выключен'));
  await approveOne('a2'); assert.equal(await p.evaluate(() => window.__plays), 1, 'при выключенном звуке тишина');
}));

test('Отчёт родителя: неделя и 4 недели, возвраты, уровни помощи, сравнение', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468', 'report');
  await p.evaluate(() => {
    const d = dayStr();
    K().log.push({ day: d, title: 'a', help: 'INDEPENDENT' }, { day: d, title: 'b', help: 'SMALL_HELP' }, { day: d, title: 'c', help: 'UNKNOWN' }, { day: addDays(d, -15), title: 'old', help: 'INDEPENDENT' });
    K().tasks.push({ id: 'r1', title: 'R', desc: '', coins: 1, xp: 1, status: 'AVAILABLE' }); submit('r1'); reject('r1');
    K().tasks.push({ id: 'r2', title: 'R2', desc: '', coins: 1, xp: 1, status: 'AVAILABLE' }); submit('r2');
    render();
  });
  assert.ok(await p.isVisible('text=Уровень помощи при подтверждённых'));
  assert.deepEqual(await p.evaluate(() => { const w = periodData(K(), mondayOf(dayStr()), addDays(mondayOf(dayStr()), 6)); return [w.approved, w.waiting, w.returned, w.assessed]; }), [3, 1, 1, 2]);
  assert.ok(await p.isVisible('text=Для сравнения с прошлой неделей пока мало'));
  await p.click('[data-act=range][data-id="4w"]');
  assert.equal(await p.evaluate(() => periodData(K(), addDays(dayStr(), -27), dayStr()).approved), 4);
  assert.ok(await p.isVisible('text=Из 6 отправленных'), 'в 4 недели: 4 подтверждено + 1 ждёт + 1 возвращено');
  assert.ok(await p.isVisible('text=«Не оценено» значит'));
}));

test('Желания: покупка с подтверждением, цель, отложить, выдать, отменить, скрыть', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468', 'wishes');
  // родитель: проверка цены и название, потом желание из шаблона
  await p.click('[data-act=addwish]'); await p.click('[data-pick="own"]');
  await p.fill('#w-t', 'Кино'); await p.fill('#w-p', '5'); await p.click('#w-ok');
  assert.equal(await p.evaluate(() => K().wishes.length), 0, 'цена меньше 10 отклоняется');
  await p.fill('#w-p', '300'); await p.click('#w-ok');
  await p.click('[data-act=addwish]'); await p.click('[data-pick="0"]'); await p.click('#w-ok');   // «Выбрать мультфильм на вечер», 150
  assert.deepEqual(await p.evaluate(() => K().wishes.map(w => [w.title, w.price])), [['Кино', 300], ['Выбрать мультфильм на вечер', 150]]);
  await p.evaluate(() => { K().coins = 500; });
  // ребёнок: покупка через подтверждение
  await kidMode(p); await p.click('[data-tab=wishes]');
  await p.locator('[data-act=wishbuy]').first().click();
  assert.ok(await p.isVisible('text=Купить «Кино»?'));
  await p.click('#by-no'); assert.equal(await p.evaluate(() => K().purchases.length), 0, '«Не сейчас» ничего не покупает');
  await p.locator('[data-act=wishbuy]').first().click(); await p.click('#by-ok');
  assert.deepEqual(await p.evaluate(() => [K().purchases.length, avail(K()), K().purchases[0].status]), [1, 200, 'BOUGHT']);
  assert.ok(await p.isVisible('text=Куплено. Ждём, когда родитель выдаст награду.'));
  await p.evaluate(() => buyWish(K(), K().wishes[0].id));   // повторная покупка того же желания
  assert.equal(await p.evaluate(() => K().purchases.length), 1, 'открытая покупка по желанию только одна');
  // цель
  await p.locator('[data-act=wishgoal]').nth(1).click();
  await kidMode(p); await p.click('[data-tab=home]'); assert.ok(await p.isVisible('text=Моя цель: Выбрать мультфильм на вечер'));
  // родитель: отложить с причиной, ребёнок видит причину, потом выдать
  await p.click('[data-act=toparent]'); await p.fill('#pin', '2468'); await p.click('[data-act=unlock]'); await exitIntro(p); await p.click('[data-act=pp][data-id=wishes]');
  await p.evaluate(() => { K().purchases[0].at = addDays(dayStr(), -8); render(); });
  assert.ok(await p.isVisible('text=Ждёт выдачи уже 8 дней'));
  await p.click('[data-act=postpone]'); await p.fill('#pp-n', 'пойдём в субботу'); await p.click('#pp-ok');
  assert.equal(await p.evaluate(() => [K().purchases[0].status, K().purchases[0].note, avail(K())].join('|')), 'POSTPONED|пойдём в субботу|200', 'отложено, монеты всё ещё заморожены');
  await p.click('[data-act=deliver]');
  assert.equal(await p.evaluate(() => K().purchases[0].status), 'DELIVERED');
  assert.equal(await p.evaluate(() => avail(K())), 200, 'выданное — потрачено');
  // отмена возвращает монеты
  await p.evaluate(() => { buyWish(K(), K().wishes[1].id); render(); });
  assert.equal(await p.evaluate(() => avail(K())), 50);
  await p.click('[data-act=cancelp]'); await p.click('#cp-ok');
  assert.equal(await p.evaluate(() => avail(K())), 200, 'отмена возвращает монеты полностью');
  // скрыть желание: ребёнок не видит, цель снимается
  await p.click('[data-act=hidewish] >> nth=1');
  assert.deepEqual(await p.evaluate(() => [K().wishes[1].hidden, K().goal]), [true, null]);
}));

test('Онбординг: приветствие, знакомство, три навыка; повторно не показывается', async () => session(async s => {
  let p = s.page; await p.waitForFunction(() => S.onb);
  assert.ok(await p.isVisible('.wm-stage iframe'), 'на чистом устройстве показывается анимированное приветствие');
  assert.ok(await p.isVisible('[data-act=ob_parent]'), 'есть кнопка «Я родитель»');
  assert.deepEqual(await p.evaluate(() => [
    getComputedStyle(document.querySelector('.wl-bg')).objectFit,
    document.body.classList.contains('onboarding'),
    getComputedStyle(document.body).backgroundImage
  ]), ['cover', true, 'linear-gradient(rgb(207, 232, 251) 55%, rgb(253, 250, 244))'], 'фон заполняет экран; системные зоны: небо сверху, бумага снизу, без яркого голубого');
  assert.equal(await p.evaluate(() => document.querySelector('meta[name=theme-color]').content), '#E0F9FD');
  assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), 'rgb(224, 249, 253)', 'root canvas has opaque sky background');
  assert.equal(await p.locator('meta[name=apple-mobile-web-app-status-bar-style]').count(), 0, 'deprecated status-bar override removed');
  await p.waitForSelector('#boot', { state: 'detached', timeout: 6000 });
  await p.click('[data-act=ob_next]');                                   // «Начать»
  assert.ok(await p.isVisible('text=Давай познакомимся!'));
  await p.click('[data-act=ob_child][data-id=vika]');
  assert.equal(await p.locator('[data-act=ob_age]').count(), 4, 'у Вики возраст 6–9');
  await p.click('[data-act=ob_child][data-id=kirill]');
  assert.equal(await p.locator('[data-act=ob_age]').count(), 3, 'у Кирилла возраст 10–12');
  await p.click('[data-act=ob_child][data-id=vika]'); await p.click('[data-act=ob_age][data-id="8"]');
  await p.fill('#ob-name', 'Маша'); await p.click('[data-act=ob_next]');
  assert.ok(await p.isVisible('text=Выбери первые навыки'));
  assert.ok(await p.isDisabled('[data-act=ob_next]'), 'без трёх навыков дальше нельзя');
  for (const t of ['Утренние дела', 'Делать уроки', 'Заниматься спортом']) await p.click(`[data-act=ob_skill][data-id="${t}"]`);
  await p.click('[data-act=ob_skill][data-id="Планировать день"]');
  assert.equal(await p.evaluate(() => S.onb.skills.length), 3, 'четвёртый навык не выбирается');
  await p.click('[data-act=ob_next]');
  assert.deepEqual(await p.evaluate(() => [S.cur, S.kids.vika.name, S.kids.vika.age, S.interests.length, S.onb.done]), ['vika', 'Маша', 8, 3, true]);
  assert.ok(await p.isVisible('text=Маша!'), 'имя из знакомства в приветствии');
  await s.reopen(); p = s.page; await p.waitForSelector('nav'); await p.click('[data-tab=home]');
  assert.ok(await p.isVisible('text=Маша!'), 'после перезапуска онбординга нет, имя сохранилось');
  // навыки из онбординга предлагаются при создании задания
  await p.click('[data-tab=home]'); await p.click('[data-act=toparent]'); await p.fill('#pin', '2468'); await p.click('[data-act=newpin]'); await exitIntro(p); await p.click('[data-act=pp][data-id=tasks]');
  await p.click('[data-act=addtask]');
  assert.ok((await p.locator('#f-s option').allTextContents()).includes('+ Утренние дела'));
}));

test('Онбординг не прерывает тех, у кого уже есть данные', async () => session(async s => {
  const p = s.page; await p.waitForFunction(() => S.onb);
  const r = await p.evaluate(() => { const o = { kids: { kirill: blank(), vika: blank() }, cur: null, pin: null }; o.kids.kirill.coins = 5; const a = normalize(o).onb.done;
    const b = normalize({ kids: { kirill: blank(), vika: blank() }, cur: null, pin: null }).onb.done;
    const c = normalize({ kids: { kirill: blank(), vika: blank() }, cur: null, pin: { salt: 'x', hash: 'y' } }).onb.done; return [a, b, c]; });
  assert.deepEqual(r, [true, false, true], 'монеты или PIN = уже пользовались; пусто = нужен онбординг');
}));

test('Кабинет родителя: плитки, переходы, профиль, смена PIN, помощь, возврат на главную страницу кабинета', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468');
  for (const t of ['Моя семья', 'На проверке', 'Задания', 'Расписание и повторы', 'Прогресс', 'Цели', 'Желания', 'О семье', 'Копия данных']) assert.ok(await p.isVisible(`text=${t}`), t);
  await p.evaluate(() => { K().tasks.push({ id: 'h1', title: 'Х', desc: '', coins: 1, xp: 1, status: 'AVAILABLE' }); submit('h1'); render(); });
  assert.ok(await p.isVisible('text=1 задание'), 'в блоке проверки виден счётчик');
  // разделы открываются и возвращаются кнопкой «Кабинет родителя»
  for (const [pg, mark] of [['review', 'Ожидают проверки'], ['tasks', '+ Своё'], ['report', 'Отчёт'], ['goals', '+ Цель'], ['wishes', 'Желания ребёнка']]) {
    await p.click(`[data-act=pp][data-id=${pg}]`); assert.ok(await p.isVisible(`text=${mark}`), pg);
    await p.click('[data-act=pp][data-id=hub]'); assert.ok(await p.isVisible('text=Моя семья'));
  }
  // профиль ребёнка
  await p.click('[data-act=pp][data-id=settings]'); await p.click('[data-act=editkid]');
  await p.fill('#kf-n', 'Кирюша'); await p.selectOption('#kf-a', '11'); await p.click('#kf-ok');
  assert.deepEqual(await p.evaluate(() => [K().name, K().age, KIDS[0].name]), ['Кирюша', 11, 'Кирюша']);
  // смена PIN: неверный текущий, не совпал, успех
  await p.click('[data-act=chpin]'); await p.fill('#cp-o', '0000'); await p.fill('#cp-n', '1357'); await p.fill('#cp-n2', '1357'); await p.click('#cp-ok');
  assert.equal(await p.evaluate(async () => await checkPin('2468')), true, 'с неверным текущим PIN ничего не меняется');
  await p.fill('#cp-o', '2468'); await p.fill('#cp-n2', '9999'); await p.click('#cp-ok');
  assert.equal(await p.evaluate(async () => await checkPin('2468')), true, 'несовпавший новый PIN не принимается');
  await p.fill('#cp-n2', '1357'); await p.click('#cp-ok');
  await p.waitForFunction(() => !document.querySelector('.modal'));
  assert.deepEqual(await p.evaluate(async () => [await checkPin('1357'), await checkPin('2468')]), [true, false]);
  await p.click('[data-act=help]'); assert.ok(await p.isVisible('text=Награда (монеты и опыт) начисляется один раз')); await p.click('#hp-ok');
  // выход из кабинета и повторный вход открывает главную страницу кабинета, а не последний раздел
  await p.click('[data-act=pp][data-id=hub]'); await p.click('[data-act=lock]');
  await p.fill('#pin', '1357'); await p.click('[data-act=unlock]'); await exitIntro(p);
  assert.ok(await p.isVisible('text=Моя семья'));
}));

test('Украшения карты: покупка, «Надеть», достижения, выключатель, возврат за сутки, баланс общий с желаниями', async () => session(async s => {
  let p = s.page; await asKirill(p);
  // по умолчанию надеты бесплатные
  assert.deepEqual(await p.evaluate(() => ['FLAG', 'TRAIL', 'TREES', 'RING'].map(sl => decoWorn(K(), sl).id)), ['flag_red', 'trail_sand', 'trees_round', 'ring_white']);
  // достижения: 1 монета — жёлтый флаг; 200 монет — лесная тропа; вершина — жёлтая рамка
  assert.deepEqual(await p.evaluate(() => [decoOwns(K(), decoById('flag_star')), decoOwns(K(), decoById('trail_green')), decoOwns(K(), decoById('ring_gold'))]), [false, false, false]);
  await p.evaluate(() => { K().coins = 150; K().tasks.push({ id: 'z1', date: dayStr(), title: 'Т', desc: '', coins: 0, xp: 0, status: 'AVAILABLE' }); });
  assert.deepEqual(await p.evaluate(() => [decoOwns(K(), decoById('flag_star')), decoOwns(K(), decoById('trail_green'))]), [true, false]);
  await toParent(p,'2468');
  await p.evaluate(() => { submit('z1'); approve('z1', 'INDEPENDENT'); });
  assert.equal(await p.evaluate(() => decoOwns(K(), decoById('ring_gold'))), true, 'все задания дня подтверждены = вершина достигнута');
  // покупка через экран: «Хочу» → подтверждение → куплено и надето, баланс уменьшился
  await kidMode(p); await p.click('[data-tab=wishes]'); await p.click('[data-act=wp][data-id=decor]');
  assert.ok(await p.isVisible('text=У тебя свободно: 150 монет'));
  await p.click('[data-act=decobuy][data-id=flag_blue]'); assert.ok(await p.isVisible('text=Купить «Синий флаг»?'));
  await p.click('#dy-no'); assert.equal(await p.evaluate(() => K().deco.bought.length), 0);
  await p.click('[data-act=decobuy][data-id=flag_blue]'); await p.click('#dy-ok');
  assert.deepEqual(await p.evaluate(() => [K().deco.bought.length, avail(K()), decoWorn(K(), 'FLAG').id]), [1, 50, 'flag_blue']);
  assert.ok(await p.isVisible('text=У тебя свободно: 50 монет'));
  // монеты общие с желаниями: на желание за 100 уже не хватает
  assert.equal(await p.evaluate(() => { K().wishes.push({ id: 'ww', title: 'W', price: 100, hidden: false }); return buyWish(K(), 'ww'); }), 'NOT_ENOUGH');
  // повторная покупка и нехватка монет
  assert.equal(await p.evaluate(() => buyDeco(K(), 'flag_blue')), 'ALREADY_OWNED');
  assert.equal(await p.evaluate(() => buyDeco(K(), 'trail_stone')), 'NOT_ENOUGH');
  assert.equal(await p.evaluate(() => buyDeco(K(), 'flag_star')), 'NOT_FOR_SALE');
  // карта показывает надетое
  await p.click('[data-tab=route]');
  assert.ok(await p.locator('img[src="img/decor/flag_blue.png"], image[href="img/decor/flag_blue.png"]').count() >= 1, 'на карте синий флаг');
  // родитель выключает покупки
  await p.evaluate(() => { S.shopOff = true; K().coins = 1000; });
  assert.equal(await p.evaluate(() => buyDeco(K(), 'trail_stone')), 'SHOP_OFF');
  assert.equal(await p.evaluate(() => equipDeco(K(), 'flag_red')), true, 'надевать уже имеющееся можно и при выключенных покупках');
  // возврат: в течение суток — монеты возвращаются и надетое снимается; позже суток — нельзя
  await p.evaluate(() => { S.shopOff = false; buyDeco(K(), 'trail_stone'); equipDeco(K(), 'trail_stone'); });
  const before = await p.evaluate(() => avail(K()));
  await toParent(p,'2468');
  assert.equal(await p.evaluate(() => refundDeco(K(), 'trail_stone')), true);
  assert.deepEqual(await p.evaluate(b => [avail(K()) - b, decoWorn(K(), "TRAIL").id], before), [100, "trail_sand"]);
  await p.evaluate(() => { K().deco.bought.find(b => b.id === 'flag_blue').at = Date.now() - 25 * 3600 * 1000; });
  assert.equal(await p.evaluate(() => refundDeco(K(), 'flag_blue')), false, 'позже суток возврата нет');
}));

test('Резервная копия: сохранить в файл, восстановить, плохие файлы отклоняются, PIN не входит в копию', async () => session(async s => {
  let p = s.page; await asKirill(p); await toParent(p, '2468', 'settings');
  await p.evaluate(() => { K().coins = 77; K().tasks.push({ id: 'b1', date: dayStr(), title: 'Копируемое', desc: '', coins: 5, xp: 5, status: 'AVAILABLE' }); K().name = 'Кирюша'; save(); render(); });
  // содержимое копии
  const text = await p.evaluate(() => buildBackup());
  const o = JSON.parse(text);
  assert.equal(o.app, 'yamogu-web'); assert.equal(o.data.pin, undefined, 'PIN не должен попадать в файл'); assert.equal(o.data.kids.kirill.coins, 77);
  // кнопка «Сохранить копию» скачивает файл (в тесте нет окна «Поделиться»)
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-act=backup]')]);
  assert.match(dl.suggestedFilename(), /^yamogu-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const saved = JSON.parse(fs.readFileSync(await dl.path(), 'utf8')); assert.equal(saved.data.kids.kirill.name, 'Кирюша');
  assert.ok(await p.isVisible('text=Последний экспорт:'), 'видна дата последней копии');
  // портим данные и восстанавливаем из файла через интерфейс
  await p.evaluate(() => { K().coins = 0; K().tasks = []; K().name = 'Другое'; save(); render(); });
  const file = path.join(os.tmpdir(), 'yamogu-restore-test.json'); fs.writeFileSync(file, text);
  await p.setInputFiles('#bk-file', file);
  assert.ok(await p.isVisible('text=Восстановить данные?')); assert.ok(await p.isVisible('text=Кирилл: 1 задание, монет 77'));
  await p.click('#rs-no'); assert.equal(await p.evaluate(() => K().coins), 0, '«Отмена» ничего не меняет');
  await p.setInputFiles('#bk-file', file); await p.click('#rs-ok'); await p.waitForSelector('#rs-ok', { state: 'detached' });
  assert.deepEqual(await p.evaluate(() => [K().coins, K().tasks.length, K().name, !!S.pin]), [77, 1, 'Кирюша', true], 'данные вернулись, PIN этого телефона остался');
  // плохие файлы
  for (const bad of ['не json', '{"app":"other","data":{}}', '{"app":"yamogu-web","format":1,"data":{"kids":{}}}', '{"app":"yamogu-web","format":99,"data":{}}']) {
    const r = await p.evaluate(t => parseBackup(t), bad); assert.ok(r.err, 'отклонён: ' + bad.slice(0, 20));
  }
  assert.equal(await p.evaluate(() => K().coins), 77, 'после плохих файлов данные целы');
  // напоминание на главной странице кабинета: свежая копия — молчим, старая — напоминаем
  assert.equal(await p.evaluate(()=>ParentAccess.active()),false);await toParent(p,'2468');
  assert.ok(await p.isVisible('text=Моя семья')); assert.ok(!await p.isVisible('text=Сделайте копию данных'));
  await p.evaluate(() => { S.lastBackup = addDays(dayStr(), -20); render(); }); assert.ok(await p.isVisible('text=Сделайте копию данных'));
}));

// Запуск приветствия: экран загрузки, медленная и сломанная картинка
async function freshPage(fn, routeFn) {
  const browser = await chromium.launch({ ...BROWSER, headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    if (routeFn) await page.route('**/img/welcome_sky_v43.png*', routeFn);
    await fn(page);
  } finally { await browser.close(); }
}
test('Запуск: пока фон приветствия грузится, виден экран загрузки, потом приветствие', async () => freshPage(async p => {
  await p.goto(base);
  await p.waitForSelector('#boot[role=status]');
  assert.ok(await p.isVisible('#boot img'), 'логотип на экране загрузки');
  await p.waitForSelector('#boot', { state: 'detached', timeout: 6000 });
  assert.deepEqual(await p.evaluate(() => [document.querySelector('.wl-bg').naturalWidth > 0, document.documentElement.dataset.welcomeImages]), [true, 'ok'], 'фон загружен до показа');
}, async r => { await new Promise(res => setTimeout(res, 1500)); await r.continue(); }));
test('Запуск: сломанный фон не блокирует приложение, есть запасной фон', async () => freshPage(async p => {
  await p.goto(base);
  await p.waitForSelector('#boot', { state: 'detached', timeout: 6000 });
  assert.ok(await p.isVisible('[data-act=ob_next]'), 'кнопка «Начать» доступна');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.welcomeImages), 'fallback');
  await p.click('[data-act=ob_next]'); assert.ok(await p.isVisible('text=Давай познакомимся!'));
}, r => r.abort()));
test('Запуск: у существующего пользователя экран загрузки снимается без приветствия', async () => freshPage(async p => {
  await p.goto(base); await p.waitForFunction(() => S && S.onb);
  await p.evaluate(() => { S.onb.done = true; save(); });
  await p.reload(); await p.waitForSelector('#boot', { state: 'detached', timeout: 3000 });
  assert.equal(await p.locator('.wl').count(), 0);
  assert.ok(await p.isVisible('nav,[data-act=who]'));
}));

test('Безопасный импорт: повреждённый файл не меняет семью и не создаёт HTML в предпросмотре', async () => session(async s => {
  const p=s.page;await asKirill(p);await toParent(p,'2468','settings');
  const good=await p.evaluate(()=>{K().coins=57;save();return buildBackup()});
  for(const field of ['coins','log','wish']){
    const o=JSON.parse(good);if(field==='coins')o.data.kids.kirill.coins='<b id="backup-injected">X</b>';
    if(field==='log')o.data.kids.kirill.log={};
    if(field==='wish')o.data.kids.kirill.wishes=[{id:'negative',title:'Подарок',price:-100}];
    await p.setInputFiles('#bk-file',{name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(o))});
    await p.waitForSelector('.toast');
    assert.equal(await p.locator('#rs-ok,#backup-injected').count(),0);
    assert.equal(await p.evaluate(()=>K().coins),57);
  }
  assert.equal(await p.evaluate(async()=>{const original=S;const before=JSON.stringify(S);try{const bad=JSON.parse(buildBackup()).data;bad.kids.vika.log={};await restoreBackup(bad)}catch{}return S===original&&JSON.stringify(S)===before}),true,'прямой вызов тоже проверяет данные до подмены S');
  await s.reopen();await asKirill(s.page);assert.equal(await s.page.evaluate(()=>K().coins),57,'прежние данные пережили перезапуск');
}));

test('Имена из копии остаются текстом во всех представлениях, PIN устройства сохраняется',async()=>session(async s=>{
  const p=s.page;await asKirill(p);await toParent(p,'2468','settings');
  const name='<b id="bk-tag">А</b>',other='" autofocus="x';
  const copy=await p.evaluate(([name,other])=>{const o=JSON.parse(buildBackup());o.data.kids.kirill.name=name;o.data.kids.vika.name=other;o.data.pin={salt:'foreign',hash:'a'.repeat(64)};return JSON.stringify(o)},[name,other]);
  await p.setInputFiles('#bk-file',{name:'safe-names.json',mimeType:'application/json',buffer:Buffer.from(copy)});await p.click('#rs-ok');await p.waitForSelector('#rs-ok',{state:'detached'});
  assert.equal(await p.locator('#bk-tag,[autofocus]').count(),0);
  assert.equal(await p.evaluate(()=>ParentAccess.active()),false,'восстановление завершает прежнюю сессию');
  await toParent(p,'2468');
  assert.ok((await p.locator('.pkid').first().textContent()).includes(name));
  const views=await p.evaluate(()=>{
    const inspect=(label,html)=>{const fragment=document.createElement('template');fragment.innerHTML=html;return{label,bad:!!fragment.content.querySelector('#bk-tag,[autofocus]'),text:fragment.content.textContent}};
    const result=[];for(const page of ['hub','tasks','settings']){parentPage=page;result.push(inspect('parent '+page,viewParent()))}
    for(const step of [8,10,11,21,22]){S.intro.step=step;S.intro.wk='kirill';S.intro.draft=[];result.push(inspect('intro '+step,introView()))}
    S.onb.step=1;result.push(inspect('onboarding',onboardView()));result.push(inspect('topbar',topbar('Привет,')));
    return result;
  });
  for(const view of views)assert.equal(view.bad,false,view.label);
  await p.evaluate(()=>{introOpen=false;parentPage='tasks';taskForm({})});assert.equal(await p.locator('.modal #bk-tag').count(),0);await p.evaluate(()=>document.querySelector('.modal').remove());
  await p.evaluate(()=>goalForm({}));assert.equal(await p.locator('.modal #bk-tag').count(),0);await p.evaluate(()=>document.querySelector('.modal').remove());
  assert.equal(await p.evaluate(()=>checkPin('2468')),true);
  await p.evaluate(()=>{S.intro=freshIntro();save()});await s.reopen();await asKirill(s.page);
  assert.equal(await s.page.evaluate(()=>K().name),name);assert.equal(await s.page.locator('#bk-tag,[autofocus]').count(),0);
}));

test('Покупки: отрицательная или строковая цена не создаёт монет и неверный переход не меняет покупку',async()=>session(async s=>{
  const p=s.page;await asKirill(p);
  const results=await p.evaluate(()=>{const k=K();k.coins=100;const out=[];for(const price of [-100,'10',1.5,Infinity]){k.wishes=[{id:'bad-price',title:'Подарок',price}];out.push(buyWish(k,'bad-price'))}k.wishes=[];return{out,balance:avail(k),count:k.purchases.length}});
  assert.deepEqual(results,{out:['INVALID_PRICE','INVALID_PRICE','INVALID_PRICE','INVALID_PRICE'],balance:100,count:0});
  assert.deepEqual(await p.evaluate(()=>{K().purchases=[{id:'p-test',wishId:'w-test',title:'Книга',price:10,status:'BOUGHT'}];return[setPurchase(K(),'p-test','INVALID'),K().purchases[0].status]}),[false,'BOUGHT']);
}));

// Инъекция отказов действует только в отдельном тестовом профиле, после обычного запуска приложения.
async function storageFault(p,mode){await p.evaluate(mode=>{
  if(!window.storageFaultOriginal){
    window.storageFaultOriginal={set:Storage.prototype.setItem,put:IDBObjectStore.prototype.put};
    Storage.prototype.setItem=function(key,value){if(window.storageFaultMode?.startsWith('both')||window.storageFaultMode==='ls')throw new DOMException('Test quota','QuotaExceededError');return storageFaultOriginal.set.call(this,key,value)};
    IDBObjectStore.prototype.put=function(value,key){
      if(window.storageFaultMode==='idb'||window.storageFaultMode==='both-abort'){const r=storageFaultOriginal.put.call(this,value,key);this.transaction.abort();return r}
      if(window.storageFaultMode==='both-error')return this.add(value,key); // state уже существует: настоящая ошибка ConstraintError и abort
      return storageFaultOriginal.put.call(this,value,key);
    };
  }
  window.storageFaultMode=mode;
},mode)}
const storedCopies=p=>p.evaluate(async()=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('yamogu',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
  try{const idb=await new Promise((resolve,reject)=>{const r=db.transaction('kv').objectStore('kv').get('state');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});return{ls:localStorage.getItem('yamogu_v2'),idb}}finally{db.close()}
});

test('Хранилище: отказ одного механизма переживает перезапуск, complete предшествует подтверждению',async()=>session(async s=>{
  let p=s.page;await asKirill(p);await p.evaluate(()=>save());
  await storageFault(p,'ls');
  assert.deepEqual(await p.evaluate(async()=>{K().coins=41;const r=await save();return[r.ok,r.localStorage,r.indexedDB]}),[true,false,true]);
  await s.reopen();p=s.page;await asKirill(p);assert.equal(await p.evaluate(()=>K().coins),41);
  await storageFault(p,'idb');
  assert.deepEqual(await p.evaluate(async()=>{K().coins=42;const r=await save();return[r.ok,r.localStorage,r.indexedDB]}),[true,true,false]);
  await s.reopen();p=s.page;await asKirill(p);assert.equal(await p.evaluate(()=>K().coins),42);
  const sequence=await p.evaluate(async()=>{
    const events=[],original=IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction=function(...args){const tx=original.apply(this,args);if(args[1]==='readwrite')tx.addEventListener('complete',()=>events.push('complete'));return tx};
    K().coins=43;await save();events.push('resolved');IDBDatabase.prototype.transaction=original;return events;
  });
  assert.deepEqual(sequence,['complete','resolved']);
}));

test('Хранилище: общий отказ виден, память доступна для экспорта, повторная запись восстанавливается',async()=>session(async s=>{
  const p=s.page;await asKirill(p);await toParent(p,'2468');await p.evaluate(async()=>{K().coins=50;await save()});
  await storageFault(p,'both-abort');
  assert.equal(await p.evaluate(async()=>{K().coins=51;return(await save()).ok}),false);
  await p.waitForSelector('#storage-status:not([hidden])');assert.match(await p.locator('#storage-status').textContent(),/Изменения не сохранены/);
  assert.equal(await p.evaluate(()=>Store.read().kids.kirill.coins),50,'подтверждённый снимок не изменён по ссылке');
  if(process.env.YAMOGU_CAPTURE_DIR){const target=path.resolve(process.env.YAMOGU_CAPTURE_DIR);fs.mkdirSync(target,{recursive:true});for(const width of [390,1024]){await p.setViewportSize({width,height:844});await p.screenshot({path:path.join(target,'storage-warning-'+width+'.png'),fullPage:true});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'предупреждение не вызывает горизонтальную прокрутку')}await p.setViewportSize({width:420,height:900})}
  const [download]=await Promise.all([p.waitForEvent('download'),p.locator('#storage-status').getByRole('button',{name:'Сохранить копию',exact:true}).click()]);
  const backup=JSON.parse(fs.readFileSync(await download.path(),'utf8'));assert.equal(backup.data.kids.kirill.coins,51);assert.equal(backup.data.pin,undefined);
  assert.equal(await p.getByText('Копия сохранена в файл',{exact:true}).count(),0,'скачивание не выдаётся за проверенный файл');
  await storageFault(p,'none');await p.locator('#storage-status').getByRole('button',{name:'Повторить',exact:true}).click();
  await p.waitForSelector('#storage-status',{state:'hidden'});
  await s.reopen();await asKirill(s.page);assert.equal(await s.page.evaluate(()=>K().coins),51);
}));

test('Импорт: abort/error двух хранилищ оставляют прежние память и записи; повтор успешен, дата экспорта отдельна',async()=>session(async s=>{
  const p=s.page;await asKirill(p);await toParent(p,'2468','settings');
  const copy=await p.evaluate(async()=>{K().coins=61;S.lastBackup='2026-11-01';await save();const o=JSON.parse(buildBackup());o.data.kids.kirill.coins=99;o.data.lastBackup='2026-12-03';return JSON.stringify(o)});
  const before=await storedCopies(p),beforeMemory=await p.evaluate(()=>JSON.stringify(S));
  for(const mode of ['both-abort','both-error']){
    await storageFault(p,mode);await p.setInputFiles('#bk-file',{name:'restore.json',mimeType:'application/json',buffer:Buffer.from(copy)});await p.click('#rs-ok');
    await p.waitForFunction(()=>!replacingState&&!Store.status().pending);
    assert.equal(await p.evaluate(()=>JSON.stringify(S)),beforeMemory,mode+' не меняет память');
    assert.deepEqual(await storedCopies(p),before,mode+' не меняет подтверждённые записи');
    assert.ok(await p.isVisible('#rs-no'),'окно можно закрыть после ошибки');await p.click('#rs-no');
  }
  await storageFault(p,'none');await p.setInputFiles('#bk-file',{name:'restore.json',mimeType:'application/json',buffer:Buffer.from(copy)});await p.click('#rs-ok');
  await p.waitForSelector('#rs-ok',{state:'detached'});
  assert.deepEqual(await p.evaluate(()=>[K().coins,S.lastBackup,S.lastRestore===dayStr()]),[99,'2026-11-01',true]);
  assert.equal(await p.evaluate(()=>checkPin('2468')),true);
  await s.reopen();await asKirill(s.page);assert.equal(await s.page.evaluate(()=>K().coins),99);
}));

test('Хранилище: при первом отказе взрослый может экспортировать данные, а несохранённая смена PIN не отменяет прежний',async()=>session(async s=>{
  const p=s.page;await asKirill(p);await storageFault(p,'both-abort');
  await toParent(p,'2468');assert.equal(await p.evaluate(()=>ParentAccess.active()),true);
  const [download]=await Promise.all([p.waitForEvent('download'),p.locator('#storage-status').getByRole('button',{name:'Сохранить копию',exact:true}).click()]);
  assert.equal(JSON.parse(fs.readFileSync(await download.path(),'utf8')).data.pin,undefined);
  await storageFault(p,'none');await p.locator('#storage-status').getByRole('button',{name:'Повторить',exact:true}).click();await p.waitForSelector('#storage-status',{state:'hidden'});
  await storageFault(p,'both-error');assert.equal(await p.evaluate(()=>setPin('1357','2468')),false);assert.equal(await p.evaluate(()=>checkPin('2468')),true);assert.equal(await p.evaluate(()=>checkPin('1357')),false);
}));

test('Вкладки: устаревший снимок не стирает подтверждённую награду',async()=>session(async s=>{
  const first=s.page;await asKirill(first);await first.evaluate(()=>save());
  const second=await first.context().newPage();await second.goto(base);await second.waitForFunction(()=>S&&S.cur==='kirill');
  await first.bringToFront();await toParent(first,'2468');
  await first.evaluate(async()=>{K().tasks.push({id:'tabs-award',title:'Рюкзак',coins:10,xp:5,status:'WAITING_APPROVAL'});approve('tabs-award','INDEPENDENT');await Store.flush()});
  await second.evaluate(async()=>{K().name='Соня';await save()});
  const third=await first.context().newPage();await third.goto(base);await third.waitForFunction(()=>S&&S.cur==='kirill');
  assert.deepEqual(await third.evaluate(()=>[K().coins,K().xp,K().log.length]),[10,5,1],'устаревшая вкладка не может стереть награду');
  await second.close();await third.close();
}));

async function companion(first,init){
  const page=await first.context().newPage();page.on('pageerror',e=>{throw e});
  if(init)await page.addInitScript(init);await page.goto(base);await page.waitForFunction(()=>S&&S.cur==='kirill');return page;
}

test('Вкладки: передача загружает свежие данные и повторно закрывает кабинет PIN',async()=>session(async s=>{
  const first=s.page;await asKirill(first);await first.evaluate(()=>save());
  const second=await companion(first);
  assert.deepEqual(await second.evaluate(()=>[Store.canWrite(),document.getElementById('app').inert]),[false,true]);
  assert.equal(await first.evaluate(()=>Store.canWrite()),true);
  if(process.env.YAMOGU_TABS_CAPTURE_DIR){const target=path.resolve(process.env.YAMOGU_TABS_CAPTURE_DIR);fs.mkdirSync(target,{recursive:true});for(const width of [390,1024]){await second.setViewportSize({width,height:844});await second.screenshot({path:path.join(target,'readonly-'+width+'.png'),fullPage:true});assert.equal(await second.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)}await second.setViewportSize({width:420,height:900})}
  await first.bringToFront();await toParent(first,'2468');
  await first.evaluate(async()=>{K().coins=17;await save()});
  await second.click('#take-editor');await second.waitForFunction(()=>Store.canWrite());
  assert.deepEqual(await second.evaluate(()=>[K().coins,ParentAccess.active(),document.getElementById('app').inert]),[17,false,false]);
  assert.deepEqual(await first.evaluate(()=>[Store.canWrite(),ParentAccess.active(),document.getElementById('app').inert]),[false,false,true]);
  assert.equal(await first.evaluate(async()=>{K().coins=999;return(await save()).code}),'READ_ONLY');
  await second.evaluate(async()=>{K().name='Соня';await save()});
  assert.equal(await first.evaluate(()=>Store.takeControl()),true);
  assert.deepEqual(await first.evaluate(()=>[K().coins,K().name]),[17,'Соня']);
  await second.close();await s.reopen();assert.deepEqual(await s.page.evaluate(()=>[K().coins,K().name]),[17,'Соня']);
}));

test('Вкладки: открытый черновик и ошибка сохранения запрещают передачу',async()=>session(async s=>{
  const first=s.page;await asKirill(first);await first.evaluate(()=>save());const second=await companion(first);
  await first.bringToFront();await toParent(first,'2468');
  await first.evaluate(()=>taskForm({}));await first.fill('#f-t','Не потерять черновик');
  assert.equal(await second.evaluate(()=>Store.takeControl()),false);
  assert.equal(await first.inputValue('#f-t'),'Не потерять черновик');assert.equal(await first.evaluate(()=>Store.canWrite()),true);
  await first.evaluate(()=>document.querySelector('.modal').remove());await storageFault(first,'both-abort');
  assert.equal(await first.evaluate(async()=>{K().name='Лиза';return(await save()).ok}),false);
  assert.equal(await second.evaluate(()=>Store.takeControl()),false);
  assert.deepEqual(await first.evaluate(()=>[K().name,Store.canWrite()]),['Лиза',true]);
  await storageFault(first,'none');await first.evaluate(()=>save());
  assert.equal(await second.evaluate(()=>Store.takeControl()),true);assert.equal(await second.evaluate(()=>K().name),'Лиза');await second.close();
}));

test('Вкладки: передача дожидается настоящей транзакции IndexedDB',async()=>session(async s=>{
  const first=s.page;await asKirill(first);await first.evaluate(()=>save());const second=await companion(first);
  await first.evaluate(()=>{
    const original=IDBDatabase.prototype.transaction;window.holdEditorTransaction=true;window.transactionHeld=false;
    IDBDatabase.prototype.transaction=function(...args){const tx=original.apply(this,args);if(args[1]==='readwrite'){
      IDBDatabase.prototype.transaction=original;const store=tx.objectStore('kv');
      const spin=()=>{const req=store.get('state');req.onsuccess=()=>{window.transactionHeld=true;if(window.holdEditorTransaction)spin()}};spin();
    }return tx};
    K().coins=23;window.pendingEditorSave=save();
  });
  await first.waitForFunction(()=>window.transactionHeld&&Store.status().pending>0);
  await second.evaluate(()=>{window.transferResult=undefined;window.transferAttempt=Store.takeControl().then(value=>{window.transferResult=value})});
  await first.waitForFunction(()=>!Store.canWrite()); // владелец закрывает очередь для новых записей
  assert.equal(await second.evaluate(()=>window.transferResult),undefined);
  assert.equal(await first.evaluate(async()=>{K().coins=900;return(await save()).code}),'READ_ONLY');
  await first.evaluate(()=>{window.holdEditorTransaction=false});await first.evaluate(()=>window.pendingEditorSave);
  await second.waitForFunction(()=>window.transferResult===true);assert.equal(await second.evaluate(()=>K().coins),23);await second.close();
}));

test('Вкладки: без BroadcastChannel нет перехвата; закрытие владельца освобождает запись',async()=>session(async s=>{
  const first=s.page;await asKirill(first);await first.evaluate(async()=>{K().coins=31;await save()});
  const second=await companion(first,()=>{window.BroadcastChannel=class{constructor(){throw Error('Unavailable for test')}}});
  assert.equal(await second.evaluate(()=>Store.takeControl()),false);assert.equal(await first.evaluate(()=>Store.canWrite()),true);
  await first.goto('about:blank');assert.equal(await second.evaluate(()=>Store.takeControl()),true);assert.equal(await second.evaluate(()=>K().coins),31);
  await second.evaluate(async()=>{K().coins=32;await save()});
  await first.goBack();await first.waitForFunction(()=>typeof S!=='undefined'&&S);
  assert.deepEqual(await first.evaluate(()=>[Store.canWrite(),K().coins]),[false,32]);await second.close();
}));

test('Вкладки: одновременные запросы дают право записи только одному окну',async()=>session(async s=>{
  const first=s.page;await asKirill(first);await first.evaluate(()=>save());const second=await companion(first),third=await companion(first);
  await Promise.all([second.evaluate(()=>Store.takeControl()),third.evaluate(()=>Store.takeControl())]);
  const flags=await Promise.all([first,second,third].map(page=>page.evaluate(()=>Store.canWrite())));assert.equal(flags.filter(Boolean).length,1);
  const outcomes=await Promise.all([first,second,third].map((page,i)=>page.evaluate(async i=>{K().coins=40+i;return(await save()).ok},i)));
  assert.equal(outcomes.filter(Boolean).length,1,'хранилище принимает запись только редактора');
  const fourth=await companion(first);assert.equal(await fourth.evaluate(()=>K().coins),40+flags.indexOf(true));
  await second.close();await third.close();await fourth.close();
}));

test('Вкладки: браузер без Web Locks открывается без права изменения данных',async()=>session(async s=>{
  const first=s.page;await asKirill(first);await first.evaluate(async()=>{K().coins=51;await save()});const before=await storedCopies(first);
  const second=await companion(first,()=>{Object.defineProperty(navigator,'locks',{value:undefined,configurable:true})});
  assert.deepEqual(await second.evaluate(()=>[Store.canWrite(),Store.status().editing.supported]),[false,false]);
  assert.match(await second.locator('#storage-status').textContent(),/не поддерживает/);assert.equal(await second.locator('#take-editor').count(),0);
  assert.equal(await second.evaluate(async()=>{K().coins=0;return(await save()).code}),'READ_ONLY');assert.deepEqual(await storedCopies(first),before);await second.close();
}));

test('Доработка: вчерашнее задание видно в кабинете и маршруте, награда один раз',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await toParent(p,'2468','review');
 const dates=await p.evaluate(async()=>{const today=dayStr(),yesterday=addDays(today,-1),tomorrow=addDays(today,1);K().tasks=[{id:'carry',title:'Вернувшийся рюкзак',coins:10,xp:5,status:'WAITING_APPROVAL',date:yesterday}];await save();render();return{today,yesterday,tomorrow}});
 await p.click('[data-act=reject][data-id=carry]');await p.evaluate(()=>{parentPage='tasks';render()});assert.equal(await p.locator('[data-act=del][data-id=carry]').count(),1);
 await kidMode(p);await p.click('[data-tab=route]');assert.equal(await p.locator('.rnode[data-id=carry]').count(),1);
 await p.clock.setFixedTime(new Date(dates.tomorrow+'T12:00:00'));await p.evaluate(()=>render());assert.equal(await p.locator('.rnode[data-id=carry]').count(),1,'доработка не исчезает на следующий день');
 await p.click('.rnode[data-id=carry]');await p.click('#rt-ok');await toParent(p,'2468','review');await p.click('[data-act=review][data-id=carry]');await p.click('[data-help=INDEPENDENT]');await p.click('#rv-ok');
 assert.deepEqual(await p.evaluate(()=>[K().coins,K().xp,K().log.length,K().tasks[0].returnedFrom,K().tasks[0].date]),[10,5,1,dates.yesterday,dates.tomorrow]);
 await p.evaluate(()=>approve('carry'));assert.equal(await p.evaluate(()=>K().coins),10);
 const backup=await p.evaluate(()=>parseBackup(buildBackup()));assert.equal(backup.data.kids.kirill.tasks[0].returnedFrom,dates.yesterday);
 await s.reopen();assert.deepEqual(await s.page.evaluate(()=>[K().coins,K().log.length,K().tasks[0].returnedFrom]),[10,1,dates.yesterday]);
}));

test('Повторы: пропуск переживает render/reload, завтра появляется, остановка сохраняет награду',async()=>session(async s=>{
 let p=s.page;await asKirill(p);await toParent(p,'2468','tasks');
 const dates=await p.evaluate(async()=>{K().tasks=[];K().templates=[{id:'daily',title:'Собрать вещи',coins:10,xp:5,rec:'daily',active:true}];ensureOcc();await Store.flush();render();return{today:dayStr(),tomorrow:addDays(dayStr(),1),after:addDays(dayStr(),2)}});
 await p.locator('[data-act=del]').click();await p.evaluate(()=>render());assert.equal(await p.evaluate(()=>todays(K()).length),0);
 assert.equal(await p.evaluate(()=>parseBackup(buildBackup()).data.kids.kirill.skippedOccurrences.length),1);
 await s.reopen();p=s.page;await asKirill(p);assert.equal(await p.evaluate(()=>todays(K()).length),0);
 await p.clock.setFixedTime(new Date(dates.tomorrow+'T12:00:00'));await p.evaluate(()=>render());assert.equal(await p.evaluate(()=>todays(K()).length),1);
 await toParent(p,'2468','tasks');await p.evaluate(async()=>{const id=todays(K())[0].id;submit(id);approve(id);await Store.flush();render()});
 await p.click('[data-act=deltpl][data-id=daily]');await p.clock.setFixedTime(new Date(dates.after+'T12:00:00'));await p.evaluate(()=>render());
 assert.deepEqual(await p.evaluate(()=>[todays(K()).length,K().coins,K().log.length,K().tasks[0].status,K().templates[0].active]),[0,10,1,'COMPLETED',false]);
 await s.reopen();assert.deepEqual(await s.page.evaluate(()=>[K().coins,K().log.length,K().templates[0].active]),[10,1,false]);
}));

test('Подтверждение: отклонённая награда не объявляется выданной',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await toParent(p,'2468','review');
 await p.evaluate(async()=>{K().coins=1e12;K().tasks=[{id:'overflow',title:'Проверка предела',coins:10,xp:5,status:'WAITING_APPROVAL'}];await save();render()});
 await p.click('[data-act=review][data-id=overflow]');await p.click('[data-help=INDEPENDENT]');await p.click('#rv-ok');
 await p.getByText('Задание не подтверждено. Проверьте его состояние и награду.',{exact:true}).waitFor();
 assert.equal(await p.getByText('Награда выдана',{exact:true}).count(),0);
 assert.deepEqual(await p.evaluate(()=>[K().coins,K().xp,K().log.length,K().tasks[0].status]),[1e12,0,0,'WAITING_APPROVAL']);
}));

test('Родительские команды: закрытый кабинет запрещает прямые вызовы, подставленные кнопки и экспорт',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await toParent(p,'2468');
 await p.evaluate(async()=>{const k=K();k.coins=100;k.tasks=[{id:'gate-task',title:'Рюкзак',coins:10,xp:5,status:'WAITING_APPROVAL'}];k.wishes=[{id:'gate-wish',title:'Книга',price:20}];k.purchases=[{id:'gate-purchase',wishId:'gate-wish',title:'Книга',price:20,status:'BOUGHT'}];k.skills=[{id:'gate-skill',title:'Порядок',stage:'LEARNING',since:dayStr(),status:'ACTIVE'}];k.goals=[{id:'gate-goal',title:'Моя цель',target:3,status:'ACTIVE',created:dayStr()}];k.deco.bought=[{id:'flag_blue',price:10,at:Date.now()}];await save();window.__gateBackup=JSON.parse(buildBackup()).data;ParentAccess.lock();render()});
 const before=await p.evaluate(()=>JSON.stringify(S)),storage=await storedCopies(p);let downloads=0;p.on('download',()=>downloads++);
 const result=await p.evaluate(async()=>{
  const k=K();let exportBlocked=false,restoreBlocked=false;
  try{buildBackup()}catch{exportBlocked=true}try{await restoreBackup(window.__gateBackup)}catch{restoreBlocked=true}
  const denied=[approve('gate-task'),reject('gate-task'),del('gate-task'),moveStage(k,'gate-skill',1),setPurchase(k,'gate-purchase','DELIVERED'),setWishHidden(k,'gate-wish',true),refundDeco(k,'flag_blue'),await setPin('1357'),await replaceState(window.__gateBackup)];
  addSkill(k,'Учёба');addWish(k,'Мяч',50);updateWish(k,'gate-wish','Другой подарок',30);markBackup();await exportBackup();
  introAct('i_addstarter',{dataset:{id:'kirill'}});onboardAct('ob_next',{dataset:{}});
  for(const name of ['taskForm','goalForm','wishForm','wishPicker','postponeForm','cancelForm','kidForm','pinForm','reviewDialog'])window[name](name==='taskForm'||name==='goalForm'?{}:'gate-task');
  for(const act of ['deliver','postpone','cancelp','editwish','hidewish','review','stage','reject','del','deltpl','addgoal','delgoal','delwish','sound','pp','pn','editkid','chpin','shopsw','decorefund','backup','restore','addtask','catalog','addwish','reset','i_open','newpin']){const b=document.createElement('button');b.dataset.act=act;b.dataset.id=act==='delgoal'?'gate-goal':act.includes('wish')?'gate-wish':'gate-task';b.dataset.dir='1';document.body.appendChild(b);b.click();b.remove()}
  await Store.flush();return{denied,exportBlocked,restoreBlocked,forms:document.querySelectorAll('.modal').length};
 });
 assert.ok(result.denied.every(x=>x===false));assert.equal(result.exportBlocked,true);assert.equal(result.restoreBlocked,true);assert.equal(result.forms,0);
 assert.equal(await p.evaluate(()=>JSON.stringify(S)),before);assert.deepEqual(await storedCopies(p),storage);assert.equal(downloads,0);
 await p.fill('#pin','2468');await p.click('[data-act=unlock]');await exitIntro(p);
 assert.equal(await p.evaluate(()=>approve('gate-task')),true);assert.equal(await p.evaluate(()=>K().coins),110,'после настоящего входа родительская команда работает');
}));

test('Родительские формы: сохранённый обработчик не действует после выхода и повторного входа',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await toParent(p,'2468');
 const cases=[['taskForm','f-ok'],['goalForm','g-ok'],['kidForm','kf-ok'],['wishForm','w-ok'],['pinForm','cp-ok'],['reviewDialog','rv-ok'],['postponeForm','pp-ok'],['cancelForm','cp-ok'],['confirmRestore','rs-ok']];
 for(const [name,id] of cases){
  const result=await p.evaluate(async([name,id])=>{
   K().coins=100;K().tasks=[{id:'stale-task',title:'Задание',coins:10,xp:5,status:'WAITING_APPROVAL'}];K().purchases=[{id:'stale-purchase',wishId:'w',title:'Книга',price:10,status:'BOUGHT'}];await save();
   const arg=name==='confirmRestore'?buildBackup():name==='taskForm'||name==='goalForm'?{}:name==='reviewDialog'?'stale-task':name==='wishForm'?undefined:'stale-purchase';window[name](arg);
   const m=document.querySelector('[data-parent-modal]');if(!m)throw Error('Missing form '+name+' '+JSON.stringify(parseBackup(buildBackup())));const button=m.querySelector('#'+id);if(!button)throw Error('Missing form '+name);
   for(const input of m.querySelectorAll('input,textarea'))input.value=input.type==='number'?(input.id==='g-n'?'3':'30'):input.classList.contains('pin')?'2468':'Новый текст';
   const help=m.querySelector('[data-help=INDEPENDENT]');if(help)help.click();
   const invoke=button.onclick;ParentAccess.lock();const auth=await ParentAccess.enter('2468');if(!auth.ok)throw Error(auth.message);const before=JSON.stringify(S);
   await invoke.call(button);document.body.appendChild(m);button.click();m.remove();await Store.flush();return before===JSON.stringify(S);
  },[name,id]);assert.equal(result,true,name+' cannot reuse a revoked session');
 }
}));

test('PIN: пауза после пяти ошибок переживает reload, успешный вход возобновляется после паузы',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await toParent(p,'2468');await p.evaluate(()=>{ParentAccess.lock();render()});
 for(let i=0;i<5;i++)assert.equal((await p.evaluate(()=>ParentAccess.enter('0000'))).ok,false);
 assert.match((await p.evaluate(()=>ParentAccess.enter('2468'))).message,/Подождите/);
 await p.reload();await p.waitForFunction(()=>S);await asKirill(p);await p.click('[data-tab=home]');await p.click('[data-act=toparent]');
 assert.match((await p.evaluate(()=>ParentAccess.enter('2468'))).message,/Подождите/);
 const now=await p.evaluate(()=>Date.now());await p.clock.setFixedTime(new Date(now+31000));
 assert.equal((await p.evaluate(()=>ParentAccess.enter('2468'))).ok,true);assert.equal(await p.evaluate(()=>ParentAccess.active()),true);
}));

test('PIN: запоздалый хеш не создаёт PIN и не открывает кабинет после выхода',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await p.click('[data-tab=home]');await p.click('[data-act=toparent]');
 const delay=()=>{window.__realSha=sha;sha=async text=>{await new Promise(r=>window.__releaseSha=r);return window.__realSha(text)}};
 await p.evaluate(delay);await p.evaluate(()=>{window.__pendingPin=ParentAccess.writePin('2468')});await p.waitForFunction(()=>!!window.__releaseSha);
 await p.evaluate(()=>{ParentAccess.lock();window.__releaseSha()});assert.equal((await p.evaluate(()=>window.__pendingPin)).ok,false);assert.equal(await p.evaluate(()=>S.pin),null);
 await p.evaluate(()=>{sha=window.__realSha;render()});await p.fill('#pin','2468');await p.click('[data-act=newpin]');await exitIntro(p);
 await p.evaluate(()=>{ParentAccess.lock();render()});await p.evaluate(delay);await p.evaluate(()=>{window.__pendingPin=ParentAccess.enter('2468')});await p.waitForFunction(()=>!!window.__releaseSha);
 await p.evaluate(()=>{ParentAccess.lock();window.__releaseSha()});assert.equal((await p.evaluate(()=>window.__pendingPin)).ok,false);assert.equal(await p.evaluate(()=>ParentAccess.active()),false);
 await p.evaluate(()=>{sha=window.__realSha});
}));

test('Родительская сессия: бездействие, максимальный срок, hidden и перезапуск требуют нового PIN',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await toParent(p,'2468');let now=await p.evaluate(()=>Date.now());
 await p.evaluate(()=>taskForm({}));await p.clock.setFixedTime(new Date(now+600001));
 assert.deepEqual(await p.evaluate(()=>[ParentAccess.active(),document.querySelectorAll('[data-parent-modal]').length]),[false,0]);
 await p.evaluate(()=>render());assert.equal((await p.evaluate(()=>ParentAccess.enter('2468'))).ok,true);now=await p.evaluate(()=>Date.now());
 for(let i=1;i<=6;i++){await p.clock.setFixedTime(new Date(now+i*540000));await p.keyboard.press('Shift');assert.equal(await p.evaluate(()=>ParentAccess.active()),true)}
 await p.clock.setFixedTime(new Date(now+3600001));assert.equal(await p.evaluate(()=>ParentAccess.active()),false,'активность не продлевает часовой предел');
 await p.evaluate(async()=>{await ParentAccess.enter('2468');Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden});
 assert.equal(await p.evaluate(()=>ParentAccess.active()),false,'обработчик hidden отзывает сессию');
 await p.evaluate(()=>ParentAccess.enter('2468'));await s.reopen();assert.equal(await s.page.evaluate(()=>ParentAccess.active()),false);
}));



test('Резервная копия: позднее чтение файла не открывает импорт в другой родительской сессии',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await toParent(p,'2468','settings');
 await p.evaluate(()=>{window.__copyText=buildBackup();const input=document.querySelector('#bk-file');Object.defineProperty(input,'files',{value:[{size:100,text:()=>new Promise(r=>window.__releaseFile=r)}]});input.dispatchEvent(new Event('change',{bubbles:true}))});
 await p.waitForFunction(()=>!!window.__releaseFile);await p.evaluate(async()=>{ParentAccess.lock();await ParentAccess.enter('2468');window.__releaseFile(window.__copyText)});
 await p.evaluate(()=>new Promise(r=>setTimeout(r,25)));assert.equal(await p.locator('#rs-ok').count(),0,'старое чтение не переносит право импорта в новую сессию');
}));

test('Восстановление: новые команды не обгоняют замену данных, выход не открывает кабинет после записи',async()=>session(async s=>{
 const p=s.page;await asKirill(p);await toParent(p,'2468');
 const before=await p.evaluate(async()=>{K().tasks=[{id:'replace-task',title:'Задание',coins:10,xp:5,status:'WAITING_APPROVAL'}];await save();const data=JSON.parse(buildBackup()).data;data.kids.kirill.coins=77;
  const write=Store.write;Store.write=async state=>{await new Promise(r=>window.__releaseRestore=r);return write(state)};window.__restore=restoreBackup(data);return JSON.stringify(S)});
 assert.equal(await p.evaluate(()=>replacingState),true);
 assert.deepEqual(await p.evaluate(()=>[approve('replace-task'),submit('replace-task'),equipDeco(K(),'flag_red'),ensureOcc()]),[false,false,false,0]);
 assert.equal(await p.evaluate(()=>JSON.stringify(S)),before);
 await p.evaluate(()=>{ParentAccess.lock();window.__releaseRestore()});await p.evaluate(()=>window.__restore);assert.equal(await p.evaluate(()=>ParentAccess.active()),false);
 assert.equal(await p.evaluate(()=>K().coins),77);await s.reopen();assert.equal(await s.page.evaluate(()=>K().coins),77);assert.equal(await s.page.evaluate(()=>ParentAccess.active()),false);
}));

test('Запуск: скрытие во время загрузки родительского скрипта не ломает приложение',async()=>{
 const browser=await chromium.launch({...BROWSER,headless:true}),errors=[];
 try{const ctx=await browser.newContext({serviceWorkers:'block'}),p=await ctx.newPage();p.on('pageerror',e=>errors.push(String(e)));let release;const gate=new Promise(r=>release=r);
  await p.route('**/js/parent.js*',async route=>{await gate;await route.continue()});
  await p.goto(base,{waitUntil:'commit'});await p.waitForFunction(()=>typeof ParentAccess!=='undefined');
  assert.equal(await p.evaluate(()=>S),null,'страница ещё загружается');
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden});
  release();await p.waitForFunction(()=>S&&S.onb);await p.waitForSelector('[data-act=ob_next]');assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});
// Legacy accessibility scenarios use the same isolated synthetic Edge profiles as the product checks.
test('Доступность: знакомство сохраняет фокус, подписи и выбранные навыки', async () => session(async ({page:p}) => {
  await p.locator('[data-act=ob_next]').press('Enter');
  assert.equal(await p.getByRole('textbox',{name:'Как тебя зовут?',exact:true}).count(),1);
  assert.match(await p.evaluate(()=>document.activeElement.textContent),/Давай познакомимся/);
  await p.getByLabel('Как тебя зовут?',{exact:true}).fill('Саша (тест)');
  await p.locator('[data-act=ob_age][data-id="11"]').press('Space');
  assert.equal(await p.locator('[data-act=ob_age][data-id="11"]').getAttribute('aria-pressed'),'true');
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.id),'11');
  assert.equal(await p.locator('#ob-name').inputValue(),'Саша (тест)');
  await p.locator('[data-act=ob_next]').press('Enter');
  for(const name of ['Собирать портфель','Планировать день','Управлять деньгами']){
    await p.getByRole('button',{name,exact:true}).press('Space');
    assert.equal(await p.getByRole('button',{name,exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.id),name);
  }
  assert.equal(await p.locator('[data-act=ob_skill][aria-pressed=true]').count(),3);
  assert.equal(await p.evaluate(()=>getComputedStyle(document.activeElement).outlineStyle),'solid');
  await p.locator('[data-act=ob_next]').press('Enter');
  assert.equal(await p.evaluate(()=>S.kids.kirill.name),'Саша (тест)');
}));

test('Доступность: ошибка PIN остаётся у подписанного поля до исправления', async () => session(async ({page:p}) => {
  await p.locator('[data-act=ob_parent]').press('Enter');
  await p.getByLabel('Родительский PIN (4–6 цифр)',{exact:true}).fill('1');
  await p.locator('[data-act=newpin]').press('Enter');
  await p.waitForSelector('#pin[aria-invalid=true]');
  const id=await p.locator('#pin').getAttribute('aria-describedby');
  assert.equal(await p.locator('#'+id).getAttribute('role'),'alert');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'pin');
  await p.waitForTimeout(2100);
  assert.equal(await p.locator('#'+id).isVisible(),true);
  await p.locator('#pin').fill('2468');
  assert.equal(await p.locator('.form-error').count(),0);
  assert.equal(await p.locator('#pin').getAttribute('aria-invalid'),null);
  await p.locator('[data-act=newpin]').press('Enter');await exitIntro(p);
  assert.equal(await p.evaluate(()=>ParentAccess.active()),true);
}));

test('Доступность: плитки, окно цели, круг Tab, Escape и возврат фокуса', async () => session(async ({page:p}) => {
  await asKirill(p);await toParent(p,'2468');
  await p.locator('[data-act=pp][data-id=goals]').press('Enter');
  assert.equal(await p.locator('[data-act=addgoal]').count(),1);
  await p.locator('[data-act=pp][data-id=hub]').press('Enter');
  await p.locator('[data-act=pp][data-id=goals]').press('Space');
  await p.locator('[data-act=addgoal]').press('Enter');
  const dialog=p.getByRole('dialog',{name:'Цель на неделю: Кирилл',exact:true});
  assert.equal(await dialog.count(),1);
  assert.equal(await p.evaluate(()=>document.activeElement.id),await dialog.getAttribute('aria-labelledby'));
  await p.keyboard.press('Shift+Tab');
  assert.equal(await p.evaluate(()=>document.activeElement.textContent),'Закрыть окно');
  await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.dataset.tpl),'0');
  await p.keyboard.press('Shift+Tab');assert.equal(await p.evaluate(()=>document.activeElement.textContent),'Закрыть окно');
  await p.keyboard.press('Escape');assert.equal(await p.getByRole('dialog').count(),0);
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),'addgoal');
  await p.keyboard.press('Enter');
  await p.getByLabel('Название',{exact:true}).fill('Моя неделя');
  await p.getByLabel('Сколько подтверждённых заданий в неделю (1–7)',{exact:true}).fill('9');
  await p.locator('#g-ok').press('Enter');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'g-n');
  assert.equal(await p.locator('#g-n').getAttribute('aria-invalid'),'true');
  assert.equal(await p.evaluate(()=>K().goals.length),0);
  await p.locator('#g-n').fill('3');await p.locator('#g-ok').press('Enter');
  assert.equal(await p.getByRole('dialog').count(),0);
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),'addgoal');
  assert.equal(await p.evaluate(()=>K().goals[0].target),3);
}));

test('Доступность: каталог, новая форма, навык и постоянная ошибка желания', async () => session(async ({page:p}) => {
  await asKirill(p);await toParent(p,'2468','tasks');
  await p.locator('[data-act=catalog]').press('Enter');
  await p.locator('[data-pick="0"]').press('Enter');
  assert.match(await p.evaluate(()=>document.activeElement.textContent),/Новое задание/);
  await p.getByLabel('Навык',{exact:true}).selectOption('+new');
  await p.getByLabel('Название нового навыка',{exact:true}).fill('а');
  await p.locator('#f-ok').press('Enter');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'f-s-new');
  await p.getByLabel('Название нового навыка',{exact:true}).fill('Самостоятельные сборы');
  await p.locator('#f-ok').press('Enter');
  assert.equal(await p.evaluate(()=>K().skills[0].title),'Самостоятельные сборы');
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),'catalog');
  await p.locator('[data-act=pp][data-id=hub]').press('Enter');
  await p.locator('[data-act=pp][data-id=wishes]').press('Space');
  await p.locator('[data-act=addwish]').press('Enter');await p.locator('[data-pick=own]').press('Enter');
  await p.getByLabel('Название',{exact:true}).fill('Поход в парк');await p.locator('#w-p').fill('0');
  await p.locator('#w-ok').press('Enter');assert.equal(await p.evaluate(()=>document.activeElement.id),'w-p');
  assert.equal(await p.locator('#w-p').getAttribute('aria-invalid'),'true');
  await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),'addwish');
  await p.evaluate(()=>{introOpen=true;S.intro.step=TABLE;S.intro.wk='kirill';S.intro.draft=[];render()});
  await p.getByLabel('Своё желание',{exact:true}).fill('а');
  await p.getByRole('button',{name:'Добавить своё желание',exact:true}).press('Enter');
  assert.equal(await p.locator('#addw').getAttribute('aria-invalid'),'true');
  assert.equal(await p.locator('.form-error').isVisible(),true);
  await p.getByLabel('Своё желание',{exact:true}).fill('Своё тестовое желание');
  await p.getByRole('button',{name:'Добавить своё желание',exact:true}).press('Enter');
  assert.equal(await p.evaluate(()=>S.intro.draft.length),1);

}));

test('Доступность: выход закрывает окно и не оживляет старую родительскую форму', async () => session(async ({page:p}) => {
  await asKirill(p);await toParent(p,'2468','goals');await p.click('[data-act=addgoal]');
  await p.fill('#g-t','Не сохранять');
  await p.evaluate(()=>{window.oldGoalSubmit=document.getElementById('g-ok').onclick;closeParent()});
  assert.equal(await p.getByRole('dialog').count(),0);
  assert.match(await p.evaluate(()=>document.activeElement.textContent),/Кабинет родителя/);
  await p.fill('#pin','2468');await p.click('[data-act=unlock]');await exitIntro(p);
  await p.evaluate(()=>window.oldGoalSubmit());
  assert.equal(await p.evaluate(()=>K().goals.length),0);
  assert.equal(await p.evaluate(()=>document.getElementById('app').inert),false);
}));

test('Доступность: узел SVG, сообщения и ожидание записи награды', async () => session(async ({page:p}) => {
  await asKirill(p);await toParent(p,'2468');
  await p.evaluate(()=>{K().tasks.push({id:'keyboard-task',title:'Тест: собрать портфель',desc:'Положить тетрадь',coins:10,xp:10,status:'AVAILABLE',date:dayStr()});save()});
  await kidMode(p);await p.click('[data-tab=route]');
  await p.locator('.rnode[data-id=keyboard-task]').press('Space');
  assert.equal(await p.getByRole('dialog',{name:'Тест: собрать портфель',exact:true}).count(),1);
  await p.locator('#rt-ok').press('Space');
  assert.equal(await p.evaluate(()=>K().tasks.find(t=>t.id==='keyboard-task').status),'WAITING_APPROVAL');
  await p.waitForFunction(()=>document.querySelector('body > [data-announcer]')?.textContent==='Отправлено родителю');
  await p.waitForTimeout(1900);assert.equal(await p.locator('body > [data-announcer]').textContent(),'Отправлено родителю');
  await toParent(p,'2468','review');await p.locator('[data-act=review][data-id=keyboard-task]').press('Enter');
  await p.locator('[data-help=INDEPENDENT]').press('Space');
  assert.equal(await p.locator('[data-help=INDEPENDENT]').getAttribute('aria-pressed'),'true');
  await p.evaluate(()=>{const flush=Store.flush;Store.flush=()=>new Promise(resolve=>{window.finishA11yWrite=async()=>{Store.flush=flush;resolve(await flush())}})});
  await p.locator('#rv-ok').press('Enter');await p.keyboard.press('Escape');
  assert.equal(await p.getByRole('dialog').count(),1,'Escape cannot interrupt an in-flight write');
  await p.evaluate(()=>window.finishA11yWrite());await p.waitForSelector('.modal',{state:'detached'});
  assert.equal(await p.evaluate(()=>K().coins),10);
  assert.equal(await p.evaluate(()=>K().log.length),1);
  assert.equal(await p.evaluate(()=>document.activeElement.getAttribute('role')),'heading');
}));
