#!/usr/bin/env python3
"""把「同一个词的异读」合并成一张卡。

  python3 tools/merge_variants.py            # 干跑：只打印会合并什么
  python3 tools/merge_variants.py --apply    # 真合并（建议先干跑看一遍）

## 判定

汉字形式相同（`kanji` 列）+ 日语释义文本有重合 → 同一个词的异读，合并。

释义完全不重合的（縁 ふち/えん、工夫 こうふ/くふう、歪み ゆがみ/ひずみ…）是
「汉字相同的不同词」，不动——合并会把两个词糊在一起。

## 做法

留一张主卡（例句多 > 有音频 > 词频高 > 释义多 > 先加的书签），其余的：

  - 读音 + 音频写进主卡的 `alt_readings`（前端在表記层并排显示，两个读音都算对）
  - 归档成 `archive_reason='duplicate'`，随时能从「アーカイブ」恢复

**不动例句 / 释义 / 词频**——那几列由构建脚本每次重写，这里合并了也会被下一次构建冲掉。
异读的释义本来就一样，例句各留各的也不影响。

主卡的 `extras.merged_from` 记下并进来的 identifier（构建脚本会重写 extras，
所以真正的「已合并」标记是归档状态本身：归档了的词不会再次进入合并分组）。
"""
import argparse
import json
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import APP_DB, KANJI_RE, ensure_column, jdump, jload  # noqa: E402
from llm_judge import bool_field, judge, task_key  # noqa: E402

# 本地模型判：这些读音是不是同一个词的异读、主卡用哪个读音（模型优先，规则兜底）
VAR_PROMPT = """你是日语词汇专家。判断下面这几个读音是不是同一个词的异读。

词（汉字）：{kanji}
读音：{readings}
{defs}

问题：
1. 这些读音是同一个词（只是读音不同的异读），还是不同的词？
2. 如果是同一个词，哪个读音最常用？

只输出 JSON，不要别的：{{"same_word": true 或 false, "primary": "最常用的读音", "reason": "20字以内"}}"""


def def_texts(row):
    """日语释义的文本集合（只看文本，忽略 source 之类的元数据）。"""
    out = set()
    for d in jload(row["jpn_defs"], []):
        t = d.get("text") if isinstance(d, dict) else d
        if t:
            out.add(t.strip())
    return out


def group_task(kanji, rows):
    defs = "\n".join(
        "读音 %s 的释义：%s" % (r["reading"], "；".join(sorted(def_texts(r)))[:200] or "（无）")
        for r in rows)
    prompt = VAR_PROMPT.format(
        kanji=kanji, readings=" / ".join(r["reading"] for r in rows), defs=defs)
    legacy = "var:v1:%s:%s" % (kanji, "|".join(sorted({r["reading"] for r in rows if r["reading"]})))
    return task_key("var", 2, prompt), prompt, legacy


def union_by(items, key):
    seen, out = set(), []
    for it in items:
        k = key(it)
        if k in seen:
            continue
        seen.add(k)
        out.append(it)
    return out


# 数据里没有「哪个读音更常用」的信号（词频、释义、例句数在异读之间完全一样），
# 启发式最后会落到「先加的书签」上，模型也偶尔判反（障り）。
# 这张表是人工兜底，优先级高于模型和启发式：
PREFER = {
    "決定": "けってい",     # けつじょう 是文语残存
    "湿気": "しっけ",
    "重複": "じゅうふく",
    "歳暮": "せいぼ",
    "障り": "さわり",       # ささわり 是文语形，模型判反过
}


def pick_primary(rows, prefer=None):
    """主卡：人工表 > 模型 > 例句多 > 有音频 > 词频靠前 > 释义多 > 先加的书签。

    例句多基本等于「这个读音更常用」，所以主卡的音频和例句会是常见读音那个。
    """
    prefer = PREFER.get(rows[0]["kanji"]) or prefer

    def key(r):
        return (
            0 if prefer and r["reading"] == prefer else 1,
            -len(jload(r["examples"], [])),
            0 if r["audio"] else 1,
            r["freq_rank"] if r["freq_rank"] is not None else 10**9,
            -len(jload(r["jpn_defs"], [])),
            r["added_at"] or "",
        )

    return sorted(rows, key=key)[0]


