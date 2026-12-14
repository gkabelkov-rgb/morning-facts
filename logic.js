// Чистые функции расписания, повторений, прогресса и промптов.
// Без DOM и без глобального состояния: импортируются и приложением (app.js), и тестами (node --test).

export const TRACKS = ['courses', 'econ-finance'];
export const TRACK_NAMES = { courses: 'Курсы', 'econ-finance': 'Экономика и финансы' };
export const INTERVALS = [1, 3, 7, 16, 35];
export const DAILY_NEW = 10;
export const REVIEW_LIMIT = 20;
export const PROMPT_LIMIT = 12000;
export const SPLITS = {
  '10/0': { courses: 10, 'econ-finance': 0 },
  '5/5': { courses: 5, 'econ-finance': 5 },
  '0/10': { courses: 0, 'econ-finance': 10 },
};
export const DEFAULT_SPLIT = '5/5';
export const STATE_VERSION = 1;

// ---------- Даты (календарные дни по местному времени) ----------

/** Ключ календарного дня 'YYYY-MM-DD' по местному времени. */
export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isDateKey(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function keyToUtc(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Сдвиг календарного ключа на n дней (арифметика в UTC, поэтому без сюрпризов перехода на летнее время). */
export function addDays(key, n) {
  const t = new Date(keyToUtc(key) + n * 86400000);
  const y = t.getUTCFullYear();
  const m = String(t.getUTCMonth() + 1).padStart(2, '0');
  const d = String(t.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** b − a в днях. */
export function diffDays(a, b) {
  return Math.round((keyToUtc(b) - keyToUtc(a)) / 86400000);
}

// ---------- Индекс фактов ----------

export function indexFacts(facts, topics = []) {
  const byId = new Map();
  const byTrack = {};
  const byTopic = new Map();
  for (const t of TRACKS) byTrack[t] = [];
  for (const f of facts) {
    byId.set(f.id, f);
    (byTrack[f.track] ||= []).push(f);
    if (!byTopic.has(f.topicId)) byTopic.set(f.topicId, []);
    byTopic.get(f.topicId).push(f);
  }
  for (const t of Object.keys(byTrack)) byTrack[t].sort((a, b) => a.order - b.order);
  for (const list of byTopic.values()) list.sort((a, b) => a.order - b.order);
  const topicList = topics.length
    ? [...topics].sort((a, b) => (a.track === b.track ? a.order - b.order : TRACKS.indexOf(a.track) - TRACKS.indexOf(b.track)))
    : deriveTopics(facts);
  const topicById = new Map(topicList.map((t) => [t.id, t]));
  return { facts, byId, byTrack, byTopic, topics: topicList, topicById };
}

function deriveTopics(facts) {
  const seen = new Map();
  for (const f of [...facts].sort((a, b) => a.order - b.order)) {
    if (!seen.has(f.topicId)) {
      seen.set(f.topicId, { id: f.topicId, track: f.track, course: f.course, title: f.topic, order: seen.size + 1 });
    }
  }
  return [...seen.values()];
}

// ---------- Новые факты ----------

/** Сколько фактов трека ещё не введено (не прочитано). */
export function remainingByTrack(index, cards, exclude = new Set()) {
  const out = {};
  for (const t of TRACKS) out[t] = (index.byTrack[t] || []).filter((f) => !cards[f.id] && !exclude.has(f.id)).length;
  return out;
}

/**
 * Квоты на день. split задаёт доли треков; если трек кончился (или остаток меньше квоты),
 * недостающее добирается из другого трека. total — сколько всего нужно выдать.
 */
export function quotasFor(split, remaining, total = DAILY_NEW) {
  const base = SPLITS[split] || SPLITS[DEFAULT_SPLIT];
  const scale = total / DAILY_NEW;
  const [a, b] = TRACKS;
  // базовые квоты, масштабированные к total (целые, сумма = total)
  let qa = Math.round(base[a] * scale);
  let qb = Math.max(0, total - qa);
  const ra = Math.max(0, remaining[a] || 0);
  const rb = Math.max(0, remaining[b] || 0);
  let ta = Math.min(qa, ra);
  let tb = Math.min(qb, rb);
  // перелив недобора
  const spareA = qa - ta;
  const spareB = qb - tb;
  tb = Math.min(rb, tb + spareA);
  ta = Math.min(ra, ta + spareB);
  return { [a]: ta, [b]: tb };
}

/**
 * Следующие по порядку непрочитанные факты. readToday — сколько фактов каждого трека уже прочитано
 * сегодня (они входят в дневную норму 10).
 */
export function pickNew(index, cards, split, readToday = {}) {
  const already = TRACKS.reduce((s, t) => s + (readToday[t] || 0), 0);
  const total = Math.max(0, DAILY_NEW - already);
  if (total === 0) return [];
  // квоты считаем от полной нормы, затем вычитаем прочитанное сегодня
  const remaining = remainingByTrack(index, cards);
  const full = quotasFor(split, {
    [TRACKS[0]]: remaining[TRACKS[0]] + (readToday[TRACKS[0]] || 0),
    [TRACKS[1]]: remaining[TRACKS[1]] + (readToday[TRACKS[1]] || 0),
  });
  const need = {};
  for (const t of TRACKS) need[t] = Math.max(0, full[t] - (readToday[t] || 0));
  // прочитанное сегодня сверх квоты трека (например, после смены пропорции) уменьшает норму другого трека
  let sum = TRACKS.reduce((s, t) => s + need[t], 0);
  while (sum > total) {
    const t = TRACKS.reduce((a, b) => (need[b] > need[a] ? b : a));
    need[t]--;
    sum--;
  }
  // если из-за уже прочитанного в одном треке квота другого не заполнена — добираем
  for (const t of TRACKS) {
    if (sum >= total) break;
    const extra = Math.min(total - sum, remaining[t] - need[t]);
    if (extra > 0) { need[t] += extra; sum += extra; }
  }
  const ids = [];
  for (const t of TRACKS) {
    let n = need[t];
    for (const f of index.byTrack[t] || []) {
      if (n <= 0) break;
      if (!cards[f.id]) { ids.push(f.id); n--; }
    }
  }
  return ids;
}

// ---------- Карточки и повторение ----------

/** Факт прочитан: создаётся карточка, первое повторение — через INTERVALS[0] дней. */
export function introduceCard(today) {
  return { step: 0, due: addDays(today, INTERVALS[0]), intro: today, last: today, reps: 0, lapses: 0 };
}

/** Ответ на повторении. «Помню» — следующий интервал (35 остаётся потолком), «Не помню» — снова 1 день. */
export function reviewCard(card, remembered, today) {
  if (remembered) {
    const step = Math.min(card.step + 1, INTERVALS.length - 1);
    return { ...card, step, due: addDays(today, INTERVALS[step]), last: today, reps: card.reps + 1 };
  }
  return { ...card, step: 0, due: addDays(today, INTERVALS[0]), last: today, reps: card.reps + 1, lapses: card.lapses + 1 };
}

/** Повторения на сегодня: просроченные первыми (раньше due), при равенстве — по порядку программы; не больше limit. */
export function dueReviews(cards, today, orderOf = () => 0, limit = REVIEW_LIMIT) {
  return Object.entries(cards)
    .filter(([, c]) => c && c.due <= today)
    .sort(([ia, a], [ib, b]) => (a.due < b.due ? -1 : a.due > b.due ? 1 : orderOf(ia) - orderOf(ib)))
    .slice(0, limit)
    .map(([id]) => id);
}

// ---------- Состояние ----------

export function defaultState() {
  return { version: STATE_VERSION, settings: { split: DEFAULT_SPLIT, theme: 'auto' }, cards: {}, activeDates: [], day: null };
}

function orderLookup(index) {
  return (id) => {
    const f = index.byId.get(id);
    return f ? (TRACKS.indexOf(f.track) * 1e6 + f.order) : 1e9;
  };
}

/** Прочитанные сегодня факты из дневной порции, по трекам. */
export function readTodayByTrack(state, index) {
  const out = {};
  for (const t of TRACKS) out[t] = 0;
  if (!state.day) return out;
  for (const id of state.day.newIds) {
    const c = state.cards[id];
    const f = index.byId.get(id);
    if (c && f && c.intro === state.day.date) out[f.track]++;
  }
  return out;
}

/**
 * Открыть день. Если дневная порция уже собрана сегодня — состояние не меняется.
 * Иначе: новая порция — следующие непрочитанные факты (пропущенные дни ничего не «съедают»),
 * повторение — до 20 самых просроченных карточек.
 */
export function ensureDay(state, index, today) {
  if (state.day && state.day.date === today) return state;
  const cards = state.cards;
  const newIds = pickNew(index, cards, state.settings.split);
  const reviewIds = dueReviews(cards, today, orderLookup(index));
  return { ...state, day: { date: today, newIds, reviewIds, reviewed: {} } };
}

/** Пересобрать непрочитанную часть порции (после смены пропорции в настройках). */
export function rebuildPortion(state, index) {
  if (!state.day) return state;
  const read = state.day.newIds.filter((id) => state.cards[id] && state.cards[id].intro === state.day.date);
  const readToday = readTodayByTrack(state, index);
  const fresh = pickNew(index, state.cards, state.settings.split, readToday);
  return { ...state, day: { ...state.day, newIds: [...read, ...fresh] } };
}

function withActive(state, today) {
  if (state.activeDates.includes(today)) return state;
  const activeDates = [...state.activeDates, today].sort();
  return { ...state, activeDates };
}

export function markRead(state, id, today) {
  if (state.cards[id]) return state;
  return withActive({ ...state, cards: { ...state.cards, [id]: introduceCard(today) } }, today);
}

export function answerReview(state, id, remembered, today) {
  const card = state.cards[id];
  if (!card || !state.day || state.day.reviewed[id]) return state;
  const cards = { ...state.cards, [id]: reviewCard(card, remembered, today) };
  const day = { ...state.day, reviewed: { ...state.day.reviewed, [id]: remembered ? 'remember' : 'forget' } };
  return withActive({ ...state, cards, day }, today);
}

/** Серия: подряд идущие активные дни, заканчивая сегодня (или вчера, если сегодня ещё не занимался). */
export function streak(activeDates, today) {
  const set = new Set(activeDates);
  let cur = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(cur)) { n++; cur = addDays(cur, -1); }
  return n;
}

// ---------- Прогресс ----------

export function progressStats(index, cards) {
  const tracks = {};
  const courses = [];
  const courseMap = new Map();
  for (const t of TRACKS) tracks[t] = { total: 0, done: 0 };
  for (const t of TRACKS) {
    for (const f of index.byTrack[t] || []) {
      tracks[t].total++;
      const key = `${t}|${f.course}`;
      if (!courseMap.has(key)) {
        const c = { track: t, course: f.course, total: 0, done: 0 };
        courseMap.set(key, c);
        courses.push(c);
      }
      const c = courseMap.get(key);
      c.total++;
      if (cards[f.id]) { c.done++; tracks[t].done++; }
    }
  }
  return { tracks, courses };
}

/** Текущая тема трека — тема первого непрочитанного факта; null, если трек пройден. */
export function currentTopic(index, cards, track) {
  const f = (index.byTrack[track] || []).find((x) => !cards[x.id]);
  if (!f) return null;
  return index.topicById.get(f.topicId) || { id: f.topicId, title: f.topic, course: f.course, track };
}

/** Сколько дней ещё понадобится при выбранной пропорции (по 10 новых фактов в день). */
export function daysToFinish(remaining, split) {
  let r = { ...remaining };
  let days = 0;
  while (TRACKS.some((t) => (r[t] || 0) > 0)) {
    const q = quotasFor(split, r);
    const got = TRACKS.reduce((s, t) => s + q[t], 0);
    if (got === 0) break;
    for (const t of TRACKS) r[t] -= q[t];
    days++;
    if (days > 100000) break;
  }
  return days;
}

/** Статус тем: сколько фактов темы прочитано. Тема открыта, если прочитан хотя бы один факт. */
export function topicStatus(index, cards) {
  const out = new Map();
  for (const [tid, list] of index.byTopic) {
    const done = list.filter((f) => cards[f.id]).length;
    out.set(tid, { total: list.length, done, open: done > 0 });
  }
  return out;
}

export function searchFacts(facts, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return facts;
  const words = q.split(/\s+/);
  return facts.filter((f) => {
    const hay = `${f.fact} ${f.question} ${f.topic} ${f.course} ${f.source}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// ---------- Промпт для Claude ----------

export const CLAUDE_HINT = 'Промпт скопирован — если поле пустое, вставь его. Для голоса нажми кнопку голосового режима в чате';

export function buildClaudePrompt(fact, topicFacts, mode, maxLen = PROMPT_LIMIT) {
  const head = [
    mode === 'voice'
      ? 'Мы общаемся голосом. Помоги мне разобрать факт из моего учебного курса.'
      : 'Помоги мне разобрать факт из моего учебного курса.',
    `Курс: ${fact.course}`,
    `Тема: ${fact.topic}`,
    `Факт: ${fact.fact}`,
    `Источник: ${fact.source}`,
  ].join('\n');
  const task = mode === 'voice'
    ? 'Что сделать: объясни этот факт примерно за одну минуту речи, простыми словами и без формул (если без формулы не обойтись, проговори её словами). Затем задавай мне вопросы на понимание по одному: задай вопрос, дождись моего ответа, коротко оцени его и только потом задавай следующий. Опирайся на факты выше; если добавляешь что-то сверх них, прямо скажи об этом.'
    : 'Что сделать: объясни этот факт подробно и по шагам, с конкретным примером. Покажи, как он связан с другими фактами темы. В конце задай мне 3 вопроса на понимание и дождись моих ответов. Опирайся на факты выше; если добавляешь что-то сверх них, прямо скажи об этом.';
  const others = topicFacts.filter((f) => f.id !== fact.id);
  const ctxTitle = 'Остальные факты этой темы (контекст):';
  let prompt = `${head}\n\n${task}`;
  if (prompt.length > maxLen) return prompt.slice(0, maxLen);
  if (others.length) {
    const lines = [];
    let budget = maxLen - prompt.length - ctxTitle.length - 4;
    for (let i = 0; i < others.length; i++) {
      const line = `${i + 1}. ${others[i].fact} (${others[i].source})`;
      if (line.length + 1 > budget) break;
      lines.push(line);
      budget -= line.length + 1;
    }
    if (lines.length) prompt = `${head}\n\n${ctxTitle}\n${lines.join('\n')}\n\n${task}`;
  }
  return prompt;
}

export function claudeUrl(prompt) {
  return `https://claude.ai/new?q=${encodeURIComponent(prompt)}`;
}

// ---------- Формулы: Unicode-запись → HTML с индексами ----------

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Рендер формул без внешних библиотек: x_{t−1} → x<sub>t−1</sub>, e^{−λ} → e<sup>−λ</sup>,
 * C_n^k → C<sub>n</sub><sup>k</sup>. Если разметки нет — текст остаётся как есть (Unicode-фолбэк).
 */
export function renderMath(text) {
  let s = escapeHtml(text);
  const brace = /([_^])\{([^{}]{1,60})\}/g;
  for (let i = 0; i < 3 && brace.test(s); i++) {
    brace.lastIndex = 0;
    s = s.replace(brace, (_, op, body) => (op === '_' ? `<sub>${body}</sub>` : `<sup>${body}</sup>`));
  }
  // одиночный индекс/степень: буква/цифра/греческая/штрих/знак после основания
  s = s.replace(/(?<=[\p{L}\p{N})\]̂̄̃'])([_^])([\p{L}\p{N}*′+−-]{1})(?![\p{L}\p{N}]{2,})/gu,
    (_, op, body) => (op === '_' ? `<sub>${body}</sub>` : `<sup>${body}</sup>`));
  return s;
}

// ---------- Импорт / экспорт ----------

export function exportState(state, now = new Date()) {
  return JSON.stringify({ app: 'morning-facts', exportedAt: now.toISOString(), ...state }, null, 2);
}

/** Проверка импортируемого JSON. Возвращает {ok, state} или {ok:false, error}. */
export function parseImportedState(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return { ok: false, error: 'Файл не является JSON' }; }
  if (!obj || typeof obj !== 'object') return { ok: false, error: 'Пустой файл' };
  if (obj.app !== undefined && obj.app !== 'morning-facts') return { ok: false, error: 'Это не файл прогресса «Утренних фактов»' };
  if (typeof obj.cards !== 'object' || obj.cards === null || Array.isArray(obj.cards)) return { ok: false, error: 'Нет раздела cards' };
  const cards = {};
  for (const [id, c] of Object.entries(obj.cards)) {
    if (!c || !isDateKey(c.due) || !Number.isInteger(c.step) || c.step < 0 || c.step >= INTERVALS.length) {
      return { ok: false, error: `Повреждена карточка ${id}` };
    }
    cards[id] = {
      step: c.step, due: c.due, intro: isDateKey(c.intro) ? c.intro : c.due, last: isDateKey(c.last) ? c.last : c.due,
      reps: Number.isInteger(c.reps) ? c.reps : 0, lapses: Number.isInteger(c.lapses) ? c.lapses : 0,
    };
  }
  const settings = { ...defaultState().settings, ...(obj.settings || {}) };
  if (!SPLITS[settings.split]) settings.split = DEFAULT_SPLIT;
  if (!['auto', 'light', 'dark'].includes(settings.theme)) settings.theme = 'auto';
  const activeDates = Array.isArray(obj.activeDates) ? obj.activeDates.filter(isDateKey).sort() : [];
  let day = null;
  if (obj.day && isDateKey(obj.day.date) && Array.isArray(obj.day.newIds) && Array.isArray(obj.day.reviewIds)) {
    day = { date: obj.day.date, newIds: obj.day.newIds.map(String), reviewIds: obj.day.reviewIds.map(String), reviewed: { ...(obj.day.reviewed || {}) } };
  }
  return { ok: true, state: { version: STATE_VERSION, settings, cards, activeDates, day } };
}
