#!/usr/bin/env python3
"""把代码、书签和数据源推到 VPS，让 VPS 自己跑完整构建（合并直接追加的词 -> 词典 -> 例句 ->
open_jtalk 读音 -> 入库 -> edge 音频 -> 异读合并）。

Mac 这边只负责从物書堂导出书签（bookmarks.json）并上传。构建在 VPS 上跑：数据源在
sources/（tomoshi.db 等，增量同步），判定缓存 verdicts.json 也以 VPS 为准（迁移时拷过去）。
线上库（复习记录、反馈、手工内容、归档状态）始终在 VPS 上，**不做整库同步**——
否则推送会覆盖掉手机上刚做的复习。
音频（edge-tts）在 VPS 上生成，直接落在它自己的 data/audio 下，不用再传。

配置在 data/vps.json（data/ 已 gitignore，不把 IP 和密钥路径提交进仓库）：
  {"host": "root@1.2.3.4", "key": "/path/to/key.pem", "dir": "/opt/monokakido",
   "known_hosts": "/path/to/data/known_hosts"}

  python3 tools/sync.py push        # 推代码 + 书签 + 数据源，VPS 自己构建 + 入库 + 生成音频
  python3 tools/sync.py push --detach  # 同上，但构建链 setsid+nohup 在 VPS 后台跑、立即返回（日志 /tmp/mk-build.log）；agent/手动跑用这个，防前台超时被杀后重跑死循环
  python3 tools/sync.py push --code-only  # 只推代码 + 重启服务，跳过书签/数据源同步和整条构建链（纯前端改动用；期间攒的直接追加词与待补音频等下一次全量推送或 launchd 那轮）
  python3 tools/sync.py pull-db     # 把 VPS 上最新的线上库备份拉回本地 data/vps_backup/
"""
import argparse
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from common import BOOKMARKS  # noqa: E402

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


def check_versions(root=ROOT):
    """推送前校验前端版本号各处一致：app.js 的 APP_VERSION、index.html 各资源 ?v=、sw.js 的 VERSION。
    漏 bump 一处，手机就会按旧版本号吃 immutable 缓存拿旧文件（或新旧代码混搭）。"""
    def grab(rel, pat):
        m = re.search(pat, open(os.path.join(root, rel), encoding="utf-8").read())
        return m.group(1) if m else None
    found = {
        "app.js APP_VERSION": grab("static/app.js", r"APP_VERSION\s*=\s*'v(\d+)'"),
        "index.html app.js": grab("static/index.html", r"app\.js\?v=v?(\d+)"),
        "index.html md.js": grab("static/index.html", r"md\.js\?v=v?(\d+)"),
        "index.html lookup.js": grab("static/index.html", r"lookup\.js\?v=v?(\d+)"),
        "index.html style.css": grab("static/index.html", r"style\.css\?v=v?(\d+)"),
        "sw.js VERSION": grab("static/sw.js", r"VERSION\s*=\s*'v(\d+)'"),
    }
    if len(set(found.values())) != 1:
        print(f"!!! 前端版本号不一致，拒绝推送：{found}", flush=True)
        print("    app.js / index.html 各处 ?v= / sw.js 必须同为一个版本号（改前端代码时一起 +1）", flush=True)
        sys.exit(1)
    return "v" + found["app.js APP_VERSION"]


