# AGENTS.md

给后续会话/代理的项目上下文。动手前先读这个。

## UI 设计

- **任何前端页面、组件或样式改动前，先读根目录 `DESIGN.md`**，沿用其中的视觉语言与按钮规范；新增 UI 内容时同步补充规范，不要另造页面专属风格。
- 涉及 AI 对话页或弹层键盘几何时，先看 `PITFALLS.md` 的「弹层键盘几何」条目（旧 chat-sheet 文档已废止删除）。

## 这是什么

一个本地部署的日语背词 PWA。数据来源是「辞書 by 物書堂」的书签导出（只有见出し，没有词典正文——正文是加密的）。
读音、释义、例句、发音全部用开源数据 + TTS 补齐。用户主要在 iPhone 上通过 Tailscale 内网访问。

**正式服务跑在阿里云 VPS 上**（`/opt/monokakido`，systemd），手机通过 Tailscale 直连它：
`https://<机器名>.<tailnet>.ts.net`（真实地址在 `data/vps.json`，或 VPS 上 `tailscale serve status`；仓库是公开的，别把域名写进来）。
Mac 这边只负责导出书签并上传（`tools/sync.py push`），构建（词典内容 / 例句 /
open_jtalk 读音元数据）已于 2026-12 全部迁到 VPS 跑（见 `tools/sync.py`），本地服务已停掉。**线上库在 VPS 上，Mac 上的 `data/app.db` 只是构建用的临时库，不要当数据源。**
**edge-tts 音频也在 VPS 上生成**（推送时由它跑 `build_audio_edge.py`），Mac 不再装 edge-tts，也不再推音频。

当前数据规模：约 3580 个词，其中 99% 有中日释义、80% 有例句、100% 有发音。

## 工作节奏

- **每做完一个功能就提交一次**：功能部署到 VPS（`sync.py push`）验证通过后，立即 `git commit` +
  `git push`，不要攒着多个功能一起提交（回滚和定位困难；提交前按下面约定扫一遍敏感信息）。
# 改完代码后推送（代码有变化才重启线上服务）
.venv/bin/python tools/sync.py push

# VPS 上（SSH 密钥和地址在 data/vps.json）
systemctl status monokakido
systemctl restart monokakido
journalctl -u monokakido -f

# 调试前端时在本地临时起一个（线上库在 VPS，本地这个是旧数据）
.venv/bin/uvicorn app.server:app --host 127.0.0.1 --port 8765

