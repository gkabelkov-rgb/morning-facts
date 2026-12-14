#!/usr/bin/env python3
"""Проверка фрагмента фактов data/fragments/<GROUP>.json перед сборкой.

Использование: python3 -I scripts/check_fragment.py data/fragments/A1.json [...]
Код выхода 1, если есть ошибки (предупреждения код не меняют).
"""
import json
import re
import sys

KINDS = {"definition", "theorem", "formula", "condition", "mechanics", "pitfall", "rule", "data"}
TRACKS = {"courses", "econ-finance"}
TOPIC_ID = re.compile(r"^[a-z0-9][a-z0-9-]*$")
WATER = ["важно отметить", "следует отметить", "стоит отметить", "необходимо отметить", "следует сказать",
         "как известно", "нужно понимать"]


def sentences(text):
    # грубая оценка числа предложений: точка/!/? + пробел + заглавная буква
    return len(re.findall(r"[.!?…](?:\s+|$)(?=[A-ZА-ЯЁ«(]|$)", text.strip())) or 1


def check(path):
    errors, warns = [], []
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except Exception as e:  # noqa: BLE001
        return [f"не читается JSON: {e}"], []
    for key in ("group", "topics", "facts"):
        if key not in data:
            errors.append(f"нет ключа {key}")
    if errors:
        return errors, warns
    topic_ids = []
    for i, t in enumerate(data["topics"]):
        for k in ("id", "track", "course", "title", "thesis"):
            if not str(t.get(k, "")).strip():
                errors.append(f"тема #{i}: пустое поле {k}")
        if t.get("track") not in TRACKS:
            errors.append(f"тема {t.get('id')}: track={t.get('track')!r}")
        if not TOPIC_ID.match(str(t.get("id", ""))):
            errors.append(f"тема #{i}: id {t.get('id')!r} не латиница-цифры-дефисы")
        topic_ids.append(t.get("id"))
    if len(set(topic_ids)) != len(topic_ids):
        errors.append("повторяются id тем")
    seen_topics = set(topic_ids)
    counts = {tid: 0 for tid in topic_ids}
    last_topic_pos = -1
    seen_facts = set()
    for i, fc in enumerate(data["facts"]):
        where = f"факт #{i} ({fc.get('topic')})"
        for k in ("topic", "kind", "fact", "question", "source"):
            if not str(fc.get(k, "")).strip():
                errors.append(f"{where}: пустое поле {k}")
        if fc.get("topic") not in seen_topics:
            errors.append(f"{where}: тема не объявлена в topics")
            continue
        counts[fc["topic"]] += 1
        pos = topic_ids.index(fc["topic"])
        if pos < last_topic_pos:
            errors.append(f"{where}: факты тем перемешаны (тема встречается после следующей)")
        last_topic_pos = max(last_topic_pos, pos)
        if fc.get("kind") not in KINDS:
            errors.append(f"{where}: kind={fc.get('kind')!r}")
        text = str(fc.get("fact", ""))
        q = str(fc.get("question", ""))
        for field, val in (("fact", text), ("question", q), ("source", str(fc.get("source", "")))):
            if '"' in val or "“" in val and "„" not in val:
                errors.append(f"{where}: прямые/английские кавычки в {field}")
            if "$" in val or "\\frac" in val or "\\sum" in val:
                errors.append(f"{where}: LaTeX в {field}")
        if len(text) > 520:
            warns.append(f"{where}: длинный факт ({len(text)} зн.)")
        if sentences(text) > 3:
            warns.append(f"{where}: похоже, больше 3 предложений")
        if not q.rstrip().endswith("?"):
            warns.append(f"{where}: вопрос не заканчивается «?»")
        low = text.lower()
        for w in WATER:
            if w in low:
                errors.append(f"{where}: «вода»: {w}")
        key = re.sub(r"\W+", "", low)
        if key in seen_facts:
            errors.append(f"{where}: дубль факта")
        seen_facts.add(key)
    for tid, n in counts.items():
        if n == 0:
            errors.append(f"тема {tid}: нет фактов")
    return errors, warns


def main():
    bad = False
    for path in sys.argv[1:]:
        errors, warns = check(path)
        print(f"== {path}: ошибок {len(errors)}, предупреждений {len(warns)}")
        for e in errors:
            print("  ERROR", e)
        for w in warns[:60]:
            print("  warn ", w)
        if len(warns) > 60:
            print(f"  … ещё {len(warns) - 60} предупреждений")
        bad = bad or bool(errors)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
