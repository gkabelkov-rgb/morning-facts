// Тесты чистых функций: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TRACKS, INTERVALS, dateKey, isDateKey, addDays, diffDays, indexFacts, quotasFor, pickNew, introduceCard,
  reviewCard, dueReviews, defaultState, ensureDay, rebuildPortion, markRead, answerReview, streak,
  progressStats, currentTopic, daysToFinish, remainingByTrack, topicStatus, searchFacts, buildClaudePrompt,
  claudeUrl, renderMath, exportState, parseImportedState, PROMPT_LIMIT,
  normalizeConfig, buildProgram, setFeedback, markFeedbackSent, clearSentFeedback, feedbackReport, feedbackIssueUrl,
} from '../logic.js';

// Синтетическая база: 30 фактов в courses (3 темы), 12 в econ-finance (2 темы)
function makeFacts(nc = 30, ne = 12) {
  const facts = [];
  for (let i = 1; i <= nc; i++) {
    const topic = i <= 10 ? 'c-a' : i <= 20 ? 'c-b' : 'c-c';
    facts.push({ id: `c${i}`, track: 'courses', course: i <= 20 ? 'ТВ' : 'МС', topic: `Тема ${topic}`, topicId: topic, order: i, fact: `Факт курсов ${i}`, question: `Вопрос ${i}?`, source: `tv.pdf, p.${i}` });
  }
  for (let i = 1; i <= ne; i++) {
    const topic = i <= 6 ? 'e-a' : 'e-b';
    facts.push({ id: `e${i}`, track: 'econ-finance', course: 'Финрынки', topic: `Тема ${topic}`, topicId: topic, order: i, fact: `Факт финансов ${i}`, question: `Вопрос ф${i}?`, source: `Л1, s.${i}` });
  }
  return facts;
}
const idx = indexFacts(makeFacts());
const D0 = '2026-12-14';
const readAll = (s, day) => s.day.newIds.reduce((acc, id) => markRead(acc, id, day), s);
const trackOf = (id) => idx.byId.get(id).track;

