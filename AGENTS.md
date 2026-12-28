# AGENTS.md

给后续会话/代理的项目上下文。动手前先读这个。

## UI 设计

- **任何前端页面、组件或样式改动前，先读根目录 `DESIGN.md`**，沿用其中的视觉语言与按钮规范；新增 UI 内容时同步补充规范，不要另造页面专属风格。
- 涉及 AI 对话页或弹层键盘几何时，再读 `docs/chat-sheet.md`。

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

## 踩过的坑（别再踩）

1. **`launchctl kickstart` 不带 `-k` 不会重启已运行的服务**——改完 `app/server.py` 以为生效了，其实没有。
2. **书签导出需要完全磁盘访问权限**。launchd 拉起的进程要单独给 `.venv/bin/python` 指向的真实二进制授权
   （`~/.local/share/uv/python/cpython-3.12.16-macos-aarch64-none/bin/python3.12`），已经授权好。
   授权掉了也不会整体失败：`run_export.py` 里导出是 optional，失败就沿用上一次的 `bookmarks.json`
   继续构建推送，日志打一行 `!!! 导出书签 失败…`。新书签要手动跑 `python3 extract_bookmarks.py`（终端有权限）。
3. **iOS standalone（加到主屏幕）的 `100dvh` ≠ 屏幕高度**：实测屏幕 956pt 时 `100dvh` 只有 894
   （扣掉了状态栏 62pt），`100vh` 才是 956。所以学习页外壳在 standalone 下必须用 `100vh`，
   Safari 标签页里才用 `100dvh`（那边 dvh 正好等于可见区）。前端用 `html.standalone` 类区分。
4. **底部控件要落在安全区里**：Face ID 机型底部安全区 34pt，屏幕圆角半径约 62pt。
   离底边只有 8pt 时圆角会横向切掉约 31pt。现在评分栏底部内边距 = `8px + env(safe-area-inset-bottom)`，
   离底边 42pt。
5. **学习页是「应用外壳」结构**：顶栏 / 评分栏是 flex 定高项，中间 `.scroller` 独立滚动。
   不要改回 `position: fixed`（iOS 页面不足一屏时贴的是布局视口底部）或 `sticky` 套 flex（WebKit 不稳）。
   子页面（単語一覧/補充待ち/設定/学習記録）同理用 `#app.subshell` + `.subscroll` 外壳、顶栏 static：
   sticky 在 iOS 滚动时会漂移十几 px（2026-12 真机实测），不要加回。窗口滚动位置改为 `.subscroll.scrollTop`，
   追加加载全量重绘时要捕获并恢复（`prevSubScroll`），sentinel 的 IO root 设为 `.subscroll`。
6. **例句匹配必须带假名读音**：Tatoeba 里很多词只写假名（切っ掛け 0 句，きっかけ 24 句）。
   候选表记 = 书签表记 + 词典条目全部表记 + 假名读音；假名形式的左边界要放行助词、挡住汉字。
   名词若是五段动词派生形（戸惑い←戸惑う）且词典里确有该动词，补动词活用匹配；>60 字条目
   按句拆分后 ≤60 字的片段也参选。这两类是次级候选，只补位不抢主候选名额（抢过会把憩い
   这类词原有例句挤掉）；片段 id 用 `原id+f序号`，共用原 id 会让不同片段的音频撞名串音。
7. **open_jtalk 的 `-u` 用户词典无效**，而且 mei 音色在孤立短词上音调会晚一拍（標签是对的，声学实现不对）。
   所以单词音频换成了 edge-tts（在 VPS 上生成）。open_jtalk 现在只负责读音元数据：
   `build_audio.py` 跑它但把音频丢到 `/dev/null`，只解析 trace 拿振假名 / 朗读文本 / 音调，
   所以本地不再有 m4a，也不需要 `afconvert`。
8. **`data/app.db` 里可能有用户自己的复习记录**，测试请用副本（`MONOKAKIDO_DB=... uvicorn ... --port 8799`），
   不要直接往正式库写。**现在的正式库在 VPS 上**（`/opt/monokakido/data/app.db`），Mac 上那份只是构建临时库。
