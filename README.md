# Miyaoki 妙记

基于「辞書 by 物書堂」书签导出的本地背词应用。词典内容加密拿不到，所以读音 / 释义 / 例句 / 发音
全部来自开源数据和 TTS，卡片按「问题 → 词形 → 日语例句 → 日文释义 → 中文释义」五层渐进披露。

## 目录

```
extract_bookmarks.py     书签导出（物書堂 sqlite -> bookmarks.json）
bookmarks.json           书签导出结果（不入库，可随时重新导出）
sources/                 开源数据源（构建期用，不入库）
  tomoshi.db             Tomoshi 开放数据层（释义、词频、JLPT、辨析）
  tatoeba/               Tatoeba 日语句子 + 译文链接（只用来挑例句，不显示译文）
  kanjium/accents.txt    音调数据（备用，目前没用到）
tools/                   构建管线
  build_dict.py          书签 + Tomoshi -> data/build/dict.json
  build_examples.py      Tatoeba -> data/build/examples.json（带高亮位置；分词复核 + 可疑例句问本地模型）
  build_audio.py         open_jtalk -> data/build/audio.json（读音元数据：振假名 / 朗读文本 / 音调，不合成音频）
  build_audio_edge.py    edge-tts -> data/audio/{words_edge,examples_edge}/*.mp3（现用，**在 VPS 上生成**）
  build_db.py            汇总进 data/app.db（增量，保留复习进度）
  build_all.py           一条命令跑上面几步（Mac 上）
  llm_judge.py           本地模型（magpie）判定 + 缓存（data/build/verdicts.json）
  merge_variants.py      同一个词的异读合并（主卡 alt_readings，重复项归档 duplicate）
  sync.py                把代码 + 构建产物推到 VPS，VPS 自己汇总入库、生成缺失音频、跑异读合并
  backup_db.py           线上库在线快照（VPS 上每天 04:30 跑，保留 7 天）
  run_export.py          launchd 定时任务入口（导出 + 构建 + 推送）
app/server.py            FastAPI + SQLite + FSRS
static/                  PWA 前端（无框架）
launchd/                 两个 launchd 任务的 plist
data/                    app.db、audio/、build/、logs/（不入库）
```

## 运行

正式服务跑在阿里云 VPS 上（`/opt/monokakido`，systemd 托管），手机通过 Tailscale **直连**它：

```
https://<机器名>.<tailnet>.ts.net
```

（真实地址不写进仓库：在 `data/vps.json` 里，或 VPS 上跑 `tailscale serve status`。）

Mac 这边只负责构建（见下一节）。本地服务已经停掉——线上库在 VPS 上，两边各跑一份会让数据分叉。
调试前端时可以在本地临时起一个：

```bash
.venv/bin/uvicorn app.server:app --host 127.0.0.1 --port 8765
```

VPS 上的操作（SSH 密钥和地址在 `data/vps.json`，已 gitignore）：

```bash
systemctl status monokakido                      # 服务状态
systemctl restart monokakido                     # 改完代码重启
journalctl -u monokakido -f                      # 看日志
systemctl list-timers monokakido-backup.timer    # 每天 04:30 备份线上库，保留 7 天
tailscale serve status                           # HTTPS 入口
ufw status                                       # 主机防火墙（默认拒绝入站：只放行 22 / 41641-udp / tailscale0 / 阿里云内网四个地址）
```

VPS 上服务以非 root 的 `mk` 用户跑（`monokakido.service.d/10-hardening.conf`），
`/opt/monokakido` 全部归 `mk:mk`。要加用户得同时改 `/etc/ssh/sshd_config.d/99-mk-hardening.conf` 里的 `AllowUsers`。

VPS 本身的运维（安全组 / ufw / sshd / 非 root 用户 / 阿里云内网服务被 Tailscale netfilter 丢包 /
自动更新 / 备份）单独写在本地 `VPS.md`——那份是通用的，别的应用上 VPS 也能照抄。
**它已 gitignore、不入库**（仓库是公开的），所以 GitHub 上看不到。

## 重新导出 + 增量构建

Mac 上跑，每 6 小时由 launchd 自动执行（`tools/run_export.py`）：

```bash
python3 extract_bookmarks.py     # 需要能读 ~/Library/.../jp.monokakido.Dictionaries（完全磁盘访问权限）
python3 tools/build_all.py       # 词典内容 → 例句（含模型复核）→ open_jtalk 读音元数据 → 本地 app.db
python3 tools/sync.py push       # 推代码 / 构建产物到 VPS；VPS 自己跑 build_db → edge 音频 → build_db → 异读合并
python3 tools/sync.py pull-db    # 把 VPS 上最新的线上库备份拉回本地 data/vps_backup/（本地留 3 份）
```

手动只推一次：`python3 tools/sync.py push`（代码没变就不重启服务，无变化时约 2~10 秒）。
`run_export.py` 每轮最后会顺带跑一次 `pull-db`（拉不到不影响学习，下一轮再试）。

**线上库（复习记录、反馈、手工内容、归档状态）始终在 VPS 上，不做整库同步**——
所以推送不会覆盖掉手机上刚做的复习。**每日通知（Web Push）**：设置页开通知后，服务进程每分钟自查，到设定時刻仍有没学完的词就推一条（同一学习日只推一次）；iPhone 需 iOS 16.4+ 且从主屏幕打开 PWA。VPS 的 `.venv` 需要装 `pywebpush`（`uv pip install --python .venv/bin/python pywebpush`），VAPID 密钥自动生成存线上库的 settings 表，换密钥会让所有订阅失效。**edge-tts 音频也在 VPS 上生成**（已缓存的跳过，
新词的音频推送完就有了，不用再传）。Mac 上的 `data/app.db` 只是构建用的临时库
（`build_audio_edge.py` 在 VPS 上读它自己的库），不要再拿它当数据源。

