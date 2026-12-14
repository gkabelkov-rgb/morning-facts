// Утренние факты — интерфейс. Вся логика расписания и повторения — в logic.js (чистые функции).
import {
  TRACKS, TRACK_NAMES, SPLITS, INTERVALS, CLAUDE_HINT,
  dateKey, isDateKey, addDays, diffDays, indexFacts, ensureDay, rebuildPortion, markRead, answerReview, streak,
  progressStats, currentTopic, daysToFinish, remainingByTrack, topicStatus, searchFacts,
  buildClaudePrompt, claudeUrl, renderMath, escapeHtml, defaultState, exportState, parseImportedState,
} from './logic.js';

const STORAGE_KEY = 'morning-facts.v1';
const $ = (sel, root = document) => root.querySelector(sel);

let index = null;
let state = defaultState();
let storageOk = true;
let screen = 'today';
let reviewReveal = false;
let topicsQuery = '';

// ---------- Дата: по умолчанию сегодня по местному времени; ?date=YYYY-MM-DD — для проверки ----------
function today() {
  const p = new URLSearchParams(location.search).get('date');
  return p && isDateKey(p) ? p : dateKey(new Date());
}

// ---------- Хранилище (всё в try/catch) ----------
function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const res = parseImportedState(raw);
    return res.ok ? res.state : defaultState();
  } catch {
    storageOk = false;
    return defaultState();
  }
}
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageOk = true;
  } catch {
    storageOk = false;
  }
}
function commit(next) {
  state = next;
  save();
  render();
}

// ---------- Утилиты отрисовки ----------
const fmtDate = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
};
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};
const pct = (done, total) => (total ? Math.round((done / total) * 100) : 0);

function factMeta(f) {
  return `<div class="meta"><span class="chip ${f.track}">${escapeHtml(f.course)}</span><span>${escapeHtml(f.topic)}</span></div>`;
}
function claudeBtn(f) {
  return `<button class="btn claude" data-act="claude" data-id="${escapeHtml(f.id)}">Разобрать в Claude</button>`;
}
function factCard(f, { read = false, withRead = false, withQuestion = true } = {}) {
  return `<article class="card${read ? ' read' : ''}" data-fact="${escapeHtml(f.id)}">
    ${factMeta(f)}
    <p class="fact">${renderMath(f.fact)}</p>
    ${withQuestion ? `<p class="question"><b>Вопрос:</b> ${renderMath(f.question)}</p>` : ''}
    <p class="source">Источник: ${escapeHtml(f.source)}</p>
    <div class="actions">
      ${withRead ? (read
        ? '<button class="btn ok" disabled>Прочитано ✓</button>'
        : `<button class="btn primary" data-act="read" data-id="${escapeHtml(f.id)}">Понятно</button>`) : ''}
      ${claudeBtn(f)}
    </div>
  </article>`;
}

