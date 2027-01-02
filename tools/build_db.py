#!/usr/bin/env python3
"""把书签 + 词典内容 + 例句 + 音频汇总进 data/app.db。

增量：按 identifier upsert，保留复习状态（cards）、复习日志（reviews）、
人工补的内容（words.manual）。书签里消失的词只标 archived，
不删数据。
"""
import argparse
import datetime as dt
import json
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import APP_DB, AUDIO, BOOKMARKS, BUILD, ensure_column, jdump, jload, norm_headline
import overrides

SCHEMA = """
CREATE TABLE IF NOT EXISTS words (
  identifier   TEXT PRIMARY KEY,
  headline     TEXT NOT NULL,
  reading      TEXT NOT NULL,
  kanji        TEXT NOT NULL DEFAULT '',
  forms        TEXT NOT NULL,
  primary_form TEXT NOT NULL,
  has_kanji    INTEGER NOT NULL DEFAULT 0,
  tts_text     TEXT,
  tts_source   TEXT,
  ruby         TEXT,
  accent       TEXT,
  audio        TEXT,
  entry_id     INTEGER,
  match_kind   TEXT,
  pos_class    TEXT,
  freq_rank    INTEGER,
  jlpt         TEXT,
  is_common    INTEGER,
  senses       TEXT,
  jpn_defs     TEXT,
  extras       TEXT,
  examples     TEXT,
  manual       TEXT,
  status       TEXT NOT NULL DEFAULT 'ok',
  has_example  INTEGER NOT NULL DEFAULT 0,
  has_jpn_def  INTEGER NOT NULL DEFAULT 0,
  archived     INTEGER NOT NULL DEFAULT 0,
  archive_reason TEXT,
  alt_readings  TEXT,
  added_at     TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS words_freq ON words(freq_rank);
CREATE INDEX IF NOT EXISTS words_archived ON words(archived);

CREATE TABLE IF NOT EXISTS cards (
  identifier     TEXT PRIMARY KEY REFERENCES words(identifier),
  state          INTEGER NOT NULL DEFAULT 0,
  step           INTEGER,
  stability      REAL,
  difficulty     REAL,
  elapsed_days   REAL,
  scheduled_days REAL,
  reps           INTEGER NOT NULL DEFAULT 0,
  lapses         INTEGER NOT NULL DEFAULT 0,
  due            TEXT,
  last_review    TEXT,
  suspended      INTEGER NOT NULL DEFAULT 0,
  introduced_at  TEXT
);
CREATE INDEX IF NOT EXISTS cards_due ON cards(due);

CREATE TABLE IF NOT EXISTS reviews (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  identifier   TEXT NOT NULL,
  rating       INTEGER NOT NULL,
  mode         TEXT NOT NULL,
  duration_ms  INTEGER,
  reviewed_at  TEXT NOT NULL,
  state_before TEXT,
  state_after  TEXT,
  answer       TEXT
);
CREATE INDEX IF NOT EXISTS reviews_ident ON reviews(identifier);

CREATE TABLE IF NOT EXISTS imports (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ran_at   TEXT NOT NULL,
  total    INTEGER,
  added    INTEGER,
  updated  INTEGER,
  archived INTEGER,
  note     TEXT
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

# upsert 时要写的列（不含 identifier / manual / created_at / archived / archive_reason / alt_readings——
# 后几列重导时保留，archive_reason 的 manual/duplicate 归档也由 write_word 维持）
UPDATE_COLS = [
    "headline", "reading", "kanji", "forms", "primary_form", "has_kanji",
    "tts_text", "tts_source", "ruby", "accent", "audio", "entry_id", "match_kind",
    "pos_class", "freq_rank", "jlpt", "is_common", "senses", "jpn_defs", "extras",
    "examples", "status", "has_example", "has_jpn_def", "added_at", "updated_at",
]
INSERT_COLS = ["identifier"] + UPDATE_COLS + ["manual", "archived", "archive_reason", "created_at"]


def resolve_audio(ident, ex, audio_dir):
    """给例句挂音频路径（edge 优先、m4a 回退）、返回单词音频路径（都没有为 None）。"""
    for e in ex:
        if os.path.exists(os.path.join(audio_dir, "examples_edge", f"{e['id']}.mp3")):
            e["audio"] = f"audio/examples_edge/{e['id']}.mp3"
        elif os.path.exists(os.path.join(audio_dir, "examples", f"{e['id']}.m4a")):
            e["audio"] = f"audio/examples/{e['id']}.m4a"
    # 优先用 edge-tts 的音频，没有再回退到 open_jtalk
    if os.path.exists(os.path.join(audio_dir, "words_edge", f"{ident}.mp3")):
        return f"audio/words_edge/{ident}.mp3"
    if os.path.exists(os.path.join(audio_dir, "words", f"{ident}.m4a")):
        return f"audio/words/{ident}.m4a"
    return None


def word_row(b, forms, reading, has_kanji, d, am, ex, audio, now):
    """书签行 + 词典/例句/音频元数据 -> words 表的一行（UPDATE_COLS/INSERT_COLS 的值）。"""
    # 汉字だけの見出し（アプリ内追加した詞など）は norm_headline の reading が漢字のままになるため、
    # open_jtalk の朗読テキスト（仮名）があればそちらを読みにする
    if am.get("text") and any('\u4e00' <= ch <= '\u9fff' for ch in reading) \
            and not any('\u4e00' <= ch <= '\u9fff' for ch in am["text"]):
        reading = am["text"]
    return {
        "identifier": b["identifier"],
        "headline": b["headline"],
        "reading": reading,
        "kanji": b.get("kanji", ""),
        "forms": jdump(forms),
        "primary_form": forms[0] if forms else b["headline"],
        "has_kanji": int(has_kanji),
        "tts_text": am.get("text"),
        "tts_source": am.get("source"),
        "ruby": jdump(am.get("ruby")),
        "accent": am.get("accent"),
        "audio": audio,
        "entry_id": d.get("entry_id"),
        "match_kind": d.get("match"),
        "pos_class": d.get("pos_class"),
        "freq_rank": d.get("freq_rank"),
        "jlpt": d.get("jlpt"),
        "is_common": int(bool(d.get("is_common"))) if d.get("entry_id") else None,
        "senses": jdump(d.get("senses")),
        "jpn_defs": jdump(d.get("jpn_defs")),
        "extras": jdump(d.get("extras")),
        "examples": jdump(ex),
        "status": "ok" if d.get("entry_id") else "no_dict",
        "has_example": int(bool(ex)),
        "has_jpn_def": int(bool(d.get("jpn_defs"))),
        "added_at": b.get("date"),
        "updated_at": now,
    }


def write_word(con, v, is_known, now):
    """按 identifier upsert：新词插入并建卡，已有词更新（手工/合并归档的状态保留）。返回是否新增。"""
    if is_known:
        # 人工补过内容的词（manual 列不覆盖），status 不能被重导打回 no_dict，否则
        # 首页计数与補充待ち一覧会反复出现已补的词
        man = jload((con.execute(
            "select manual from words where identifier=:identifier", v).fetchone() or [None])[0], {})
        if man.get("senses"):
            v["status"] = "ok"
        if man.get("jpn_defs"):
            v["has_jpn_def"] = 1
        sets = ", ".join(f"{c}=:{c}" for c in UPDATE_COLS)
        # 手工归档的词保持归档；其余（自动归档过 / 恢复过）重新激活
        con.execute(
            f"UPDATE words SET {sets}, "
            f"archived=(case when archive_reason in ('manual','duplicate') then 1 else 0 end), "
            f"archive_reason=(case when archive_reason in ('manual','duplicate','restored') then archive_reason else null end) "
            f"WHERE identifier=:identifier", v)
        return False
    v.update({"manual": None, "archived": 0, "archive_reason": None, "created_at": now})
    cols = ", ".join(INSERT_COLS)
    marks = ", ".join(f":{c}" for c in INSERT_COLS)
    con.execute(f"INSERT INTO words ({cols}) VALUES ({marks})", v)
    con.execute("INSERT OR IGNORE INTO cards (identifier) VALUES (?)", (v["identifier"],))
    return True


def archive_missing(con, known, seen, now):
    """书签里消失的词标 archived='missing'（手工归档/恢复过的跳过），返回归档条数。"""
    archived = 0
    for ident in known - seen:
        reason = con.execute(
            "select archive_reason from words where identifier=?", (ident,)
        ).fetchone()[0]
        if reason in ("manual", "restored"):
            continue   # 用户手工归档或恢复过，不动
        con.execute(
            "UPDATE words SET archived=1, archive_reason='missing', updated_at=? WHERE identifier=?",
            (now, ident),
        )
        archived += 1
    return archived


def print_import_stats(con, total, added, updated, archived, db_path):
    def one(sql):
        return con.execute(sql).fetchone()[0]

    q_zh = "select count(*) from words where senses not in ('[]','null') and archived=0"
    print(f"书签 {total}：新增 {added}，更新 {updated}，归档 {archived}")
    print(f"  有中文释义 {one(q_zh)}")
    print(f"  有日文释义 {one('select count(*) from words where has_jpn_def=1 and archived=0')}")
    print(f"  有例句     {one('select count(*) from words where has_example=1 and archived=0')}")
    print(f"  有单词音频 {one('select count(*) from words where audio is not null and archived=0')}")
    print(f"  有词频     {one('select count(*) from words where freq_rank is not null and archived=0')}")
    print(f"  未匹配     {one('select count(*) from words where status=\'no_dict\' and archived=0')}")
    print(f"  卡片       {one('select count(*) from cards')}")
    print(f"-> {db_path}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bookmarks", default=BOOKMARKS)
    ap.add_argument("--dict", default=os.path.join(BUILD, "dict.json"))
    ap.add_argument("--examples", default=os.path.join(BUILD, "examples.json"))
    ap.add_argument("--audio-meta", default=os.path.join(BUILD, "audio.json"))
    ap.add_argument("--audio-dir", default=AUDIO)
    ap.add_argument("--db", default=APP_DB)
    args = ap.parse_args()

    bookmarks = json.load(open(args.bookmarks, encoding="utf-8"))
    dictinfo = json.load(open(args.dict, encoding="utf-8")) if os.path.exists(args.dict) else {}
    examples = json.load(open(args.examples, encoding="utf-8")) if os.path.exists(args.examples) else {}
    audiometas = json.load(open(args.audio_meta, encoding="utf-8")) if os.path.exists(args.audio_meta) else {}

    os.makedirs(os.path.dirname(args.db), exist_ok=True)
    con = sqlite3.connect(args.db)
    con.execute("pragma journal_mode=wal")
    con.executescript(SCHEMA)
    ensure_column(con, "archive_reason")   # 老库补列
    ensure_column(con, "alt_readings")      # 异读合并（tools/merge_variants.py）写进来
    now = dt.datetime.now().isoformat(timespec="seconds")
    known = {r[0] for r in con.execute("select identifier from words")}
    seen, added, updated = set(), 0, 0

    for b in bookmarks:
        ident = b["identifier"]
        seen.add(ident)
        forms, reading, has_kanji = norm_headline(b["headline"])
        d = dictinfo.get(ident) or {}
        am = audiometas.get(ident) or {}
        ex = [dict(e) for e in (examples.get(ident) or [])]
        audio = resolve_audio(ident, ex, args.audio_dir)
        v = word_row(b, forms, reading, has_kanji, d, am, ex, audio, now)
        if write_word(con, v, ident in known, now):
            added += 1
        else:
            updated += 1

    archived = archive_missing(con, known, seen, now)
    # 导入后套用 overrides：不这样会被上面的重导冲掉。幂等；主读音音频只在文件存在时挂路径。
    fixed = overrides.apply_all(con, args.audio_dir)
    if fixed:
        print(f"  修复套用 {fixed} 条（overrides.json）")
    con.execute(
        "INSERT INTO imports (ran_at,total,added,updated,archived,note) VALUES (?,?,?,?,?,?)",
        (now, len(bookmarks), added, updated, archived, None),
    )
    con.commit()
    print_import_stats(con, len(bookmarks), added, updated, archived, args.db)


if __name__ == "__main__":
    main()
