#!/usr/bin/env python3
"""给线上库做一致性快照（备份），保留最近 N 天。

  python3 tools/backup_db.py [--keep 7]

线上库在 VPS 上（手机产生的复习记录都在那），所以备份也跑在 VPS 上，
由 systemd timer 每天调一次。
"""
import argparse
import datetime as dt
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import APP_DB  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--db", default=APP_DB)
ap.add_argument("--out-dir", default=os.path.join(os.path.dirname(APP_DB), "backup"))
ap.add_argument("--keep", type=int, default=7)
a = ap.parse_args()

os.makedirs(a.out_dir, exist_ok=True)
out = os.path.join(a.out_dir, f"app-{dt.date.today():%Y%m%d}.db")
src = sqlite3.connect(a.db)
dst = sqlite3.connect(out)
src.backup(dst)          # 在线快照，不用停服务
dst.close()
src.close()
print(f"备份 -> {out}（{os.path.getsize(out) / 1e6:.1f} MB）", flush=True)

old = sorted(f for f in os.listdir(a.out_dir) if f.startswith("app-") and f.endswith(".db"))
for f in (old[: -a.keep] if a.keep > 0 else old):
    os.remove(os.path.join(a.out_dir, f))
    print("删除旧备份", f, flush=True)
