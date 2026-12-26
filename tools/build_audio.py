#!/usr/bin/env python3
"""用 open_jtalk 取每个词的读音元数据（不合成音频）。

open_jtalk 跑一遍会输出 trace（分词 + 读音 + 音调），我们要的是那个：
  text / source   edge-tts 朗读用哪个表记（VPS 上生成音频时读）
  ruby            单词层的振假名
  accent          音调（备用）
音频本身由 VPS 上的 edge-tts 生成（tools/build_audio_edge.py），这里不再写 m4a。

选文本的规则：汉字表记 -> 其它异体表记 -> 假名读音，取第一个 open_jtalk
读音与书签读音一致的；都不一致就用首选表记并标记 fallback。

输出:
  data/build/audio.json   {identifier: {text, source, ruby, accent, _sig}}
  _sig 是 headline 的哈希（sig_of），meta 里有且未变就跳过 trace；规则/open_jtalk 变了 bump "v1"。
"""
import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import BOOKMARKS, BUILD, KANJI_RE, OJT_BIN, OJT_DIC, OJT_VOICE, kata2hira, norm_headline


def parse_trace(path):
    """返回 [(surface, reading, accent_field)]"""
    rows, inside = [], False
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            line = line.rstrip("\n")
            if line.startswith("[Text analysis result]"):
                inside = True
                continue
            if line.startswith("[Output label]"):
                break
            if inside and line.strip():
                p = line.split(",")
                if len(p) >= 11:
                    rows.append((p[0], p[8], p[10]))
    return rows


def analyse(text, tmpdir):
    """跑一遍 open_jtalk（音频丢到 /dev/null），返回 trace 里的分词结果。"""
    trc = os.path.join(tmpdir, uuid.uuid4().hex + ".lab")
    r = subprocess.run(
        [OJT_BIN, "-x", OJT_DIC, "-m", OJT_VOICE, "-ow", "/dev/null", "-ot", trc],
        input=text.encode("utf-8"), capture_output=True,
    )
    if r.returncode != 0 or not os.path.exists(trc):
        return [], False
    rows = parse_trace(trc)
    os.remove(trc)
    return rows, bool(rows)


def reading_of(rows):
    return kata2hira("".join(r if r and r != "*" else s for s, r, _ in rows))


def ruby_of(rows):
    """只给含汉字的片段加振假名；纯假名/片假名片段原样输出。"""
    out = []
    for s, r, _ in rows:
        if r and r != "*" and KANJI_RE.search(s) and kata2hira(r) != s:
            out.append({"t": s, "r": kata2hira(r)})
        else:
            out.append({"t": s})
    return out


def do_word(b, tmpdir):
    forms, reading, _ = norm_headline(b["headline"])
    want_h = kata2hira(reading)
    cands = [(f, "kanji" if i == 0 else "variant") for i, f in enumerate(forms)]
    cands.append((reading, "kana"))
    rows = []
    for text, src in cands:
        rows, ok = analyse(text, tmpdir)
        if not ok:
            continue
        if reading_of(rows) == want_h:
            return b["identifier"], {"text": text, "source": src, "ruby": ruby_of(rows),
                                     "accent": rows[0][2] if rows else None}
    # 都不匹配：用首选表记，标记 fallback
    return b["identifier"], {"text": cands[0][0], "source": "fallback", "ruby": ruby_of(rows) if rows else [],
                             "accent": rows[0][2] if rows else None}


def sig_of(b):
    # trace 结果是 headline 的纯函数；签名变了才需要重算（规则/open_jtalk 变了就 bump "v1"）。
    return hashlib.sha256(("v1|" + b["headline"]).encode("utf-8")).hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bookmarks", default=BOOKMARKS)
    ap.add_argument("--meta", default=os.path.join(BUILD, "audio.json"))
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    bookmarks = json.load(open(args.bookmarks, encoding="utf-8"))
    if args.limit:
        bookmarks = bookmarks[: args.limit]
    meta = json.load(open(args.meta, encoding="utf-8")) if os.path.exists(args.meta) else {}

    tmpdir = tempfile.mkdtemp(prefix="ojt-")
    stats = {"kanji": 0, "variant": 0, "kana": 0, "fallback": 0}
    # meta 里存了 _sig 的词跳过重算：没变的 headline 重复跑 trace 纯烧 CPU
    # （VPS 上数千个词要十几分钟）。旧 meta 没有 _sig，首次运行全量重算后生效。
    todo = []
    for b in bookmarks:
        sig = sig_of(b)
        info = meta.get(b["identifier"]) or {}
        if info.get("_sig") == sig and "text" in info and "ruby" in info:
            stats[info.get("source", "fallback")] += 1
        else:
            todo.append((b, sig))
    if todo:
        with cf.ThreadPoolExecutor(args.jobs) as ex:
            futs = {ex.submit(do_word, b, tmpdir): sig for b, sig in todo}
            for i, f in enumerate(cf.as_completed(futs), 1):
                ident, info = f.result()
                info["_sig"] = futs[f]
                meta[ident] = info
                stats[info["source"]] += 1
                if i % 500 == 0:
                    print(f"  单词 {i}/{len(todo)}", file=sys.stderr)
    print(f"  缓存跳过 {len(bookmarks) - len(todo)}/{len(bookmarks)}（meta 里 _sig 未变）", file=sys.stderr)
    shutil.rmtree(tmpdir, ignore_errors=True)

    os.makedirs(os.path.dirname(args.meta), exist_ok=True)
    json.dump(meta, open(args.meta, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"单词 {len(bookmarks)}：{stats} -> {args.meta}")


if __name__ == "__main__":
    main()
