#!/usr/bin/env python3
"""AI 修复动作的持久层：data/overrides.json。

背景：words 表的内容列（reading / tts_* / ruby / accent / examples）每次构建都被 build_db
从 bookmarks.json + 构建产物重写，书签本身又每 6 小时从物書堂重新导出——直接改库里这些
列活不过下一轮构建。所以 AI 修复动作（/api/ask 的
set_reading / add_alt_reading / remove_alt_reading / set_tts_text / drop_example / add_example）记录在 overrides.json，build_db 导入完之后
套用一遍（幂等），修复才持久；执行动作时也走这里：先记录、再对线上库当场套用。
人工补录（補充待ち）写在 words.manual，异读合并写 alt_readings，这两列重导时保留，不走
overrides。

记录格式（按 identifier，只存被改的字段）：
  {"reading": "こっきょう", "tts_text": ..., "tts_source": ..., "ruby": [...], "accent": ...,
   "alt_readings": [{"r": "くにざかい", "accent": "3/5"}], "alt_removed": ["はた"],
   "drop_examples": ["2278659"], "add_examples": ["例句文本"]}

改读音的连带（容易漏的部分）：
  - open_jtalk 重新 trace 拿新读音的 tts_text / ruby / accent（不可用时退假名直读）
  - 主读音的 edge 音频（words_edge/<id>.mp3）朗读文本变了就处理掉：旧读音要保留成
    异读、且旧音频本来就是照旧读音念的（kana/fallback 来源，edge 拿到的文本=读音），
    直接改名成 <id>.alt<N>.mp3 当异读的音频，省一次合成；否则删掉等重生成
  - 异读音频按约定路径 <id>.alt<N>.mp3 由 build_audio_edge 补生成（tools 那边已支持）

用法：
  python3 tools/overrides.py --reapply   # 生成音频后重新挂路径（服务端后台调）
"""
import argparse
import json
import os
import shutil
import sqlite3
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import APP_DB, AUDIO, jdump, jload, kata2hira, manual_example_key  # noqa: E402
from build_audio import analyse, reading_of, ruby_of  # noqa: E402

PATH = os.environ.get("MONOKAKIDO_OVERRIDES") or os.path.join(os.path.dirname(APP_DB), "overrides.json")


def load():
    try:
        return json.load(open(PATH, encoding="utf-8"))
    except Exception:
        return {}


def record(ident, **fields):
    """把一次修复并进 overrides.json（不动库；套用由 apply_word/apply_all 做）。"""
    ovs = load()
    ovs.setdefault(ident, {}).update(fields)
    os.makedirs(os.path.dirname(PATH), exist_ok=True)
    with open(PATH, "w", encoding="utf-8") as f:
        json.dump(ovs, f, ensure_ascii=False, indent=1)
    return ovs[ident]


def alt_audio_path(ident, i):
    return f"audio/words_edge/{ident}.alt{i}.mp3"


def mark_example(ja, forms, reading, primary_form):
    """标出例句里目标词的 span/matched（前端高亮和 hint 替换要靠它）。
    先找表記/读音直接出现（长的优先），动词等的活用形再用 open_jtalk 分词
    对读音前缀（「休んだ」对「休む」）。找不到返回 (None, None)。"""
    for f in sorted({x for x in [*(forms or []), primary_form, reading] if x}, key=len, reverse=True):
        i = ja.find(f)
        if i >= 0:
            return [i, i + len(f)], f
    want = kata2hira(reading or "")
    if not want:
        return None, None
    tmpdir = tempfile.mkdtemp(prefix="ojt-mark-")
    try:
        rows, ok = analyse(ja, tmpdir)
    except Exception:
        rows, ok = [], False
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
    if not ok:
        return None, None
    pos = 0
    for surf, r, _ in rows:
        rd = kata2hira(r if r and r != "*" else surf)
        n = 0
        while n < len(rd) and n < len(want) and rd[n] == want[n]:
            n += 1
        if n >= max(1, min(len(rd), len(want)) - 1) and rd[:1] == want[:1]:
            return [pos, pos + len(surf)], surf
        pos += len(surf)
    return None, None


def trace_meta(forms, reading):
    """新读音的朗读元数据：候选表记挨个跑 open_jtalk，读音对上的用它；都不行假名直读。"""
    want = kata2hira(reading)
    tmpdir = tempfile.mkdtemp(prefix="ojt-fix-")
    try:
        rows = []
        for i, text in enumerate(list(forms) + [reading]):
            rows, ok = analyse(text, tmpdir)
            if ok and reading_of(rows) == want:
                return {"text": text, "source": "kanji" if i == 0 else ("variant" if i < len(forms) else "kana"),
                        "ruby": ruby_of(rows), "accent": rows[0][2] if rows else None}
        return {"text": reading, "source": "kana", "ruby": [], "accent": None}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def _word_file(audio_dir, ident, suffix=""):
    return os.path.join(audio_dir, "words_edge", f"{ident}{suffix}.mp3")


