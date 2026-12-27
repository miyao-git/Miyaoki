# AI 对话页（chat sheet）重构说明

写给接手整体重构的模型/人。先读 `AGENTS.md`（工程规则、版本发布流程），再读这份。
现行版本 v92（全屏对话页重构后）。文档保留 iOS 键盘几何的实测约束；旧版问题单列在 §5。

## 0. 范围与文件

- 前端单文件：`static/app.js`（无框架）、`static/style.css`、`static/index.html`/`static/sw.js`（版本号）。
- 对话页相关代码：
  - `askChatHTML()` — 对话 DOM（空态建议、消息区 `.ask-log`、覆盖式历史面板、输入盒 `.ask-box`）。
  - `chatHeaderHTML()` — 单词表記与右侧工具区（⋯ / 💬 两个入口共用；headline 已含读音，不重复显示）。
  - `wireAsk(el, c)` — 消息渲染、流式发送、本地历史、工具栏按钮、发送按钮逻辑。
  - `openAsk(c, firstMsg)` — 词卡 💬 / 报告「AIに修正」/ 单词列表详情入口。
  - `openMore(c)` — 背词页 ⋯ 菜单入口（内嵌同一套对话部件，除标题行多一个归档按钮）。
  - `sheet(html)` — 所有弹层（词卡详情、报告、手工添加、查词、对话）共用的弹层工厂。
  - `positionSheets(predictedVvh?)` — standalone 下弹层的键盘几何闭环定位（本文最大难点）。
  - `kbPredictedHeight()`、`updLogFade()`、`sheetDrag` 下拉关闭、`mdHTML()` 迷你 Markdown。
- 后端：`POST /api/ask`（`app/server.py`）NDJSON 流：`{"t":"d","v":增量}` / `{"t":"end","reply":…,"done":[…]}` / `{"t":"err"}`。
  动作模式（回复以 `{` 开头）不流原始 JSON，收完解析执行修复动作后在 `end` 里给 reply + done。
- 本次重构只动对话页 + 它依赖的 `sheet()`/`positionSheets()` 键盘定位，**不要动** FSRS 学习流程、查词分词、构建管线。

## 1. 产品需求（用户已逐条确认，不要改回）

### 入口与布局
- 对话页**全屏**（`chat-full`：无圆角、不留边距），消息区占满剩余高度、输入盒贴底。
- 消息区滚动条**贴屏幕边缘**：卡片横向 padding 为 0，子元素 `padding-inline:14px`，输入盒 `margin-inline:14px`。
- 标题行：左侧 `AIアシスタント` 小标签 + 单词表記（headline 已含读音），右侧工具区**右对齐**；标题区与消息区同底色、无分割线：
  历史记录图标、新对话图标、（仅 ⋯ 入口且对话未开始时）归档图标、✕ 关闭图标。
  工具按钮是纯 icon（SVG，见 `ic()`/`IC`，不要用 emoji）。
- 无消息时显示简洁空态与三个建议问题；建议只填入输入框，不直接发请求。
- ⋯ 入口的归档按钮：对话一开始就隐藏（只留标题行的 ✕ 和工具图标）。
- 关闭方式：✕ 按钮、下拉关闭手势（仅消息区滚到顶时可拉，见坑 P9）。全屏无遮罩点击关闭（非全屏弹层点遮罩关）。

### 消息与发送
- 用户消息右侧气泡（纯文本），AI 消息左侧气泡（`mdHTML` 渲染：粗斜体、代码、http(s) 链接、标题、列表、引用；未闭合标记流式时保持原文）。
- 发送后先显示三点等待动画，首个增量到达换成流式增长的气泡；每来一段增量就 `scrollTop = scrollHeight` 贴底（重构时注意：这会让用户手动上滑时被拽回，见剩余问题）。
- 动作模式的修复结果以 `✓ …` 行追加在回复后并 toast「修正しました」；失败时把失败文案写进气泡/等待泡并存入历史。
- 输入盒外框一体：左输入框 + 右下圆形发送键。空输入时发送键是**浅色主题色**（`color-mix` 的 accent，不是灰色），有字时变实心 `var(--accent)` 白箭头；输入文字用 `--fg`，placeholder 用 `--dim`。Enter 发送。
- 发送按钮走 `act()`（防连点、忙碌转圈）——公网访问延迟 500ms+，新加的请求按钮必须用 `act()`。

