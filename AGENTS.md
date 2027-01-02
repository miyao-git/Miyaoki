# AGENTS.md

给后续会话/代理的项目上下文。动手前先读这个。

## 这是什么

一个本地部署的日语背词 PWA。数据来源是「辞書 by 物書堂」的书签导出（只有见出し，没有词典正文——正文是加密的）。
读音、释义、例句、发音全部用开源数据 + TTS 补齐。用户主要在 iPhone 上通过 Tailscale 内网访问。

**正式服务跑在阿里云 VPS 上**（`/opt/monokakido`，systemd），手机通过 Tailscale 直连它
（真实地址在 `data/vps.json`，仓库公开、别把域名写进来）。Mac 只负责导出书签并上传，构建
（词典内容/例句/open_jtalk 元数据/edge-tts 音频）全在 VPS 上跑。Mac 上的 `data/app.db` 只是
构建临时库，不要当数据源。

## 工作节奏

- **每做完一个功能就提交一次**：功能部署到 VPS（`sync.py push`）验证通过后，立即 `git commit` +
  `git push`，不要攒着多个功能一起提交（回滚和定位困难；提交前扫敏感信息见文末「提交」节）。

```bash
# 改完代码后推送（代码有变化才重启线上服务）
.venv/bin/python tools/sync.py push

# VPS 上
systemctl status monokakido
systemctl restart monokakido
journalctl -u monokakido -f

# 本地临时起前端调试（临时库，旧数据）
.venv/bin/uvicorn app.server:app --host 127.0.0.1 --port 8765

# 重新导出书签 + 推送
python3 extract_bookmarks.py && python3 tools/sync.py push
```

依赖装在 `.venv`（Python 3.12，uv 管理，版本清单见根目录 `requirements.txt`）：`fastapi uvicorn fsrs sudachipy sudachidict-core`（后两者是长按选词的服务端分词，Mac 与 VPS 的 `.venv` 各装一次，sync 只推代码不装依赖，缺了静默回退前端候选）。

## 工程规则（写代码时遵守）

- **你是这个代码库的 owner 和长期维护者，代码库的设计由你负责。**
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
- **文档少而精、不易腐化，代码即文档**：只记代码里看不出来的东西（约束、理由、判据值、外部系统事实、踩过的坑）；实现细节以代码为准，能从代码自明的不要复写进文档（数值/文件名清单/变更史最容易腐化，删）；过期即删/改，历史看 git log。
- **测试测真实实现**：不要把业务逻辑抄一份进测试；尽量少用 mock，mock 只用在系统边界
  （网络、ssh、模型端点等外部依赖）。
- **模型判定为准、规则兜底**：例句复核、异读合并等判定以模型为准，规则只做模型不可达时的离线兜底。

## 结构（细节以代码为准，这里只记代码看不出来的）

- 管线入口只有两条：`extract_bookmarks.py`（书签导出）→ `tools/sync.py push` 推代码+bookmarks+sources
  到 VPS，由 VPS 跑完整构建链（顺序以 sync.py 为准）；本地 `build_all.py` 只剩调试用。
- `build_audio.py` 取 trace 元数据，`build_audio_edge.py`（仅 VPS）生成音频（已缓存跳过）。
- 模型端点配置优先级：环境变量 MAGPIE_*（测试/临时覆盖用）> 设置页 settings 表（llm_url/llm_key/llm_model）>
  `data/magpie.json/.key`（magpie 配置兜底）> 本机 magpie。key 不回传前端（接口只报 llm_key_set）。
- `tools/overrides.py` 是 AI 修复动作（改读音 / 加异读 / 删例句）的持久层（VPS 上 `data/overrides.json`，
  测试可用 `MONOKAKIDO_OVERRIDES` 改路径）：这些词条内容列每次 `build_db.py` 重导都会被重写，所以修复记在这里、
  导入后套用（幂等）；改读音连带重取 meta、旧读音保留为异读、旧音频可复用则改名复用。
  人工补录写在 `words.manual`、异读合并写 `alt_readings`、归档状态写 `archive_reason`，这几列重导时保留。
- `app/server.py`：FastAPI + SQLite + FSRS；`/api/ask` 流式 NDJSON，动作模式（整条回复以 `@@ACTION` 开头，
  随后是 JSON）收完校验执行修复动作（列表见 ASK_PROMPT / `tools/overrides.py`）后在 end 里回 reply + done。
  会话记录存服务端 SQLite 的 `ask_convs`/`ask_msgs`（`/api/ask/history`、`/api/ask/conv/{id}`）；
  每轮另记 `data/logs/ask.jsonl`（畸形动作原文另记 `ask.log`）；旧版 localStorage 会话已一次性归档在
  `data/logs/ask_legacy_*.json`。