def apply_word(con, ident, ov, audio_dir=None):
    """把一条 override 套到 words 行上（build_db 和服务端动作共用）。

    异读没带 audio 的按约定路径挂（文件可能还没生成，edge 跑完就有了）；主读音的
    音频只在文件真的存在时挂，避免挂一个 404 的路径。异读和库里已有的合并而不是
    覆盖：导入不重写 alt_readings，merge_variants 后续并入的异读不能被这里冲掉。
    """
    audio_dir = audio_dir or AUDIO
    sets, vals = [], []
    for col in ("reading", "tts_text", "tts_source", "accent"):
        if col in ov:
            sets.append(f"{col}=?")
            vals.append(ov[col])
    if "ruby" in ov:
        sets.append("ruby=?")
        vals.append(jdump(ov["ruby"]))
    if "alt_readings" in ov or "alt_removed" in ov:
        cur = jload(con.execute(
            "select alt_readings from words where identifier=?", (ident,)).fetchone()[0], [])
        removed = {str(r) for r in ov.get("alt_removed", [])}
        by_r = {a["r"]: a for a in cur if a.get("r") and a["r"] not in removed}
        for i, a in enumerate(ov.get("alt_readings", [])):
            if a.get("r") in removed:
                continue
            a = dict(a)
            a.setdefault("audio", alt_audio_path(ident, i))
            old = by_r.get(a["r"])
            # 同一个读音：留信息全的那个（merge_variants 并进来的带真音频路径，优先）
            by_r[a["r"]] = a if old is None or (not old.get("audio") and a.get("audio")) else old
        alt = list(by_r.values())
        sets.append("alt_readings=?")
        vals.append(jdump(alt) if alt else None)
    if "drop_examples" in ov or "add_examples" in ov:
        drop = {str(x) for x in ov.get("drop_examples", [])}
        row = con.execute("select examples, forms, primary_form, reading from words where identifier=?",
                          (ident,)).fetchone()
        ex = jload(row[0], [])
        have = {str(e.get("id")) for e in ex}
        for ja in ov.get("add_examples", []):
            ja = (ja or "").strip()
            key = manual_example_key(ja) if ja else ""
            if not ja:
                continue
            if key not in have:
                span, matched = mark_example(ja, jload(row[1], []), row[3], row[2])
                ex.append({"id": key, "ja": ja, "score": None, "span": span, "matched": matched})
                have.add(key)
            else:
                # 已有条目（之前构建/动作加的）缺高亮标记的补上（幂等，重放也修好旧数据）
                for e in ex:
                    if str(e.get("id")) == key and not e.get("matched"):
                        span, matched = mark_example(ja, jload(row[1], []), row[3], row[2])
                        e["span"], e["matched"] = span, matched
        ex = [e for e in ex if str(e.get("id")) not in drop]
        sets += ["examples=?", "has_example=?"]
        vals += [jdump(ex), int(bool(ex))]
    if "reading" in ov or "tts_text" in ov:
        sets.append("audio=?")
        vals.append(f"audio/words_edge/{ident}.mp3" if os.path.exists(_word_file(audio_dir, ident)) else None)
    if not sets:
        return
    con.execute(
        f"update words set {', '.join(sets)} where identifier=?",
        (*vals, ident),
    )


def apply_all(con, audio_dir=None):
    """build_db 导入完之后套用全部 overrides。返回套了几条。"""
    ovs = load()
    n = 0
    for ident, ov in sorted(ovs.items()):
        if con.execute("select 1 from words where identifier=?", (ident,)).fetchone():
            apply_word(con, ident, ov, audio_dir)
            n += 1
    return n


def set_reading(con, ident, reading, audio_dir=None):
    """改主读音：重取 meta、旧读音挪进异读、音频善后、记录 + 当场套用。

    旧读音追加在异读列表末尾（不是开头）：异读音频按序号命名，插队会让已有
    异读的约定路径整体漂移。返回给用户看的结果说明。
    """
    audio_dir = audio_dir or AUDIO
    con.row_factory = sqlite3.Row
    row = con.execute("select * from words where identifier=?", (ident,)).fetchone()
    if row is None:
        raise KeyError(ident)
    reading = kata2hira(reading)
    old = row["reading"]
    if reading == old:
        return False, f"読み方はすでに「{old}」です"
    forms = jload(row["forms"], []) or [row["primary_form"]]
    meta = trace_meta(forms, reading)
    alt = [a for a in jload(row["alt_readings"], []) if a.get("r") not in (reading, old)]
    keep_old = bool(old) and old != reading
    if keep_old:
        alt.append({"r": old, "accent": row["accent"]})
    # 音频善后：旧主音频文件内容是旧读音朗读。要保留旧读音且文本确定是旧读音
    # （kana/fallback 来源时 edge 拿到的文本=读音本身）→ 改名当异读音频；否则删掉。
    old_file = _word_file(audio_dir, ident)
    if os.path.exists(old_file):
        if keep_old and row["tts_source"] in ("kana", "fallback"):
            os.rename(old_file, _word_file(audio_dir, ident, f".alt{len(alt) - 1}"))
        else:
            os.remove(old_file)
    ov = record(ident, reading=reading, tts_text=meta["text"], tts_source=meta["source"],
                ruby=meta["ruby"], accent=meta["accent"], alt_readings=alt)
    apply_word(con, ident, ov, audio_dir)
    out = f"読み方を「{reading}」に修正"
    if keep_old:
        out += f"（旧読み「{old}」は異読として残ります）"
    return True, out


