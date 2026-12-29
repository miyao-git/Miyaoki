#!/usr/bin/env python3
"""给每个书签词挑日语例句（只用 Tatoeba，不带译文）。

匹配思路：
  1. 每个词生成「锚点」字符串（动词/形容词取词干，名词取表记）
  2. 扫一遍全部日语句子，用锚点做集合查找，拿到候选 (词, 句子)
  3. 候选再用带边界和变形规则的正则确认（动词按活用、形容词按词尾）
  4. 打分排序，每词最多留 --max 句

输出 {identifier: [{id, ja, score}]}

三层缓存都在 data/build/（推送不覆盖）：匹配 ranked_cache.json（按词条签名存每词 ranked，语料哈希/
tomoshi.db 变了整表失效）、复核 verify_cache.json（按句子+span+词性哈希）、模型判定 verdicts.json
（llm_judge）。改了匹配/打分、复核规则分别 bump 各自的 "v1"。
"""
import argparse
import bz2
import collections
import difflib
import hashlib
import json
import os
import re
import sqlite3
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import BOOKMARKS, BUILD, KANA_RE, KANJI_RE, TATOEBAS, TOMOSHI_DB, norm_headline, pos_class
from llm_judge import bool_field, judge, load_cache, task_key

K = r"\u3400-\u4dbf\u4e00-\u9fff\u3005"
KA = r"\u3041-\u309f\u30a1-\u30ff\u30fc"

# 五段动词末假名的活用行 + 音便形。
# 注意音便形不能混：促音便只属于 う/つ/る，イ音便只属于 く/ぐ，撥音便只属于 ぬ/む/ぶ，
# す 行没有音便形——写错的话「湿った」（湿る）会被当成「湿す」的变形。
CONJ = {
    "う": "わいうえおっ", "く": "かきくけこい", "ぐ": "がぎぐげごい", "す": "さしすせそ",
    "つ": "たちつてとっ", "ぬ": "なにぬねのん", "む": "まみむめもん", "ぶ": "ばびぶべぼん",
    "る": "らりるれろっ",
}
ADJ_I = "くかっいそす"
ADJ_NA = "なだにでと"
PARTICLES = "のはをにでとがもへねよかなだ"
# 高亮用：比检测用的正则收紧，只覆盖到活用词尾，不吃掉后面的无关假名
VERB_TAIL = r"(?:ました|ません|られる|れる|ながら|たり|たら|ない|ます|たい|ず|ぬ|ば|よう|おう|そう|すぎ|つつ|た|て|ろ|よ)?"
ADJ_TAIL = r"(?:かったら|かった|くない|くて|ければ|そう|すぎ|くも|く|かっ|い)?"
NA_TAIL = r"(?:だった|である|なら|な|だ|に|で|と)?"

# 可疑例句交给本地模型判（规则拿不准的两类：规则拒掉的怕误伤；假名匹配且读音撞车的怕同音异义词）
EX_PROMPT = """你是日语词汇质检员。判断例句里用【】标出的片段，是不是目标词本身。

目标词：{word}（读音：{reading}）
例句：{sent}

注意：
- 同一个读音在日语里常对应多个不同的词，要按【片段在句中的意思】判断
- 目标词是「{word}」，不是别的同音词
- 片段可能是活用形（变形），变形算同一个词

只输出 JSON，不要别的：{{"match": true 或 false, "reason": "20字以内"}}"""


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


def boundaries(form, allow_kana_after, allow_teki=False):
    """左边界：前面不能是同类文字；右边界：后面要么不是假名，要么是助词。

    allow_kana_after=True 用于动词/形容词（后面跟着活用词尾）和纯汉字名词。
    假名表记的边界要放行助词：名词前面几乎总是助词（を／の／は…），
    而助词本身就是假名，若一律拒绝等于把大多数句子都排除掉。
    allow_teki=True（名词专用）时右边界额外放行紧跟的「的」：「的」算汉字，
    若按普通右边界挡住，積極的／消極的 這类派生形容詞用法整批漏匹配。
    """
    if KANJI_RE.search(form):
        left = rf"(?<![{K}])"
        if allow_kana_after:
            right = rf"(?:(?![{K}])|(?=的))" if allow_teki else rf"(?![{K}])"
        else:
            right = rf"(?:(?![{KA}])|(?=[{PARTICLES}]))"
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
    left, right = boundaries(form, not ends_kana, allow_teki=not ends_kana)
    return form, rf"{left}{re.escape(form)}{right}", rf"{left}{re.escape(form)}{right}"