- `static/`：无框架 PWA，JS 已按章节拆分（加载顺序即依赖顺序：`md → core → lookup → audio → debug → parts → shell → home → study → sheet → chat → pending → words → settings → gestures → app`，`app.js` 只剩启动代码），共用同一版本号（`sync.py` 校验 core 的 APP_VERSION + index 全部 `?v=` + sw）。`launchd/` 里只有导出推送 plist 在用（服务常驻 plist 不使用）。

## 关键设计决定（改之前先确认要不要动）

- **五层渐进披露**：问题 → 表記（汉字+振假名+读音）→ 例句 → 日本語の意味 → 中国語の意味 → 评分。
  缺哪层跳哪层。评分按钮常驻底部，不用披露完才出现。
- **题型**：漢字 / 読み / 聴解，每次随机，同卡不连续同型。**不要加回例句挖空**——试过，
  没有译文时句子对答案没有约束力（用户明确否掉了）。
- **同音词/同字异读要避让题型**（`allowed_modes`）：提示会撞车的题型不出（读音撞车只出 kanji，
  汉字撞车只出 reading/audio）；两边都撞的少数词给例句提示（`hint`，例句里目标词换成读音）。
- **异读合并**：同一个词的异读合成一张卡（`alt_readings` 存其它读音 + 音频），重复项归 `duplicate`。
- **直接追加单词**：长按查到未登录词时，查词弹层里可直接「単語帳に追加」→ `POST /api/add-word` 在 VPS 建
  pending 词条（`archived=1, archive_reason='pending'`，不进当前组）并写入 `data/pending_additions.json`；
  下次 push 时 VPS 先用 `merge_pending.py` 合并进 `bookmarks.json`（清单保留、去重幂等）再走正常构建激活
  （含汉字词用 open_jtalk 读音作 reading）。
- **例句不带译文**：用户不想依赖母语。
- **FSRS 学习步长 = 1 天**（不是默认的 1 分钟/10 分钟）：一次一组，不逼一天刷好几轮。
- **到期按天整批**：卡片可用与否看 FSRS due 落在哪个学习日（due < 下一学习日起点即今日到期，学习日默认 04:00 起整批可用），
  不按具体时刻；否则昨夜评为「忘れた」的卡会在次日凌晨陆续到点冒出、破坏「学完」状态。存储的 due 时间不动。
- **每天上限**（新词 20 / 复习 200 / 一组 15）是保护机制，不是硬限制：额度用完后 `startSession()`
  发现 `/api/session` 返回空组会自动带 `extra=1` 重调一次突破上限，没有单独的按钮文案。
- **每日切分点默认凌晨 4 点**（`day_start_hour`，可在设置里改）：4 点之前算前一天。
  不要改回 0 点——用户经常半夜背词，0 点切分会把一次学习劈成两天。
- **揭示层只追加 DOM，不要整页重绘**。`.layer` 带 `fade` 动画，整页 `innerHTML` 重画会让
  已经出来的层重播一遍淡入，用户看到的现象是「出第三层时第二层闪一下」。
- **归档与 pending 状态**：`words.archive_reason` = `manual`（用户手工归档）/ `missing`（书签里没了，
  构建脚本自动归档）/ `duplicate`（异读合并归档）/ `restored`（用户恢复过）/ `pending`（直接追加、尚未合并进书签）。
  构建脚本导入时只保留 manual/duplicate 的归档，其余（missing/restored/pending）重新激活。
- **返回上一词是回退进度**（不是只读回看）：右滑（或完成页「直前の語に戻る」）调 `POST /api/undo-review`
  按 `reviews.state_before` 还原并删该日志，再当当前卡重答；归档跳过的卡记在 `S.skipped`（含快照）防回退落到已归档卡。
  左縁（28px以内）起手的右滑例外：直接回首页（子页面同理）。
- **加载指示不要自己另外写 spinner**：入口按钮靠按钮忙（`act(btn, fn)`，点下去立刻禁用 + 转圈）；
  设置/学习记录骨架屏下方、列表追加加载 sentinel 仍用 `.pageload` 转圈，单词详情/查词弹层用弹层内转圈。
  **新加会发请求的按钮要用 `act()` 包起来**——用户公网访问延迟 500ms+，不防连点会重复提交。
