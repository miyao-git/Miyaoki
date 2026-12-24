#!/usr/bin/env python3
"""把代码和构建产物推到 VPS，让 VPS 自己跑 build_db.py 汇总进线上库、并生成缺失的 edge 音频。

Mac 这边只负责导出书签 + 构建（词典内容 / 例句 / open_jtalk 的读音元数据）。
线上库（复习记录、反馈、手工内容、归档状态）始终在 VPS 上，**不做整库同步**——
否则推送会覆盖掉手机上刚做的复习。
音频（edge-tts）在 VPS 上生成，直接落在它自己的 data/audio 下，不用再传。

配置在 data/vps.json（data/ 已 gitignore，不把 IP 和密钥路径提交进仓库）：
  {"host": "root@1.2.3.4", "key": "/path/to/key.pem", "dir": "/opt/monokakido",
   "known_hosts": "/path/to/data/known_hosts"}

  python3 tools/sync.py push        # 推代码 + 构建产物，VPS 自己入库 + 生成音频
  python3 tools/sync.py pull-db     # 把 VPS 上最新的线上库备份拉回本地 data/vps_backup/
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
    # 用 -rlptz 而不是 -a：不带 -o/-g。否则以 root 推送时 rsync 会把属主改成 Mac 的 uid/gid
    # （VPS 上会变成 UNKNOWN:staff），和以 mk 用户跑的服务对不上。
    subprocess.run(["rsync", "-rlptz", *(["--delete"] if delete else []), "-e", e, src, dst], check=True)


def rsync_back(c, src, dst):
    """从 VPS 往回拉（pull_db 用）。"""
    e = " ".join(shlex.quote(x) for x in ssh_args(c))
    subprocess.run(["rsync", "-rlptz", "-e", e, src, dst], check=True)


# VPS 上跑构建/音频的用户（服务也以它运行，见 monokakido.service.d/10-hardening.conf）
RUN_USER = "mk"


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
    # 以 mk 用户跑（和 systemd 服务同一个身份），否则它写出来的文件 root:root，服务读得到但后续维护容易混。
    as_mk = f"sudo -u {RUN_USER}"
    ssh(c, f"cd {shlex.quote(rdir)} && {as_mk} .venv/bin/python tools/build_db.py && "
           f"{{ {as_mk} .venv/bin/python tools/build_audio_edge.py --what all || "
           "echo '!!! edge-tts 失败，音频下次推送再补'; } && "
           f"{as_mk} .venv/bin/python tools/build_db.py && "
           # 异读合并：VPS 自己调 magpie（局域网端点，见 VPS 上 data/magpie.json/key），
           # 判定有缓存就复用；连不上就退回「释义重合」规则。归档是 duplicate，可从「アーカイブ」恢复。
           f"{as_mk} .venv/bin/python tools/merge_variants.py --apply")


def pull_db(c, keep=3):
    """把 VPS 上最新的线上库备份拉回本地 data/vps_backup/（本地只留最近 keep 份）。

    线上库只在 VPS 上，VPS 每天 04:30 自己快照一份；这里只是防「实例没了 / 磁盘坏了」，
    不是为了恢复复习进度（进度本来就在线上）。
    """
    host, rdir = c["host"], c["dir"]
    latest = subprocess.run(
        [*ssh_args(c), host, f"ls -1t {shlex.quote(rdir)}/data/backup/*.db 2>/dev/null | head -1"],
        capture_output=True, text=True,
    ).stdout.strip()
    if not latest:
        print("→ VPS 上还没有备份，跳过", flush=True)
        return
    dst_dir = os.path.join(ROOT, "data", "vps_backup")
    os.makedirs(dst_dir, exist_ok=True)
    print(f"→ 拉回线上库备份 {os.path.basename(latest)}", flush=True)
    rsync_back(c, f"{host}:{latest}", dst_dir + "/")
    for old in sorted(
        (os.path.join(dst_dir, f) for f in os.listdir(dst_dir) if f.endswith(".db")),
        key=os.path.getmtime, reverse=True,
    )[keep:]:
        os.remove(old)
        print(f"  清掉旧备份 {os.path.basename(old)}", flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["push", "pull-db"])
    cfg = load_cfg()
    if ap.parse_args().action == "push":
        push(cfg)
    else:
        pull_db(cfg)