// ---------- Экран «Сегодня» ----------
function renderToday() {
  const t = today();
  const day = state.day;
  const newFacts = day.newIds.map((id) => index.byId.get(id)).filter(Boolean);
  const unread = newFacts.filter((f) => !state.cards[f.id]);
  const reviewFacts = day.reviewIds.map((id) => index.byId.get(id)).filter(Boolean);
  const pending = reviewFacts.filter((f) => !day.reviewed[f.id]);
  const byTrack = TRACKS.map((tr) => newFacts.filter((f) => f.track === tr).length);

  let html = '';
  if (!storageOk) html += '<div class="banner">Не удаётся сохранить прогресс в этом браузере (localStorage недоступен). Сделай экспорт в настройках, чтобы не потерять его.</div>';

  html += `<div class="section-head"><h2>Новые факты</h2><span class="count" id="new-count">${newFacts.length - unread.length} из ${newFacts.length} · ${TRACKS.map((tr, i) => `${TRACK_NAMES[tr]}: ${byTrack[i]}`).join(' · ')}</span></div>`;
  if (!newFacts.length) {
    const left = remainingByTrack(index, state.cards);
    html += TRACKS.every((tr) => left[tr] === 0)
      ? '<div class="empty">Программа пройдена: все факты обоих треков прочитаны. Остаётся повторение.</div>'
      : '<div class="empty">Новых фактов на сегодня нет. Загляни завтра.</div>';
  } else {
    if (unread.length > 1) html += `<button class="btn wide" data-act="read-all">Отметить все ${unread.length} прочитанными</button>`;
    html += `<div id="new-list">${newFacts.map((f) => factCard(f, { read: !!state.cards[f.id], withRead: true })).join('')}</div>`;
  }

  html += `<div class="section-head"><h2>Повторение</h2><span class="count" id="review-count">${reviewFacts.length - pending.length} из ${reviewFacts.length}</span></div>`;
  if (!reviewFacts.length) {
    html += '<div class="empty">На сегодня повторять нечего.</div>';
  } else if (!pending.length) {
    const forgot = reviewFacts.filter((f) => day.reviewed[f.id] === 'forget').length;
    html += `<div class="empty">Повторение на сегодня закончено. Помню: ${reviewFacts.length - forgot}, не помню: ${forgot}.</div>`;
  } else {
    if (unread.length) html += '<p class="lead small muted" style="margin:4px">Сначала прочитай новые факты — потом повторение.</p>';
    const f = pending[0];
    const card = state.cards[f.id];
    const overdue = Math.max(0, diffDays(card.due, t));
    html += `<div class="progressbar" aria-hidden="true"><span style="width:${pct(reviewFacts.length - pending.length, reviewFacts.length)}%"></span></div>
    <article class="card review" data-review="${escapeHtml(f.id)}">
      ${factMeta(f)}
      <p class="small muted" style="margin:0">Интервал: ${INTERVALS[card.step]} ${plural(INTERVALS[card.step], 'день', 'дня', 'дней')}${overdue ? ` · просрочено на ${overdue} ${plural(overdue, 'день', 'дня', 'дней')}` : ''}</p>
      <p class="qtext">${renderMath(f.question)}</p>
      ${reviewReveal ? `<div class="answer">
          <p class="fact">${renderMath(f.fact)}</p>
          <p class="source">Источник: ${escapeHtml(f.source)}</p>
          <div class="grade">
            <button class="btn ok" data-act="remember" data-id="${escapeHtml(f.id)}">Помню</button>
            <button class="btn bad" data-act="forget" data-id="${escapeHtml(f.id)}">Не помню</button>
          </div>
          <div class="actions" style="margin-top:10px">${claudeBtn(f)}</div>
        </div>`
        : `<button class="btn primary wide" data-act="reveal">Показать факт</button>`}
    </article>`;
  }
  $('#screen-today').innerHTML = html;
}

// ---------- Экран «Прогресс» ----------
function renderProgress() {
  const t = today();
  const stats = progressStats(index, state.cards);
  const left = remainingByTrack(index, state.cards);
  const days = daysToFinish(left, state.settings.split);
  const st = streak(state.activeDates, t);
  const totalDone = TRACKS.reduce((s, tr) => s + stats.tracks[tr].done, 0);
  const total = TRACKS.reduce((s, tr) => s + stats.tracks[tr].total, 0);
  const finish = days ? fmtDate(addDays(t, days - (state.day && state.day.newIds.some((id) => !state.cards[id]) ? 1 : 0))) : '—';

  let html = `<div class="stats">
    <div class="stat"><div class="num" id="streak">${st}</div><div class="lbl">${plural(st, 'день', 'дня', 'дней')} подряд</div></div>
    <div class="stat"><div class="num" id="days-left">${days}</div><div class="lbl">${plural(days, 'день', 'дня', 'дней')} до конца (≈ ${escapeHtml(finish)})</div></div>
    <div class="stat"><div class="num">${pct(totalDone, total)}%</div><div class="lbl">пройдено: ${totalDone} из ${total}</div></div>
    <div class="stat"><div class="num">${Object.keys(state.cards).length ? Object.values(state.cards).filter((c) => c.due <= t).length : 0}</div><div class="lbl">к повторению сегодня</div></div>
  </div>`;

  html += '<h2>Текущая тема</h2>';
  html += '<div class="card"><ul class="rows">' + TRACKS.map((tr) => {
    const cur = currentTopic(index, state.cards, tr);
    return `<li><div class="row-head"><span><span class="chip ${tr}">${TRACK_NAMES[tr]}</span></span></div>
      <div id="current-${tr}">${cur ? `<b>${escapeHtml(cur.course)}</b> · ${escapeHtml(cur.title)}` : 'Трек пройден'}</div></li>`;
  }).join('') + '</ul></div>';

  html += '<h2>Треки</h2><div class="card"><ul class="rows">' + TRACKS.map((tr) => {
    const s = stats.tracks[tr];
    return `<li><div class="row-head"><span>${TRACK_NAMES[tr]}</span><span>${s.done} / ${s.total} · ${pct(s.done, s.total)}%</span></div>
      <div class="progressbar ${tr === 'courses' ? 'c' : 'e'}"><span style="width:${pct(s.done, s.total)}%"></span></div></li>`;
  }).join('') + '</ul></div>';

  for (const tr of TRACKS) {
    html += `<h2>${TRACK_NAMES[tr]}: курсы</h2><div class="card"><ul class="rows">`;
    html += stats.courses.filter((c) => c.track === tr).map((c) => `<li><div class="row-head"><span>${escapeHtml(c.course)}</span><span>${c.done} / ${c.total} · ${pct(c.done, c.total)}%</span></div>
      <div class="progressbar ${tr === 'courses' ? 'c' : 'e'}"><span style="width:${pct(c.done, c.total)}%"></span></div></li>`).join('');
    html += '</ul></div>';
  }
  $('#screen-progress').innerHTML = html;
}