### 自动弹键盘 / 收键盘（都是预期行为，不要「优化」掉）
- 从 ⋯ 或 💬 点开（无预置消息）**直接弹键盘**：必须在点击手势里同步 `focus()`（iOS 只认手势内聚焦）。报告页「AIに修正」是自动发问的路径，**不**聚焦。
- 历史列表里恢复会话、点「新しい会話」后也要同步聚焦弹键盘。
- **发消息后键盘自动收回是对的**（用户确认），不要加防失焦把它留住。
- 点对话框空白处收键盘也是用户预期的收键盘方式。

### 本地历史记录
- 按单词存 localStorage：`mk_askhist_<identifier>` = `{active, convs:[{id:时间戳, messages:[{role:'user'|'ai', content}]}]}`，上限 20 个会话 / 每会话 100 条，非活动的空会话会被修剪。
- 重开恢复上次会话的气泡和发给模型的上下文（`ai`→`assistant` 映射后拼 `hist`）。
- 「新しい会話」开新会话；「履歴」在消息区上方打开全高面板（日期 + 首条用户消息摘要），不挤压或改写消息滚动位置；可恢复旧会话、可删除（删到当前会话时切到最新会话；删光了新建空会话）。
- 工具行显隐：没有消息且会话数 ≤1 时整行隐藏；历史按钮在会话数 ≤1 时隐藏。

### 滚动区体验
- 消息区上下渐进模糊：内容被切断的那一侧才糊 28px（`f-top`/`f-bot`，`updLogFade()` 按 `scrollTop` 切换），滚到顶不糊顶、滚到**底**不糊底。
- 下拉关闭与消息滚动不冲突：消息区不在顶部时下拉交给原生滚动；滚到顶时下拉才接管关闭（拖过 110px 松手关闭，否则回弹）；输入框上的触摸不接管。
- **键盘收起再弹起时，消息区以「可见区域下边界」为锚**：弹出键盘后，输入框上方应该还是收起前视口底部那几行（内容超过一屏时不是最后一条消息）；内容不足一屏时锚点就是最后一条消息的底边。展开时同理还原，不跳到底、也不留在半空被输入框切掉。

### 键盘几何（硬性验收标准）
- 键盘弹起时输入框贴在键盘上方系统附件栏（↑↓✓ 那条）上方约 20px：不远、不重叠、不露系统 UI 缝。
- 弹层底边沉到键盘后面盖住缝隙，点空白处收键盘时**不能闪露下面的背词词卡**。
- 键盘弹起收起全程输入框匀速贴着键盘沿滑动，不抖、不跳变。
- 背后的背词页**不能跟着键盘弹上去**（弹层盖住时背景固定看不出来即可，全屏对话天然满足）。
- 收起键盘后**再点输入框必须能唤醒键盘**，且这次 tap 不能顺带关掉对话、不能选到背词页底部的评分按钮（历史上因此连着评过去好几个词）。

### AI 思考
- 当前模型是 magpie 端点的 `group/deepseek`，会返回 `reasoning_content`，代码只取 `delta.content`（思考不显示）。实测 `reasoning_effort`/`enable_thinking` 参数该端点基本不认（加了也没用），**不要**为加默认强度去传这些参数。速度本身不慢（1~3s），保持现状。

## 2. 设备与坐标系事实（实测，某台 Face ID iPhone，standalone PWA）

| 量 | 值 |
|---|---|
| 屏幕高 | 956pt |
| `--sat`（状态栏） | 62 |
| `--sab`（底部安全区） | 34 |
| `100dvh` | 894 |
| `100vh` / `innerHeight` | 956 |
| `clientHeight` | 894 |
| `visualViewport.height` 键盘关 | 956（注：含状态栏那 62，所以很多公式里关态目标是 `fullH - sat`） |
| `visualViewport.height` 键盘开 | 495（拼音键盘；已缓存到 localStorage `mk_kb_vvh`） |

