#!/usr/bin/env python3
"""定时任务入口：导出书签 + 增量构建 + 推送到 VPS。

由 launchd 直接用 python 调起（不经过 /bin/sh），这样给完全磁盘访问权限时
只需要授权这一个解释器。

导出书签要读物書堂的 App 容器（需要完全磁盘访问权限）。如果 launchd 起的进程
拿不到权限，就沿用上一次的 bookmarks.json 继续构建和推送——新书签等你在终端里
手动跑一次 extract_bookmarks.py 即可（终端有权限）。
"""
import datetime as dt
import os
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = os.path.join(ROOT, ".venv", "bin", "python")


def run(title, args, optional=False):
    print(f"=== {dt.datetime.now():%F %T} {title} ===", flush=True)
    code = subprocess.run([PY, *args], cwd=ROOT).returncode
    if code != 0:
        if not optional:
            raise SystemExit(f"{title} 失败（exit {code}）")
        print(f"!!! {title} 失败（exit {code}），跳过继续", flush=True)
    return code


run("导出书签", [os.path.join(ROOT, "extract_bookmarks.py")], optional=True)
run("增量构建", [os.path.join(ROOT, "tools", "build_all.py")])
run("推送到 VPS", [os.path.join(ROOT, "tools", "sync.py"), "push"])
# 线上库的备份拉回本地一份（防实例没了 / 磁盘坏了）。拉不到不影响学习，下一轮再试。
run("拉回线上库备份", [os.path.join(ROOT, "tools", "sync.py"), "pull-db"], optional=True)
print(f"=== {dt.datetime.now():%F %T} 完成 ===", flush=True)
