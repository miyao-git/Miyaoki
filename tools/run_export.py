#!/usr/bin/env python3
"""定时任务入口：导出书签 + 增量构建。

由 launchd 直接用 python 调起（不经过 /bin/sh），这样给完全磁盘访问权限时
只需要授权这一个解释器。
"""
import datetime as dt
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = os.path.join(ROOT, ".venv", "bin", "python")


def run(title, args):
    print(f"=== {dt.datetime.now():%F %T} {title} ===", flush=True)
    subprocess.run([PY, *args], cwd=ROOT, check=True)


run("导出书签", [os.path.join(ROOT, "extract_bookmarks.py")])
run("增量构建", [os.path.join(ROOT, "tools", "build_all.py")])
run("推送到 VPS", [os.path.join(ROOT, "tools", "sync.py"), "push"])
print(f"=== {dt.datetime.now():%F %T} 完成 ===", flush=True)