def push(c, detach=False, code_only=False):
    check_versions()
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

    if code_only:
        print("→ --code-only：跳过书签/数据源同步与构建链（待合并的直接追加词、待补音频留待下一次全量推送）", flush=True)
        return

    print("→ bookmarks.json", flush=True)
    rsync(c, BOOKMARKS, f"{host}:{rdir}/bookmarks.json")
    print("→ 数据源 sources/（增量）", flush=True)
    rsync(c, os.path.join(ROOT, "sources") + "/", f"{host}:{rdir}/sources/")
    print("→ VPS 上合并直接追加 + 三步构建 + 入库 + 生成缺失的 edge 音频", flush=True)
    # 合并直接追加的词（pending 清单在 VPS 本地）→ 词典/例句/读音三步构建（产物落在 VPS data/build）→
    # 入库（edge 音频要读库里的 tts_text / 例句）→ 生成音频 → 再入库一次让音频路径就位。
    # edge-tts 失败不阻断：音频下次推送再补。例句判定走设置页里配的 LLM 端点（llm_client 统一读取），
    # 连不上时只用缓存/规则（llm_judge 的既有兜底）。
    # 以 mk 用户跑（和 systemd 服务同一个身份），否则它写出来的文件 root:root，服务读得到但后续维护容易混。
    as_mk = f"sudo -u {RUN_USER}"
    # 每步打时间戳（mk-build.log 里能直接看哪步吃时间；$(date) 在 VPS 上展开）
    def step(name, cmd):
        return f"echo \"=== {name} $(date +%T) ===\" && {cmd}"
    chain = " && ".join([
        step("merge_pending", f"{as_mk} .venv/bin/python tools/merge_pending.py"),
        step("build_dict", f"{as_mk} .venv/bin/python tools/build_dict.py"),
        step("build_examples", f"{as_mk} .venv/bin/python tools/build_examples.py"),
        step("build_audio", f"{as_mk} .venv/bin/python tools/build_audio.py"),
        step("build_db#1", f"{as_mk} .venv/bin/python tools/build_db.py"),
        step("build_audio_edge", f"{{ {as_mk} .venv/bin/python tools/build_audio_edge.py --what all || "
             "echo '!!! edge-tts 失败，音频下次推送再补'; }"),
        step("build_db#2", f"{as_mk} .venv/bin/python tools/build_db.py"),
        # 异读合并：VPS 调同一个 LLM 端点，
        # 判定有缓存就复用；连不上就退回「释义重合」规则。归档是 duplicate，可从「アーカイブ」恢复。
        step("merge_variants", f"{as_mk} .venv/bin/python tools/merge_variants.py --apply"),
    ])
    if detach:
        # 长构建挂前台会被 agent 的命令时限杀掉、进程一死 VPS 那步也中断，一重跑又从头来（死循环）。
        # detach 时让构建链在 VPS 上 setsid+nohup 脱离本次 ssh 会话在后台跑完（日志 /tmp/mk-build.log），
        # 本机立即返回；构建完成前不要重复 push。launchd 的无人值守跑不带 --detach（要靠退出码判断成败）。
        print("→ 构建链已在 VPS 后台启动（日志 /tmp/mk-build.log），本机退出；构建完成前不要重复 push", flush=True)
        ssh(c, f"cd {shlex.quote(rdir)} && setsid nohup bash -c {shlex.quote(chain)} > /tmp/mk-build.log 2>&1 </dev/null &")
    else:
        ssh(c, f"cd {shlex.quote(rdir)} && {chain}")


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
    rsync(c, f"{host}:{latest}", dst_dir + "/")
    for old in sorted(
        (os.path.join(dst_dir, f) for f in os.listdir(dst_dir) if f.endswith(".db")),
        key=os.path.getmtime, reverse=True,
    )[keep:]:
        os.remove(old)
        print(f"  清掉旧备份 {os.path.basename(old)}", flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["push", "pull-db"])
    ap.add_argument("--detach", action="store_true",
                    help="push 时把 VPS 构建链 setsid+nohup 后台跑、立即返回（日志 /tmp/mk-build.log）；agent/手动跑长构建用这个，防前台超时杀进程后重跑死循环")
    ap.add_argument("--code-only", action="store_true",
                    help="push 时只推代码 + 重启服务，跳过书签/数据源同步与构建链（纯前端/服务端代码改动用）")
    cfg = load_cfg()
    args = ap.parse_args()
    if args.action == "push":
        push(cfg, detach=args.detach, code_only=args.code_only)
    else:
        pull_db(cfg)
