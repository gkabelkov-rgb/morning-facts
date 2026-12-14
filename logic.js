// Чистые функции расписания, повторений, прогресса и промптов.
// Без DOM и без глобального состояния: импортируются и приложением (app.js), и тестами (node --test).

// Значения по умолчанию. Настоящие треки, курсы, пропорции и причины жалоб приходят из data/config.json
// (см. buildProgram): правка контента не требует правки кода.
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
export const FEEDBACK_REASONS = [
  { id: 'wrong', label: 'Факт неверный или неточный' },
  { id: 'unclear-question', label: 'Вопрос непонятный' },
  { id: 'question-mismatch', label: 'Вопрос не про этот факт' },
  { id: 'too-hard', label: 'Слишком сложно или перегружено' },
  { id: 'useless', label: 'Неинтересно или неважно' },
  { id: 'typo', label: 'Опечатка или формула отображается криво' },
  { id: 'source', label: 'Неверный источник' },
  { id: 'other', label: 'Другое' },
];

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

// ---------- Программа: конфиг и файлы курсов ----------

const isStr = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * Нормализация data/config.json. Всё, чего нет в конфиге, берётся из значений по умолчанию.
 * tracks: [{id, name, color?, colorDark?, courses:[{id, title, file}]}]
 * splits: [{id, label, hint?, weights:{trackId: число}}] — доли треков в дневной порции.
 */
export function normalizeConfig(cfg = {}) {
  const tracks = Array.isArray(cfg.tracks) && cfg.tracks.length
    ? cfg.tracks.filter((t) => t && isStr(t.id)).map((t) => ({
      id: t.id, name: isStr(t.name) ? t.name : t.id, color: t.color || '', colorDark: t.colorDark || t.color || '',
      courses: (Array.isArray(t.courses) ? t.courses : []).filter((c) => c && isStr(c.id) && isStr(c.file))
        .map((c) => ({ id: c.id, title: isStr(c.title) ? c.title : c.id, file: c.file })),
    }))
    : TRACKS.map((id) => ({ id, name: TRACK_NAMES[id], color: '', colorDark: '', courses: [] }));
  const ids = tracks.map((t) => t.id);
  let splits = (Array.isArray(cfg.splits) ? cfg.splits : [])
    .filter((s) => s && isStr(s.id) && s.weights && typeof s.weights === 'object')
    .map((s) => {
      const weights = {};
      for (const t of ids) weights[t] = Math.max(0, Number(s.weights[t]) || 0);
      return { id: s.id, label: isStr(s.label) ? s.label : s.id, hint: s.hint || '', weights };
    })
    .filter((s) => ids.some((t) => s.weights[t] > 0));
  if (!splits.length) {
    // по умолчанию — поровну между всеми треками
    const weights = Object.fromEntries(ids.map((t) => [t, 1]));
    splits = [{ id: 'equal', label: 'Поровну', hint: '', weights }];
  }
  const defaultSplit = splits.some((s) => s.id === cfg.defaultSplit) ? cfg.defaultSplit : splits[0].id;
  const dailyNew = Number.isInteger(cfg.dailyNew) && cfg.dailyNew > 0 && cfg.dailyNew <= 100 ? cfg.dailyNew : DAILY_NEW;
  const reasons = (Array.isArray(cfg.feedbackReasons) ? cfg.feedbackReasons : [])
    .filter((r) => r && isStr(r.id) && isStr(r.label)).map((r) => ({ id: r.id, label: r.label }));
  return {
    title: isStr(cfg.title) ? cfg.title : 'Утренние факты',
    tracks, splits, defaultSplit, dailyNew,
    feedbackReasons: reasons.length ? reasons : FEEDBACK_REASONS,
    feedbackRepo: isStr(cfg.feedbackRepo) && /^[\w.-]+\/[\w.-]+$/.test(cfg.feedbackRepo) ? cfg.feedbackRepo : '',
  };
}

/**
 * Собрать программу из конфига и содержимого файлов курсов (courseData: путь файла → JSON).
 * Порядок фактов задаётся порядком треков, курсов, тем и фактов в файлах.
 * Ошибки (нет файла, нет обязательного поля, повтор id) не роняют приложение: такие факты пропускаются,
 * а описание попадает в errors.
 */