test('даты: ключ дня, сдвиг, разница, переход месяцев и года', () => {
  assert.equal(dateKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(dateKey(new Date(2026, 0, 6, 0, 1)), '2026-01-06');
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-29', 1), '2026-03-30'); // смена времени в Европе — без сдвига дня
  assert.equal(diffDays('2026-12-14', '2027-01-18'), 35);
  assert.ok(isDateKey('2026-02-28'));
  assert.ok(!isDateKey('2026-02-30'));
  assert.ok(!isDateKey('14.12.2026'));
});

test('квоты: 5/5, 10/0, 0/10 и перелив, когда трек кончился', () => {
  assert.deepEqual(quotasFor('5/5', { courses: 100, 'econ-finance': 100 }), { courses: 5, 'econ-finance': 5 });
  assert.deepEqual(quotasFor('10/0', { courses: 100, 'econ-finance': 100 }), { courses: 10, 'econ-finance': 0 });
  assert.deepEqual(quotasFor('0/10', { courses: 100, 'econ-finance': 100 }), { courses: 0, 'econ-finance': 10 });
  assert.deepEqual(quotasFor('5/5', { courses: 0, 'econ-finance': 100 }), { courses: 0, 'econ-finance': 10 });
  assert.deepEqual(quotasFor('5/5', { courses: 3, 'econ-finance': 100 }), { courses: 3, 'econ-finance': 7 });
  assert.deepEqual(quotasFor('10/0', { courses: 4, 'econ-finance': 100 }), { courses: 4, 'econ-finance': 6 });
  assert.deepEqual(quotasFor('0/10', { courses: 100, 'econ-finance': 0 }), { courses: 10, 'econ-finance': 0 });
  assert.deepEqual(quotasFor('5/5', { courses: 2, 'econ-finance': 1 }), { courses: 2, 'econ-finance': 1 });
});

test('первый день: 5 + 5 фактов строго по порядку', () => {
  const s = ensureDay(defaultState(), idx, D0);
  assert.deepEqual(s.day.newIds, ['c1', 'c2', 'c3', 'c4', 'c5', 'e1', 'e2', 'e3', 'e4', 'e5']);
  assert.deepEqual(s.day.reviewIds, []);
  assert.equal(s.day.date, D0);
  // повторный вызов в тот же день ничего не меняет
  assert.equal(ensureDay(s, idx, D0), s);
});

test('смена даты: новая порция продолжает с места, прочитанное уходит в повторение через 1 день', () => {
  let s = readAll(ensureDay(defaultState(), idx, D0), D0);
  assert.equal(s.cards.c1.due, addDays(D0, 1));
  const d1 = addDays(D0, 1);
  s = ensureDay(s, idx, d1);
  assert.deepEqual(s.day.newIds, ['c6', 'c7', 'c8', 'c9', 'c10', 'e6', 'e7', 'e8', 'e9', 'e10']);
  assert.equal(s.day.reviewIds.length, 10);
  assert.deepEqual(new Set(s.day.reviewIds), new Set(['c1', 'c2', 'c3', 'c4', 'c5', 'e1', 'e2', 'e3', 'e4', 'e5']));
});

test('непрочитанные факты не теряются: завтра они снова в порции', () => {
  let s = ensureDay(defaultState(), idx, D0);
  s = markRead(s, 'c1', D0);
  s = markRead(s, 'e1', D0);
  s = ensureDay(s, idx, addDays(D0, 1));
  assert.deepEqual(s.day.newIds, ['c2', 'c3', 'c4', 'c5', 'c6', 'e2', 'e3', 'e4', 'e5', 'e6']);
});

test('интервалы 1 → 3 → 7 → 16 → 35, «Не помню» возвращает на 1', () => {
  assert.deepEqual(INTERVALS, [1, 3, 7, 16, 35]);
  let c = introduceCard(D0);
  assert.equal(c.due, addDays(D0, 1));
  let day = c.due;
  const gaps = [];
  for (let i = 0; i < 5; i++) {
    const next = reviewCard(c, true, day);
    gaps.push(diffDays(day, next.due));
    c = next;
    day = c.due;
  }
  assert.deepEqual(gaps, [3, 7, 16, 35, 35]); // после 35 интервал остаётся 35
  const lapse = reviewCard(c, false, day);
  assert.equal(lapse.step, 0);
  assert.equal(lapse.due, addDays(day, 1));
  assert.equal(lapse.lapses, 1);
  const again = reviewCard(lapse, true, lapse.due);
  assert.equal(diffDays(lapse.due, again.due), 3);
});

test('«Не помню» в приложении: карточка завтра снова в повторении', () => {
  let s = readAll(ensureDay(defaultState(), idx, D0), D0);
  const d1 = addDays(D0, 1);
  s = ensureDay(s, idx, d1);
  s = answerReview(s, 'c1', false, d1);
  s = answerReview(s, 'c2', true, d1);
  assert.equal(s.day.reviewed.c1, 'forget');
  assert.equal(s.cards.c1.due, addDays(d1, 1));
  assert.equal(s.cards.c2.due, addDays(d1, 3));
  // повторный ответ в тот же день игнорируется
  assert.equal(answerReview(s, 'c1', true, d1), s);
  const d2 = addDays(d1, 1);
  s = ensureDay(s, idx, d2);
  assert.ok(s.day.reviewIds.includes('c1'));
  assert.ok(!s.day.reviewIds.includes('c2'));
});

test('пропуск трёх дней: темы не пропускаются, повторение — самые просроченные первыми, не больше 20', () => {
  const big = indexFacts(makeFacts(60, 60));
  let s = defaultState();
  let day = D0;
  for (let i = 0; i < 3; i++) { // три дня занятий: 30 карточек
    s = readAll(ensureDay(s, big, day), day);
    day = addDays(day, 1);
  }
  const lastActive = addDays(day, -1);
  const back = addDays(lastActive, 4); // пропущены 3 дня
  s = ensureDay(s, big, back);
  assert.deepEqual(s.day.newIds, ['c16', 'c17', 'c18', 'c19', 'c20', 'e16', 'e17', 'e18', 'e19', 'e20']);
  assert.equal(s.day.reviewIds.length, 20);
  const dues = s.day.reviewIds.map((id) => s.cards[id].due);
  assert.deepEqual(dues, [...dues].sort());
  // самые просроченные — введённые в первый день (due D0+1)
  assert.equal(s.cards[s.day.reviewIds[0]].due, addDays(D0, 1));
  assert.ok(s.day.reviewIds.slice(0, 10).every((id) => s.cards[id].intro === D0));
});

test('dueReviews: лимит 20 и порядок по просрочке, затем по порядку программы', () => {
  const cards = {};
  for (let i = 1; i <= 25; i++) cards[`c${i}`] = { ...introduceCard(D0), due: addDays(D0, i % 5) };
  const order = (id) => Number(id.slice(1));
  const ids = dueReviews(cards, addDays(D0, 10), order);
  assert.equal(ids.length, 20);
  assert.deepEqual(ids.slice(0, 5), ['c5', 'c10', 'c15', 'c20', 'c25']); // due = D0
  assert.deepEqual(dueReviews(cards, addDays(D0, -1), order), []);
});

test('10/0 и 0/10', () => {
  let s = defaultState();
  s.settings.split = '10/0';
  s = ensureDay(s, idx, D0);
  assert.deepEqual(s.day.newIds, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10']);
  let s2 = defaultState();
  s2.settings.split = '0/10';
  s2 = ensureDay(s2, idx, D0);
  assert.deepEqual(s2.day.newIds, ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e10']);
});

test('конец трека: все 10 идут из второго, в конце программы порция пуста', () => {
  let s = defaultState();
  s.settings.split = '0/10';
  let day = D0;
  s = readAll(ensureDay(s, idx, day), day);
  day = addDays(day, 1);
  s = ensureDay(s, idx, day); // в econ осталось 2 факта
  assert.deepEqual(s.day.newIds, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'e11', 'e12']);
  s = readAll(s, day);
  day = addDays(day, 1);
  s = ensureDay(s, idx, day);
  assert.equal(s.day.newIds.length, 10);
  assert.ok(s.day.newIds.every((id) => trackOf(id) === 'courses'));
  for (let i = 0; i < 5; i++) { s = readAll(s, day); day = addDays(day, 1); s = ensureDay(s, idx, day); }
  assert.deepEqual(s.day.newIds, []);
  assert.deepEqual(remainingByTrack(idx, s.cards), { courses: 0, 'econ-finance': 0 });
});

test('смена пропорции посреди дня сохраняет прочитанное и пересобирает остальное', () => {
  let s = ensureDay(defaultState(), idx, D0);
  s = markRead(s, 'c1', D0);
  s = markRead(s, 'c2', D0);
  s = rebuildPortion({ ...s, settings: { ...s.settings, split: '10/0' } }, idx);
  assert.deepEqual(s.day.newIds, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10']);
  s = rebuildPortion({ ...s, settings: { ...s.settings, split: '0/10' } }, idx);
  assert.deepEqual(s.day.newIds, ['c1', 'c2', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8']);
});

test('pickNew учитывает прочитанное сегодня', () => {
  const ids = pickNew(idx, { c1: introduceCard(D0) }, '5/5', { courses: 1 });
  assert.equal(ids.length, 9);
  assert.deepEqual(ids.filter((id) => trackOf(id) === 'courses'), ['c2', 'c3', 'c4', 'c5']);
});

test('серия дней', () => {
  assert.equal(streak([], D0), 0);
  assert.equal(streak([D0], D0), 1);
  assert.equal(streak([addDays(D0, -2), addDays(D0, -1), D0], D0), 3);
  assert.equal(streak([addDays(D0, -2), addDays(D0, -1)], D0), 2); // сегодня ещё не занимался — серия жива
  assert.equal(streak([addDays(D0, -3), addDays(D0, -2)], D0), 0);
  const s = markRead(ensureDay(defaultState(), idx, D0), 'c1', D0);
  assert.deepEqual(s.activeDates, [D0]);
});

test('прогресс, текущая тема, статус тем, оценка дней до конца', () => {
  let s = readAll(ensureDay(defaultState(), idx, D0), D0);
  const st = progressStats(idx, s.cards);
  assert.deepEqual(st.tracks.courses, { total: 30, done: 5 });
  assert.deepEqual(st.tracks['econ-finance'], { total: 12, done: 5 });
  assert.deepEqual(st.courses.map((c) => [c.course, c.done, c.total]), [['ТВ', 5, 20], ['МС', 0, 10], ['Финрынки', 5, 12]]);
  assert.equal(currentTopic(idx, s.cards, 'courses').id, 'c-a');
  assert.equal(currentTopic(idx, s.cards, 'econ-finance').id, 'e-a');
  const ts = topicStatus(idx, s.cards);
  assert.deepEqual(ts.get('c-a'), { total: 10, done: 5, open: true });
  assert.equal(ts.get('c-b').open, false);
  // 25 + 7 осталось при 5/5: день1 5+5, день2 5+2→ c добирает до 8 … считаем симуляцией
  assert.equal(daysToFinish({ courses: 25, 'econ-finance': 7 }, '5/5'), 4);
  assert.equal(daysToFinish({ courses: 0, 'econ-finance': 0 }, '5/5'), 0);
  assert.equal(daysToFinish({ courses: 1223, 'econ-finance': 0 }, '0/10'), 123);
  assert.equal(currentTopic(idx, Object.fromEntries(idx.facts.map((f) => [f.id, introduceCard(D0)])), 'courses'), null);
});

test('поиск по фактам', () => {
  const r = searchFacts(idx.facts, 'финансов 1');
  assert.ok(r.length >= 1 && r.every((f) => f.track === 'econ-finance'));
  assert.equal(searchFacts(idx.facts, '').length, idx.facts.length);
  assert.equal(searchFacts(idx.facts, 'нет такого слова').length, 0);
});

test('промпт для Claude: поля, режимы, лимит 12 000, кодирование URL', () => {
  const f = idx.byId.get('c3');
  const text = buildClaudePrompt(f, idx.byTopic.get('c-a'), 'text');
  for (const part of ['Курс: ТВ', 'Тема: Тема c-a', 'Факт: Факт курсов 3', 'Источник: tv.pdf, p.3', 'Факт курсов 1', '3 вопроса']) {
    assert.ok(text.includes(part), part);
  }
  assert.ok(!text.includes('1. Факт курсов 3 ('), 'сам факт не дублируется в контексте');
  const voice = buildClaudePrompt(f, idx.byTopic.get('c-a'), 'voice');
  assert.ok(voice.includes('за одну минуту') && voice.includes('без формул') && voice.includes('по одному'));
  // большой контекст обрезается до лимита, факт и задание сохраняются
  const big = Array.from({ length: 400 }, (_, i) => ({ ...f, id: `x${i}`, fact: 'Длинный факт '.repeat(10) + i }));
  const p = buildClaudePrompt(f, big, 'text');
  assert.ok(p.length <= PROMPT_LIMIT, `длина ${p.length}`);
  assert.ok(p.includes('Факт: Факт курсов 3') && p.includes('3 вопроса'));
  const url = claudeUrl('Привет «мир» & a+b=c #1\nновая строка');
  assert.ok(url.startsWith('https://claude.ai/new?q='));
  assert.ok(!/[\s«»&#+]/.test(url.slice('https://claude.ai/new?q='.length)));
  assert.equal(decodeURIComponent(new URL(url).searchParams.get('q')), 'Привет «мир» & a+b=c #1\nновая строка');
});

test('рендер формул: индексы, степени, экранирование', () => {
  assert.equal(renderMath('A_n^k = n!/(n−k)!'), 'A<sub>n</sub><sup>k</sup> = n!/(n−k)!');
  assert.equal(renderMath('x_{t−1} и e^{−λ}'), 'x<sub>t−1</sub> и e<sup>−λ</sup>');
  assert.equal(renderMath('σ^2'), 'σ<sup>2</sup>');
  assert.equal(renderMath('<b>«a»</b>'), '&lt;b&gt;«a»&lt;/b&gt;');
  assert.equal(renderMath('Без формул.'), 'Без формул.');
});

test('экспорт и импорт: туда и обратно, отказ на битых данных', () => {
  let s = readAll(ensureDay(defaultState(), idx, D0), D0);
  s.settings.split = '10/0';
  const json = exportState(s);
  const back = parseImportedState(json);
  assert.ok(back.ok);
  assert.deepEqual(back.state.cards, s.cards);
  assert.deepEqual(back.state.settings, s.settings);
  assert.deepEqual(back.state.activeDates, s.activeDates);
  assert.deepEqual(back.state.day, s.day);
  assert.equal(parseImportedState('не json').ok, false);
  assert.equal(parseImportedState('{"app":"other","cards":{}}').ok, false);
  assert.equal(parseImportedState('{"cards":{"c1":{"step":9,"due":"2026-01-01"}}}').ok, false);
  assert.equal(parseImportedState('{"cards":{"c1":{"step":1,"due":"вчера"}}}').ok, false);
  // неизвестную пропорцию приложение заменяет на пропорцию по умолчанию из конфига; здесь — только тип
  const fixed = parseImportedState('{"cards":{},"settings":{"split":7,"theme":"neon"}}');
  assert.equal(fixed.state.settings.split, '5/5');
  assert.equal(fixed.state.settings.theme, 'auto');
  // замечания и скрытые факты переживают экспорт
  const withFb = setFeedback(s, 'c3', { reasons: ['wrong'], comment: 'ошибка', hide: true }, D0);
  const back2 = parseImportedState(exportState(withFb));
  assert.deepEqual(back2.state.feedback, withFb.feedback);
  assert.equal(back2.state.cards.c3.hidden, true);
});

// ---------- Конфиг: треки, курсы и пропорции из data/config.json ----------

function makeProgram() {
  const course = (prefix, nTopics, perTopic) => ({
    topics: Array.from({ length: nTopics }, (_, t) => ({
      id: `${prefix}-t${t + 1}`, title: `${prefix} тема ${t + 1}`,
      facts: Array.from({ length: perTopic }, (_, k) => ({ id: `${prefix}-t${t + 1}-${k + 1}`, fact: `Факт ${prefix} ${t + 1}.${k + 1}`, question: `Вопрос ${k + 1}?`, source: `${prefix}.pdf, p.${k + 1}` })),
    })),
  });
  const cfg = {
    dailyNew: 6,
    defaultSplit: 'all',
    tracks: [
      { id: 'a', name: 'Трек А', courses: [{ id: 'a1', title: 'Курс А1', file: 'a1.json' }, { id: 'a2', title: 'Курс А2', file: 'a2.json' }] },
      { id: 'b', name: 'Трек Б', courses: [{ id: 'b1', title: 'Курс Б1', file: 'b1.json' }] },
      { id: 'c', name: 'Трек В', courses: [{ id: 'c1', title: 'Курс В1', file: 'c1.json' }] },
    ],
    splits: [{ id: 'all', label: '2/2/2', weights: { a: 1, b: 1, c: 1 } }, { id: 'only-a', label: 'А', weights: { a: 1 } }],
    feedbackReasons: [{ id: 'x', label: 'Причина X' }],
    feedbackRepo: 'owner/repo',
  };
  const data = { 'a1.json': course('a1', 2, 3), 'a2.json': course('a2', 1, 2), 'b1.json': course('b1', 1, 4), 'c1.json': course('c1', 1, 1) };
  return { cfg, data };
}

test('конфиг: три трека, порядок курсов из конфига, своя дневная норма и пропорции', () => {
  const { cfg, data } = makeProgram();
  const p = buildProgram(cfg, data);
  assert.deepEqual(p.errors, []);
  assert.equal(p.facts.length, 6 + 2 + 4 + 1);
  const ix = indexFacts(p.facts, p.topics, p.config);
  assert.deepEqual(ix.tracks, ['a', 'b', 'c']);
  assert.equal(ix.trackNames.b, 'Трек Б');
  assert.deepEqual(ix.byTrack.a.map((f) => f.order), [1, 2, 3, 4, 5, 6, 7, 8]); // курсы А1, затем А2
  assert.equal(ix.byTrack.a[6].course, 'Курс А2');
  const s = ensureDay(defaultState(ix.defaultSplit), ix, D0);
  // 6 в день, поровну: по 2, но в треке В всего 1 факт — недостающий добирается из других
  const per = (ids) => ids.reduce((o, id) => ({ ...o, [ix.byId.get(id).track]: (o[ix.byId.get(id).track] || 0) + 1 }), {});
  assert.equal(s.day.newIds.length, 6);
  assert.equal(per(s.day.newIds).c, 1);
  assert.equal(per(s.day.newIds).a + per(s.day.newIds).b, 5);
  const onlyA = ensureDay({ ...defaultState('only-a') }, ix, D0);
  assert.deepEqual(per(onlyA.day.newIds), { a: 6 });
  assert.equal(daysToFinish(remainingByTrack(ix, {}), 'only-a', ix.splits, ix.dailyNew), 3); // 13 фактов по 6
});

test('конфиг: ошибки в файлах не роняют программу, значения по умолчанию', () => {
  const { cfg, data } = makeProgram();
  const broken = { ...data, 'b1.json': undefined };
  broken['a2.json'] = { topics: [{ id: 'a2-t1', title: 'x', facts: [{ id: 'a1-t1-1', fact: 'дубль', question: 'в?', source: 's' }, { id: 'n1', fact: '', question: 'в', source: 's' }] }] };
  const p = buildProgram(cfg, broken);
  assert.equal(p.errors.length, 3); // нет файла, повтор id, пустой fact
  assert.equal(p.facts.length, 6 + 1);
  const d = normalizeConfig({});
  assert.deepEqual(d.tracks.map((t) => t.id), TRACKS);
  assert.equal(d.dailyNew, 10);
  assert.ok(d.feedbackReasons.length >= 5);
  assert.equal(normalizeConfig({ feedbackRepo: 'javascript:alert(1)' }).feedbackRepo, '');
  // пропорция с весами только у неизвестных треков отбрасывается
  assert.deepEqual(normalizeConfig({ tracks: [{ id: 'a', name: 'А' }], splits: [{ id: 'z', weights: { q: 1 } }] }).splits.map((x) => x.id), ['equal']);
});

test('замечания: причины, комментарий, скрытие и возврат факта', () => {
  let s = ensureDay(defaultState(), idx, D0);
  const id = s.day.newIds[0];
  s = setFeedback(s, id, { reasons: ['wrong', 'typo', 'wrong'], comment: '  индексы перепутаны ', hide: false }, D0);
  assert.deepEqual(s.feedback[id], { reasons: ['wrong', 'typo'], comment: 'индексы перепутаны', date: D0, sent: false });
  assert.equal(s.cards[id], undefined);
  // скрыть непрочитанный факт: он больше не приходит новым и не повторяется
  s = setFeedback(s, id, { reasons: ['wrong'], hide: true }, D0);
  assert.equal(s.cards[id].hidden, true);
  const next = ensureDay(s, idx, addDays(D0, 1));
  assert.ok(!next.day.newIds.includes(id));
  assert.ok(!next.day.reviewIds.includes(id));
  assert.equal(progressStats(idx, s.cards).tracks.courses.done, 1); // скрытый считается пройденным
  // вернуть: карточка, созданная только скрытием, удаляется — факт снова придёт новым
  s = setFeedback(s, id, { reasons: [], comment: '', hide: false }, D0);
  assert.equal(s.cards[id], undefined);
  assert.equal(s.feedback[id], undefined);
  // скрыть прочитанный факт и вернуть: прогресс повторения сохраняется
  s = markRead(s, 'c2', D0);
  s = setFeedback(s, 'c2', { reasons: ['useless'], hide: true }, D0);
  s = setFeedback(s, 'c2', { reasons: ['useless'], hide: false }, D0);
  assert.equal(s.cards.c2.hidden, undefined);
  assert.equal(s.cards.c2.due, addDays(D0, 1));
});

test('замечания: отчёт, ссылка на issue, отметка отправленных', () => {
  let s = defaultState();
  s = setFeedback(s, 'c5', { reasons: ['wrong'], comment: 'не так' }, D0);
  s = setFeedback(s, 'e1', { reasons: ['typo'] }, D0);
  const ix = { ...idx, config: { feedbackReasons: [{ id: 'wrong', label: 'Факт неверный' }, { id: 'typo', label: 'Опечатка' }] } };
  const r = feedbackReport(ix, s.feedback);
  assert.deepEqual(r.ids, ['c5', 'e1'].sort((a, b) => idx.byId.get(a).order - idx.byId.get(b).order));
  assert.ok(r.text.includes('`c5`') && r.text.includes('Факт неверный') && r.text.includes('не так') && r.text.includes('Факт курсов 5'));
  const url = feedbackIssueUrl('owner/repo', 'Замечания', r.text);
  assert.ok(url.startsWith('https://github.com/owner/repo/issues/new?'));
  assert.equal(new URL(url).searchParams.get('body'), r.text);
  assert.ok(feedbackIssueUrl('o/r', 't', 'я'.repeat(20000)).length < 120000);
  s = markFeedbackSent(s, ['c5']);
  assert.deepEqual(feedbackReport(ix, s.feedback).ids, ['e1']);
  s = clearSentFeedback(s);
  assert.deepEqual(Object.keys(s.feedback), ['e1']);
});

test('реальная программа: data/config.json и файлы курсов', () => {
  const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
  const cfg = read('data/config.json');
  const files = cfg.tracks.flatMap((t) => t.courses.map((c) => c.file));
  const p = buildProgram(cfg, Object.fromEntries(files.map((f) => [f, read(f)])));
  assert.deepEqual(p.errors, []);
  const real = indexFacts(p.facts, p.topics, p.config);
  const facts = p.facts;
  for (const t of TRACKS) assert.ok(real.byTrack[t].length > 0);
  const s = ensureDay(defaultState(real.defaultSplit), real, D0);
  assert.equal(s.day.newIds.length, 10);
  assert.deepEqual(s.day.newIds.map((id) => real.byId.get(id).track), [...Array(5).fill('courses'), ...Array(5).fill('econ-finance')]);
  assert.equal(real.byId.get(s.day.newIds[0]).course, 'ТВ');
  for (const f of facts) {
    const p = buildClaudePrompt(f, real.byTopic.get(f.topicId), 'text');
    assert.ok(p.length <= PROMPT_LIMIT);
  }
});
