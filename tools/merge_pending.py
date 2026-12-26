#!/usr/bin/env python3
"""把本机的直接追加清单合并进 bookmarks.json（在 VPS 上随构建管线跑）。

追加动作发生在 /api/add-word，清单在 data/pending_additions.json；
sync.py push 时在 VPS 构建前先跑本脚本：按 identifier 与見出しで去重后追加到
bookmarks.json，之后 build_dict / build_examples / build_audio 照常补齐内容。
清单不删除：导出覆盖 bookmarks.json 后再合并也能靠去重幂等补回（用户从词典里删掉的词除外）。
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from common import BOOKMARKS  # noqa: E402

PENDING = os.path.join(ROOT, "data", "pending_additions.json")


def merge_into(bookmarks_path, pending_path):
    """pending 清单合并进 bookmarks 文件，返回新增条数。identifier 与見出しの両方で去重。"""
    if not os.path.exists(pending_path):
        return 0
    try:
        pending = json.load(open(pending_path, encoding="utf-8"))
        bookmarks = json.load(open(bookmarks_path, encoding="utf-8"))
    except Exception as e:
        print(f"merge_pending: 读取失败，跳过（{e}）")
        return 0
    ids = {b["identifier"] for b in bookmarks}
    heads = {b["headline"].split("【")[0] for b in bookmarks}
    added = 0
    for it in pending:
        text, ident = it.get("text", ""), it.get("identifier", "")
        if not text or not ident or ident in ids or text in heads:
            continue
        kanji = text if any(0x4E00 <= ord(ch) <= 0x9FFF for ch in text) else ""
        bookmarks.append({
            "folder": "",
            "headline": text,
            "reading": text,
            "kanji": kanji,
            "short": text,
            "note": "",
            "date": (it.get("at") or "")[:19].replace("T", " "),
            "identifier": ident,
        })
        ids.add(ident)
        heads.add(text)
        added += 1
    if added:
        # 临时文件 + 原子替换：bookmarks.json 可能是 root 属主（rsync 推来的）时，mk 也能靠目录写权限替换成功
        tmp = bookmarks_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(bookmarks, f, ensure_ascii=False, indent=1)
        os.replace(tmp, bookmarks_path)
    return added


def main():
    added = merge_into(BOOKMARKS, PENDING)
    print(f"merge_pending: 合并直接追加的词 {added} 条")


if __name__ == "__main__":
    main()