9. **VPS 运维（安全组 / ufw / sshd 收紧 / 非 root 服务用户 / 阿里云内网服务被 Tailscale netfilter 丢包 /
   远程开防火墙留后路）单独写在本地 `VPS.md`**——那份是通用的，别的应用上 VPS 也能直接照抄；
   **它已 gitignore、不入库**（仓库是公开的，运维细节不往外放）。文件不在的话先问用户要，别自己重建。
   和本项目绑定的只有三条：服务以 `mk` 用户跑（`/opt/monokakido` 全归它）；`sync.py` 推送用
   `rsync -rlptz`（**不能带 `-o/-g`**，否则 root 推送会把属主改成 Mac 的 uid/gid → VPS 上变 `UNKNOWN:staff`）；
   VPS 端构建用 `sudo -u mk`。
10. **静态资源没有 `Cache-Control` 时，手机会一直用启发式缓存里的旧 `app.js`**——刷新多少次都没用
   （service worker 的 `fetch()` 也是走 HTTP 缓存）。现在 `/` 和无版本号的资源发 `no-cache`，
   `/api/*` 发 `no-store`，**带 `?v=N` 的资源发 `immutable`（内容不会变，直接长期缓存，省一次往返）**。
   **改前端代码时把 `static/app.js` 里的 `APP_VERSION` 和 `index.html` / `sw.js` 里的版本号一起 +1**，
   否则手机上会一直拿旧文件。`tools/sync.py push` 推送前会自动校验这四处一致，不一致拒绝推送。
   首页渲染完会预取 `/api/session`，点「スタート」不用等（弱网下每次请求 0.5s+）。
11. **service worker 的作用域默认是脚本所在目录**：`/static/sw.js` 只管 `/static/`，首页永远不受控
   （之前一直是这样，所以离线外壳其实没生效）。注册要显式 `{scope:'/'}`，服务端给
   `/static/sw.js` 发 `Service-Worker-Allowed: /`。
12. **五段动词活用表不能混音便形**：促音便只属于 う/つ/る，イ音便只属于 く/ぐ，撥音便只属于 ぬ/む/ぶ，
   す 行没有音便形。写错的话「湿った」（湿る）会被当成「湿す」的变形，拉进错例句。
13. **模型判定缓存（`data/build/verdicts.json`）的 key 不绑模型**：判定是关于数据的事实，
   换模型不该丢。每条记 `_model` 标明来源，复核过的把旧值留 `_prev`。模型不可达时只用缓存 / 规则，
   `reachable()` 探一下就不要超时。并发用默认 3 + 全局 0.5s 间隔（硬上限 2 req/s），别调高——会触发风控。
14. **弹层（sheet）打开时背景必须锁住滚动**：单词详情/报告/手工添加都是底部弹层，卡片内部
   `overflow:auto` 滚到底后滚动链会传给背后的单語一覧（内容在移动、详情不动）。`sheet()` 打开时给
   body 加 `sheet-open`（`overflow:hidden`）、卡片加 `overscroll-behavior:contain`，另外 iOS 上
   `overflow:hidden` 锁不住背景滚动，靠 `app.js` 里一个非 passive 的 touchmove 守卫拦遮罩区的滑动。
15. **`sync.py push` 在 agent/手动跑时必须带 `--detach`**：构建链在 VPS 上是分钟到半小时级，挂前台等
   会被命令时限（约 10 分钟）杀掉，VPS 那步跟着中断，一重跑又从头来——死循环（2026-12-27 实测）。
   `--detach` 让构建链在 VPS 上 `setsid+nohup` 后台跑完（日志 `/tmp/mk-build.log`），本机立即返回，
   断线也不中断，构建没跑完不要重复 push；launchd 无人值守跑不带它（要靠退出码判断成败）。各步缓存
   都在 VPS `data/build/` 里、推送不覆盖：模型判定 `verdicts.json`、例句复核 `verify_cache.json`
   （按句子+span+词性哈希，`verify_job` 规则改了 bump 掉 key 里的 `v1`）、匹配 `ranked_cache.json`
   （按词条 headline+词典表记+词性签名存每词 ranked，语料哈希变了整表失效；tomoshi.db 只比 size+秒级
   mtime——rsync -t 到 VPS 只保留秒级时间戳，纳秒永远对不上；匹配/打分逻辑改了 bump `word_sig` 的 `v1`）、单词读音 meta 里的 `_sig`
   （headline 没变就跳过 trace）、edge 音频按文件存在与否；`forms.text`/`jpn_defs.entry_id` 的索引随
   `tomoshi.db` 一起同步（源库没建时 `build_dict` 启动会 `CREATE INDEX IF NOT EXISTS` 兜底，但 VPS 上
   文件属 root、`mk` 写不进去，所以索引必须在本机先建好再靠同步带过去）。
