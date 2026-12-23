#!/usr/bin/env python3
"""把「辞書 by 物書堂」(大辞泉) 的收藏夹导出成 CSV / JSON / TSV。

数据来源：
  ~/Library/Containers/jp.monokakido.Dictionaries/Data/Library/Application Support/
      jp.monokakido.Dictionaries/UserData.sqlite          (Core Data: 书签+历史)
  ~/Library/Group Containers/group.jp.monokakido.Dictionaries/Library/Application Support/
      com.dictionarystore/dictionaries/DAIJISEN2/Contents/Shogakukan-DJS/headline/
      headline.headlinestore / short-headline.headlinestore  (id -> 见出し)

headlinestore 格式（小端）:
  header: u32 magic, u32 version, u32 count, u32 headerSize, u32 dataOffset, u32 recordSize(24)
  table : count 条 (u64 key, u64 strOffset, u64 flags)
          key = entryId，若为子条目(成句等)则 key = (subId << 32) | entryId
          strOffset 相对 dataOffset，UTF-16LE、\0\0 结尾
"""
import argparse
import csv
import datetime as dt
import json
import os
import sqlite3
import struct

CONTAINER = os.path.expanduser("~/Library/Containers/jp.monokakido.Dictionaries/Data")
GROUP = os.path.expanduser("~/Library/Group Containers/group.jp.monokakido.Dictionaries")
DB = os.path.join(CONTAINER, "Library/Application Support/jp.monokakido.Dictionaries/UserData.sqlite")
DICT_ROOT = os.path.join(GROUP, "Library/Application Support/com.dictionarystore/dictionaries")
CORE_DATA_EPOCH = 978307200  # 2001-01-01 UTC


def load_headlines(path):
    data = open(path, "rb").read()
    count, hsize, dataoff, recsz = struct.unpack_from("<4I", data, 8)
    out = {}
    for k in range(count):
        key, off, _flags = struct.unpack_from("<QQQ", data, hsize + k * recsz)
        end = off
        while data[dataoff + end:dataoff + end + 2] != b"\x00\x00":
            end += 2
        out[key] = data[dataoff + off:dataoff + end].decode("utf-16-le", "replace")
    return out


def find_dict_dir():
    for name in sorted(os.listdir(DICT_ROOT)):
        p = os.path.join(DICT_ROOT, name, "Contents")
        if not os.path.isdir(p):
            continue
        for sub in os.listdir(p):
            hl = os.path.join(p, sub, "headline")
            if os.path.isdir(hl):
                return hl
    raise SystemExit("找不到 headlinestore 目录")


def parse_identifier(ident):
    """'273707-0000-0073' -> (entry_id, sub_id, dict_id)"""
    parts = ident.split("-")
    entry = int(parts[0])
    sub = int(parts[1], 16) if len(parts) > 1 else 0
    dic = int(parts[2], 16) if len(parts) > 2 else 0
    return entry, sub, dic


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--outdir", default=os.path.dirname(os.path.abspath(__file__)))
    ap.add_argument("--db", default=DB)
    ap.add_argument("--dict-dir", default=None)
    args = ap.parse_args()

    hl_dir = args.dict_dir or find_dict_dir()
    long_hl = load_headlines(os.path.join(hl_dir, "headline.headlinestore"))
    short_hl = load_headlines(os.path.join(hl_dir, "short-headline.headlinestore"))

    # 复制 sqlite(+wal/shm) 出来再读，避免动到 app 正在用的库
    tmp = os.path.join(args.outdir, ".UserData.copy.sqlite")
    import shutil
    shutil.copyfile(args.db, tmp)
    for suf in ("-wal", "-shm"):
        if os.path.exists(args.db + suf):
            shutil.copyfile(args.db + suf, tmp + suf)

    con = sqlite3.connect(tmp)
    rows = con.execute(
        "select ZIDENTIFIER, ZFOLDERNAME, ZDATE, ZNOTE, ZREMOVED from ZBOOKMARK order by ZDATE desc"
    ).fetchall()
    con.close()
    for suf in ("", "-wal", "-shm"):
        try:
            os.remove(tmp + suf)
        except OSError:
            pass

    records, missing = [], 0
    for ident, folder_key, zdate, note, removed in rows:
        if removed:
            continue
        entry, sub, dic = parse_identifier(ident)
        key = entry if sub == 0 else (sub << 32) | entry
        head = long_hl.get(key)
        if head is None:
            missing += 1
            head = ""
        short = short_hl.get(key, "")
        # 长见出し里 {hyoki-s} 是表记分隔符
        display = head.replace("{hyoki-s}", "・")
        reading = display.split("【")[0] if "【" in display else display
        kanji = display.split("【", 1)[1].rstrip("】") if "【" in display else ""
        ts = dt.datetime.fromtimestamp(zdate + CORE_DATA_EPOCH)
        folder = "分類なし" if folder_key == "__DEFAULT__" else folder_key
        records.append(
            {
                "folder": folder,
                "headline": display,
                "reading": reading,
                "kanji": kanji,
                "short": short,
                "note": note or "",
                "date": ts.strftime("%Y-%m-%d %H:%M:%S"),
                "identifier": ident,
            }
        )

    os.makedirs(args.outdir, exist_ok=True)
    csv_path = os.path.join(args.outdir, "bookmarks.csv")
    with open(csv_path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=list(records[0].keys()))
        w.writeheader()
        w.writerows(records)

    json_path = os.path.join(args.outdir, "bookmarks.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(records, f, ensure_ascii=False, indent=1)

    from collections import Counter
    print(f"导出 {len(records)} 条 -> {csv_path}")
    print(f"未解析 {missing} 条")
    for k, v in Counter(r["folder"] for r in records).most_common():
        print(f"  {k}: {v}")


if __name__ == "__main__":
    main()
