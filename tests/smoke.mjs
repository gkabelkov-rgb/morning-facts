// Смоук-тест в headless Chrome через DevTools Protocol (без внешних зависимостей).
// Запуск: node tests/smoke.mjs   (нужны python3 и Google Chrome; путь к Chrome — переменная CHROME)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HTTP_PORT = 8765 + Math.floor(Math.random() * 200);
const CDP_PORT = 9322 + Math.floor(Math.random() * 200);
const CHROME = process.env.CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((p) => existsSync(p));
const SHOTS = process.env.SHOTS || '';
const BASE = `http://127.0.0.1:${HTTP_PORT}/`;
const D0 = '2026-12-14';
const addDays = (k, n) => { const t = new Date(Date.parse(`${k}T00:00:00Z`) + n * 864e5); return t.toISOString().slice(0, 10); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✔ ${name}`); } else { failures.push(name); console.log(`  ✖ ${name} ${detail}`); }
}

// ---------- процессы ----------
const profile = mkdtempSync(join(tmpdir(), 'mf-chrome-'));
const server = spawn('python3', ['-m', 'http.server', String(HTTP_PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--no-first-run',
  '--no-default-browser-check', '--disable-gpu', '--window-size=390,844', 'about:blank',
], { stdio: 'ignore' });
function cleanup() {
  try { chrome.kill('SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
process.on('exit', cleanup);

async function waitHttp(url, tries = 100) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return r; } catch {}
    await sleep(100);
  }
  throw new Error(`нет ответа от ${url}`);
}

// ---------- CDP ----------
let ws; let msgId = 0; const pending = new Map(); const events = [];
async function connect() {
  await waitHttp(BASE);
  const list = await (await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    else if (m.method) events.push(m);
  };
}
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++msgId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${expr}\n→ ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
}
async function open(query = '', { clear = false } = {}) {
  if (clear) await ev('localStorage.clear()');
  await send('Page.navigate', { url: `${BASE}index.html${query}` });
  for (let i = 0; i < 100; i++) {
    await sleep(100);
    try { if (await ev('document.body && document.body.dataset.ready === "1"')) return; } catch {}
  }
  throw new Error(`страница не загрузилась: ${query}`);
}
const click = (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('нет ${sel.replace(/'/g, '')}'); el.click(); return true; })()`);
const state = () => ev('JSON.parse(localStorage.getItem("morning-facts.v1"))');
const newCards = () => ev('[...document.querySelectorAll("#new-list .card")].map(c => ({ id: c.dataset.fact, track: c.querySelector(".chip").className.replace("chip ", ""), course: c.querySelector(".chip").textContent }))');
async function shot(name) {
  if (!SHOTS) return;
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

async function main() {
  if (!CHROME) throw new Error('Chrome не найден: задай переменную CHROME');
  await connect();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }); // headless-страница иначе «не в фокусе» для буфера обмена
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  // window.open не открывает вкладку, а запоминает адрес; confirm — всегда «да»
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.open = (u) => { window.__opened = u; return null; }; window.confirm = () => true;' });
  const facts = await (await fetch(`${BASE}data/facts.json`)).json();
  const byId = new Map(facts.map((f) => [f.id, f]));
  const track = (t) => facts.filter((f) => f.track === t).sort((a, b) => a.order - b.order);
  const C = track('courses'); const E = track('econ-finance');

  console.log('1. Первый день');
  await open(`?nosw&date=${D0}`); // профиль Chrome свежий — localStorage пуст
  let cards = await newCards();
  check('10 новых карточек', cards.length === 10, `(${cards.length})`);
  check('5 из курсов и 5 из экономики и финансов', cards.filter((c) => c.track === 'courses').length === 5 && cards.filter((c) => c.track === 'econ-finance').length === 5);
  check('курсы начинаются с ТВ, первые факты по порядку', cards[0].course === 'ТВ' && cards.slice(0, 5).map((c) => c.id).join() === C.slice(0, 5).map((f) => f.id).join());
  check('трек экономики начинается по порядку', cards.slice(5).map((c) => c.id).join() === E.slice(0, 5).map((f) => f.id).join());
  const withIdx = facts.find((f) => f.track === 'courses' && /_\{/.test(f.fact));
  const rendered = await ev(`import('./logic.js').then(L => L.renderMath(${JSON.stringify(withIdx.fact)}))`);
  check(`формулы рендерятся в <sub>/<sup> (${withIdx.id})`, rendered.includes('<sub>') && !rendered.includes('_{'));
  check('повторений в первый день нет', (await ev('document.querySelector("#review-count").textContent')).trim() === '0 из 0');
  await shot('01-today-light');
  await click('[data-act="read"]');
  check('«Понятно» отмечает факт прочитанным', Object.keys((await state()).cards).length === 1);
  await click('[data-act="read-all"]');
  let st = await state();
  check('«Отметить все» — 10 карточек, повтор через 1 день', Object.keys(st.cards).length === 10 && Object.values(st.cards).every((c) => c.due === addDays(D0, 1)));
  check('день отмечен в серии', st.activeDates.join() === D0);
  await open(`?nosw&date=${D0}`);
  check('перезагрузка в тот же день не меняет порцию', (await newCards()).map((c) => c.id).join() === cards.map((c) => c.id).join());

  console.log('2. Смена даты и «Не помню»');
  const D1 = addDays(D0, 1);
  await open(`?nosw&date=${D1}`);
  cards = await newCards();
  check('новая порция продолжает порядок', cards.slice(0, 5).map((c) => c.id).join() === C.slice(5, 10).map((f) => f.id).join() && cards.slice(5).map((c) => c.id).join() === E.slice(5, 10).map((f) => f.id).join());
  check('10 фактов вчерашнего дня в повторении', (await ev('document.querySelector("#review-count").textContent')).trim() === '0 из 10');
  await click('[data-act="read-all"]');
  const firstReview = await ev('document.querySelector("[data-review]").dataset.review');
  check('сначала вопрос, факт скрыт', await ev('!document.querySelector(".review .answer")'));
  await click('[data-act="reveal"]');
  check('«Показать факт» открывает ответ и кнопку Claude', await ev('!!document.querySelector(".review .answer [data-act=claude]")'));
  await click('[data-act="forget"]');
  st = await state();
  check('«Не помню»: шаг 0, повтор завтра', st.cards[firstReview].step === 0 && st.cards[firstReview].due === addDays(D1, 1) && st.cards[firstReview].lapses === 1);
  for (let i = 0; i < 9; i++) { await click('[data-act="reveal"]'); await click('[data-act="remember"]'); }
  st = await state();
  const remembered = Object.entries(st.day.reviewed).filter(([, v]) => v === 'remember').map(([k]) => k);
  check('«Помню»: интервал 3 дня', remembered.length === 9 && remembered.every((id) => st.cards[id].due === addDays(D1, 3)));
  check('повторение закончено', (await ev('document.querySelector("#screen-today").textContent')).includes('Повторение на сегодня закончено'));
  check('серия 2 дня', st.activeDates.length === 2);

  console.log('3. Пропуск трёх дней');
  const D5 = addDays(D1, 4); // пропущены D1+1, D1+2, D1+3
  await open(`?nosw&date=${D5}`);
  cards = await newCards();
  check('темы не пропущены: порция — следующие 5 + 5', cards.slice(0, 5).map((c) => c.id).join() === C.slice(10, 15).map((f) => f.id).join() && cards.slice(5).map((c) => c.id).join() === E.slice(10, 15).map((f) => f.id).join());
  st = await state();
  const dues = st.day.reviewIds.map((id) => st.cards[id].due);
  check('повторение: не больше 20, сначала самые просроченные', st.day.reviewIds.length === 20 && dues.join() === [...dues].sort().join() && dues[0] === addDays(D1, 1), JSON.stringify(dues));
  check('забытый факт — первым (самый просроченный)', st.day.reviewIds[0] === firstReview);
  check('просрочка показана', (await ev('document.querySelector(".review").textContent')).includes('просрочено на'));
  await click('[data-act="read-all"]');
  await open(`?nosw&date=${D5}`);
  await click('[data-screen="progress"]');
  check('серия после пропуска = 1', (await ev('document.querySelector("#streak").textContent')) === '1');

  console.log('4. Пропорции 10/0 и 0/10');
  const D6 = addDays(D5, 1);
  await open(`?nosw&date=${D6}`);
  await click('[data-screen="settings"]');
  await click('input[name="split"][value="10/0"]');
  await click('[data-screen="today"]');
  cards = await newCards();
  check('10/0: 10 фактов курсов по порядку', cards.length === 10 && cards.every((c) => c.track === 'courses') && cards[0].id === C[15].id);
  await click('[data-screen="settings"]');
  await click('input[name="split"][value="0/10"]');
  await click('[data-screen="today"]');
  cards = await newCards();
  check('0/10: 10 фактов экономики по порядку', cards.length === 10 && cards.every((c) => c.track === 'econ-finance') && cards[0].id === E[15].id);
  await click('[data-screen="settings"]');
  await click('input[name="split"][value="5/5"]');
  check('пропорция сохранена', (await state()).settings.split === '5/5');

  console.log('5. Конец трека (импорт состояния: в курсах осталось 3 факта)');
  const cardsAll = {};
  for (const f of C.slice(0, C.length - 3)) cardsAll[f.id] = { step: 4, due: addDays(D0, 400), intro: D0, last: D0, reps: 4, lapses: 0 };
  const ok = await ev(`window.__importText(${JSON.stringify(JSON.stringify({ app: 'morning-facts', settings: { split: '5/5', theme: 'auto' }, cards: cardsAll, activeDates: [], day: null }))})`);
  check('импорт принят', ok === true);
  await open(`?nosw&date=${addDays(D6, 1)}`);
  cards = await newCards();
  check('5/5 при 3 оставшихся: 3 из курсов + 7 из экономики', cards.filter((c) => c.track === 'courses').length === 3 && cards.filter((c) => c.track === 'econ-finance').length === 7, JSON.stringify(cards.map((c) => c.track)));
  await click('[data-act="read-all"]');
  await open(`?nosw&date=${addDays(D6, 2)}`);
  cards = await newCards();
  check('курсы закончились: все 10 из второго трека', cards.length === 10 && cards.every((c) => c.track === 'econ-finance'));
  await click('[data-screen="progress"]');
  check('прогресс: трек курсов пройден', (await ev('document.querySelector("#current-courses").textContent')).includes('Трек пройден'));
  check('прогресс: оценка дней до конца > 0', Number(await ev('document.querySelector("#days-left").textContent')) > 0);
  await shot('02-progress');

  console.log('6. Экспорт и импорт');
  await click('[data-screen="settings"]');
  await click('[data-act="export"]');
  const exported = await ev('window.__lastExport');
  const before = await state();
  const exp = JSON.parse(exported);
  check('экспорт: JSON с карточками и настройками', exp.app === 'morning-facts' && Object.keys(exp.cards).length === Object.keys(before.cards).length);
  await click('[data-act="reset"]');
  check('сброс прогресса', Object.keys((await state()).cards).length === 0);
  const file = join(profile, 'progress.json');
  writeFileSync(file, exported);
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#import-file' });
  await send('DOM.setFileInputFiles', { nodeId, files: [file] });
  await sleep(500);
  const after = await state();
  check('импорт файла через форму восстанавливает карточки', Object.keys(after.cards).length === Object.keys(before.cards).length && JSON.stringify(after.cards) === JSON.stringify(before.cards));
  check('битый файл отклоняется', (await ev('window.__importText("{oops")')) === false && Object.keys((await state()).cards).length === Object.keys(before.cards).length);

  console.log('7. Кнопка «Разобрать в Claude»');
  await click('[data-screen="today"]');
  const fid = await ev('document.querySelector("#new-list [data-act=claude]").dataset.id');
  for (const mode of ['text', 'voice']) {
    await ev('window.__opened = null; window.__lastClaude = null');
    await click('#new-list [data-act="claude"]');
    check(`${mode}: открыт выбор режима`, await ev('document.querySelector("#claude-dialog").open'));
    await click(`#claude-dialog button[data-mode="${mode}"]`);
    await sleep(100);
    const info = await ev('({ opened: window.__opened, last: window.__lastClaude, toast: document.querySelector("#toast").textContent })');
    const f = byId.get(fid);
    const q = info.opened ? new URL(info.opened).searchParams.get('q') : '';
    check(`${mode}: открыт https://claude.ai/new?q=…`, info.opened && info.opened.startsWith('https://claude.ai/new?q='));
    check(`${mode}: q — URL-кодированный промпт, декодируется в исходный текст`, q === info.last.prompt && !/[\s«»]/.test(info.opened.split('?q=')[1]));
    check(`${mode}: промпт содержит курс, тему, факт, источник, контекст темы`, [f.course, f.topic, f.fact, f.source].every((s) => q.includes(s)) && q.includes('Остальные факты этой темы'));
    check(`${mode}: длина ≤ 12 000`, q.length <= 12000, `(${q.length})`);
    check(`${mode}: режим отражён в задании`, mode === 'text' ? q.includes('3 вопроса') : q.includes('за одну минуту') && q.includes('без формул') && q.includes('по одному'));
    check(`${mode}: подсказка показана`, info.toast === 'Промпт скопирован — если поле пустое, вставь его. Для голоса нажми кнопку голосового режима в чате');
  }
  await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: BASE.slice(0, -1) }).catch(() => {});
  await click('#new-list [data-act="claude"]');
  await click('#claude-dialog button[data-mode="text"]');
  await sleep(200);
  const clip = await ev('navigator.clipboard.readText().catch(e => "ERR " + e.message)');
  check('промпт в буфере обмена', clip === (await ev('window.__lastClaude.prompt')), clip.slice(0, 60));
  // факт с максимальным контекстом: проверка лимита на реальной теме
  const bigTopic = [...facts.reduce((m, f) => m.set(f.topicId, (m.get(f.topicId) || 0) + f.fact.length), new Map())].sort((a, b) => b[1] - a[1])[0][0];
  const bigFact = facts.find((f) => f.topicId === bigTopic);
  const len = await ev(`import('./logic.js').then(L => fetch('data/facts.json').then(r => r.json()).then(fs => { const f = fs.find(x => x.id === ${JSON.stringify(bigFact.id)}); return L.buildClaudePrompt(f, fs.filter(x => x.topicId === f.topicId), 'text').length; }))`);
  check(`самая объёмная тема (${bigTopic}): промпт обрезан до ≤ 12 000`, len <= 12000, `(${len})`);

  console.log('8. Темы и поиск');
  await click('[data-screen="topics"]');
  check('есть открытые и закрытые темы', await ev('document.querySelectorAll("details.topic").length > 0 && document.querySelectorAll(".locked").length > 0'));
  await ev('document.querySelector("details.topic").open = true');
  await sleep(100);
  check('открытая тема показывает прочитанные факты', await ev('document.querySelectorAll("details.topic[open] .card").length > 0'));
  check('закрытая тема фактов не показывает', await ev('!document.querySelector(".locked .card")'));
  const word = C[0].fact.split(/\s+/).find((w) => w.length > 6).replace(/[«»,.:;()]/g, '');
  await ev(`(() => { const i = document.querySelector('#topic-search'); i.value = ${JSON.stringify(word)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(400);
  check(`поиск «${word}» находит пройденные факты`, Number((await ev('document.querySelector("#search-count").textContent')).replace(/\D/g, '')) > 0);
  await shot('03-topics');

  console.log('9. Тёмная тема');
  await click('[data-screen="settings"]');
  await click('input[name="theme"][value="dark"]');
  check('data-theme="dark"', (await ev('document.documentElement.dataset.theme')) === 'dark');
  await click('[data-screen="today"]');
  await shot('04-today-dark');
  await click('[data-screen="settings"]');
  await click('input[name="theme"][value="auto"]');

  console.log('10. Офлайн (service worker)');
  await open(`?date=${D0}`);
  const swOk = await ev('navigator.serviceWorker.ready.then(() => caches.keys()).then(async k => { const c = await caches.open(k[0]); return !!(await c.match("data/facts.json")); })');
  check('service worker установлен, facts.json в кэше', swOk === true);
  await open(`?date=${D0}`); // страница под контролем SW
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  server.kill('SIGKILL');
  await sleep(200);
  await open(`?date=${D0}`);
  check('без сети и без сервера приложение открывается', (await newCards()).length > 0 || (await ev('document.querySelector("#screen-today").textContent.length')) > 0);

  const errors = events.filter((m) => m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error'));
  check('нет JS-ошибок в консоли', errors.length === 0, JSON.stringify(errors.map((e) => e.params.exceptionDetails?.exception?.description || e.params.args?.[0]?.value)).slice(0, 400));
}

main()
  .catch((e) => { failures.push(`исключение: ${e.message}`); console.error(e); })
  .finally(() => {
    console.log(`\nИтог: пройдено ${passed}, провалено ${failures.length}`);
    for (const f of failures) console.log(`  ✖ ${f}`);
    cleanup();
    process.exit(failures.length ? 1 : 0);
  });