# 重新导出书签 + 推送（VPS 端构建，launchd 每 6 小时自动跑）
python3 extract_bookmarks.py && python3 tools/sync.py push
# Mac 本地全量构建只剩调试用（本地临时库）：python3 tools/build_all.py
```

依赖装在 `.venv`（Python 3.12，uv 管理）：`fastapi uvicorn fsrs`。
open_jtalk 路径在 `tools/common.py` 按环境自动识别（Mac 的 brew 或 VPS 的 apt `open-jtalk`），
而且**只用来取 trace（分词 + 读音 + 音调）**——音频丢到 `/dev/null`，不写 m4a。
**edge-tts 只装在 VPS 上**（`/opt/monokakido/.venv`），音频在那边生成。

## 工程规则（写代码时遵守）

- **你是这个代码库的 owner 和长期维护者，代码库的设计由你负责。**（You are the owner and long-term maintainer of this codebase, and its design is up to you.）
- **不要为推测性的、几乎不可能发生的竞态/安全边界情况增加复杂度**：先向用户讲清具体会出什么问题、
  发生的概率有多大、以及增加这些复杂度的成本，并得到用户的明确同意。不要为了理论上的健壮性，
  就悄悄把范围扩大。
- **外部传进来的数据，只在入口那一层校验一次**：往里传已经确定类型的值，内部不要反复做
  防御性检查（`isinstance`/默认值兜底只用在入口：HTTP 请求模型、文件/缓存加载、外部命令输出）。
- **不要提前抽只用一次的函数**：只有会复用、包住了确实复杂的逻辑，或者它代表一个能起清楚
  名字的概念时才抽。
- **主函数只写正常流程**：校验和细节放到它下面的小函数里。
- **注释只写不明显的约束和反直觉的行为**：删除显而易见或重复代码含义的注释；讲原因（为什么这样写、
  踩过什么坑）的注释保留。
- **自动生成的文件不要手改**：改源头后重新生成。
- **测试测真实实现**：不要把业务逻辑抄一份进测试；尽量少用 mock，mock 只用在系统边界
  （网络、ssh、模型端点等外部依赖）。

## 结构

- `extract_bookmarks.py` — 读物書堂的 `UserData.sqlite` + headlinestore，导出 `bookmarks.json`
- `tools/build_*.py` — 构建管线（词典内容 / 例句 / open_jtalk 读音元数据 / 汇总入库），全部增量、可重复跑；
  现在在 VPS 上跑（`sync.py push` 时），`build_all.py` 仅在 Mac 本地调试时用
  （`build_audio.py` 只产出 `data/build/audio.json`，不合成音频）
  `build_examples.py` = open_jtalk 分词复核 + 可疑例句问本地模型（见下）
- `tools/llm_judge.py` — 模型判定 + 缓存 `data/build/verdicts.json`。端点配置由 `tools/llm_client.py` 统一读取：
  设置页（线上库 settings 表的 llm_url/llm_key/llm_model）> 环境变量 MAGPIE_URL/KEY/MODEL >
  `data/magpie.json` / `data/magpie.key`（历史兑底，已 gitignore）> 默认本机 magpie 127.0.0.1:3425。
  key 只进库不回传前端（接口只报 llm_key_set）。
  判定以模型为准（规则「释义重合」只做离线兑底）。
- `tools/merge_variants.py` — 同汉字的异读合并：模型判是不是同一个词、主卡选哪个读音；
  主卡写 `alt_readings`，重复项归档 `archive_reason='duplicate'`
- `tools/build_audio_edge.py` — **只在 VPS 上跑**，生成缺失的 edge-tts 音频（已缓存的跳过）
- `tools/sync.py` — 推代码 + `bookmarks.json` + `sources/`（数据源，增量）到 VPS，VPS 自己跑
  `merge_pending.py` → `build_dict.py` → `build_examples.py` → `build_audio.py` → `build_db.py` →
  `build_audio_edge.py` → `build_db.py` → `merge_variants.py --apply`；`sync.py pull-db` 把 VPS 上最新的
  线上库备份拉回本地 `data/vps_backup/`（本地只留最近 3 份）
- `tools/backup_db.py` — 线上库在线快照（VPS 上 systemd timer 每天跑）
- `tools/overrides.py` — 词条修复的持久层（`data/overrides.json`，VPS 上）：直接改 words 活不过
  下一次全量重导，所以修复（AI / 人工）记在这里，`build_db.py` 导入完之后套用（幂等）。
  改读音连带：open_jtalk 重取 meta、旧读音自动保留为异读、旧音频可复用就改名 `words_edge/<id>.alt<N>.mp3`，
  否则删掉等 edge 重生成（`build_audio_edge.py` 会补异读音频）。
- `app/server.py` — FastAPI + SQLite + FSRS，静态文件挂 `/static`，音频挂 `/audio`；
  `/api/ask` 是 AI 助手（词卡问答 + 修复），流式 NDJSON（`{"t":"d","v":增量}` … `{"t":"end",...}`）：
  普通回答边生成边上屏，动作模式（回复以 `{` 开头）不流原始 JSON，收完解析执行
  （set_reading / add_alt_reading / drop_example）后在 end 里给 reply + done；
  改读音后后台补 edge 音频再 `overrides.py --reapply` 挂回路径
- `static/` — 无框架 PWA 前端（`app.js` 一个文件，五个视图）
- `launchd/` — 两个 plist：服务常驻（已停用）+ 每 6 小时导出书签并推送（构建在 VPS）

## 关键设计决定（改之前先确认要不要动）

- **五层渐进披露**：问题 → 表記（汉字+振假名+读音）→ 例句 → 日本語の意味 → 中国語の意味 → 评分。
  缺哪层跳哪层。评分按钮常驻底部，不用披露完才出现。
- **题型**：漢字 / 読み / 聴解，每次随机，同卡不连续同型。**不要加回例句挖空**——试过，
  没有译文时句子对答案没有约束力（用户明确否掉了）。
- **同音词/同字异读要避让题型**（`allowed_modes`）：提示会撞车的题型不出（读音撞车只出 kanji，
  汉字撞车只出 reading/audio）；两边都撞的少数词给例句提示（`hint`，例句里目标词换成读音）。
- **异读合并**：同一个词的异读合成一张卡（`alt_readings` 存其它读音 + 音频），重复项归 `duplicate`；
  判定以模型为准（规则「释义重合」只做离线兜底）。
- **直接追加单词**：长按查到未登录的词时弹窗可「単語帳に追加」→ `POST /api/add-word` 在 VPS 建
  待处理词条（`archived=1, archive_reason='pending'`，不进当前组）并写入 VPS `data/pending_additions.json`；
  `sync.py push` 在 VPS 上、构建三步之前先用 `tools/merge_pending.py` 把清单在本地合并进
  `bookmarks.json`（清单保留不删，靠去重幂等），再走正常构建补齐读音/释义/例句，`build_db` 重新激活
  （含汉字词用 open_jtalk 读音作 reading）。
- **例句不带译文**：用户不想依赖母语。
- **FSRS 学习步长 = 1 天**（不是默认的 1 分钟/10 分钟）：一次一组，不逼一天刷好几轮。
- **到期按天整批**：卡片可用与否看 FSRS due 落在哪个学习日（due < 下一学习日起点即今日到期，学习日 04:00 起整批可用），
  不按具体时刻；否则昨夜评为「忘れた」的卡会在次日凌晨陆续到点冒出、破坏「学完」状态。存储的 due 时间不动。
- **每天上限**（新词 20 / 复习 200 / 一组 15）是保护机制，不是硬限制：额度用完后首页按钮会变成
  「上限を無視してもう 1 セット」，带 `extra=1` 突破上限。
- **每日切分点默认凌晨 4 点**（`day_start_hour`，可在设置里改）：4 点之前算前一天。
  不要改回 0 点——用户经常半夜背词，0 点切分会把一次学习劈成两天。
- **揭示层只追加 DOM，不要整页重绘**。`.layer` 带 `fade` 动画，整页 `innerHTML` 重画会让
  已经出来的层重播一遍淡入，用户看到的现象是「出第三层时第二层闪一下」。
- **归档分四种**：`words.archive_reason` = `manual`（用户手工归档）/ `missing`（书签里没了，
  构建脚本自动归档）/ `duplicate`（异读合并归档）/ `restored`（用户恢复过）。构建脚本导入时只重新激活
  非 manual/duplicate 的词，手工归档和合并归档不会被下一次导入冲掉。
- **返回上一词是回退进度**（不是只读回看）：右滑（或完成页「直前の語に戻る」）调
  `POST /api/undo-review` 撤销该词最近一次评分（服务端按 `reviews.state_before` 还原卡片状态并删除该条日志，
  日计数/热力图跟着回退），再把它当当前卡重新答；撤销失败则不改本地进度。
  操作中归档跳过的卡记在 `S.skipped`（含快照持久化），回退再往前答也不会落到被归档的卡上。
  左縁（28px以内）起手的右滑例外：不巻き戻し、直接回首页（子ページも同じ）。単語一覧/補充待ちの通常左右滑りは筛选切换。
- **加载指示不要自己另外写 spinner**：页面切换不再显示转圈（旧页面下方会出现转圈块，已废止）；
  入口按钮靠按钮忙（`act(btn, fn)`，点下去立刻禁用 + 转圈），设置/学习记录用骨架屏，单词详情用弹层内转圈。
  顶部细条（光效）已去掉，用户嫌干扰，别加回来。
  **新加会发请求的按钮要用 `act()` 包起来**——用户公网访问延迟 500ms+，不防连点会重复提交。
- 单词详情弹层是「先开弹层转圈、请求回来再填内容」，不要等 fetch 完才 `sheet()`。
- **UI 全日文**，只有「中国語の意味」层里的词性标签是中文（属于该层内容，用户确认保持现状）。
- **AI 助手入口直埋在卡片 ⋯ 菜单里**（不另开 sheet、无关闭按钮——点遮罩/下拉关闭）：
  输入盒在菜单底部（外框一体型：左输入栏 + 右下圆形发送键），消息流在输入盒上方展开。
  単語一覧详情从按钮开同一套聊天部件（`askChatHTML`/`wireAsk`）。問題は背詞中・詳細のAIチャットでその場で直す運用に一本化したため、
  報告機能（ホーム入口・一覧・API・AI の resolve_report）は廃止した（`feedback` 表は既存DBに残るが未使用）。
- **弹层键盘几何（standalone）**：弹层用 `position:absolute` + `positionSheets()` JS 闭环定位，不要改 fixed
  （布局视口原点差一个 `--sat`，会漏白边+光标错位，必须真机验）；键盘余量连续渐变（kbK），改公式先验算开关两端点；
  聚焦前按预测键盘高预缩、手动点输入框在 touchend 才缩层+聚焦（touchstart 不动布局）；发消息后收键盘是预期行为。细节见 PITFALLS.md。

## 踩过的坑（别再踩）

完整清单已拆到根目录 `PITFALLS.md`（按主题分类：iOS 视口与外壳 / 滚动·模糊·动效几何 / 前端缓存与发布 /
数据管道与查词正确性 / 构建·部署·运维），改 UI、动效、构建或部署前先扫相关分类。最容易复发的三条：
- 子页面外壳的 `subshellmode` 三件套（body 安全区只承担一次、独立版布局视口保 vh、toggle 传布尔值）；
- 模糊渐变在滚动区裁剪线处必须完全不透明后才淡出（否则露直切线）；
- 改前端必须同步四处版本号（`APP_VERSION` / `sw.js` / `index.html`），`sync.py` 会校验。

## 调试

- 首页连点标题 5 次（或 URL 加 `?debug=1`）打开设备端测量面板：innerHeight / 100dvh / 100vh /
  safe-area / 评分栏位置 / standalone。iOS 布局问题靠这个定位，不要猜。
- 改了构建管线/查词逻辑后跑回归测试：`node tests/test_lookup.js`（查词分词合并＋活用还原的假阳性守门）与
  `.venv/bin/python tests/test_build_caches.py`（匹配/复核缓存全命中路径、`build_audio` 的 `_sig` 跳过、
  sync `--detach` 命令形状、词典索引存在、overrides 修复层改读音/删例句/重建不丢）与 `.venv/bin/python tests/test_notify.py`（每日通知：到点/去重/凌晨归属/密钥不外泄）。改了对应规则时同步更新用例预期（规则版本号 bump 的地方）。

## 不要提交的东西

`.gitignore` 里已经排除：`sources/`（667MB 数据源）、`data/`（数据库 + 音频 + 日志 / vps.json / known_hosts / vps_backup / magpie.json / magpie.key）、
`.venv/`、`.scratch/`、`bookmarks.json`（导出物，可重新生成）、`VPS.md`（VPS 运维笔记，不入库）。只提交代码和配置。

**仓库是公开的**：真实 IP、tailnet 域名、SSH 密钥路径、实例 / 安全组 ID、阿里云账号邮箱都**不许**进仓库
（`data/` 下的配置文件已经 gitignore；文档里一律写占位符）。提交前扫一遍：

```bash
git grep -nE "([0-9]{1,3}\.){3}[0-9]{1,3}|ts\.net|\.pem|i-wz|sg-wz|@126\.com" -- . | grep -v "1\.2\.3\.4"
```