def add_alt_reading(con, ident, reading, audio_dir=None):
    """补一个异读（带发音，音频由 edge 按约定路径生成）。"""
    con.row_factory = sqlite3.Row
    row = con.execute("select reading, alt_readings from words where identifier=?", (ident,)).fetchone()
    if row is None:
        raise KeyError(ident)
    reading = kata2hira(reading)
    alt = jload(row["alt_readings"], [])
    if reading == row["reading"] or any(a.get("r") == reading for a in alt):
        return False, f"「{reading}」はすでに登録されています"
    alt.append({"r": reading})
    removed = [r for r in load().get(ident, {}).get("alt_removed", []) if r != reading]
    ov = record(ident, alt_readings=alt, alt_removed=removed)
    apply_word(con, ident, ov, audio_dir)
    return True, f"異読「{reading}」を追加しました"


def remove_alt_reading(con, ident, reading, audio_dir=None):
    """删除一个异读（朗读音频文件保留，只从卡片上拿掉）。"""
    con.row_factory = sqlite3.Row
    row = con.execute("select alt_readings from words where identifier=?", (ident,)).fetchone()
    if row is None:
        raise KeyError(ident)
    reading = kata2hira(reading)
    alt = jload(row["alt_readings"], [])
    if not any(a.get("r") == reading for a in alt):
        return False, f"異読「{reading}」は登録されていません"
    removed = load().get(ident, {}).get("alt_removed", [])
    if reading not in removed:
        removed.append(reading)
    ov = record(ident, alt_removed=removed)
    apply_word(con, ident, ov, audio_dir)
    return True, f"異読「{reading}」を削除しました"


def set_tts_text(con, ident, text, audio_dir=None):
    """指定单词音频的朗读文本（如 TTS 把 畑 读成 はた，改成假名 はたけ；音调不对时写
    「端 が」这样的语境文本，build_audio_edge 合成后只留空格前的目标词），音频由服务端
    动作同步重新合成（app/server.py 的 ensure_audio）。"""
    text = (text or "").strip()
    if not text:
        raise ValueError("朗读文本为空")
    con.row_factory = sqlite3.Row
    if con.execute("select 1 from words where identifier=?", (ident,)).fetchone() is None:
        raise KeyError(ident)
    audio_dir = audio_dir or AUDIO
    old_file = _word_file(audio_dir, ident)
    if os.path.exists(old_file):
        os.remove(old_file)
    ov = record(ident, tts_text=text, tts_source="custom")
    apply_word(con, ident, ov, audio_dir)
    return True, f"発音の朗読テキストを「{text}」に変更しました"


def drop_example(con, ident, ex_id, audio_dir=None):
    """删一条例句（按例句 id，片段 id 带 +f 序号也原样匹配）。"""
    row = con.execute("select examples from words where identifier=?", (ident,)).fetchone()
    if row is None:
        raise KeyError(ident)
    ex = jload(row[0], [])
    target = next((e for e in ex if str(e.get("id")) == str(ex_id)), None)
    if target is None:
        return False, f"例文 {ex_id} が見つかりません"
    drop = load().get(ident, {}).get("drop_examples", [])
    if str(ex_id) not in [str(x) for x in drop]:
        drop.append(str(ex_id))
    ov = record(ident, drop_examples=drop)
    apply_word(con, ident, ov, audio_dir)
    return True, f"例文（{ex_id}）を削除しました：「{target.get('ja', '')}」"


def add_example(con, ident, ja, audio_dir=None):
    """添加一条手工例句（音频由后台按手动例句同一套哈希键生成）。"""
    ja = (ja or "").strip()
    if not ja:
        raise ValueError("例句为空")
    row = con.execute("select examples from words where identifier=?", (ident,)).fetchone()
    if row is None:
        raise KeyError(ident)
    key = manual_example_key(ja)
    ex = jload(row[0], [])
    if any(str(e.get("id")) == key or e.get("ja") == ja for e in ex):
        return False, "同じ例文がすでにあります"
    ovs = load().get(ident, {})
    adds = list(ovs.get("add_examples", []))
    if ja not in adds:
        adds.append(ja)
    drop = [x for x in ovs.get("drop_examples", []) if str(x) != key]
    ov = record(ident, add_examples=adds, drop_examples=drop)
    apply_word(con, ident, ov, audio_dir)
    return True, f"例文（{key}）を追加しました：「{ja}」"


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=APP_DB)
    ap.add_argument("--audio-dir", default=AUDIO)
    ap.add_argument("--reapply", action="store_true",
                    help="把 overrides.json 重新套到库上（音频生成后挂路径用）")
    a = ap.parse_args()
    if a.reapply:
        con = sqlite3.connect(a.db)
        n = apply_all(con, a.audio_dir)
        con.commit()
        con.close()
        print(f"overrides 套用 {n} 条")
