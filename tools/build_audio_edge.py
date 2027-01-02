#!/usr/bin/env python3
"""用 edge-tts 批量生成单词 / 例句音频。

  data/audio/words_edge/<identifier>.mp3
  data/audio/examples_edge/<tatoeba_id>.mp3

单词的朗读文本里带空格时（如「端 が」）是语境朗读：TTS 靠后面的助词判断读音/アクセント型，
合成后按 WordBoundary 只保留第一个词的音频（调一次音调型时用，需要 ffmpeg 裁剪）。

带缓存（已存在就跳过）、限速（并发 + 每次请求间隔）、失败退避重试，
可以随时中断再续跑。build_db.py 会优先用这里的文件，没有才回退到 open_jtalk。

  .venv/bin/python tools/build_audio_edge.py --what all
"""
import argparse
import array
import asyncio
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time

import edge_tts

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import APP_DB, AUDIO, jload, manual_example_key

VOICE = "ja-JP-NanamiNeural"
FFMPEG = shutil.which("ffmpeg")


def collect(db, what, out_dir=AUDIO, only=None):
    con = sqlite3.connect(db)
    con.row_factory = sqlite3.Row
    jobs = []
    # 被手工归档的词如果被 AI/人工改过读音（overrides 里有记录），它的详情页照样能打开、
    # 喇叭按钮也照样显示，音频就得补——只按 archived=0 过滤会让这类词改完读音永远没声音。
    ov_path = os.path.join(os.path.dirname(db), "overrides.json")
    try:
        ov_ids = set(json.load(open(ov_path, encoding="utf-8")))
    except Exception:
        ov_ids = set()
    where = "archived=0" + (" or identifier in (%s)" % ",".join("?" * len(ov_ids)) if ov_ids else "")
    params = (*ov_ids,) if ov_ids else ()
    if only:
        where = f"({where}) and identifier in ({','.join('?' * len(only))})"
        params += tuple(only)
    if what in ("words", "all"):
        for r in con.execute(
            f"select identifier, tts_text, tts_source, primary_form, reading, alt_readings from words where {where}",
            params,
        ):
            # open_jtalk 读不对的词（只能喂假名 / fallback）直接用假名读音，避免换引擎后读错
            text = r["reading"] if r["tts_source"] in ("kana", "fallback") else (r["tts_text"] or r["primary_form"])
            # 裸词不带句读时 edge-tts 会套疑问式升降调（峰在词中、词尾下坠），词的音调型被整个
            # 抹掉（「ぬの」裸读听感就是错的）；带句号才按引用调收尾。实测 F0：傘①/雨①頭高、
            # さくら/水/ぬの（平板）全部正确。edge-tts 对同文本输出确定，build 一次即缓存。
            # 文本带空格＝语境朗读（「端 が」）：后续助词让 TTS 判断对读音和アクセント型，
            # 合成后只留空格前的目标词（否则「端。」会被读成たん，裸读「はし。」音调型也是错的）。
            jobs.append(("words_edge", r["identifier"], text + "。", " " in text))
            # 异读音频（overrides.py 的约定路径 <id>.alt<N>.mp3）。merge_variants 并进来
            # 的异读带自己的文件路径且文件在——那种跳过，缺的才生成。文本就是异读假名。
            for i, a in enumerate(json.loads(r["alt_readings"] or "[]")):
                p = a.get("audio")
                if p and os.path.exists(os.path.join(out_dir, p[6:] if p.startswith("audio/") else p)):
                    continue
                jobs.append(("words_edge", f"{r['identifier']}.alt{i}", a["r"] + "。", False))
    if what in ("examples", "all"):
        seen = set()
        for ex, man in con.execute(
                f"select examples, manual from words where (has_example=1 or manual is not null) and ({where})", params):
            for e in json.loads(ex or "[]"):
                if e.get("id") and e["id"] not in seen:
                    seen.add(e["id"])
                    jobs.append(("examples_edge", str(e["id"]), e["ja"], False))
            # 手工例句（manual.examples）同样要配音：id 存的是 manual_example_key，
            # 老数据 id=None 时按文本现算，与服务端下发时找文件的算法一致
            for e in (jload(man, {}) or {}).get("examples") or []:
                if not e.get("ja"):
                    continue
                key = str(e.get("id") or manual_example_key(e["ja"]))
                if key not in seen:
                    seen.add(key)
                    jobs.append(("examples_edge", key, e["ja"], False))
    con.close()
    return jobs


def _cut_point(tmp, approx):
    """在 boundary 预算的截断点附近找能量谷（词与助词间的音节边界）。

    edge-tts 的 WordBoundary 时间戳比实际 mp3 早约 85ms（实测几个词都一致），
    直接按它剪会切在目标词最后一个假名的元音前；所以只拿它当基准，按解码后的
    RMS 局部最小值精确落刀（助词前的停顿能量谷）。"""
    pcm = subprocess.run([FFMPEG, "-v", "error", "-i", tmp, "-ac", "1", "-ar", "16000",
                          "-f", "f32le", "-"], capture_output=True, check=True).stdout
    samples = array.array("f")
    samples.frombytes(pcm)
    sr, win, hop = 16000, 320, 160
    frames = []
    for i in range(0, len(samples) - win, hop):
        seg = samples[i:i + win]
        frames.append((i / sr, (sum(v * v for v in seg) / win) ** 0.5))
    lo, hi = approx - 0.07, approx + 0.07
    cand = [f for f in frames if lo <= f[0] <= hi]
    if not cand:
        return approx
    return min(cand, key=lambda f: f[1])[0] + 0.01