- 用户主要在 iPhone 上以「加到主屏幕」的 standalone 模式用，经 Tailscale 访问 VPS。
- Safari 标签页（非 standalone）走 CSS：`.sheet{position:fixed;inset:0}`，`positionSheets()` 直接 return 不干预。
  重构必须两条路都过（用户日常是 standalone）。

## 3. 现状实现架构（重构前必须理解）

### 弹层与定位闭环
- `sheet()` 建 `.sheet > div` 卡片挂到 body，加 `body.sheet-open` 锁背景滚动，点遮罩（target===el）关闭，`el.remove` 被重写为关最后一个弹层时去掉锁。
- standalone 下 `.sheet` 是 `position:absolute`（文档坐标）。**为什么不用 fixed**：fixed 走布局视口（100dvh=894、原点在屏幕顶端），绘制/光标/可视视口以状态栏下沿为原点，两套坐标差一个 `--sat`（62）：症状是卡片底边距屏底 62pt 漏白边、输入框光标比框低 62pt。
- `positionSheets()` 闭环：先设 `height/top` 猜值，再量 `getBoundingClientRect().bottom` 算 `delta` 修正 `top`，使底边落在目标（client 坐标 `sat + targetH`）。容器高度多伸一个 `--sat` 到屏顶上方盖住状态栏区（不然顶部漏一条背景白边）。
- 触发时机：`visualViewport` resize/scroll、window resize/scroll 统一经单个 rAF 调度；focusin/focusout 后 80ms / 350ms 兜底、聚焦前主动调用（预测）。v91 已去掉 300ms 轮询。
- 屏幕高 / 安全区读数按 window resize 缓存；预测键盘高只对触发预测时的最上层弹层生效，关闭或换层后不会误缩下层。
- **只有最上层弹层**为键盘缩高，下层弹层保持原位（否则词卡会被顶上去）。
- 聊天卡高度上限用 JS 实设 px（百分比 `max-height` 在 iOS flex 容器上不生效）。

### 当前几何公式（v90，含连续渐变）
```
fullH   = sheetFullHeight()                     // max(100vh 探针, screen.height)，约 956
realKb  = vv.height < fullH - sat - 80
effVvh  = predicted && !realKb ? predicted : vv.height
kbK     = clamp((fullH - effVvh) / 80, 0, 1)    // 仅最上层；全关 0、全开 1，最后 80px 收尾才退余量
targetH = effVvh - sat + (260 + sat) * kbK      // 260 = 沉到键盘后面的余量
卡片 paddingBottom = 18 + sab + 280*kbK         // 与余量同量加大，输入框实际位置不变
```
端点校验：关态 `effVvh=956, kbK=0 → targetH=894`；开态 `effVvh=495, kbK=1 → targetH=755`。v89 曾把关态误当 894 写成 `effVvh+260*kbK`，输入框沉了 62px——改公式先验算两端点。

### 聚焦前预缩（防 iOS 平移文档）
- iOS 聚焦输入框时为了露输入框会平移文档（`visualViewport.offsetY` 跳到 ~461），我们的绝对定位弹层会被带偏再弹回来，肉眼就是「上滑一下再回弹」。
- 对策：聚焦**之前**先按预测键盘高（缓存 `mk_kb_vvh`，没缓存按屏高 52% 估）把弹层缩好，布局就位后 iOS 不用平移。
- 程序化聚焦路径（openAsk/openMore/恢复会话/新会话）：点击手势里同步 `positionSheets(kbPredictedHeight())` 再 `focus()`。
- 手动点输入框路径：`touchstart` 只**记录**目标（绝不在 touchstart 缩层，见坑 P3），`touchend`（tap 判据：移动 <10px、<600ms、且未聚焦）里先缩层再 `focus()`，并 `preventDefault` + `suppressNextClick()` 吞掉尾随 click。

