#!/usr/bin/env python3
"""Собирает data/topics.json, data/facts.json и data/issues.json из data/fragments/*.json.

Порядок: группы A1…A7 (трек courses: ТВ → МС → Эконометрика-1 → Эконометрика-2 → Статьи → ML → Experimetrics),
затем B1…B17 (трек econ-finance: макро → микро → финрынки → инфраструктура → привлечение капитала →
term sheets → фонды → LP-отчётность → регулирование → рынок M&A/CVC). Внутри группы — порядок тем и фактов
из фрагмента. Темы с полем after_prefix ставятся сразу после последней темы с этим префиксом.

Использование: python3 -I scripts/build_facts.py
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRAG = os.path.join(ROOT, "data", "fragments")
GROUPS = [f"A{i}" for i in range(1, 8)] + [f"B{i}" for i in range(1, 18)]
TRACK_PREFIX = {"courses": "c", "econ-finance": "e"}


def load(group):
    path = os.path.join(FRAG, f"{group}.json")
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def place_after(topics):
    """Переставляет темы с after_prefix после последней темы, id которой == prefix или начинается с prefix-."""
    movable = [t for t in topics if t.get("after_prefix")]
    rest = [t for t in topics if not t.get("after_prefix")]
    for t in movable:
        p = t["after_prefix"]
        idx = None
        for i, r in enumerate(rest):
            if r["id"] == p or r["id"].startswith(p + "-"):
                idx = i
        if idx is None:
            print(f"warn: тема {t['id']}: нет тем с префиксом {p}, ставлю в конец", file=sys.stderr)
            rest.append(t)
        else:
            # после последней темы лекции и после уже вставленных пометок к ней
            j = idx + 1
            while j < len(rest) and rest[j].get("after_prefix") == p:
                j += 1
            rest.insert(j, t)
    return rest


def main():
    topics, facts_by_topic, issues, missing = [], {}, [], []
    for g in GROUPS:
        data = load(g)
        if data is None:
            missing.append(g)
            continue
        for t in data["topics"]:
            t = dict(t)
            t["group"] = g
            topics.append(t)
        for fc in data["facts"]:
            facts_by_topic.setdefault(fc["topic"], []).append(fc)
        for it in data.get("issues", []):
            issues.append({"group": g, **it})

    ids = [t["id"] for t in topics]
    dup = {i for i in ids if ids.count(i) > 1}
    if dup:
        sys.exit(f"повторяющиеся id тем между фрагментами: {sorted(dup)}")

    # after_prefix — только внутри своего трека
    ordered = []
    for track in ("courses", "econ-finance"):
        ordered += place_after([t for t in topics if t["track"] == track])

    out_topics, out_facts = [], []
    counters = {"courses": 0, "econ-finance": 0}
    topic_counters = {"courses": 0, "econ-finance": 0}
    for t in ordered:
        track = t["track"]
        topic_counters[track] += 1
        tf = facts_by_topic.get(t["id"], [])
        first = counters[track] + 1
        for k, fc in enumerate(tf, 1):
            counters[track] += 1
            out_facts.append({
                "id": f"{t['id']}-{k:02d}",
                "track": track,
                "course": t["course"],
                "topic": t["title"],
                "topicId": t["id"],
                "order": counters[track],
                "fact": fc["fact"].strip(),
                "question": fc["question"].strip(),
                "source": fc["source"].strip(),
                "kind": fc.get("kind", ""),
                "thesis": t["thesis"],
            })
        out_topics.append({
            "id": t["id"],
            "track": track,
            "course": t["course"],
            "title": t["title"],
            "order": topic_counters[track],
            "thesis": t["thesis"],
            "facts": len(tf),
            "firstFact": first,
        })

    def dump(name, obj, one_per_line=False):
        path = os.path.join(ROOT, "data", name)
        with open(path, "w", encoding="utf-8") as f:
            if one_per_line:
                f.write("[\n")
                f.write(",\n".join(json.dumps(x, ensure_ascii=False) for x in obj))
                f.write("\n]\n")
            else:
                json.dump(obj, f, ensure_ascii=False, indent=1)
                f.write("\n")

    dump("topics.json", out_topics, one_per_line=True)
    dump("facts.json", out_facts, one_per_line=True)
    dump("issues.json", issues)
    print(f"тем: {len(out_topics)}, фактов: {len(out_facts)} "
          f"(courses {counters['courses']}, econ-finance {counters['econ-finance']}), issues: {len(issues)}")
    if missing:
        print("нет фрагментов:", ", ".join(missing))


if __name__ == "__main__":
    main()