export function buildProgram(cfg, courseData = {}) {
  const config = normalizeConfig(cfg);
  const facts = [];
  const topics = [];
  const errors = [];
  const seenFacts = new Set();
  const seenTopics = new Set();
  for (const tr of config.tracks) {
    let order = 0;
    let tOrder = 0;
    for (const c of tr.courses) {
      const data = courseData[c.file];
      if (!data || !Array.isArray(data.topics)) { errors.push(`курс «${c.title}»: файл ${c.file} не загружен или без topics`); continue; }
      for (const t of data.topics) {
        if (!t || !isStr(t.id) || !isStr(t.title)) { errors.push(`курс «${c.title}»: тема без id или title`); continue; }
        if (seenTopics.has(t.id)) { errors.push(`тема ${t.id} повторяется`); continue; }
        seenTopics.add(t.id);
        topics.push({ id: t.id, track: tr.id, course: c.title, courseId: c.id, title: t.title, order: ++tOrder, thesis: t.thesis || '' });
        for (const f of Array.isArray(t.facts) ? t.facts : []) {
          if (!f || !isStr(f.id) || !isStr(f.fact) || !isStr(f.question) || !isStr(f.source)) {
            errors.push(`тема ${t.id}: факт ${f && f.id ? f.id : '(без id)'} без обязательного поля`);
            continue;
          }
          if (seenFacts.has(f.id)) { errors.push(`факт ${f.id} повторяется`); continue; }
          seenFacts.add(f.id);
          facts.push({
            id: f.id, track: tr.id, course: c.title, courseId: c.id, topic: t.title, topicId: t.id, order: ++order,
            fact: f.fact.trim(), question: f.question.trim(), source: f.source.trim(), kind: f.kind || '',
          });
        }
      }
    }
  }
  return { config, facts, topics, errors };
}

// ---------- Индекс фактов ----------

/** config — результат normalizeConfig (по умолчанию — два трека и пропорции 10/0, 5/5, 0/10). */
export function indexFacts(facts, topics = [], config = null) {
  const cfg = config || normalizeConfig({
    tracks: TRACKS.map((id) => ({ id, name: TRACK_NAMES[id] })),
    splits: Object.entries(SPLITS).map(([id, weights]) => ({ id, label: id.replace('/', ' / '), weights })),
    defaultSplit: DEFAULT_SPLIT,
  });
  const tracks = cfg.tracks.map((t) => t.id);
  for (const f of facts) if (!tracks.includes(f.track)) tracks.push(f.track);
  const byId = new Map();
  const byTrack = {};
  const byTopic = new Map();
  for (const t of tracks) byTrack[t] = [];
  for (const f of facts) {
    byId.set(f.id, f);
    byTrack[f.track].push(f);
    if (!byTopic.has(f.topicId)) byTopic.set(f.topicId, []);
    byTopic.get(f.topicId).push(f);
  }
  for (const t of Object.keys(byTrack)) byTrack[t].sort((a, b) => a.order - b.order);
  for (const list of byTopic.values()) list.sort((a, b) => a.order - b.order);
  const topicList = topics.length
    ? [...topics].sort((a, b) => (a.track === b.track ? a.order - b.order : tracks.indexOf(a.track) - tracks.indexOf(b.track)))
    : deriveTopics(facts);
  const topicById = new Map(topicList.map((t) => [t.id, t]));
  const trackNames = Object.fromEntries(tracks.map((t) => [t, cfg.tracks.find((x) => x.id === t)?.name || t]));
  const splits = Object.fromEntries(cfg.splits.map((s) => [s.id, s.weights]));
  return {
    facts, byId, byTrack, byTopic, topics: topicList, topicById,
    tracks, trackNames, splits, splitList: cfg.splits, defaultSplit: cfg.defaultSplit, dailyNew: cfg.dailyNew, config: cfg,
  };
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
  for (const t of index.tracks || TRACKS) out[t] = (index.byTrack[t] || []).filter((f) => !cards[f.id] && !exclude.has(f.id)).length;
  return out;
}

/**
 * Квоты на день. split — id пропорции (ищется в splits) или сами веса {трек: доля}.
 * total делится пропорционально весам (метод наибольших остатков); если трек кончился
 * (или остаток меньше квоты), недостающее добирается из других треков — сначала с большим весом.
 */