书签里新出现的 identifier 会变成新卡片；消失的只标 `archived`，进度不丢。
音频按 identifier / tatoeba id 缓存，没变的不会重新合成。

## 模型复核（例句 / 异读）

规则拿不准的判断交给本地模型（magpie，OpenAI 兼容接口）：

- **例句**：`build_examples.py` 先用 open_jtalk 分词复核（剔掉「匹配片段落在别的词里」的误配），
  剩下的可疑例句（规则拒掉的 + 全靠假名读音匹配上的）再问模型；
- **异读**：`merge_variants.py` 判断同一汉字的多个读音是不是同一个词、主卡用哪个读音，
  自动合并（主卡写 `alt_readings`，重复项归档 `duplicate`）。

端点配置（Mac 本机 `127.0.0.1:3425` 不需要 key；VPS 走局域网 / Tailscale 地址 + key）：
`data/magpie.json`（`{"url": …}`）和 `data/magpie.key`（已 gitignore，不入库），
或用环境变量 `MAGPIE_URL` / `MAGPIE_KEY` / `MAGPIE_MODEL`。默认模型 `group/deepseek`。
判定结果缓存在 `data/build/verdicts.json`（key 不绑模型，换模型不会丢掉已有判定），
构建时只问没判过的；端点不通就用缓存或规则结果，**不阻断构建**。

## 背词策略

- 一词一卡，FSRS 状态挂在 identifier 上，题型共享同一份记忆状态
- 题型每次随机：漢字 / 読み / 聴解（同一张卡不会连续两次同题型）
- 新词按词频升序引入（Tomoshi `freq_rank`，没有词频的按书签时间倒序）
- 学习步长设成 1 天：一次一组，不逼你一天刷好几轮
- 默认每天新词 20、复习上限 200、一组 15，可在设置里改；额度用完后首页按钮变成
  「上限を無視してもう 1 セット」，可以突破上限继续背
- **每天的切分点是凌晨 4 点**（可在设置里改，0–23 点）：4 点之前背的算前一天的名额，
  半夜学习不会被 0 点切一刀
- **滑动回看**：学习页右滑回到上一个已评分的词（全部层展开，只读，不再评分），左滑返回
- **题型避开撞车**：同音词（きかい 機会/機械）只出 `kanji`（提示是汉字），
  同字异读（縁 ふち/えん）只出 `reading` / `audio`；两边都撞的少数词给例句提示
  （例句里目标词换成读音，不露汉字）。
- **异读合并**：同一个词的异读（湿気 しっけ/しっき）合成一张卡，表記层两个读音都列；
  重复项归档 `duplicate`，可从「アーカイブ」恢复。
- **归档**：卡片右上 `⋯` → 「アーカイブ」把误加的词移出学习范围；「単語一覧 › アーカイブ」
  可以查看和復元。归档不会删掉复习记录，也不会被下一次书签导入冲掉

上限是保护机制而不是限制：FSRS 新卡前几次间隔很短，不设上限的话第一次打开就是 3580 张全到期。

## 数据源与许可

| 用途 | 来源 | 许可 |
|---|---|---|
| 读音 / 词性 / 中文释义 / 日文释义 / 辨析 / 词频 | [Tomoshi 开放数据层](https://github.com/tomoshi-app/tomoshi-dict-data)（基于 JMdict） | CC BY-SA 4.0 |
| 日语例句 | [Tatoeba](https://tatoeba.org/)（部分来自公有领域的 Tanaka Corpus） | CC BY 2.0 FR |
| 读音元数据（振假名 / 朗读文本 / 音调） | [Open JTalk](https://open-jtalk.sourceforge.net/) + mei 音色（Mac 上跑，只取 trace） | BSD-3-Clause / CC BY 3.0 |
| 发音（现用） | edge-tts `ja-JP-NanamiNeural`（微软在线服务，非官方接口） | 需自行确认服务条款 |
| 音调（备用） | [Kanjium](https://github.com/mifunetoshiro/kanjium) | CC BY-SA 4.0 |

释义和例句都不是大辞泉原文，义项划分也不会一一对应。

## 已知限制

- 约 20% 的词没有例句，卡片会跳过例句层（模型复核会剔除误配的例句，有少数词因此没例句）
- 32 条书签在开源数据里找不到（复合词、连语、固有名词），走「補充待ち」队列手工补
- edge-tts 是在线服务，批量生成要限速（并发 2–3 + 间隔 + 退避重试），中断后可直接续跑；
  现在跑在 VPS 上，生成完直接就能用，不用再传
- 模型复核只判「是不是这个词」，语义型误配（擦る 匹配到 する）能筛掉，
  但个别同词形但不同语感的情况可能误判；例句剔除后不补，宁可少一句

## 许可

本仓库代码采用 [MITNC-1.0](LICENSE)（MIT + NO CLAUDE）：MIT 条款，但排除 Anthropic, PBC 及其关联方，
并保留文本与数据挖掘权利。注意这是 source-available 许可，不是 OSI 意义上的开源许可。

`data/` 不入库，其中数据各自遵循来源许可（见上表）：Tomoshi CC BY-SA 4.0、Tatoeba CC BY 2.0 FR。