### 消息区锚点（v87）
- `positionSheets` 改高前先算 `anchorBottom = min(scrollTop + clientHeight, 最后一个子元素底边)`（内容不足一屏时 scrollHeight 顶格量不到真实底边，用子元素 rect 兜底），改高后 `scrollTop = clamp(anchorBottom - 新clientHeight)`。
- 消息区只在**实际高度变化**时做下边界重锚；相同高度的 vv scroll / 重复校正不回写 `scrollTop`。真实拖动与惯性滚动期间跳过重锚，主动聚焦 / 收键盘时清除该滚动标记。
- 背景滚动锁：`body.sheet-open{overflow:hidden}` 在 iOS 锁不住，靠 `touchmove` 非 passive 守卫拦遮罩区滑动 + 卡片 `overscroll-behavior:contain`。

## 4. 坑点清单（症状 → 原因 → 现对策 → 状态）

- **P1 fixed 坐标系错位**：standalone 下 fixed 弹层底边漏 62pt 白边、光标错位 62pt。→ 绝对定位 + JS 闭环定位（见 §3）。状态：已绕开，但机制脆弱，是重构主因。
- **P2 iOS 聚焦平移**：聚焦时文档平移，弹层先弹一下再回来。→ 聚焦前预缩层（预测键盘高）。状态：基本解决；设备上第一次弹键盘（无缓存）仍可能轻微平移。
- **P3 touchstart 缩层移走命中区**：点输入框时 touchstart 就缩层，输入框移出手指位置，松手点不到它 → 键盘唤不醒、UI 弹上去又弹回来；尾随 click 落到遮罩关掉对话，连点又选到背词页评分按钮（进度前进好几个词）。→ touchend 才缩层+聚焦+吞 click（v85/v86）。**touchstart 绝不能动布局**。
- **P4 发送后收键盘**：点发送键失焦 → 键盘收回。用户确认这就是预期，**不要**加防失焦留键盘（v85 试过，已回退）。
- **P5 键盘附件栏缝/距**：弹层底边必须沉进键盘后面盖住与附件栏之间的背景缝，同时底部内边距同量加大托高输入框；余量太小露缝、太大输入框离键盘太远。数值全是实测调出来的（余量 260、内边距多加 280*kbK、净距附件栏约 20px）。
- **P6 收键盘动画追赶期闪露词卡**：点空白处收键盘时 vv 高逐帧变化，JS 改高慢几帧；余量 48px 时露出下面的词卡闪一下。→ 余量加大到 260px 盖住（v88）。
- **P7 几何二值翻转抖动**：收键盘到阈值时 padding/余量二值翻转，输入框和对话区高度瞬间跳 ~100px（「抖一下」）。→ kbK 连续渐变（v89/v90 修坐标）。教训：改公式必须验算开关两端点 + 中段连续性。
- **P8 消息区滚动锚定**：缩层时浏览器保持 scrollTop（px 不变）→ 视口底部那几行被输入框切掉/内容留在半空。简单贴底（scrollTop=scrollHeight）又错在内容超一屏且用户在中间阅读时不该跳到底。→ 可见下边界锚（v87）。**剩余问题**：滑到底时仍有不自然弹动（见 §5）。
- **P9 下拉关闭 vs 消息滚动**：共用 touch 序列会互相抢。→ 只在消息区滚到顶才接管，`touchmove` 非 passive 且只在接管时 `preventDefault`，输入框目标不接管。**注**：曾试过「滚动冻结」对抗 iOS 平移，已明确失败并移除（v77），别重走。
- **P10 长按查词选区手柄泄漏**：长按触发查词后，iOS 系统选区/蓝点手柄有时在松手后才冒出来浮在弹层上。→ 松手后守候 2.5s 持续清选区（`lpSession` 令牌防旧定时器关掉新会话），已有回归用例在 `tests/test_lookup.js`（假 DOM+假时钟），改手势逻辑必须跑。
- **P11 背景滚动穿透**：iOS 上 `overflow:hidden` 锁不住背景滚动。→ `touchmove` 源头拦截遮罩区滑动。
- **P12 iOS flex 百分比 max-height 失效**：内容长了把标题顶出屏。→ JS 实设 px maxHeight。
- **P13 污染式「修复」反复复发顶部白边**：容器必须往上多伸一个 `--sat` 盖住状态栏区，只调底边不调顶边会反复漏白边（历史多次）。
- **P14 双模式分叉**：standalone 走 JS 绝对定位，Safari 标签页走 CSS fixed。JS 几何全部以 `html.standalone` 为门闩，别把两条路混了。