def merge_group(con, rows, apply, prefer=None):
    primary = pick_primary(rows, prefer)
    others = [r for r in rows if r["identifier"] != primary["identifier"]]
    extras = jload(primary["extras"], {}) or {}
    already = set(extras.get("merged_from") or [])
    todo = [r for r in others if r["identifier"] not in already]
    if not todo:
        return None                      # 已经合并过（或者恢复过），不再动

    alt = jload(primary["alt_readings"], []) or []
    have = {a.get("r") for a in alt}
    for r in todo:
        # reading が漢字表記そのもの（例:「決議」）のは発音ではなく相手側の表記なので異読に入れない
        if r["reading"] and not KANJI_RE.search(r["reading"]) and r["reading"] not in have:
            alt.append({"r": r["reading"], "audio": r["audio"], "accent": r["accent"]})
            have.add(r["reading"])
    extras["merged_from"] = sorted(already | {r["identifier"] for r in todo})

    if apply:
        con.execute(
            "update words set alt_readings=?, extras=?, updated_at=? where identifier=?",
            (jdump(alt) if alt else None, jdump(extras), primary["updated_at"], primary["identifier"]),
        )
        for r in todo:
            con.execute(
                "update words set archived=1, archive_reason='duplicate', updated_at=? where identifier=?",
                (primary["updated_at"], r["identifier"]),
            )
    return {
        "primary": primary,
        "merged": todo,
        "alt": alt,
        "examples": len(jload(primary["examples"], [])),
        "defs": len(jload(primary["jpn_defs"], [])),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=APP_DB)
    ap.add_argument("--apply", action="store_true", help="真的写库（默认只打印）")
    ap.add_argument("--no-llm", action="store_true", help="不问本地模型，只用规则")
    ap.add_argument("--verdicts-only", action="store_true",
                    help="只算模型判定（填缓存），不合并")
    ap.add_argument("--recheck-stale", action="store_true",
                    help="用当前模型复核别的模型判过的（旧判定留在 _prev）")
    a = ap.parse_args()

    con = sqlite3.connect(a.db)
    con.row_factory = sqlite3.Row
    ensure_column(con, "alt_readings")

    groups = {}
    for r in con.execute("select * from words where archived=0 and kanji is not null and kanji != ''"):
        groups.setdefault(r["kanji"], []).append(r)

    # 手动恢复过的词（archive_reason='restored'，build_db 重导会保留）不自动再合并
    def restored(rows):
        return any("archive_reason" in r.keys() and r["archive_reason"] == "restored" for r in rows)

    # 先把每组的问题一次问完（缓存里有的不会重复问）
    llm = {}
    if not a.no_llm:
        tasks = []
        for kanji, rows in sorted(groups.items()):
            if len({r["reading"] for r in rows}) < 2 or restored(rows):
                continue
            tasks.append(group_task(kanji, rows))
        llm = judge(tasks, recheck_stale=a.recheck_stale,
                    validate=lambda k, v: bool_field(v, "same_word") is not None)

    merged = skipped = archived = 0
    for kanji, rows in sorted(groups.items()):
        if len({r["reading"] for r in rows}) < 2:
            continue                    # 只有一个读音，不是异读
        if restored(rows):
            skipped += 1
            print("跳过（手动恢复过）：%s  %s" % (
                kanji, " / ".join(r["reading"] for r in rows)), flush=True)
            continue
        if a.verdicts_only:
            continue
        v = llm.get(group_task(kanji, rows)[0]) or {}
        base = def_texts(rows[0])
        overlap = any(def_texts(r) & base for r in rows[1:])
        # 模型说了算；模型没判定（离线 / 没缓存）才退回「释义重合」这个规则。
        # 规则只能当兵子：它把 埋める（うめる/うずめる）当成不同的词，
        # 也把 決定（けつじょう 是佛教术语的读法）当成了异读。
        same_llm = bool_field(v, "same_word")
        same = same_llm if same_llm is not None else overlap
        if not same:
            skipped += 1
            print("跳过（%s）：%s  %s" % (
                "模型判为不同的词" if same_llm is not None else "规则：释义不重合",
                kanji, " / ".join(r["reading"] for r in rows)), flush=True)
            continue
        primary = v.get("primary")
        prefer = primary if isinstance(primary, str) and primary in {r["reading"] for r in rows} else None
        res = merge_group(con, rows, a.apply, prefer=prefer)
        if not res:
            continue
        merged += 1
        archived += len(res["merged"])
        p = res["primary"]
        print("合并：%s  主卡 %s（%s，例句 %d）← %s" % (
            kanji, p["identifier"][:8], p["reading"], res["examples"],
            " / ".join("%s(%s)" % (r["reading"], r["identifier"][:8]) for r in res["merged"])),
            flush=True)

    if a.verdicts_only:
        print("已算出 %d 组异读的判定（缓存）" % len(llm), flush=True)
        con.close()
        return
    if a.apply:
        con.commit()
        print("\n已写入：合并 %d 组，归档 %d 个重复项。" % (merged, archived), flush=True)
    else:
        print("\n干跑：会合并 %d 组，跳过 %d 组。加 --apply 才写库。" % (merged, skipped), flush=True)
    con.close()


if __name__ == "__main__":
    main()