- 单词详情弹层是「先开弹层转圈、请求回来再填内容」，不要等 fetch 完才 `sheet()`。
- **UI 全日文**，只有「中国語の意味」层里的词性标签是中文（属于该层内容，用户确认保持现状）。
- **苦手诊断**：`reviews` 尾随 10 次里忘れた+難しい ≥2 且尾随 5 次有失败 → 该词算「苦手」
  （连续できた会自动毕业摘牌），`/api/session` 组卡现算注入 `c.weak`（统计 + `data/diagnosis_hints.json`
  里模型生成的易混词辨析），表記层显示苦手 chip + 辨析块（**问题层不显示，会漏答案**）。
  苦手词的漢字题出假名输入框：客户端本地判分（kata2hira 后与 reading/异读精确比对），评分时原文落
  `reviews.answer`，diagnose 把实际誤読喂进辨析 prompt 并参与缓存 key（新誤読出现 → 次日重生成针对性
  覚え方）。読み题不设输入（IME 会泄底）。
  辨析由 `_diagnose_loop` 每天 06:00 增量生成（启动时补跑一次；`tools/diagnose.py`，llm_judge 的缓存/探活作法，端点不通跳过），
  词数据不变不重调；`ask_context` 也注入 weak 供 AI 结合回答。
- **AI 助手入口**：卡片 ⋯ 按钮直接打开全屏 AI 聊天层（`sheet()` + `chat-sheet chat-full`，
  头部带归档与关闭按钮；点遮罩或下拉也能关）。输入盒在外框一体型里（左输入栏 + 右侧圆形发送键），
  消息流在输入盒上方展开。単語一覧详情从按钮开同一套聊天部件（`askChatHTML`/`wireAsk`）。
  問題は背詞中・詳細のAIチャットでその場で直す運用に一本化したため、
  没有報告機能（ホーム入口・一覧・API・AI の resolve_report 都不提供）；`feedback` 表未使用。
- **弹层键盘几何（standalone）**：弹层用 `position:absolute` + `positionSheets()` JS 闭环定位，不要改 fixed，改后必须真机验。

## 踩过的坑与调试

- **前端改动前**：先读根目录 `DESIGN.md`（视觉与按钮规范，新增 UI 同步补充规范）。
- **踩过的坑全表在根目录 `PITFALLS.md`**（按主题分类：iOS 视口与外壳 / 滚动·模糊·动效几何 / 前端缓存与发布 /
  数据管道与查词正确性 / 构建·部署·运维），改 UI、动效、构建或部署前先扫相关分类，细节以该表为准。
- 设备端测量面板：首页连点标题 5 次（或 URL 加 `?debug=1`）打开，显示 build、vv、innerH/clientH、
  dvh/vh、safe-area、底栏与屏幕位置、scrollY、弹层 rect、active 元素。iOS 布局问题靠这个定位，不要猜。
- 改动画前先照 `ANIMATIONS.md` 填状态表；`?debug=1` 自动慢动作 ×5（`?slow=N` 覆盖），ego 调试动画时开 debug 取中间帧。
- 改了构建管线/查词逻辑后跑回归测试：`node tests/test_lookup.js`、`node tests/test_md.js`、
  `.venv/bin/python tests/test_build_caches.py`、`.venv/bin/python tests/test_notify.py`、
  `.venv/bin/python tests/test_ask.py`（内置 AI 协议/校验）、`.venv/bin/python tests/test_segment.py`（长按选词服务端分词/词典形）。
  改了对应规则时同步更新用例预期（规则版本号 bump 的地方）。

## 提交

`.gitignore` 里已经排除：`sources/`（667MB 数据源）、`data/`（数据库 + 音频 + 日志 / vps.json / known_hosts / vps_backup / magpie.json / magpie.key）、
`.venv/`、`.scratch/`、`bookmarks.json`（导出物，可重新生成）、`VPS.md`（VPS 运维笔记，不入库）。只提交代码和配置。

**仓库是公开的**：真实 IP、tailnet 域名、SSH 密钥路径、实例 / 安全组 ID、阿里云账号邮箱都**不许**进仓库
（`data/` 下的配置文件已经 gitignore；文档里一律写占位符）。提交前扫一遍：

```bash
git grep -nE "([0-9]{1,3}\.){3}[0-9]{1,3}|ts\.net|\.pem|i-wz|sg-wz|@126\.com" -- . | grep -v "1\.2\.3\.4"
```