# 名词由五段动词派生：词尾的假名是「い段」，换成同行「う段」就是动词原形
# （戸惑い←戸惑う、働き←働く、間違い←間違う）。词典里确有这个动词条目才补匹配，
# 防造出不存在的假动词形；词干不足 2 字不补（如「つき」→「つく」会满屏误报）。
NOUN_TO_VERB_ENDING = {"い": "う", "き": "く", "ぎ": "ぐ", "し": "す",
                       "ち": "つ", "に": "ぬ", "び": "ぶ", "み": "む", "り": "る"}
_VERB_CACHE = {}


def is_verb_form(form):
    if form in _VERB_CACHE:
        return _VERB_CACHE[form]
    ok = False
    try:
        con = sqlite3.connect(f"file:{TOMOSHI_DB}?mode=ro", uri=True)
        try:
            for (eid,) in con.execute("select entry_id from forms where text=?", (form,)):
                row = con.execute("select data from entries where id=?", (eid,)).fetchone()
                if not row:
                    continue
                d = json.loads(row[0])
                if d.get("senses") and pos_class(d["senses"][0].get("pos", [])) in ("verb_godan", "verb_ichidan"):
                    ok = True
                    break
        finally:
            con.close()
    except Exception:
        ok = False
    _VERB_CACHE[form] = ok
    return ok


def derived_verb_form(form):
    if len(form) >= 3 and form[-1] in NOUN_TO_VERB_ENDING:
        cand = form[:-1] + NOUN_TO_VERB_ENDING[form[-1]]
        return cand if is_verb_form(cand) else None
    return None


_TMP = None


def verify_job(job):
    """用 open_jtalk 分词复核一条候选例句：匹配片段是不是落在别的词里。

    规则：
      1. span 正好是若干个完整 token → 通过
      2. span 本身含汉字、且碰到的 token 里也有汉字 → 通过（分词器把一个含汉字的词切开了：
         怖じ|気づい、正し|かっ、互|い，以及 やり遂げる / 当たり障り 这种复合词）
      3. span 是某个 token 的前缀 → 只有动词/形容词放行（那是活用词尾）。
         名词后面不该再接假名：おん 匹配进「おんな」、うん 匹配进「うんと」
      4. 其余一律拒绝：かぎ|が 里匹配出 ぎが、旌|ただ 里匹配出 はた、
         は|せいぜい 里匹配出 はせ

    已知盲区：整个 token 都对但意思不对的（擦る 匹配成 する、舌 匹配成 した）
    分词看不出来，仍然会留下。

    分词失败就不拦（保守），免得没装 open_jtalk 时把例句全删了。
    """
    global _TMP
    text, span, cls = job
    try:
        import build_audio as A
        if _TMP is None:
            _TMP = tempfile.mkdtemp()
        rows, ok = A.analyse(text, _TMP)
    except Exception:
        return True
    if not rows:
        return True
    a, b = span
    bounds, pos, segs = {0}, 0, []
    for s, _, _ in rows:
        segs.append((pos, pos + len(s), s))
        pos += len(s)
        bounds.add(pos)
    if a in bounds and b in bounds:                                    # 1
        return True
    hit = [s for st, en, s in segs if st < b and en > a]
    if KANJI_RE.search(text[a:b]) and any(KANJI_RE.search(s) for s in hit):   # 2
        return True
    if a in bounds and not any(a < c < b for c in bounds):             # 3
        return cls in ("verb_godan", "verb_ichidan", "adj_i", "adj_na")
    return False                                                      # 4


def too_similar(text, kept_texts):
    """近似重复句（如只差「とても」）不再选第二条：与已选例句相似度过高就跳过，
    选它后面的候选（Tatoeba 里同一句的微改版很多，不去重时一组例句几乎没区别）。"""
    return any(difflib.SequenceMatcher(None, text, kt).ratio() > 0.85 for kt in kept_texts)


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


