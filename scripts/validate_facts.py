#!/usr/bin/env python3
"""Валидатор программы: data/config.json и файлы курсов data/courses/*.json.

Ошибки (сайт не публикуется, пока они есть):
  - конфиг: треки с уникальными id, у курса есть файл, пропорции ссылаются на существующие треки,
    defaultSplit есть среди пропорций, причины замечаний с уникальными id;
  - файл курса читается как JSON и в нём есть topics;
  - тема: id (латиница, цифры, дефис) и title; id тем уникальны во всей программе;
  - факт: id, fact, question, source непустые; id фактов уникальны во всей программе;
  - кавычки «ёлочкой» (нет прямых "), нет LaTeX ($, \\frac);
  - файл курса, которого нет в конфиге (лежит в data/courses, но не подключён).
Предупреждения: тема без фактов, источник без страницы/раздела, факт длиннее 520 знаков или больше 3 предложений.

Использование: python3 -I scripts/validate_facts.py [--strict]
Код выхода 1 при ошибках (с --strict — и при предупреждениях).
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


def sentences(text):
    t = re.sub(r"\b(т\. ?[екпд]\.|и т\. ?[дп]\.|т\. ?н\.|см\.|гл\.|разд\.|стр\.|п\.п\.|б\.п\.|руб\.|долл\.|млн|млрд|трлн|др\.|пр\.|ст\.|ч\.|т\.|с\.|p\.|s\.|e\.g\.|i\.e\.|vs\.|etc\.)", "X", text)
    return len(re.findall(r"[.!?…](?:\s+|$)(?=[A-ZА-ЯЁ«(]|$)", t.strip())) or 1


def nonempty(v):
    return isinstance(v, str) and v.strip() != ""


def load_json(path, errors, label):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        errors.append(f"{label}: файл не найден")
    except json.JSONDecodeError as e:
        errors.append(f"{label}: не JSON — строка {e.lineno}, столбец {e.colno}: {e.msg}")
    return None


def main():
    strict = "--strict" in sys.argv
    errors, warns = [], []
    cfg = load_json(os.path.join(ROOT, "data", "config.json"), errors, "data/config.json")
    if not isinstance(cfg, dict):
        report(errors, warns, {}, 0, strict)
        return

    tracks = cfg.get("tracks")
    if not isinstance(tracks, list) or not tracks:
        errors.append("config: нет списка tracks")
        tracks = []
    track_ids, used_files = [], set()
    for i, tr in enumerate(tracks):
        tid = tr.get("id") if isinstance(tr, dict) else None
        if not nonempty(tid) or not ID_RE.match(tid):
            errors.append(f"config: трек #{i + 1} без корректного id")
            continue
        if tid in track_ids:
            errors.append(f"config: трек {tid} повторяется")
        track_ids.append(tid)
        if not nonempty(tr.get("name")):
            errors.append(f"config: у трека {tid} нет name")
        for k in ("color", "colorDark"):
            if tr.get(k) and not re.match(r"^#[0-9a-fA-F]{3,8}$", tr[k]):
                errors.append(f"config: у трека {tid} {k} не в формате #rrggbb")
        course_ids = set()
        for c in tr.get("courses") or []:
            if not isinstance(c, dict) or not nonempty(c.get("id")) or not nonempty(c.get("file")):
                errors.append(f"config: в треке {tid} курс без id или file")
                continue
            if c["id"] in course_ids:
                errors.append(f"config: курс {c['id']} повторяется в треке {tid}")
            course_ids.add(c["id"])
            if c["file"] in used_files:
                errors.append(f"config: файл {c['file']} подключён дважды")
            used_files.add(c["file"])
            if not nonempty(c.get("title")):
                errors.append(f"config: у курса {c['id']} нет title")

    splits = cfg.get("splits") or []
    split_ids = []
    for s in splits:
        if not isinstance(s, dict) or not nonempty(s.get("id")) or not isinstance(s.get("weights"), dict):
            errors.append("config: пропорция без id или weights")
            continue
        split_ids.append(s["id"])
        unknown = [k for k in s["weights"] if k not in track_ids]
        if unknown:
            errors.append(f"config: пропорция {s['id']} ссылается на неизвестные треки {unknown}")
        if not any(isinstance(v, (int, float)) and v > 0 for v in s["weights"].values()):
            errors.append(f"config: в пропорции {s['id']} все веса нулевые")
    if splits and cfg.get("defaultSplit") not in split_ids:
        errors.append(f"config: defaultSplit {cfg.get('defaultSplit')!r} нет среди пропорций {split_ids}")
    daily = cfg.get("dailyNew", 10)
    if not isinstance(daily, int) or not 1 <= daily <= 100:
        errors.append("config: dailyNew должно быть целым от 1 до 100")
    reasons = cfg.get("feedbackReasons") or []
    rids = [r.get("id") for r in reasons if isinstance(r, dict)]
    if len(rids) != len(set(rids)) or any(not nonempty(r.get("label")) for r in reasons if isinstance(r, dict)):
        errors.append("config: у причин замечаний должны быть уникальные id и непустые label")
    if cfg.get("feedbackRepo") and not re.match(r"^[\w.-]+/[\w.-]+$", cfg["feedbackRepo"]):
        errors.append("config: feedbackRepo должен быть вида владелец/репозиторий")

    fact_ids, topic_ids = set(), set()
    counts = {}
    for tr in tracks:
        if not isinstance(tr, dict) or tr.get("id") not in track_ids:
            continue
        counts[tr["id"]] = 0
        for c in tr.get("courses") or []:
            if not isinstance(c, dict) or not nonempty(c.get("file")):
                continue
            data = load_json(os.path.join(ROOT, c["file"]), errors, c["file"])
            if data is None:
                continue
            if not isinstance(data, dict) or not isinstance(data.get("topics"), list):
                errors.append(f"{c['file']}: нет списка topics")
                continue
            for t in data["topics"]:
                if not isinstance(t, dict):
                    errors.append(f"{c['file']}: тема не объект")
                    continue
                tid = t.get("id")
                where_t = f"{c['file']} → тема {tid}"
                if not nonempty(tid) or not ID_RE.match(tid):
                    errors.append(f"{where_t}: некорректный id (латиница, цифры, дефис)")
                elif tid in topic_ids:
                    errors.append(f"{where_t}: id темы повторяется")
                topic_ids.add(tid)
                if not nonempty(t.get("title")):
                    errors.append(f"{where_t}: нет title")
                facts = t.get("facts")
                if not isinstance(facts, list) or not facts:
                    warns.append(f"{where_t}: тема без фактов")
                    continue
                for fc in facts:
                    if not isinstance(fc, dict):
                        errors.append(f"{where_t}: факт не объект")
                        continue
                    fid = fc.get("id")
                    where = f"{c['file']} → {fid}"
                    for k in ("id", "fact", "question", "source"):
                        if not nonempty(fc.get(k)):
                            errors.append(f"{where}: пустое обязательное поле {k}")
                    if nonempty(fid):
                        if not ID_RE.match(fid):
                            errors.append(f"{where}: некорректный id")
                        if fid in fact_ids:
                            errors.append(f"{where}: id факта повторяется (прогресс привязан к id — дай новый)")
                        fact_ids.add(fid)
                    counts[tr["id"]] += 1
                    for field in ("fact", "question", "source"):
                        val = str(fc.get(field, ""))
                        if '"' in val:
                            errors.append(f"{where}: прямые кавычки в {field} — нужны «ёлочки»")
                        if "$" in val or "\\frac" in val:
                            errors.append(f"{where}: LaTeX в {field}")
                    if not re.search(r"(p\.|s\.|§|стр|раздел|№|ст\.|разд|гл\.|сноска|Glossary|«|\d)", str(fc.get("source", ""))):
                        warns.append(f"{where}: source без страницы/раздела: {fc.get('source')!r}")
                    if len(str(fc.get("fact", ""))) > 520:
                        warns.append(f"{where}: факт длиннее 520 знаков")
                    if sentences(str(fc.get("fact", ""))) > 3:
                        warns.append(f"{where}: больше 3 предложений?")

    courses_dir = os.path.join(ROOT, "data", "courses")
    if os.path.isdir(courses_dir):
        for name in sorted(os.listdir(courses_dir)):
            if name.endswith(".json") and f"data/courses/{name}" not in used_files:
                errors.append(f"data/courses/{name}: файл не подключён в config.json (добавь курс в tracks[].courses или удали файл)")

    report(errors, warns, counts, len(topic_ids), strict)


def report(errors, warns, counts, n_topics, strict):
    total = sum(counts.values())
    print(f"фактов: {total} ({', '.join(f'{k} {v}' for k, v in counts.items())}), тем: {n_topics}")
    print(f"ошибок: {len(errors)}, предупреждений: {len(warns)}")
    for e in errors[:200]:
        print("ERROR", e)
    for w in warns[:100]:
        print("warn ", w)
    sys.exit(1 if errors or (strict and warns) else 0)


if __name__ == "__main__":
    main()
