#!/usr/bin/env python3
"""用 open_jtalk 生成单词（和可选的例句）发音，存成 m4a。

选文本的规则：汉字表记 -> 其它异体表记 -> 假名读音，取第一个 open_jtalk
读音与书签读音一致的；都不一致就用首选表记并标记 fallback。
同时从 trace 里拿到分词结果，做成振假名 ruby。

输出:
  data/audio/words/<identifier>.m4a
  data/audio/examples/<tatoeba_id>.m4a
  data/build/audio.json   {identifier: {text, source, ruby, accent}}
"""
import argparse
import concurrent.futures as cf
import json
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import (AUDIO, BOOKMARKS, BUILD, KANJI_RE, OJT_DIC, OJT_VOICE, kata2hira, norm_headline)

OJT_BIN = "/opt/homebrew/bin/open_jtalk"
AFCONVERT = "/usr/bin/afconvert"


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


def synth(text, out_m4a, tmpdir):
    """合成一段文本，返回 (rows, 是否成功)。临时文件名跟输出走，避免多线程撞车。"""
    stem = os.path.splitext(os.path.basename(out_m4a))[0]
    wav = os.path.join(tmpdir, stem + ".wav")
    trc = os.path.join(tmpdir, stem + ".lab")
    r = subprocess.run(
        [OJT_BIN, "-x", OJT_DIC, "-m", OJT_VOICE, "-ow", wav, "-ot", trc],
        input=text.encode("utf-8"), capture_output=True,
    )
    if r.returncode != 0 or not os.path.exists(wav):
        return [], False
    rows = parse_trace(trc)
    os.makedirs(os.path.dirname(out_m4a), exist_ok=True)
    subprocess.run(
        [AFCONVERT, "-f", "m4af", "-d", "aac", "-b", "64000", wav, out_m4a],
        capture_output=True,
    )
    ok = os.path.exists(out_m4a)
    if ok and os.path.exists(wav):
        os.remove(wav)
    return rows, ok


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


def do_word(b, want, outdir, tmpdir):
    forms, reading, _ = norm_headline(b["headline"])
    want_h = kata2hira(reading)
    cands = [(f, "kanji" if i == 0 else "variant") for i, f in enumerate(forms)]
    cands.append((reading, "kana"))
    for text, src in cands:
        rows, ok = synth(text, os.path.join(outdir, "words", b["identifier"] + ".m4a"), tmpdir)
        if not ok:
            continue
        if reading_of(rows) == want_h:
            return b["identifier"], {"text": text, "source": src, "ruby": ruby_of(rows),
                                     "accent": rows[0][2] if rows else None}
    # 都不匹配：保留最后一次合成结果（若有），标记 fallback
    return b["identifier"], {"text": cands[0][0], "source": "fallback", "ruby": ruby_of(rows) if rows else [],
                             "accent": rows[0][2] if rows else None}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bookmarks", default=BOOKMARKS)
    ap.add_argument("--examples", default=None, help="examples.json，传入则也生成例句音频")
    ap.add_argument("--out-dir", default=AUDIO)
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
    with cf.ThreadPoolExecutor(args.jobs) as ex:
        futs = [ex.submit(do_word, b, None, args.out_dir, tmpdir) for b in bookmarks]
        for i, f in enumerate(cf.as_completed(futs), 1):
            ident, info = f.result()
            meta[ident] = info
            stats[info["source"]] += 1
            if i % 500 == 0:
                print(f"  单词 {i}/{len(bookmarks)}", file=sys.stderr)

    n_sent = 0
    if args.examples and os.path.exists(args.examples):
        ex = json.load(open(args.examples, encoding="utf-8"))
        sid2ja = {e["id"]: e["ja"] for lst in ex.values() for e in lst}
        todo = [(s, t) for s, t in sid2ja.items()
                if not os.path.exists(os.path.join(args.out_dir, "examples", f"{s}.m4a"))]
        print(f"例句音频：已有 {len(sid2ja)-len(todo)}，待生成 {len(todo)}", file=sys.stderr)
        with cf.ThreadPoolExecutor(args.jobs) as pool:
            for i, ok in enumerate(pool.map(
                lambda p: synth(p[1], os.path.join(args.out_dir, "examples", f"{p[0]}.m4a"), tmpdir)[1],
                todo,
            ), 1):
                n_sent += bool(ok)
                if i % 500 == 0:
                    print(f"  例句 {i}/{len(todo)}", file=sys.stderr)

    os.makedirs(os.path.dirname(args.meta), exist_ok=True)
    json.dump(meta, open(args.meta, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"单词 {len(bookmarks)}：{stats}；例句音频新增 {n_sent} -> {args.out_dir}")


if __name__ == "__main__":
    main()
