#!/usr/bin/env python3
"""给每个书签词挑日语例句（只用 Tatoeba，不带译文）。

匹配思路：
  1. 每个词生成「锚点」字符串（动词/形容词取词干，名词取表记）
  2. 扫一遍全部日语句子，用锚点做集合查找，拿到候选 (词, 句子)
  3. 候选再用带边界和变形规则的正则确认（动词按活用、形容词按词尾）
  4. 打分排序，每词最多留 --max 句

输出 {identifier: [{id, ja, score}]}
"""
import argparse
import bz2
import collections
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import BOOKMARKS, BUILD, KANA_RE, KANJI_RE, TATOEBAS, norm_headline

K = r"\u3400-\u4dbf\u4e00-\u9fff\u3005"
KA = r"\u3041-\u309f\u30a1-\u30ff\u30fc"

# 五段动词末假名的活用行（含促音便/イ音便）
CONJ = {
    "う": "わいうえおっ", "く": "かきくけこっい", "ぐ": "がぎぐげごっい", "す": "さしすせそっ",
    "つ": "たちつてとっ", "ぬ": "なにぬねのっ", "む": "まみむめもっ", "ぶ": "ばびぶべぼっ",
    "る": "らりるれろっ",
}
ADJ_I = "くかっいそす"
ADJ_NA = "なだにでと"
PARTICLES = "のはをにでとがもへねよかなだ"
# 高亮用：比检测用的正则收紧，只覆盖到活用词尾，不吃掉后面的无关假名
VERB_TAIL = r"(?:ました|ません|られる|れる|ながら|たり|たら|ない|ます|たい|ず|ぬ|ば|よう|おう|そう|すぎ|つつ|た|て|ろ|よ)?"
ADJ_TAIL = r"(?:かったら|かった|くない|くて|ければ|そう|すぎ|くも|く|かっ|い)?"
NA_TAIL = r"(?:だった|である|なら|な|だ|に|で|と)?"


def load_tsv(name):
    d = {}
    with bz2.open(os.path.join(TATOEBAS, name), "rt", encoding="utf-8") as f:
        for line in f:
            p = line.rstrip("\n").split("\t")
            if len(p) >= 3:
                d[p[0]] = p[2]
    return d


def load_links(name):
    s = set()
    with bz2.open(os.path.join(TATOEBAS, name), "rt") as f:
        for line in f:
            a, b = line.rstrip("\n").split("\t")
            s.add(a)
            s.add(b)
    return s


def boundaries(form, allow_kana_after):
    """左边界：前面不能是同类文字；右边界：后面要么不是假名，要么是助词。

    allow_kana_after=True 用于动词/形容词（后面跟着活用词尾）和纯汉字名词。
    假名表记的边界要放行助词：名词前面几乎总是助词（を／の／は…），
    而助词本身就是假名，若一律拒绝等于把大多数句子都排除掉。
    """
    if KANJI_RE.search(form):
        left = rf"(?<![{K}])"
        right = rf"(?![{K}])" if allow_kana_after else rf"(?:(?![{KA}])|(?=[{PARTICLES}]))"
    else:
        # 假名表记：前面不能是汉字或假名，除非是助词。
        # （不能只挡假名：名词前面几乎总是助词，而助词本身就是假名；
        #   也不能放行汉字：否则「生みたて」会误配成「見立てる」。）
        left = rf"(?:(?<![{KA}{K}])|(?<=[{PARTICLES}]))"
        right = rf"(?![{K}])" if allow_kana_after else rf"(?:(?![{KA}])|(?=[{PARTICLES}]))"
    return left, right


def make_matcher(form, cls):
    """返回 (锚点, 检测正则, 高亮正则)。锚点用于快速筛选，检测正则决定句子是否算命中，
    高亮正则只用来定高亮范围（收紧到活用词尾）。"""
    if cls == "verb_godan" and len(form) >= 2 and form[-1] in CONJ:
        stem, last = form[:-1], form[-1]
        left, right = boundaries(form, True)
        return (stem,
                rf"{left}{re.escape(stem)}[{CONJ[last]}][{KA}]{{0,4}}{right}",
                rf"{left}{re.escape(stem)}[{CONJ[last]}]{VERB_TAIL}{right}")
    if cls == "verb_ichidan" and len(form) >= 2 and form[-1] == "る":
        left, right = boundaries(form, True)
        stem = form[:-1]
        return (stem,
                rf"{left}{re.escape(stem)}[{KA}]{{0,4}}{right}",
                rf"{left}{re.escape(stem)}{VERB_TAIL}{right}")
    if cls == "adj_i" and len(form) >= 2 and form[-1] == "い":
        left, right = boundaries(form, True)
        stem = form[:-1]
        return (stem,
                rf"{left}{re.escape(stem)}[{ADJ_I}][{KA}]{{0,4}}{right}",
                rf"{left}{re.escape(stem)}{ADJ_TAIL}{right}")
    if cls == "adj_na" and len(form) >= 2:
        left, right = boundaries(form, True)
        return (form,
                rf"{left}{re.escape(form)}(?:[{ADJ_NA}][{KA}]{{0,3}})?{right}",
                rf"{left}{re.escape(form)}{NA_TAIL}{right}")
    ends_kana = bool(KANA_RE.match(form[-1]))
    left, right = boundaries(form, not ends_kana)
    return form, rf"{left}{re.escape(form)}{right}", rf"{left}{re.escape(form)}{right}"