async def _synth_context(text, tmp, out):
    """语境朗读：合成「端 が。」，按 WordBoundary 定位再裁掉助词，只留目标词。"""
    if not FFMPEG:
        raise RuntimeError("语境朗读需要 ffmpeg 裁剪")
    audio, end = bytearray(), None
    comm = edge_tts.Communicate(text, VOICE, boundary="WordBoundary")
    async for ch in comm.stream():
        if ch["type"] == "audio":
            audio.extend(ch["data"])
        elif ch["type"] == "WordBoundary" and end is None:
            end = (ch["offset"] + ch["duration"]) / 1e7
    if not audio or not end:
        raise RuntimeError("语境朗读没拿到词边界")
    with open(tmp, "wb") as f:
        f.write(audio)
    cut = _cut_point(tmp, end + 0.085)
    # 结尾 20ms 淡出防截断爆音；参数跟 edge 输出一致（24kHz/48kbps 单声道）
    subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-i", tmp, "-t", f"{cut:.3f}",
                    "-af", f"afade=t=out:st={max(0.0, cut - 0.02):.3f}:d=0.02",
                    "-c:a", "libmp3lame", "-b:a", "48k", "-ar", "24000", "-ac", "1", out],
                   check=True)


async def synth(text, out, sem, delay, ctx=False, retries=3):
    # 先写临时文件再原子替换：--force 原地重生成时，线上服务可能正在读同一路径，
    # 直接覆写会让某次播放拿到写了一半的 mp3（无 Cache-Control，坏文件还会被浏览器缓存住）
    tmp = out + ".tmp"
    cut = out + ".cut.mp3"
    err = "生成结果过小或为空"
    async with sem:
        for attempt in range(retries):
            try:
                if ctx:
                    await _synth_context(text, tmp, cut)
                    src = cut
                else:
                    await edge_tts.Communicate(text, VOICE).save(tmp)
                    src = tmp
                if os.path.exists(src) and os.path.getsize(src) > 500:
                    os.replace(src, out)
                    for f in (tmp, cut):
                        if os.path.exists(f):
                            os.remove(f)
                    await asyncio.sleep(delay)
                    return True
            except Exception as e:  # 网络抖动 / 限流：退避后重试
                err = repr(e)
            for f in (tmp, cut):
                if os.path.exists(f):
                    os.remove(f)
            await asyncio.sleep(delay + 3 * (attempt + 1) ** 2)
        print(f"  失败: {text[:24]!r} ({err})", flush=True)
        return False


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=APP_DB)
    ap.add_argument("--out-dir", default=AUDIO)
    ap.add_argument("--what", default="all", choices=["words", "examples", "all"])
    ap.add_argument("--concurrency", type=int, default=2)
    ap.add_argument("--delay", type=float, default=0.25, help="每次请求后的间隔（秒）")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--only", default="", help="只处理这些 identifier（逗号分隔）")
    ap.add_argument("--force", action="store_true",
                    help="已存在的也重新生成（改合成文本规则后的一次性全量刷新，配 --what words 用）")
    args = ap.parse_args()

    only = [x for x in args.only.split(",") if x]
    jobs = collect(args.db, args.what, args.out_dir, only)
    missing = []
    for sub, key, text, ctx in jobs:
        path = os.path.join(args.out_dir, sub, key + ".mp3")
        if args.force or not os.path.exists(path):
            missing.append((path, text, ctx))
    todo = missing[: args.limit] if args.limit else missing
    for sub in ("words_edge", "examples_edge"):
        os.makedirs(os.path.join(args.out_dir, sub), exist_ok=True)

    print(f"共 {len(jobs)} 条，已缓存 {len(jobs)-len(missing)}，待生成 {len(missing)}"
          + (f"（本次只跑 {len(todo)}）" if args.limit else ""), flush=True)
    if not todo:
        return
    sem = asyncio.Semaphore(args.concurrency)
    t0 = time.time()
    done = fail = 0
    tasks = [asyncio.create_task(synth(t, p, sem, args.delay, ctx)) for p, t, ctx in todo]
    for i, fut in enumerate(asyncio.as_completed(tasks), 1):
        ok = await fut
        done += ok
        fail += (not ok)
        if i % 100 == 0 or i == len(todo):
            el = time.time() - t0
            print(f"  {i}/{len(todo)}  成功 {done} 失败 {fail}  "
                  f"{el:.0f}s  {i/el:.1f} 条/秒  预计剩余 {(len(todo)-i)/(i/el)/60:.0f} 分钟", flush=True)
    print(f"完成：成功 {done}，失败 {fail}", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