## 5. v91 解决的旧版问题

1. **重复回写 `scrollTop` 导致底部弹动**：v90 及之前在每次 `positionSheets`（含轮询、vv scroll）都重算并回写锚点。v91 只有目标高度真的变化才重锚，普通滚动 / 重复事件不改写。
2. **流式输出强行拽回底部**：每个增量的 `scrollTop = scrollHeight` 已改为先测 `nearBottom()`；用户上滑后保留阅读位置，新发送一条消息才主动回到底部。
3. **多路事件与 300ms 轮询叠加**：已收敛成单个 rAF 调度器，focus 后延时校正只作 WebKit 兜底。
4. **历史列表挤压消息区**：内联列表改为消息区上方的全高面板，切换历史不再改变消息布局。

## 6. 当前实现约束

- standalone 继续使用 `position:absolute` + JS 闭环定位。不要只因桌面 Chrome 看起来正常就改 fixed；P1 的光标 / 点击错位必须真机验证。
- 保留聚焦前预缩（P2）、touchend 聚焦救援（P3）、吞尾随 click、余量沉底（P5/P6）、连续几何（P7）、可见下边界锚（§1 滚动区）。
- 几何热路径只缓存屏幕高 / 安全区；不要重新加入无条件轮询或每次强制回写滚动位置。

## 7. 约束（改代码时遵守，见 AGENTS.md 全文）

- 一次一个功能：`sync.py push --code-only --detach` 部署验证后 `git commit` + `git push`；推前扫敏感信息。
- 改前端必须同步 bump 四处版本号：`static/app.js` 的 `APP_VERSION`、`static/sw.js` 的 `VERSION`、`static/index.html` 两处 `?v=`（sync.py 会校验四处一致才让推）。
- UI 全日文（仅中文释义层的词性标签是中文）；图标用 `ic()` SVG，不要 emoji。
- 新加发请求的按钮用 `act()` 包。
- 保持 `tests/test_md.js` 的提取标记字符串不变（它按标记从 app.js 截 `esc`+md 代码块测）；`tests/test_lookup.js` 截 `segmentAt..contextmenu` 测（含长按选区清理用例）——动这段代码先跑 `node tests/test_lookup.js`、`node tests/test_md.js`。
- 正式库在 VPS，本地 `data/app.db` 是临时库，别 direct 往里写测试数据。
- 本地调试前端：`.venv/bin/uvicorn app.server:app --host 127.0.0.1 --port 8765`（数据是旧的，键盘行为需在真实 standalone 设备上验）。

## 8. 真机验收清单（重构后逐项过，截图给用户确认）

1. 背词页 ⋯ 点开：键盘立即弹、输入框光标在框内、位置在附件栏上方约 20px、无缝无重叠。
2. 词卡 💬 点开：同上（无预置消息时弹键盘进「AIに質問」对话）。
3. 报告页「AIに修正」：直接出回复流式，不弹键盘。
4. 发一条消息：键盘按预期收回；等待动画三点、流式上屏、Markdown 渲染。
5. 收起键盘后再点输入框：键盘唤醒、对话页还在、背词进度**没有**前进（没误点评分按钮）。
6. 键盘开着点空白处：键盘收回、不闪露词卡、不抖。
7. 长内容滚到中间任意位置，收起再弹键盘：输入框上方仍是收起前的底部那几行；内容不足一屏时贴最后一条消息底边。
8. 滚到最顶下拉：消息区滚到顶后可拉出关闭（>110px 关闭、否则回弹）；滚在中间下拉只滚消息。
9. 滑到底：无不自然弹动；流式输出时若用户上滑看旧内容不被拽回（若采纳 §5 建议的行为）。
10. 历史记录：关掉再打开同一词恢复上次对话可继续追问；「新しい会話」开新；「履歴」恢复/删除旧会话；按钮位置在标题右侧不挡标题。
11. 主题色：切几种主题色，发送按钮空态浅 accent/有字实心状态跟随；深浅色自适应正常。
12. 顶部状态栏：无白边；长按例句查词无选区蓝点泄漏（回归 P10）；Safari 标签页打开正常。
