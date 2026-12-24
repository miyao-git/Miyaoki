#!/usr/bin/env python3
"""把代码和构建产物推到 VPS，让 VPS 自己跑 build_db.py 汇总进线上库、并生成缺失的 edge 音频。

Mac 这边只负责导出书签 + 构建（词典内容 / 例句 / open_jtalk 的读音元数据）。
线上库（复习记录、反馈、手工内容、归档状态）始终在 VPS 上，**不做整库同步**——
否则推送会覆盖掉手机上刚做的复习。
音频（edge-tts）在 VPS 上生成，直接落在它自己的 data/audio 下，不用再传。

配置在 data/vps.json（data/ 已 gitignore，不把 IP 和密钥路径提交进仓库）：
  {"host": "root@1.2.3.4", "key": "/path/to/key.pem", "dir": "/opt/monokakido",
   "known_hosts": "/path/to/data/known_hosts"}

  python3 tools/sync.py push
"""
import argparse
import hashlib
import json
import os
import shlex
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from common import BOOKMARKS, BUILD  # noqa: E402

CFG = os.path.join(ROOT, "data", "vps.json")


def load_cfg():
    if not os.path.exists(CFG):
        sys.exit('缺少配置 %s，例如 {"host": "root@1.2.3.4", "key": "/path/key.pem", "dir": "/opt/monokakido"}' % CFG)
    return json.load(open(CFG, encoding="utf-8"))


def ssh_args(c):
    args = ["ssh", "-i", c["key"], "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20",
            # 一次推送要开 6 次 ssh，每次握手 ~5 秒；复用同一条连接能省 20 多秒
            "-o", "ControlMaster=auto", "-o", "ControlPath=/tmp/mk-sync-%r@%h:%p", "-o", "ControlPersist=60"]
    if c.get("known_hosts"):
        # 无人值守跑（launchd），主机指纹固定在项目里，不依赖 ~/.ssh/known_hosts
        args += ["-o", f"UserKnownHostsFile={c['known_hosts']}", "-o", "StrictHostKeyChecking=yes"]
    return args


def ssh(c, cmd):
    subprocess.run([*ssh_args(c), c["host"], cmd], check=True)


def rsync(c, src, dst, delete=False):
    e = " ".join(shlex.quote(x) for x in ssh_args(c))
    subprocess.run(["rsync", "-az", *(["--delete"] if delete else []), "-e", e, src, dst], check=True)


def code_hash():
    """app/ + static/ + tools/ 的内容指纹：变了才推代码 + 重启服务，避免每次都打断线上。"""
    h = hashlib.sha256()
    for sub in ("app", "static", "tools"):
        for dirpath, dirnames, filenames in os.walk(os.path.join(ROOT, sub)):
            dirnames[:] = sorted(d for d in dirnames if d != "__pycache__")
            for fn in sorted(filenames):
                p = os.path.join(dirpath, fn)
                h.update(os.path.relpath(p, ROOT).encode())
                with open(p, "rb") as f:
                    h.update(f.read())
    return h.hexdigest()


def push(c):
    host, rdir = c["host"], c["dir"]

    h = code_hash()
    old = subprocess.run(
        [*ssh_args(c), host, f"cat {shlex.quote(rdir)}/.code_hash 2>/dev/null || true"],
        capture_output=True, text=True,
    ).stdout.strip()
    if h != old:
        print("→ 代码有变化，推送并重启服务", flush=True)
        for sub in ("app", "static", "tools"):
            rsync(c, os.path.join(ROOT, sub) + "/", f"{host}:{rdir}/{sub}/", delete=True)
        ssh(c, f"printf %s {h} > {shlex.quote(rdir)}/.code_hash && systemctl restart monokakido")
    else:
        print("→ 代码无变化", flush=True)

    print("→ bookmarks.json", flush=True)
    rsync(c, BOOKMARKS, f"{host}:{rdir}/bookmarks.json")
    print("→ 构建产物（dict / examples / audio.json）", flush=True)
    rsync(c, BUILD + "/", f"{host}:{rdir}/data/build/")
    print("→ VPS 上汇总入库 + 生成缺失的 edge 音频", flush=True)
    # 先入库（edge 音频要读库里的 tts_text / 例句），再生成音频，最后再入库一次让音频路径就位。
    # edge-tts 失败不阻断：音频下次推送再补。
    ssh(c, f"cd {shlex.quote(rdir)} && .venv/bin/python tools/build_db.py && "
           "{ .venv/bin/python tools/build_audio_edge.py --what all || "
           "echo '!!! edge-tts 失败，音频下次推送再补'; } && "
           ".venv/bin/python tools/build_db.py")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["push"])
    push(load_cfg())