// ---------- Экран «Темы» ----------
function renderTopics() {
  const status = topicStatus(index, state.cards);
  const q = topicsQuery.trim();
  let html = `<input class="search" type="search" id="topic-search" placeholder="Поиск по пройденным фактам" value="${escapeHtml(q)}" aria-label="Поиск по пройденным фактам">`;
  if (q) {
    const pool = index.facts.filter((f) => state.cards[f.id]);
    const found = searchFacts(pool, q);
    html += `<p class="lead" id="search-count">Найдено: ${found.length}</p>`;
    html += found.slice(0, 100).map((f) => factCard(f)).join('');
    if (found.length > 100) html += '<p class="muted small">Показаны первые 100 — уточни запрос.</p>';
    $('#screen-topics').innerHTML = html;
    return;
  }
  const open = index.topics.filter((t) => status.get(t.id)?.open).length;
  html += `<p class="lead">Открыто тем: ${open} из ${index.topics.length}. Тема открывается, когда прочитан её первый факт.</p>`;
  for (const tr of TRACKS) {
    html += `<div class="track-head">${TRACK_NAMES[tr]}</div>`;
    let course = null;
    for (const t of index.topics.filter((x) => x.track === tr)) {
      if (t.course !== course) { course = t.course; html += `<h3 class="course-head">${escapeHtml(course)}</h3>`; }
      const s = status.get(t.id) || { done: 0, total: 0, open: false };
      if (s.open) {
        html += `<details class="topic" data-topic="${escapeHtml(t.id)}"><summary><span><span class="topic-title">${escapeHtml(t.title)}</span><br><span class="topic-sub">${s.done} из ${s.total} ${plural(s.total, 'факта', 'фактов', 'фактов')}</span></span><span aria-hidden="true">▾</span></summary><div class="tbody"></div></details>`;
      } else {
        html += `<div class="locked"><span>🔒 ${escapeHtml(t.title)}</span><span>${s.total}</span></div>`;
      }
    }
  }
  $('#screen-topics').innerHTML = html;
}

function fillTopic(details) {
  const body = $('.tbody', details);
  if (body.dataset.filled) return;
  const list = (index.byTopic.get(details.dataset.topic) || []).filter((f) => state.cards[f.id]);
  body.innerHTML = list.map((f) => factCard(f)).join('');
  body.dataset.filled = '1';
}

