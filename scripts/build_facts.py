#!/usr/bin/env python3
"""Конвертация результата извлечения в редактируемый формат контента.

Источник: data/fragments/*.json (результат извлечения фактов из sources/, хранится только локально).
Результат: data/config.json (треки и порядок курсов) и data/courses/<курс>.json (темы и факты курса).

ВНИМАНИЕ: после первой конвертации источник правды — data/config.json и data/courses/*.json,
их правят руками (в том числе на GitHub). Скрипт не перезаписывает существующие файлы без --force.

Использование: python3 -I scripts/build_facts.py [--force]
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRAG = os.path.join(ROOT, "data", "fragments")
GROUPS = [f"A{i}" for i in range(1, 8)] + [f"B{i}" for i in range(1, 18)]

TRACKS = [
    {"id": "courses", "name": "Курсы", "color": "#2f5d9e", "colorDark": "#7fa8e6"},
    {"id": "econ-finance", "name": "Экономика и финансы", "color": "#7a4fa3", "colorDark": "#c49be8"},
]
COURSES = {  # название → id файла, в порядке программы
    "ТВ": "tv", "Матстатистика": "ms", "Эконометрика-1": "econ1", "Эконометрика-2": "econ2", "Статьи": "articles",
    "ML": "ml", "Experimetrics": "experimetrics",
    "Макроэкономика": "macro", "Микроэкономика II": "micro2", "Финансовые рынки": "finmarkets",
    "Инфраструктура финрынка": "infra", "Привлечение капитала": "capital", "Term sheets": "term-sheets",
    "Венчурные фонды": "funds", "LP-отчётность": "lp-reporting", "Регулирование (SEC)": "sec",
    "Рынок M&A и CVC": "ma-cvc",
}
SPLITS = [
    {"id": "10/0", "label": "10 / 0", "hint": "только курсы", "weights": {"courses": 10, "econ-finance": 0}},
    {"id": "5/5", "label": "5 / 5", "hint": "поровну", "weights": {"courses": 5, "econ-finance": 5}},
    {"id": "0/10", "label": "0 / 10", "hint": "только экон. и финансы", "weights": {"courses": 0, "econ-finance": 10}},
]


def place_after(topics):
    movable = [t for t in topics if t.get("after_prefix")]
    rest = [t for t in topics if not t.get("after_prefix")]
    for t in movable:
        p = t["after_prefix"]
        idx = None
        for i, r in enumerate(rest):
            if r["id"] == p or r["id"].startswith(p + "-"):
                idx = i
        j = len(rest) if idx is None else idx + 1
        while j < len(rest) and rest[j].get("after_prefix") == p:
            j += 1
        rest.insert(j, t)
    return rest


def main():
    force = "--force" in sys.argv
    cfg_path = os.path.join(ROOT, "data", "config.json")
    if os.path.exists(cfg_path) and not force:
        sys.exit("data/config.json уже есть — это источник правды. Перезаписать: --force (ручные правки пропадут).")
    topics, facts_by_topic = [], {}
    for g in GROUPS:
        path = os.path.join(FRAG, f"{g}.json")
        if not os.path.exists(path):
            sys.exit(f"нет фрагмента {path}")
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        topics += data["topics"]
        for fc in data["facts"]:
            facts_by_topic.setdefault(fc["topic"], []).append(fc)
    ordered = []
    for tr in TRACKS:
        ordered += place_after([t for t in topics if t["track"] == tr["id"]])

    courses = {}
    for t in ordered:
        cid = COURSES[t["course"]]
        c = courses.setdefault(cid, {"track": t["track"], "title": t["course"], "topics": []})
        facts = []
        for k, fc in enumerate(facts_by_topic.get(t["id"], []), 1):
            facts.append({"id": f"{t['id']}-{k:02d}", "kind": fc.get("kind", ""), "fact": fc["fact"].strip(),
                          "question": fc["question"].strip(), "source": fc["source"].strip()})
        c["topics"].append({"id": t["id"], "title": t["title"], "thesis": t["thesis"], "facts": facts})

    os.makedirs(os.path.join(ROOT, "data", "courses"), exist_ok=True)
    cfg = {"title": "Утренние факты", "dailyNew": 10, "tracks": [], "splits": SPLITS, "defaultSplit": "5/5"}
    for tr in TRACKS:
        entry = dict(tr)
        entry["courses"] = []
        for title, cid in COURSES.items():
            if cid in courses and courses[cid]["track"] == tr["id"]:
                entry["courses"].append({"id": cid, "title": title, "file": f"data/courses/{cid}.json"})
        cfg["tracks"].append(entry)
    for cid, c in courses.items():
        with open(os.path.join(ROOT, "data", "courses", f"{cid}.json"), "w", encoding="utf-8") as f:
            json.dump({"topics": c["topics"]}, f, ensure_ascii=False, indent=2)
            f.write("\n")
    with open(cfg_path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
        f.write("\n")
    n = sum(len(t["facts"]) for c in courses.values() for t in c["topics"])
    print(f"курсов: {len(courses)}, тем: {sum(len(c['topics']) for c in courses.values())}, фактов: {n}")


if __name__ == "__main__":
    main()