export function quotasFor(split, remaining, total = DAILY_NEW, splits = SPLITS) {
  const weights = split && typeof split === 'object'
    ? split
    : (splits[split] || splits[DEFAULT_SPLIT] || Object.values(splits)[0] || {});
  const tracks = Object.keys(weights);
  for (const t of Object.keys(remaining)) if (!tracks.includes(t)) tracks.push(t);
  const w = (t) => Math.max(0, Number(weights[t]) || 0);
  const wsum = tracks.reduce((s, t) => s + w(t), 0);
  const q = {};
  for (const t of tracks) q[t] = 0;
  if (wsum > 0) {
    let assigned = 0;
    const fr = [];
    for (const t of tracks) {
      const x = (total * w(t)) / wsum;
      q[t] = Math.floor(x);
      assigned += q[t];
      fr.push([x - q[t], t]);
    }
    fr.sort((a, b) => b[0] - a[0] || tracks.indexOf(a[1]) - tracks.indexOf(b[1]));
    for (let i = 0; assigned < total && fr.length; i++) { q[fr[i % fr.length][1]]++; assigned++; }
  }
  const out = {};
  let spare = wsum > 0 ? 0 : total;
  for (const t of tracks) {
    out[t] = Math.min(q[t], Math.max(0, remaining[t] || 0));
    spare += q[t] - out[t];
  }
  const pref = [...tracks].sort((a, b) => w(b) - w(a) || tracks.indexOf(a) - tracks.indexOf(b));
  for (const t of pref) {
    if (spare <= 0) break;
    const add = Math.min(spare, Math.max(0, remaining[t] || 0) - out[t]);
    if (add > 0) { out[t] += add; spare -= add; }
  }
  return out;
}

/**
 * Следующие по порядку непрочитанные факты. readToday — сколько фактов каждого трека уже прочитано
 * сегодня (они входят в дневную норму 10).
 */