// ---------- Экран «Настройки» ----------
function renderSettings() {
  const s = state.settings;
  const opt = (name, value, label, hint, checked) => `<label><input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''}><span>${label}<small>${hint}</small></span></label>`;
  $('#screen-settings').innerHTML = `
    <fieldset><legend>Новые факты в день</legend>
      <div class="seg" id="split">
        ${opt('split', '10/0', '10 / 0', 'только курсы', s.split === '10/0')}
        ${opt('split', '5/5', '5 / 5', 'поровну', s.split === '5/5')}
        ${opt('split', '0/10', '0 / 10', 'только экон. и финансы', s.split === '0/10')}
      </div>
      <p class="small muted">Первое число — «${TRACK_NAMES.courses}», второе — «${TRACK_NAMES['econ-finance']}». Когда один трек закончится, все 10 фактов пойдут из другого.</p>
    </fieldset>
    <fieldset><legend>Оформление</legend>
      <div class="seg" id="theme">
        ${opt('theme', 'auto', 'Авто', 'как в системе', s.theme === 'auto')}
        ${opt('theme', 'light', 'Светлая', '', s.theme === 'light')}
        ${opt('theme', 'dark', 'Тёмная', '', s.theme === 'dark')}
      </div>
    </fieldset>
    <fieldset><legend>Прогресс</legend>
      <div class="stack">
        <button class="btn" data-act="export">Экспорт в JSON</button>
        <label class="btn" for="import-file">Импорт из JSON</label>
        <input type="file" id="import-file" accept="application/json,.json" hidden>
        <button class="btn bad" data-act="reset">Сбросить прогресс</button>
      </div>
      <p class="small muted">Прогресс хранится только в этом браузере. Экспорт — способ перенести его на другое устройство или сохранить копию.</p>
    </fieldset>
    <fieldset><legend>О программе</legend>
      <p class="small">Фактов: ${index.facts.length} (курсы — ${index.byTrack.courses.length}, экономика и финансы — ${index.byTrack['econ-finance'].length}). Тем: ${index.topics.length}. Интервалы повторения: ${INTERVALS.join(' → ')} дней, «Не помню» возвращает на 1 день, до 20 повторений в день.</p>
    </fieldset>`;
}

