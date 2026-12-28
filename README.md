# Miyaoki 妙记

基于「辞書 by 物書堂」书签导出的日语背词应用。词典正文加密拿不到，读音 / 释义 / 例句 / 发音
全部用开源数据 + TTS 补齐，卡片按五层渐进披露（见 AGENTS.md「关键设计决定」）。

## 运行

正式服务跑在阿里云 VPS 上（`/opt/monokakido`，systemd 托管，`mk` 用户），手机通过 Tailscale 直连
（地址在 `data/vps.json`，已 gitignore，不写进仓库）。VPS 运维细节在本地 `VPS.md`（不入库），
操作命令见 AGENTS.md「工作节奏」。

本地调试前端（临时起，数据是旧的）：

```bash
.venv/bin/uvicorn app.server:app --host 127.0.0.1 --port 8765
```

## 构建与推送

```bash
python3 extract_bookmarks.py     # 导出书签到 bookmarks.json（需完全磁盘访问权限；launchd 每 6 小时自动跑）
python3 tools/sync.py push       # 推代码+bookmarks+sources 到 VPS，构建全在 VPS 上跑完
python3 tools/sync.py pull-db    # 把 VPS 线上库备份拉回本地 data/vps_backup/（留 3 份）
```

线上库（复习记录、手工内容、归档状态）始终在 VPS 上、不做整库同步，推送不会覆盖手机上的复习进度。
Mac 上的 `data/app.db` 只是构建临时库，不要当数据源。每日通知走 Web Push（设置页开、进程自查、
同一学习日只推一次，细节见 PITFALLS.md）。edge-tts 音频只在 VPS 生成。

## 数据源与许可

| 用途 | 来源 | 许可 |
|---|---|---|
| 读音 / 词性 / 中文释义 / 日文释义 / 辨析 / 词频 | [Tomoshi 开放数据层](https://github.com/tomoshi-app/tomoshi-dict-data)（基于 JMdict） | CC BY-SA 4.0 |
| 日语例句 | [Tatoeba](https://tatoeba.org/)（部分来自公有领域的 Tanaka Corpus） | CC BY 2.0 FR |
| 读音元数据（振假名 / 朗读文本 / 音调） | [Open JTalk](https://open-jtalk.sourceforge.net/) + mei 音色（只取 trace） | BSD-3-Clause / CC BY 3.0 |
| 发音（现用） | edge-tts `ja-JP-NanamiNeural`（微软在线服务，非官方接口） | 需自行确认服务条款 |
| 音调（备用） | [Kanjium](https://github.com/mifunetoshiro/kanjium) | CC BY-SA 4.0 |

释义和例句都不是大辞泉原文，义项划分也不会一一对应。Tatoeba 的译文只用于挑例句，不显示译文。

## 已知限制

- 约两成词没有例句，卡片跳过例句层（模型复核会剔除误配例句，有少数词因此没例句）。
- 少数书签在开源数据里找不到（复合词、连语、固有名词），走「補充待ち」手工补充。
- edge-tts 是在线服务，批量生成限速（并发 2–3 + 间隔 + 退避重试），中断可续跑；现在跑在 VPS 上生成完直接可用。
- 模型复核只判「是不是这个词」，语义型误配能筛掉，个别同词形不同感的情况可能误判；例句剔除后不补，宁可少一句。

## 文档

- `AGENTS.md` — 项目上下文：工作节奏、工程规则、结构要点、关键设计决定、调试与提交约定。
- `PITFALLS.md` — 踩过的坑（按主题分类）。
- `DESIGN.md` — UI 设计规范（视觉与交互呈现）。

## 许可

本仓库代码采用 [MITNC-1.0](LICENSE)（MIT + NO CLAUDE）：MIT 条款，但排除 Anthropic, PBC 及其关联方，
并保留文本与数据挖掘权利。注意这是 source-available 许可，不是 OSI 意义上的开源许可。

`data/` 不入库，其中数据各自遵循来源许可（见上表）。