16. **测构建的缓存『全命中』路径必须先删产物、再看退出码**：脚本中途崩了、旧产物还留在盘上时，拿旧
   文件比对会测出假通过（2026-12-27 实测：匹配缓存全命中时因 `zh_ids` 未定义崩溃，本地却「测出」通过，
   因为 `examples.json` 是上一轮冷跑的旧文件）。同类坑：把变量挪进 `if misses:` 这类条件分支时，务必确认
   全命中时下游引用仍有定义。验证构建步骤看三样：退出码、产物 mtime 已更新、关键统计行（如含中文译文链接数）在。
17. **长按查词的还原候选宁缺毋滥**：`deinflectForms` 对落点附近每个子串都做活用还原，会拼出真实存在的
   无关词（如从「はます」还原出「はる」，2026-12-27 实测长按「ますます」弹出一排无关词），服务端只认精确
   命中时这就是假阳性、还会顶掉「未登録」态。所以一段动词的「+る」还原只对え段/汉字词干放行，`する/くる/いる`
   这类词干一字的例外单独补；分词器把叠词切碎时（如ますます被切成ます+ます）靠相邻等值段合并兜底。
18. **每日通知走 Web Push，VAPID 密钥存在 settings 表（`vapid_public`/`vapid_private`）**：
    pywebpush 只装在 VPS 的 `.venv`（`uv pip install --python .venv/bin/python pywebpush`，和 edge-tts 同样不在仓库依赖里）；
    代码懒 import 它，缺了只是通知不可用、服务照常起。秘密鍵は raw の base64url で存える（PEM 形式だと pywebpush の
    `from_string` が受け付けない、2026-12 实测）。キーを換えると既存の購読は全部失効するので気軽に初期化しない。
    iOS ではホーム画面に追加した PWA（16.4+）からしか通知できないため、設定ページで standalone でない iOS には
    その旨を出した上でスイッチを無効化する（設定の通知はスイッチが本体で、時刻欄はオンのときだけ出す。
    テスト通知ボタンは debug 時のみ表示）。送信側は常駐プロセスの `_notify_loop` が1分ごとに自查し、
    `notify_last_sent`（庫内、前端には返さない）で学習日ごとの二重送信を防ぐ。
19. **轮询 VPS 构建别用 `pgrep -f 'merge_pending|build_dict|…'` 裸模式**：`-f` 匹配完整命令行，远程
   shell 自己的 cmdline 里就含 `merge_pending` 子串（正则第一个替代项），pgrep 只排除自身、不排除
   父 shell，所以构建早已跑完也永远 `RUNNING`，`DONE` 分支不可达，只能跑满循环、以假「超时」退出
   （2026-12-27 实测两次：同一时刻对照，原模式 `RUNNING`、修正模式 `DONE`、进程表为空）。模式加
   中括号防自匹配：`'[t]ools/(merge_pending|build_dict|build_examples|build_audio|build_db|merge_variants|build_audio_edge)\.py'`。
   判断完成与否看三样：修正版 pgrep、`/tmp/mk-build.log` 的 mtime 与链尾输出、进程表为空——
   前台 push/launchd 那条链的输出不进 mk-build.log，只看 tail 会误判。
20. **子页面外壳的模式类（subshellmode）三件套**（2026-12 外壳改造连踩）：`setMode(false, true)`
   同步在 html/body 上切 `subshellmode`，细节缺一不可——
   ① body 基础样式带安全区 padding，外壳模式必须 `body.subshellmode { padding: 0 }` 关掉，安全区改由
   `#app.subshell` 的 `padding-top: calc(14px + var(--sat))` 承担一次；漏关会出现窗口能滚 62px、
   标题被顶走（待补充页实测）。② **不要给 html/body.subshellmode 加 `height: 100%`**：iOS 独立版下这会把
   布局视口压成 dvh（894），而外壳按 vh（956）布局，底部 62px 落到屏幕外（列表截断/底部白边）。
   必须用 `html.standalone.subshellmode { height: 100vh }` 覆盖（与 studymode 第 72 行的规则同理）；
   判据是设备端调试面板的 innerH：正常 956，被压时 894。③ `classList.toggle(name, undefined)` 是
   翻转不是移除，`setMode` 里的开关一律传 `!!xxx` 布尔值（曾因此冷启动进首页把模式翻开、标题顶进状态栏）。
