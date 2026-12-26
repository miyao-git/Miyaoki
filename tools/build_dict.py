#!/usr/bin/env python3
"""从 Tomoshi 开放数据层抽取每个书签词条的内容。

输出 data/build/dict.json: {identifier: {...}}
  senses   : [{pos:[中文词性], zh:[中文释义], note:用法说明}]
  jpn_defs : [{source, text, tokens:[{text, reading?, word?}]}]
  extras   : 写法辨析 / 自他配对 / 近义辨析 / 中日译法辨析
"""
import argparse
import json
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import (BOOKMARKS, BUILD, TOMOSHI_DB, norm_headline, pos_class, pos_zh)


def load_cn_contrast(con):
    idx = {}
    for cn, summary, items in con.execute("select cn, summary, items from cn_contrast"):
        try:
            arr = json.loads(items)
        except Exception:
            continue
        for it in arr:
            eid = it.get("entry_id")
            if eid:
                idx.setdefault(str(eid), []).append(
                    {
                        "cn": cn,
                        "summary": summary,
                        "ja": it.get("ja"),
                        "reading": it.get("reading"),
                        "note": it.get("note"),
                        "register": it.get("register"),
                        "collocation": it.get("collocation"),
                    }
                )
    return idx


def pick_entry(con, forms, reading):
    cands = []
    for f in forms:
        cands += [r[0] for r in con.execute("select entry_id from forms where text=?", (f,))]
    if not cands:
        cands = [r[0] for r in con.execute("select entry_id from forms where text=?", (reading,))]
    best, best_score = None, -1
    for eid in dict.fromkeys(cands):
        row = con.execute("select data, is_common from entries where id=?", (eid,)).fetchone()
        if not row:
            continue
        data = json.loads(row[0])
        ks = {k["text"] for k in data.get("kanji", [])}
        rs = {k["text"] for k in data.get("kana", [])}
        score = 0
        if ks & set(forms) and reading in rs:
            score = 4
        elif ks & set(forms):
            score = 2
        elif reading in rs:
            score = 1
        if row[1]:
            score += 0.5
        if score > best_score:
            best, best_score = eid, score
    return best, best_score


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bookmarks", default=BOOKMARKS)
    ap.add_argument("--out", default=os.path.join(BUILD, "dict.json"))
    args = ap.parse_args()
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    bookmarks = json.load(open(args.bookmarks, encoding="utf-8"))
    con = sqlite3.connect(TOMOSHI_DB)
    # 源库 forms / jpn_defs 没有索引，按 text / entry_id 查都是全表扫（49.5万 / 21.7万行），
    # 在 VPS 上逐词扫一遍要 10+ 分钟、还跑不出结果。索引随数据源文件走（已在本机建好同步过去），
    # 这里只是兜底：缺了就补建，建不了（只读权限）就忽略、走原来的慢路径。
    try:
        con.execute("CREATE INDEX IF NOT EXISTS idx_forms_text ON forms(text)")
        con.execute("CREATE INDEX IF NOT EXISTS idx_jpn_defs_entry ON jpn_defs(entry_id)")
        con.commit()
    except sqlite3.Error:
        pass
    contrast = load_cn_contrast(con)

    out, miss = {}, []
    for b in bookmarks:
        ident = b["identifier"]
        forms, reading, _ = norm_headline(b["headline"])
        eid, score = pick_entry(con, forms, reading)
        if eid is None:
            miss.append(b["headline"])
            out[ident] = {
                "entry_id": None, "match": None, "is_common": False, "freq_rank": None,
                "jlpt": None, "pos_class": "noun", "senses": [], "jpn_defs": [], "extras": {},
                "entry_forms": [],
            }
            continue
        data = json.loads(con.execute("select data, is_common from entries where id=?", (eid,)).fetchone()[0])
        zhd = con.execute("select data from zh_defs where entry_id=?", (eid,)).fetchone()
        zhd = json.loads(zhd[0]) if zhd and zhd[0] else {"senses": {}}

        senses = []
        for i, s in enumerate(data.get("senses", [])):
            zs = zhd.get("senses", {}).get(str(i), {})
            zh = [g["text"] for g in zs.get("glosses", []) if g.get("text")]
            if not zh:
                zh = [g["text"] for g in s.get("glosses", []) if g.get("lang") == "zho"]
            if not zh:
                continue
            senses.append({"pos": pos_zh(s.get("pos", [])), "zh": zh, "note": zs.get("notes") or None})

        jd = con.execute("select source, glosses, furigana from jpn_defs where entry_id=?", (eid,)).fetchone()
        jpn_defs = []
        if jd and jd[1]:
            try:
                glosses = json.loads(jd[1])
                furi = json.loads(jd[2]) if jd[2] else []
            except Exception:
                glosses, furi = [jd[1]], []
            for i, g in enumerate(glosses):
                toks = furi[i] if i < len(furi) else None
                jpn_defs.append({"source": jd[0], "text": g, "tokens": toks})

        extras = {}
        vn = con.execute("select data from zh_variant_note where entry_id=?", (eid,)).fetchone()
        if vn and vn[0]:
            extras["variant_note"] = json.loads(vn[0])
        vp = con.execute("select data from verb_pairs_note where entry_id=?", (eid,)).fetchone()
        if vp and vp[0]:
            extras["verb_pairs"] = json.loads(vp[0])
        wr = con.execute("select data from word_relations_analysis where entry_id=?", (eid,)).fetchone()
        if wr and wr[0]:
            extras["relations"] = json.loads(wr[0])
        if str(eid) in contrast:
            extras["contrast"] = contrast[str(eid)]

        fr = con.execute("select rank from freq_rank where entry_id=?", (eid,)).fetchone()
        jl = con.execute("select level from vocab_jlpt where entry_id=?", (eid,)).fetchone()

        out[ident] = {
            "entry_id": eid,
            "match": {4: "pair", 2: "kanji", 1: "reading"}.get(int(score), "pair"),
            "is_common": bool(data.get("is_common")),
            "freq_rank": fr[0] if fr else None,
            "jlpt": jl[0] if jl else None,
            "pos_class": pos_class(data["senses"][0].get("pos", [])) if data.get("senses") else "noun",
            # 词典条目的全部表记（汉字写法 + 假名读音），例句匹配时都要用上
            "entry_forms": [k["text"] for k in data.get("kanji", [])] + [k["text"] for k in data.get("kana", [])],
            "senses": senses,
            "jpn_defs": jpn_defs,
            "extras": extras,
        }

    path = args.out
    json.dump(out, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    n = len(out)
    print(f"词条 {n}，有释义 {sum(1 for v in out.values() if v['senses'])}，"
          f"有日文释义 {sum(1 for v in out.values() if v['jpn_defs'])}，"
          f"有词频 {sum(1 for v in out.values() if v['freq_rank'])}，"
          f"有扩展 {sum(1 for v in out.values() if v['extras'])}")
    print(f"未匹配 {len(miss)} 条 -> {path}")
    for m in miss[:40]:
        print("   ", m)


if __name__ == "__main__":
    main()