def score(text, exact, has_zh, has_en):
    s = 0.0
    if has_zh:
        s += 3
    elif has_en:
        s += 2
    if exact:
        s += 2
    n = len(text)
    if 8 <= n <= 25:
        s += 2
    elif 26 <= n <= 40:
        s += 1
    elif n > 40:
        s -= 2
    if n < 6:
        s -= 3
    if re.search(r"[0-9０-９]{2,}", text):
        s -= 1
    if "「" in text or "』" in text:
        s -= 0.5
    return s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bookmarks", default=BOOKMARKS)
    ap.add_argument("--dict", default=os.path.join(BUILD, "dict.json"))
    ap.add_argument("--out", default=os.path.join(BUILD, "examples.json"))
    ap.add_argument("--max", type=int, default=2)
    args = ap.parse_args()

    bookmarks = json.load(open(args.bookmarks, encoding="utf-8"))
    dictinfo = json.load(open(args.dict, encoding="utf-8")) if os.path.exists(args.dict) else {}

    jpn = load_tsv("jpn_sentences.tsv.bz2")
    zh_ids = load_links("jpn-cmn_links.tsv.bz2")
    en_ids = load_links("jpn-eng_links.tsv.bz2")

    # ---- 每个词的锚点和正则 ----
    anchors = collections.defaultdict(set)   # 锚点 -> {词序号}
    matchers = []                            # 每词 [(锚点, 正则, 是否主表记, 完整表记)]
    for i, b in enumerate(bookmarks):
        forms, reading, _ = norm_headline(b["headline"])
        d = dictinfo.get(b["identifier"]) or {}
        cls = d.get("pos_class", "noun")
        # 候选表记：书签表记 -> 词典条目的全部表记 -> 假名读音。
        # Tatoeba 里很多词只写假名（切っ掛け 只出现 0 次，きっかけ 24 次），
        # 所以读音必须参与匹配。
        cands = list(forms)
        for f in d.get("entry_forms") or []:
            if f and f not in cands:
                cands.append(f)
        if len(reading) >= 2 and reading not in cands:
            cands.append(reading)
        ms = []
        for j, f in enumerate(cands):
            a, det, hl = make_matcher(f, cls)
            ms.append((a, re.compile(det), re.compile(hl), j == 0, f))
        if not ms:
            a, det, hl = make_matcher(reading, "noun")
            ms.append((a, re.compile(det), re.compile(hl), True, reading))
        matchers.append(ms)
        for a, _, _, _, _ in ms:
            anchors[a].add(i)

    lengths = sorted({len(a) for a in anchors})
    print(f"词 {len(bookmarks)}，锚点 {len(anchors)}，长度 {lengths}，句子 {len(jpn)}", file=sys.stderr)

    # ---- 扫句子 ----
    hits = collections.defaultdict(list)     # 词序号 -> [(sid, exact, span, matched)]
    checked = 0
    for sid, text in jpn.items():
        n = len(text)
        cand = set()
        for L in lengths:
            if L > n:
                continue
            for i in range(n - L + 1):
                ws = anchors.get(text[i:i + L])
                if ws:
                    cand |= ws
        if not cand:
            continue
        for w in cand:
            if len(text) > 60:      # 太长的句子不适合当卡片例句
                continue
            for _, det, hl, is_primary, full in matchers[w]:
                m = det.search(text)
                if m:
                    checked += 1
                    hm = hl.search(text)
                    span = hm.span() if hm else m.span()
                    matched = text[span[0]:span[1]]
                    # 命中的是词典原形（不论汉字还是假名写法）就加分
                    hits[w].append((sid, matched == full, span, matched))
                    break

    out, stat = {}, collections.Counter()
    for w, lst in hits.items():
        best = {}
        for sid, exact, span, matched in lst:
            sc = score(jpn[sid], exact, sid in zh_ids, sid in en_ids)
            if sc > best.get(sid, (-99,))[0]:
                best[sid] = (sc, span, matched)
        ranked = sorted(best.items(), key=lambda kv: -kv[1][0])[: args.max]
        out[bookmarks[w]["identifier"]] = [
            {"id": sid, "ja": jpn[sid], "score": round(sc, 2), "span": list(span), "matched": matched}
            for sid, (sc, span, matched) in ranked
        ]
        stat["有例句"] += 1
        stat[f"例句数{min(len(ranked), args.max)}"] += 1
        if any(sid in zh_ids for sid, _ in ranked):
            stat["含中文译文链接"] += 1

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    json.dump(out, open(args.out, "w", encoding="utf-8"), ensure_ascii=False)
    n = len(bookmarks)
    print(f"有例句 {stat['有例句']}/{n} ({stat['有例句']/n*100:.1f}%)，正则确认 {checked} 次")
    for k, v in sorted(stat.items()):
        print(f"  {k}: {v}")
    print(f"-> {args.out}")

    import random
    random.seed(7)
    for ident in random.sample(list(out), 8):
        b = next(x for x in bookmarks if x["identifier"] == ident)
        print(f"\n[{b['headline']}] ({(dictinfo.get(ident) or {}).get('pos_class')})")
        for e in out[ident]:
            print("   ", e["ja"], f"(score {e['score']})")


if __name__ == "__main__":
    main()