// ---------- Общая отрисовка ----------
function applyTheme() {
  const th = state.settings.theme;
  if (th === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', th);
}

function render() {
  applyTheme();
  { const [y, m, d] = today().split('-').map(Number); $('#today-label').textContent = new Date(y, m - 1, d).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' }); }
  for (const name of ['today', 'progress', 'topics', 'settings']) {
    $(`#screen-${name}`).hidden = name !== screen;
    $(`#tab-${name}`).setAttribute('aria-selected', String(name === screen));
  }
  if (screen === 'today') renderToday();
  if (screen === 'progress') renderProgress();
  if (screen === 'topics') renderTopics();
  if (screen === 'settings') renderSettings();
}

/** Сменился календарный день (вкладка висела открытой с вечера) — собрать новую порцию. */
function refreshDay() {
  const t = today();
  if (!state.day || state.day.date !== t) {
    reviewReveal = false;
    commit(ensureDay(state, index, t));
  }
}

// ---------- Тост ----------
let toastTimer = null;
function toast(text, ms = 6000) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------- Claude ----------
let claudeFactId = null;
function openClaudeDialog(id) {
  const f = index.byId.get(id);
  if (!f) return;
  claudeFactId = id;
  $('#claude-fact-preview').textContent = f.fact;
  const dlg = $('#claude-dialog');
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else launchClaude('text');
}

function copyText(text) {
  // Синхронный фолбэк для браузеров без Clipboard API — выполняется, пока страница в фокусе
  let ok = false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ok = document.execCommand('copy');
    ta.remove();
  } catch { ok = false; }
  return ok;
}

function launchClaude(mode) {
  const f = index.byId.get(claudeFactId);
  if (!f) return;
  const prompt = buildClaudePrompt(f, index.byTopic.get(f.topicId) || [], mode);
  // Буфер: Clipboard API (запускается до открытия вкладки, пока документ в фокусе) + синхронный фолбэк
  try { navigator.clipboard?.writeText(prompt).catch(() => copyText(prompt)); } catch { copyText(prompt); }
  if (!navigator.clipboard) copyText(prompt);
  window.__lastClaude = { mode, prompt, url: claudeUrl(prompt) }; // для смоук-теста
  window.open(claudeUrl(prompt), '_blank', 'noopener');
  toast(CLAUDE_HINT, 9000);
}

// ---------- События ----------
function onClick(e) {
  const tab = e.target.closest('[data-screen]');
  if (tab) {
    screen = tab.dataset.screen;
    render();
    window.scrollTo(0, 0);
    return;
  }
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const t = today();
  const id = btn.dataset.id;
  switch (btn.dataset.act) {
    case 'read': commit(markRead(state, id, t)); break;
    case 'read-all': {
      let s = state;
      for (const fid of state.day.newIds) s = markRead(s, fid, t);
      commit(s);
      break;
    }
    case 'reveal': reviewReveal = true; render(); break;
    case 'remember':
    case 'forget':
      reviewReveal = false;
      commit(answerReview(state, id, btn.dataset.act === 'remember', t));
      break;
    case 'claude': openClaudeDialog(id); break;
    case 'export': doExport(); break;
    case 'reset':
      if (confirm('Удалить весь прогресс в этом браузере? Действие не отменить, если нет экспорта.')) {
        const fresh = defaultState();
        fresh.settings = state.settings;
        commit(ensureDay(fresh, index, t));
        toast('Прогресс сброшен');
      }
      break;
    default: break;
  }
}

function doExport() {
  const blob = new Blob([exportState(state)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `morning-facts-progress-${today()}.json`;
  window.__lastExport = exportState(state); // для смоук-теста
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Файл прогресса сохранён');
}

function importText(text) {
  const res = parseImportedState(text);
  if (!res.ok) { toast(`Импорт не удался: ${res.error}`); return false; }
  // Карточки с id, которых нет в текущей базе, отбрасываем
  const cards = {};
  for (const [id, c] of Object.entries(res.state.cards)) if (index.byId.has(id)) cards[id] = c;
  const dropped = Object.keys(res.state.cards).length - Object.keys(cards).length;
  let next = { ...res.state, cards };
  if (next.day && next.day.date !== today()) next.day = null;
  if (next.day) {
    next.day.newIds = next.day.newIds.filter((x) => index.byId.has(x));
    next.day.reviewIds = next.day.reviewIds.filter((x) => index.byId.has(x));
  }
  next = ensureDay(next, index, today());
  commit(next);
  toast(`Прогресс импортирован: ${Object.keys(cards).length} ${plural(Object.keys(cards).length, 'факт', 'факта', 'фактов')}${dropped ? `, пропущено неизвестных: ${dropped}` : ''}`);
  return true;
}
window.__importText = importText; // для смоук-теста

function onChange(e) {
  if (e.target.name === 'split' && SPLITS[e.target.value]) {
    commit(rebuildPortion({ ...state, settings: { ...state.settings, split: e.target.value } }, index));
    toast(`Пропорция ${e.target.value}: порция на сегодня пересобрана`);
  } else if (e.target.name === 'theme') {
    commit({ ...state, settings: { ...state.settings, theme: e.target.value } });
  } else if (e.target.id === 'import-file' && e.target.files[0]) {
    const file = e.target.files[0];
    file.text().then(importText).catch(() => toast('Не удалось прочитать файл'));
    e.target.value = '';
  }
}

let searchTimer = null;
function onInput(e) {
  if (e.target.id !== 'topic-search') return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    topicsQuery = e.target.value;
    renderTopics();
    const el = $('#topic-search');
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, 200);
}

// ---------- Старт ----------
async function start() {
  try {
    const [facts, topics] = await Promise.all([
      fetch('data/facts.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
      fetch('data/topics.json').then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ]);
    index = indexFacts(facts, topics);
  } catch (err) {
    $('#screen-today').innerHTML = `<div class="banner">Не удалось загрузить факты (${escapeHtml(String(err.message || err))}). Открой приложение через локальный сервер: <code>python3 -m http.server</code>.</div>`;
    return;
  }
  state = load();
  state = ensureDay(state, index, today());
  save();
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  document.addEventListener('toggle', (e) => { if (e.target.matches?.('details.topic') && e.target.open) fillTopic(e.target); }, true);
  $('#claude-dialog').addEventListener('close', () => {
    const v = $('#claude-dialog').returnValue;
    if (v === 'text' || v === 'voice') launchClaude(v);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDay(); });
  setInterval(refreshDay, 60000);
  render();
  document.body.dataset.ready = '1';
}

if ('serviceWorker' in navigator && location.protocol !== 'file:' && !new URLSearchParams(location.search).has('nosw')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();