def compute_ranked(words, bookmarks, dictinfo, jpn, zh_ids, en_ids, max_keep, margin):
    """对给定词序号子集扫语料、排名，返回 ([(word_idx, ranked)], 正则确认次数)。
    逻辑与原来内联在 main 里的全量扫描一致，只是范围从全部词收窄到 words（匹配缓存未命中的词）。"""
    # ---- 每个词的锚点和正则 ----
    anchors = collections.defaultdict(set)   # 锚点 -> {词序号}
    matchers = {}                            # 词序号 -> [(锚点, 正则, 是否主表记, 完整表记)]
    for w in words:
        b = bookmarks[w]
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
            ms.append((a, re.compile(det), re.compile(hl), j == 0, f, False))
        if cls == "noun":
            for f in cands:
                vf = derived_verb_form(f)
                if vf and vf not in cands:
                    a, det, hl = make_matcher(vf, "verb_godan")
                    ms.append((a, re.compile(det), re.compile(hl), False, vf, True))
        if not ms:
            a, det, hl = make_matcher(reading, "noun")
            ms.append((a, re.compile(det), re.compile(hl), True, reading, False))
        matchers[w] = ms
        for a, _, _, _, _, _ in ms:
            anchors[a].add(w)

    lengths = sorted({len(a) for a in anchors})
    print(f"词 {len(words)}，锚点 {len(anchors)}，长度 {lengths}，句子 {len(jpn)}", file=sys.stderr)

    # ---- 扫句子 ----
    # 长条目按句号拆分：Tatoeba 有一个条目塞好几句话的（戸惑い 唯一那句名词形例句
    # 就在 94 字的条目里），拆完片段 ≤60 字才参选，单句超长的仍跳过。
    # 片段 id 加序号后缀（2535477f0/f1）：同一条目的不同片段共用原 id 时，音频文件会撞名串音
    units = []   # (uid, 原sid, text, 是长条目拆出的片段)
    for sid, text in jpn.items():
        if len(text) <= 60:
            units.append((sid, sid, text, False))
        else:
            for fi, frag in enumerate(re.split(r"(?<=[。！？])", text)):
                frag = frag.strip()
                if frag and len(frag) <= 60:
                    units.append((f"{sid}f{fi}", sid, frag, True))
    hits = collections.defaultdict(list)     # 词序号 -> [(uid, 原sid, text, exact, span, matched, 次级)]
    checked = 0
    for uid, sid, text, is_fragment in units:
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
            for _, det, hl, is_primary, full, is_derived in matchers[w]:
                m = det.search(text)
                if m:
                    checked += 1
                    hm = hl.search(text)
                    span = hm.span() if hm else m.span()
                    matched = text[span[0]:span[1]]
                    # 命中的是词典原形（不论汉字还是假名写法）就加分
                    hits[w].append((uid, sid, text, matched == full, span, matched, is_fragment or is_derived))
                    break

    # ---- 每词先按分数排队，多留几条候选给复核用 ----
    ranked_all = []
    for w, lst in hits.items():
        # 次级候选（长条目片段、派生动词形）只补位：排在主候选后面，不跟主候选抢名额，
        # 否则新候选会把原来好用的例句挤掉（实测掉过 憩い 这类词）。主候选不够 max 条
        # 被复核拒掉时次级才有机会补上，接受时主候选优先（keep 按 ranked 顺序截断）。
        pools = {False: {}, True: {}}
        for uid, sid, text, exact, span, matched, secondary in lst:
            sc = score(text, exact, sid in zh_ids, sid in en_ids)
            if sc > pools[secondary].get(uid, (-99,))[0]:
                pools[secondary][uid] = (sc, span, matched, text, sid)
        # 同一匹配文本（如误混进 entry_forms 的假名短形「せる」命中满屏使役形）
        # 最多占 per_text 个名额，余下的按分数顺序递补，避免把真表记的命中挤出名单
        def capped(sorted_items, limit, per_text=3):
            picked, skipped, counts = [], [], collections.Counter()
            for kv in sorted_items:
                if len(picked) < limit and counts[kv[1][2]] < per_text:
                    picked.append(kv); counts[kv[1][2]] += 1
                else:
                    skipped.append(kv)
            for kv in skipped:
                if len(picked) >= limit:
                    break
                picked.append(kv)
            return picked

        primary = capped(sorted(pools[False].items(), key=lambda kv: -kv[1][0]), max_keep + margin)
        fill = capped([kv for kv in sorted(pools[True].items(), key=lambda kv: -kv[1][0])
                       if kv[0] not in pools[False]], max_keep + margin)
        ranked = (primary + fill)[: max_keep + 2 * margin]
        ranked_all.append((w, ranked))
    return ranked_all, checked


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bookmarks", default=BOOKMARKS)
    ap.add_argument("--dict", default=os.path.join(BUILD, "dict.json"))
    ap.add_argument("--out", default=os.path.join(BUILD, "examples.json"))
    ap.add_argument("--max", type=int, default=2)
    ap.add_argument("--no-verify", action="store_true", help="跳过 open_jtalk 分词复核")
    ap.add_argument("--no-llm", action="store_true", help="可疑例句不问本地模型")
    ap.add_argument("--recheck-stale", action="store_true",
                    help="用当前模型复核别的模型判过的（旧判定留在 _prev）")
    ap.add_argument("--margin", type=int, default=4,
                    help="每词多留几条候选给复核挑（默认 2，加上 --max 就是每词 4 条）")
    args = ap.parse_args()

    bookmarks = json.load(open(args.bookmarks, encoding="utf-8"))
    dictinfo = json.load(open(args.dict, encoding="utf-8")) if os.path.exists(args.dict) else {}

    readings, forms_of = {}, {}
    for i, b in enumerate(bookmarks):
        forms, reading, _ = norm_headline(b["headline"])
        readings[i], forms_of[i] = reading, forms

    # ---- 匹配缓存：每词的 ranked 是 (headline, 词典表记, 词性, Tatoeba 语料, tomoshi.db, 本节规则) 的纯函数。
    # 书签每次只新增几个词，为它们全量重扫 24.9 万句不值（VPS 上约一分钟）。按词条签名命中直接复用缓存里的
    # ranked，只对未命中的词走 compute_ranked 子集扫描。语料三文件内容哈希或 tomoshi.db 的 size/mtime 变了
    # 整表失效（派生动词形依赖 tomoshi.db）；匹配/打分逻辑改了就 bump 下面 word_sig 里的 "v1"。
    def corpus_sig():
        h = hashlib.sha256()
        for fn in ("jpn_sentences.tsv.bz2", "jpn-cmn_links.tsv.bz2", "jpn-eng_links.tsv.bz2"):
            with open(os.path.join(TATOEBAS, fn), "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    h.update(chunk)
        st = os.stat(TOMOSHI_DB)
        # mtime 只取秒：rsync -t 同步到 VPS 时只保留秒级时间戳，纳秒必然对不上、缓存永远失效。
        return h.hexdigest(), [st.st_size, int(st.st_mtime)]

    def word_sig(b):
        d = dictinfo.get(b["identifier"]) or {}
        return hashlib.sha256(json.dumps(["v3", b["headline"], d.get("entry_forms"), d.get("pos_class")], ensure_ascii=False).encode("utf-8")).hexdigest()

    rcache_path = os.path.join(BUILD, "ranked_cache.json")
    csig, tstat = corpus_sig()
    try:
        rcache = json.load(open(rcache_path, encoding="utf-8"))
        if not isinstance(rcache, dict) or rcache.get("corpus") != csig or rcache.get("tomoshi") != tstat or not isinstance(rcache.get("words"), dict):
            rcache = {}
    except Exception:
        rcache = {}
    rwords = rcache.get("words") or {}
    sigs, ranked_by_w, misses = {}, {}, []
    for w, b in enumerate(bookmarks):
        sg = word_sig(b)
        sigs[w] = sg
        ent = rwords.get(b["identifier"])
        if ent and ent.get("sig") == sg and isinstance(ent.get("ranked"), list):
            if ent["ranked"]:
                ranked_by_w[w] = ent["ranked"]
        else:
            misses.append(w)
    # zh_ids/en_ids 下游统计段也要用（全命中时不能未定义）；链接文件小（~0.1s），无条件加载，
    # 只有 jpn 句子语料留到有未命中词时才加载。
    zh_ids = load_links("jpn-cmn_links.tsv.bz2")
    en_ids = load_links("jpn-eng_links.tsv.bz2")
    checked = 0
    if misses:
        jpn = load_tsv("jpn_sentences.tsv.bz2")
        got_ranked, checked = compute_ranked(misses, bookmarks, dictinfo, jpn, zh_ids, en_ids, args.max, args.margin)
        hit_map = dict(got_ranked)
        for w in misses:
            ranked = hit_map.get(w, [])
            if ranked:
                ranked_by_w[w] = ranked
            rwords[bookmarks[w]["identifier"]] = {"sig": sigs[w], "ranked": ranked}
        rcache = {"corpus": csig, "tomoshi": tstat, "words": rwords}
        tmp = rcache_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(rcache, f, ensure_ascii=False)
        os.replace(tmp, rcache_path)
    print(f"  匹配缓存：命中 {len(bookmarks) - len(misses)} / {len(bookmarks)} 词，未命中 {len(misses)} 词 -> {rcache_path}", file=sys.stderr, flush=True)
    ranked_all = [(w, ranked_by_w[w]) for w in sorted(ranked_by_w)]
    n_cand = sum(len(r) for _, r in ranked_all)

    # ---- 复核：open_jtalk 分词，剔掉「匹配片段落在别的词里」的例句 ----
    keep, dropped = {}, 0
    if args.no_verify:
        keep = {w: ranked[: args.max] for w, ranked in ranked_all}
    else:
        jobs, index = [], []
        for w, ranked in ranked_all:
            cls = (dictinfo.get(bookmarks[w]["identifier"]) or {}).get("pos_class", "noun")
            for uid, (sc, span, matched, text, sid) in ranked:
                jobs.append((text, tuple(span), cls))
                index.append((w, uid, sc, span, matched, text, sid))
        # 复核结果缓存：open_jtalk 分词是 (句子, span, 词性) 的纯函数，同一条候选每次推送
        # 重算上万次纯属浪费（VPS 上 15684 条跑了半小时）。按三元组哈希存盘，复核规则
        # （verify_job 里那四条）变了就把下面的 "v1" bump 掉、旧缓存自动失效。
        # 先写临时文件再 os.replace：构建中途被杀也不会留下半截缓存。
        cache_path = os.path.join(BUILD, "verify_cache.json")
        try:
            vcache = json.load(open(cache_path, encoding="utf-8"))
            if not isinstance(vcache, dict):
                vcache = {}
        except Exception:
            vcache = {}

        def vkey(text, span, cls):
            return hashlib.sha256(json.dumps(["v1", text, list(span), cls], ensure_ascii=False).encode("utf-8")).hexdigest()

        oks = [None] * len(jobs)
        uniq, owners = {}, {}
        for i, (text, span, cls) in enumerate(jobs):
            k = vkey(text, span, cls)
            if k in vcache:
                oks[i] = bool(vcache[k])
            else:
                uniq.setdefault(k, (text, span, cls))
                owners.setdefault(k, []).append(i)
        if uniq:
            keys = list(uniq)
            with ProcessPoolExecutor(max_workers=os.cpu_count() or 4) as ex:
                results = list(ex.map(verify_job, [uniq[k] for k in keys], chunksize=8))
            for k, ok in zip(keys, results):
                vcache[k] = bool(ok)
                for i in owners[k]:
                    oks[i] = bool(ok)
            tmp = cache_path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(vcache, f, ensure_ascii=False)
            os.replace(tmp, cache_path)
        print(f"  复核缓存：命中 {len(jobs) - len(uniq)} / {len(jobs)} 条，未命中 {len(uniq)} 条 -> {cache_path}", file=sys.stderr, flush=True)

        # 可疑项交给本地模型：规则拒掉的（怕误伤）+ 靠假名读音匹配上的（怕同音异义词，
        # 比如 舌 匹配成「口付けをした」的 した、擦る 匹配成「昼寝をする」的 する）。
        # 没判定的沿用规则结果，模型挂了也不阻断构建。
        verdicts, asked = {}, 0
        n_reject = n_kana = n_both = 0
        if not args.no_llm:
            tasks = []
            quota_w, auto_ok, asked_w = None, 0, 0   # index 按词分组连续排列
            for (w, uid, sc, span, matched, text, sid), ok in zip(index, oks):
                if w != quota_w:
                    quota_w, auto_ok, asked_w = w, 0, 0
                surface = text[span[0]:span[1]]
                rd = readings[w]
                # 匹配片段全是假名就算可疑（含活用形：しめす → しめして；
                # 只看 surface == reading 会漏掉这种）
                kana_hit = not KANJI_RE.search(surface)
                if ok and not kana_hit:
                    auto_ok += 1
                    continue                    # 规则已经确定，不浪费调用
                # 每词的判定次数设上限（自动通过数 + 已问数够兜底就停）：模型有全局
                # 0.5s 间隔硬限（llm_judge），多问一条就多等一条，排在被选名额外
                # 的候选问了也不会被用上
                if auto_ok + asked_w >= args.max + 2:
                    continue
                asked_w += 1
                if not ok and kana_hit:
                    n_both += 1
                elif not ok:
                    n_reject += 1
                else:
                    n_kana += 1
                marked = text[:span[0]] + "【" + surface + "】" + text[span[1]:]
                prompt = EX_PROMPT.format(word="・".join(forms_of[w]), reading=rd, sent=marked)
                tasks.append((
                    task_key("ex", 2, prompt), prompt,
                    "ex:v1:%s:%s" % (bookmarks[w]["identifier"], uid),
                ))
            asked = len(tasks)
            print("  候选 %d 条：规则拒掉 %d、假名匹配 %d、两者都是 %d → 共 %d 条问模型" % (
                len(index), n_reject, n_kana, n_both, asked), file=sys.stderr, flush=True)
            verdicts = judge(tasks, recheck_stale=args.recheck_stale,
                             validate=lambda k, v: bool_field(v, "match") is not None)

        # 配额跳过没问的候选不能丢已缓存的模型判定：judge 只返回本轮问到的任务，
        # 缓存文件里旧的纠正（如「せる」是使役助动词非目标词）仍要在选句时生效
        cached_v = load_cache()
        got = collections.defaultdict(list)
        by_llm = 0
        for (w, uid, sc, span, matched, text, sid), ok in zip(index, oks):
            surface = text[span[0]:span[1]]
            marked = text[:span[0]] + "【" + surface + "】" + text[span[1]:]
            prompt = EX_PROMPT.format(word="・".join(forms_of[w]), reading=readings[w], sent=marked)
            vkey = task_key("ex", 2, prompt)
            v = verdicts.get(vkey) or cached_v.get(vkey)
            if v is None:
                # 配额跳过没问的候选：旧 key 的已有判定（如果类型合法）仍要生效
                v = cached_v.get("ex:v1:%s:%s" % (bookmarks[w]["identifier"], uid))
            vm = bool_field(v, "match")
            if vm is not None and vm != ok:
                ok = vm                          # 模型和规则不一致时以模型为准
                by_llm += 1
            if not ok:
                dropped += 1
                continue
            if len(got[w]) < args.max and not too_similar(text, [t for _, (_, _, _, t, _) in got[w]]):
                got[w].append((uid, (sc, span, matched, text, sid)))
        keep = dict(got)
        print(f"  可疑例句问模型 {asked} 条，模型改判 {by_llm} 条", file=sys.stderr, flush=True)

    out, stat = {}, collections.Counter()
    for w, ranked in keep.items():
        out[bookmarks[w]["identifier"]] = [
            {"id": uid, "ja": text, "score": round(sc, 2), "span": list(span), "matched": matched}
            for uid, (sc, span, matched, text, sid) in ranked
        ]
        stat["有例句"] += 1
        stat[f"例句数{min(len(ranked), args.max)}"] += 1
        if any(sid in zh_ids for _, (_, _, _, _, sid) in ranked):
            stat["含中文译文链接"] += 1

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    json.dump(out, open(args.out, "w", encoding="utf-8"), ensure_ascii=False)
    n = len(bookmarks)
    print(f"有例句 {stat['有例句']}/{n} ({stat['有例句']/n*100:.1f}%)，正则确认 {checked} 次，复核剔掉 {dropped} 条")
    for k, v in sorted(stat.items()):
        print(f"  {k}: {v}")
    print(f"-> {args.out}")

    import random
    random.seed(7)
    for ident in random.sample(list(out), min(8, len(out))):
        b = next(x for x in bookmarks if x["identifier"] == ident)
        print(f"\n[{b['headline']}] ({(dictinfo.get(ident) or {}).get('pos_class')})")
        for e in out[ident]:
            print("   ", e["ja"], f"(score {e['score']})")


if __name__ == "__main__":
    main()