export function pickNew(index, cards, split, readToday = {}) {
  const TRACKS = index.tracks;
  const daily = index.dailyNew || DAILY_NEW;
  const already = TRACKS.reduce((s, t) => s + (readToday[t] || 0), 0);
  const total = Math.max(0, daily - already);
  if (total === 0) return [];
  // квоты считаем от полной нормы, затем вычитаем прочитанное сегодня
  const remaining = remainingByTrack(index, cards);
  const full = quotasFor(split, Object.fromEntries(TRACKS.map((t) => [t, remaining[t] + (readToday[t] || 0)])), daily, index.splits);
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

/**
 * Повторения на сегодня: просроченные первыми (раньше due), при равенстве — по порядку программы; не больше limit.
 * Скрытые факты и карточки фактов, которых больше нет в программе (keep → false), не повторяются.
 */
export function dueReviews(cards, today, orderOf = () => 0, limit = REVIEW_LIMIT, keep = () => true) {
  return Object.entries(cards)
    .filter(([id, c]) => c && !c.hidden && c.due <= today && keep(id))
    .sort(([ia, a], [ib, b]) => (a.due < b.due ? -1 : a.due > b.due ? 1 : orderOf(ia) - orderOf(ib)))
    .slice(0, limit)
    .map(([id]) => id);
}

// ---------- Состояние ----------

export function defaultState(split = DEFAULT_SPLIT) {
  return { version: STATE_VERSION, settings: { split, theme: 'auto' }, cards: {}, activeDates: [], day: null, feedback: {} };
}

function orderLookup(index) {
  const tracks = index.tracks || TRACKS;
  return (id) => {
    const f = index.byId.get(id);
    return f ? (tracks.indexOf(f.track) * 1e6 + f.order) : 1e9;
  };
}

/** Прочитанные сегодня факты из дневной порции, по трекам. */
export function readTodayByTrack(state, index) {
  const out = {};
  for (const t of index.tracks || TRACKS) out[t] = 0;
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
  const reviewIds = dueReviews(cards, today, orderLookup(index), REVIEW_LIMIT, (id) => index.byId.has(id));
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

// ---------- Замечания к фактам ----------

/**
 * Записать замечание к факту: причины (id из config.feedbackReasons), комментарий и, по желанию, скрыть факт.
 * Скрытый факт больше не приходит ни новым, ни в повторении и считается пройденным.
 */
export function setFeedback(state, id, { reasons = [], comment = '', hide = false } = {}, today) {
  const clean = [...new Set(reasons.filter(isStr))];
  const text = String(comment || '').trim().slice(0, 2000);
  const feedback = { ...(state.feedback || {}) };
  if (clean.length || text) feedback[id] = { reasons: clean, comment: text, date: today, sent: false };
  else delete feedback[id];
  let cards = state.cards;
  const card = cards[id];
  if (hide && !(card && card.hidden)) {
    cards = { ...cards, [id]: card ? { ...card, hidden: true } : { ...introduceCard(today), hidden: true, hiddenOnly: true } };
  } else if (!hide && card && card.hidden) {
    cards = { ...cards };
    if (card.hiddenOnly) delete cards[id];
    else { const { hidden, ...rest } = card; cards[id] = rest; }
  }
  return { ...state, feedback, cards };
}

export function markFeedbackSent(state, ids) {
  const feedback = { ...(state.feedback || {}) };
  for (const id of ids) if (feedback[id]) feedback[id] = { ...feedback[id], sent: true };
  return { ...state, feedback };
}

export function clearSentFeedback(state) {
  const feedback = Object.fromEntries(Object.entries(state.feedback || {}).filter(([, f]) => !f.sent));
  return { ...state, feedback };
}

/** Отчёт о замечаниях в Markdown — для issue на GitHub или для копирования. */
export function feedbackReport(index, feedback, onlyUnsent = true) {
  const labels = Object.fromEntries((index.config?.feedbackReasons || FEEDBACK_REASONS).map((r) => [r.id, r.label]));
  const items = Object.entries(feedback || {}).filter(([, f]) => !onlyUnsent || !f.sent)
    .sort(([a], [b]) => (index.byId.get(a)?.order ?? 1e9) - (index.byId.get(b)?.order ?? 1e9));
  const lines = items.map(([id, f]) => {
    const fact = index.byId.get(id);
    const where = fact ? `${fact.course} → ${fact.topic}` : 'факт удалён из программы';
    const why = f.reasons.map((r) => labels[r] || r).join('; ') || '—';
    return [
      `### \`${id}\` — ${where}`,
      `**Что не так:** ${why}`,
      f.comment ? `**Комментарий:** ${f.comment}` : '',
      fact ? `> **Факт:** ${fact.fact}\n>\n> **Вопрос:** ${fact.question}\n>\n> **Источник:** ${fact.source}` : '',
    ].filter(Boolean).join('\n\n');
  });
  return { ids: items.map(([id]) => id), text: lines.join('\n\n---\n\n') };
}

/** Ссылка на новое issue с заполненным текстом. Слишком длинный текст обрезается — полный копируется в буфер. */
export function feedbackIssueUrl(repo, title, body, maxLen = 6000) {
  const b = body.length > maxLen ? `${body.slice(0, maxLen)}\n\n…текст не поместился в ссылку — вставь полный из буфера обмена.` : body;
  return `https://github.com/${repo}/issues/new?labels=${encodeURIComponent('замечания')}&title=${encodeURIComponent(title)}&body=${encodeURIComponent(b)}`;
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
  const TRACKS = index.tracks || Object.keys(index.byTrack);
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

/** Сколько дней ещё понадобится при выбранной пропорции (по daily новых фактов в день). */
export function daysToFinish(remaining, split, splits = SPLITS, daily = DAILY_NEW) {
  let r = { ...remaining };
  const TRACKS = Object.keys(r);
  let days = 0;
  while (TRACKS.some((t) => (r[t] || 0) > 0)) {
    const q = quotasFor(split, r, daily, splits);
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
    if (c.hidden === true) cards[id].hidden = true;
    if (c.hiddenOnly === true) cards[id].hiddenOnly = true;
  }
  const feedback = {};
  if (obj.feedback && typeof obj.feedback === 'object' && !Array.isArray(obj.feedback)) {
    for (const [id, f] of Object.entries(obj.feedback)) {
      if (!f || typeof f !== 'object') continue;
      feedback[id] = {
        reasons: Array.isArray(f.reasons) ? f.reasons.filter(isStr) : [],
        comment: typeof f.comment === 'string' ? f.comment.slice(0, 2000) : '',
        date: isDateKey(f.date) ? f.date : '', sent: f.sent === true,
      };
    }
  }
  // Пропорцию проверяет приложение по актуальному конфигу (normalizeSettings)
  const settings = { ...defaultState().settings, ...(obj.settings || {}) };
  if (typeof settings.split !== 'string') settings.split = DEFAULT_SPLIT;
  if (!['auto', 'light', 'dark'].includes(settings.theme)) settings.theme = 'auto';
  const activeDates = Array.isArray(obj.activeDates) ? obj.activeDates.filter(isDateKey).sort() : [];
  let day = null;
  if (obj.day && isDateKey(obj.day.date) && Array.isArray(obj.day.newIds) && Array.isArray(obj.day.reviewIds)) {
    day = { date: obj.day.date, newIds: obj.day.newIds.map(String), reviewIds: obj.day.reviewIds.map(String), reviewed: { ...(obj.day.reviewed || {}) } };
  }
  return { ok: true, state: { version: STATE_VERSION, settings, cards, activeDates, day, feedback } };
}
