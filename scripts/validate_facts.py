#!/usr/bin/env python3
"""Валидатор data/facts.json и data/topics.json.

Проверяет: обязательные поля, уникальные id, непрерывный order (1..N в каждом треке), непустой source,
допустимые track, порядок курсов в треке courses, непрерывность тем, согласованность с topics.json,
кавычки «ёлочкой» (нет прямых "), отсутствие LaTeX. Предупреждения: длина и число предложений.

Использование: python3 -I scripts/validate_facts.py [--strict]
Код выхода 1 при ошибках (с --strict — и при предупреждениях).
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REQUIRED = ["id", "track", "course", "topic", "order", "fact", "question", "source"]
TRACKS = ["courses", "econ-finance"]
COURSE_ORDER = {
    "courses": ["ТВ", "Матстатистика", "Эконометрика-1", "Эконометрика-2", "Статьи", "ML", "Experimetrics"],
    "econ-finance": ["Макроэкономика", "Микроэкономика II", "Финансовые рынки", "Инфраструктура финрынка",
                     "Привлечение капитала", "Term sheets", "Венчурные фонды", "LP-отчётность",
                     "Регулирование (SEC)", "Рынок M&A и CVC"],
}


def sentences(text):
    t = re.sub(r"\b(т\. ?[екпд]\.|и т\. ?[дп]\.|т\. ?н\.|см\.|гл\.|разд\.|стр\.|п\.п\.|б\.п\.|руб\.|долл\.|млн|млрд|трлн|др\.|пр\.|ст\.|ч\.|т\.|с\.|p\.|s\.|e\.g\.|i\.e\.|vs\.|etc\.)", "X", text)
    return len(re.findall(r"[.!?…](?:\s+|$)(?=[A-ZА-ЯЁ«(]|$)", t.strip())) or 1


def main():
    strict = "--strict" in sys.argv
    errors, warns = [], []
    with open(os.path.join(ROOT, "data", "facts.json"), encoding="utf-8") as f:
        facts = json.load(f)
    with open(os.path.join(ROOT, "data", "topics.json"), encoding="utf-8") as f:
        topics = json.load(f)
    topic_by_id = {t["id"]: t for t in topics}
    if len(topic_by_id) != len(topics):
        errors.append("topics.json: повторяются id тем")

    ids = set()
    by_track = {t: [] for t in TRACKS}
    for i, fc in enumerate(facts):
        where = f"#{i} {fc.get('id')}"
        for k in REQUIRED:
            v = fc.get(k)
            if v is None or (isinstance(v, str) and not v.strip()):
                errors.append(f"{where}: пустое обязательное поле {k}")
        if fc.get("id") in ids:
            errors.append(f"{where}: id не уникален")
        ids.add(fc.get("id"))
        if fc.get("track") not in TRACKS:
            errors.append(f"{where}: неизвестный track {fc.get('track')!r}")
            continue
        if not isinstance(fc.get("order"), int):
            errors.append(f"{where}: order не целое")
            continue
        by_track[fc["track"]].append(fc)
        for field in ("fact", "question", "source", "topic"):
            val = str(fc.get(field, ""))
            if '"' in val:
                errors.append(f"{where}: прямые кавычки в {field}")
            if "$" in val or "\\frac" in val:
                errors.append(f"{where}: LaTeX в {field}")
        if not re.search(r"(p\.|s\.|§|стр|раздел|№|ст\.|разд|гл\.|сноска|Glossary|«|\d)", fc.get("source", "")):
            warns.append(f"{where}: source без страницы/раздела: {fc.get('source')!r}")
        if len(fc.get("fact", "")) > 520:
            warns.append(f"{where}: факт длиннее 520 знаков")
        if sentences(fc.get("fact", "")) > 3:
            warns.append(f"{where}: больше 3 предложений?")
        tid = fc.get("topicId")
        if tid not in topic_by_id:
            errors.append(f"{where}: topicId {tid!r} нет в topics.json")
        elif topic_by_id[tid]["title"] != fc["topic"] or topic_by_id[tid]["course"] != fc["course"]:
            errors.append(f"{where}: topic/course не совпадают с topics.json")

    for track, lst in by_track.items():
        orders = sorted(x["order"] for x in lst)
        if orders != list(range(1, len(lst) + 1)):
            errors.append(f"{track}: order не непрерывный 1..{len(lst)}")
        lst.sort(key=lambda x: x["order"])
        # курсы в нужном порядке
        seq = []
        for x in lst:
            if not seq or seq[-1] != x["course"]:
                seq.append(x["course"])
        if len(seq) != len(set(seq)):
            errors.append(f"{track}: курс встречается несколькими кусками: {seq}")
        expected = [c for c in COURSE_ORDER[track] if c in seq]
        unknown = [c for c in seq if c not in COURSE_ORDER[track]]
        if unknown:
            errors.append(f"{track}: неизвестные курсы {unknown}")
        elif seq != expected:
            errors.append(f"{track}: порядок курсов {seq}, ожидался {expected}")
        # темы непрерывны
        seen, prev = set(), None
        for x in lst:
            if x["topicId"] != prev:
                if x["topicId"] in seen:
                    errors.append(f"{track}: тема {x['topicId']} разорвана")
                seen.add(x["topicId"])
                prev = x["topicId"]

    used = {fc.get("topicId") for fc in facts}
    for t in topics:
        if t["id"] not in used:
            errors.append(f"тема {t['id']} без фактов")

    n = {t: len(v) for t, v in by_track.items()}
    print(f"фактов: {len(facts)} (courses {n['courses']}, econ-finance {n['econ-finance']}), тем: {len(topics)}")
    print(f"ошибок: {len(errors)}, предупреждений: {len(warns)}")
    for e in errors[:100]:
        print("ERROR", e)
    for w in warns[:100]:
        print("warn ", w)
    sys.exit(1 if errors or (strict and warns) else 0)


if __name__ == "__main__":
    main()