21. **外壳页面的边缘滑动返回**：`dragStyles` 的遮挡补偿（`margin-top: -sat` 上拉 + 加大 padding）是给
    文档流页面的，外壳（study/subshell）已全屏且 padding 已含安全区，再套用会整页上移一个安全区、
    结束再落回——`applyDragCover` 对外壳直接跳过。`showHomeBehind` 的下层首页克隆
    `marginTop` 要直接写 `var(--sat)`，不要读 body 的 paddingTop（外壳模式下是 0，克隆会向上错位 62px）。
    另外带 transform 的祖先下，overflow 滚动区只画顶部瓷砖（拖动时下半白）：拖动期间把 `.subscroll`
    改 `overflow:visible` 并 `translateY(-scrollTop)`，结束由 `undragSubScroll` 还原 overflow 与 scrollTop。
22. **顶栏/筛选条模糊层的几何（裁剪线）**：滚动区以 `margin-top:-52px` 探入顶栏下方，**其上沿就是一条
    裁剪线**；渐变在裁剪线处必须完全不透明，否则裁剪边会露成一条直线切过色块/文字（2026-12 实测两次）。
    渐变起点放在裁剪线位置（标题下沿 `sext+44px`），再往下用多档 color-mix 停靠点做非线性淡出，
    到顶栏下边缘外约 14px 全透明；筛选条同理（起点在胶囊上方、胶囊底部下方全透明，mask 尾巴可略长于渐变）。
    模糊层（`::before`）必须 `pointer-events:none`，否则它伸进滚动区的部分会拦截触摸、列表滚不动。
    层级：单词一览/待补充的顶栏 `::before` 在 wl-fixed 内直接 `display:none`，模糊只由 wl-head 那层负责、
    且在胶囊层之下（空隙透出模糊的列表行）；不要靠提升 wl-head 的 z-index 把整条压到顶栏之上——它向上
    延伸的模糊层会连带盖住标题。列表在顶部（scrollTop ≤8）与水平滑动期间（`body.swiping`）关 backdrop-filter：
    前者是「到顶不模糊」，后者是模糊每帧对着移动的列表重算会卡。这套逻辑统一在 `wireSubScroll()`。
23. **筛选分页滑动的几何与重绘保位**：
    - `.pager` 必须全宽出血（`#app.subshell .pager { margin-inline: -14px }`）+ `.pager-page` 内侧
      padding 14px，否则裁剪线离屏缘 14px，滑出动画没到边就被截断。
    - 着色是相邻边锚定（旧按钮靠相邻边退色、新按钮从相邻边长大，中间空白不涂）；fill 层之下要露出
      未选中态浅底（baseBg），按钮自身底色在着色期间设为浅底而不是透明（设透明会直接透到页面底色）。
    - 全量重绘会清掉新 DOM 的 `scrollLeft`/`scrollTop`：渲染前捕获 `prevTabScroll`/`prevSubScroll`，
      渲染后先恢复再做可见性检查；追加加载恢复纵向位置；sentinel 的 IntersectionObserver root 必须设为
      `.subscroll`（窗口根下内部滚动区的 sentinel 触发时机不对）。
    - 目标按钮露出用最小滚动（ensure-visible），居中式定位会让按钮列在拖动中跳位；拖动中的露出滚动用 smooth。
    - 收尾：松手即同时启动着色 tween 与纸片滑出，邻页数据并行等待，至少等满 405ms 再换页渲染
      （CSS 过渡与 rAF 时钟不同步时以晚的为准），且渲染前不要 clearTabPaint（旧 DOM 完成态直接由新 DOM 选中态接替）。
24. **快照层复现外壳（pop-sub）**：子页面被 `snapshotLayer()` 移进层时，层内要按外壳复现——
    `.pop-inner` 用 flex 列 + `height:100vh`（不要 dvh，独立版下快照底部同样会被截 62px） +
    `padding-top: calc(14px + var(--sat))`，wl-fixed/topbar 改 static，并把 `.subscroll.scrollTop`
    移交到克隆节点；层内的 backdrop-filter 关掉（260ms 动画里实时重算模糊会卡）。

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
