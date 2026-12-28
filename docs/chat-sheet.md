# AI 对话页与弹层键盘几何

先读 `AGENTS.md`（工程规则、版本发布流程）。本文只保留仍在代码里生效的
iOS 键盘几何实测约束与坑单；产品细节以代码为准（旧版规格与变更史已删）。

## 代码入口

- `askChatHTML()` — 对话 DOM（空态建议、消息区 `.ask-log`、历史面板、输入盒 `.ask-box`）。
- `chatHeaderHTML(c, withArchive)` — 表記与右侧工具区；⋯ 入口带归档按钮，详情入口不带。
- `wireAsk(el, c)` — 消息渲染、流式发送、本地历史、发送按钮；返回 `send()` 供 `openAsk` 预置消息用。
- `openMore(c)` — 背词页 ⋯ 菜单：全屏 sheet 内嵌对话框 + 聚焦前预缩后同步 `focus()`（点开即弹键盘）。
- `openAsk(c)` — 单词详情「AI」按钮：同一套全屏对话，无预置消息时同样同步聚焦。
  （报告功能已废止，旧的报告页自动发问路径不存在了，不要按旧文档找。）
- `sheet(html)` — 所有弹层共用的工厂；`positionSheets()` 是 standalone 下的键盘几何闭环定位（本文最大难点）；
  `kbPredictedHeight()` 预测键盘高；`updLogFade()` 消息区渐进模糊；`sheetDrag` 下拉关闭；`mdHTML()` 迷你 Markdown。
- 后端 `POST /api/ask` NDJSON 流（`t:"d"` 增量 / `t:"end"` / `t:"err"`）；
  动作模式（回复以 `{` 开头）不流原始 JSON，收完执行修复后在 end 里给 reply + done。
  模型由设置页 `llm_model` 配置；只取 `delta.content`，思考内容不展示，推理强度参数该端点不认、不要传。

## 预期行为（不要「优化」掉）

- 从 ⋯ 或详情按钮点开（无预置消息）**直接弹键盘**，必须在点击手势里同步 `focus()`（iOS 只认手势内聚焦）；
  历史恢复会话、新会话后同样同步聚焦。
- **发消息后键盘自动收回是对的**（用户确认），不要加防失焦留键盘。点对话框空白处收键盘也是预期行为。
- 流式输出时用户上滑看旧内容不被拽回（`nearBottom()` 判定）；新发送一条消息才主动回到底部。
- 建议问题只填入输入框，不直接发请求。发送按钮走 `act()`（防连点+忙碌转圈），新请求按钮必须用 `act()`。

## 设备与坐标系事实（实测，Face ID iPhone，standalone PWA）

| 量 | 值 |
|---|---|
| 屏幕高 | 956pt |
| `--sat`（状态栏） | 62 |
| `--sab`（底部安全区） | 34 |
| `100dvh` | 894 |
| `100vh` / `innerHeight` | 956 |
| `clientHeight` | 894 |
| `visualViewport.height` 键盘关 | 956（含状态栏那 62，公式里关态目标是 `fullH - sat`） |
| `visualViewport.height` 键盘开 | 495（拼音键盘；已缓存到 localStorage `mk_kb_vvh`） |

Safari 标签页（非 standalone）走 CSS：`.sheet{position:fixed;inset:0}`，`positionSheets()` 直接 return。
两条路都要过，日常是 standalone。

## 键盘几何实现（现行，改公式先验算两端点）

- standalone 下 `.sheet` 用 `position:absolute`（文档坐标）**不用 fixed**：fixed 走布局视口、原点差一个
  `--sat`，症状是底边漏 62pt 白边、光标比框低 62pt。容器高度多伸一个 `--sat` 到屏顶上方盖住状态栏区
  （只调底边不调顶边会反复漏白边，历史多次）。
- `positionSheets()` 闭环：先设 height/top 猜值，再量 `getBoundingClientRect().bottom` 算 delta 修正 top，
  使底边落在目标（client 坐标 `sat + targetH`）。触发统一经单个 rAF 调度
  （vv resize/scroll、window resize/scroll、focus 后 80/350ms 兜底）；**只有最上层**弹层为键盘缩高。
  聊天卡高度上限用 JS 实设 px（百分比 `max-height` 在 iOS flex 容器上不生效）。
- 当前公式（v90 起，`&lt;` 为小于号）：

```
fullH   = sheetFullHeight()                     // 约 956（按 window resize 缓存）
realKb  = vv.height 小于 fullH - sat - 80
effVvh  = predicted && !realKb ? predicted : vv.height
kbK     = clamp((fullH - effVvh) / 80, 0, 1)    // 仅最上层；全关 0、全开 1，最后 80px 收尾才退余量
targetH = effVvh - sat + (260 + sat) * kbK      // 260 = 沉到键盘后面的余量
卡片 paddingBottom = 18 + sab + 280*kbK         // 与余量同量加大，输入框实际位置不变
```

端点校验：关态 `effVvh=956, kbK=0 → targetH=894`；开态 `effVvh=495, kbK=1 → targetH=755`。
v89 曾把关态误当 894 写错，输入框沉了 62px——改公式必须先验算两端点 + 中段连续性。

### 聚焦前预缩（防 iOS 平移文档）

- iOS 聚焦输入框时为了露输入框会平移文档（`visualViewport.offsetY` 跳到约 461），绝对定位弹层会被带偏
  再弹回来，肉眼是「上滑一下再回弹」。对策：聚焦**之前**先按预测键盘高（缓存 `mk_kb_vvh`，
  没缓存按屏高 52% 估）把弹层缩好，布局就位后 iOS 不用平移。
- 程序化聚焦路径（openAsk/openMore/恢复会话/新会话）：点击手势里同步 `positionSheets(kbPredictedHeight())` 再 `focus()`。
- 手动点输入框路径：`touchstart` 只**记录**目标（绝不在 touchstart 缩层，见坑 P3），`touchend`
  （tap 判据：移动小于 10px、小于 600ms、且未聚焦）里先缩层再 `focus()`，并 `preventDefault` +
  `suppressNextClick()` 吞掉尾随 click。

### 消息区锚点

- `positionSheets` 改高前先算 `anchorBottom = min(scrollTop + clientHeight, 最后一个子元素底边)`
  （内容不足一屏时 scrollHeight 顶格量不到真实底边，用子元素 rect 兜底），改高后按新高度回写 `scrollTop`。
- 只在**实际高度变化**时重锚；相同高度的 vv scroll / 重复校正不回写 `scrollTop`。
  真实拖动与惯性滚动期间跳过重锚；主动聚焦时清除该滚动标记。
- 键盘收起再弹起时以「可见区域下边界」为锚：输入框上方仍是收起前视口底部那几行；
  内容不足一屏时锚点就是最后一条消息的底边。
- 背景滚动锁：`body.sheet-open{overflow:hidden}` 在 iOS 锁不住，靠 touchmove 非 passive 守卫拦遮罩区滑动
  + 卡片 `overscroll-behavior:contain`（与 PITFALLS.md 弹层条一致）。

## 坑点清单（症状 → 现对策）

- **P1 fixed 坐标系错位**：standalone 下 fixed 弹层底边漏 62pt 白边、光标错位 62pt。
  → 绝对定位 + JS 闭环定位（见上）。已绕开，但机制脆弱，重构主因。
- **P2 iOS 聚焦平移**：聚焦时文档平移，弹层先弹一下再回来。→ 聚焦前预缩层。基本解决；
  设备上第一次弹键盘（无缓存预测）仍可能轻微平移。
- **P3 touchstart 缩层移走命中区**：点输入框时 touchstart 就缩层会把输入框移出手指，键盘唤不醒；
  尾随 click 落到遮罩关掉对话、连点又误触评分按钮。→ touchend 才缩层+聚焦+吞 click。
  **touchstart 绝不能动布局**。
- **P4 发送后收键盘**：预期行为（见「预期行为」），不要加防失焦留键盘（试过，已回退）。
- **P5 键盘附件栏缝/距**：弹层底边必须沉进键盘后面盖住与附件栏之间的背景缝，底部内边距同量加大托高
  输入框；数值全是实测（余量 260、内边距多加 280*kbK、净距附件栏约 20px）。余量太小露缝、太大离键盘太远。
- **P6 收键盘动画追赶期闪露词卡**：点空白收键盘时 vv 高逐帧变化，JS 改高慢几帧会露出下面词卡闪一下。
  → 余量 260px 盖住。
- **P7 几何二值翻转抖动**：收键盘阈值处 padding/余量二值翻转会让输入框跳约 100px。→ kbK 连续渐变；
  教训：改公式必须验算开关两端点 + 中段连续性。
- **P8 消息区滚动锚定**：缩层时浏览器保持 scrollTop（px 不变）会把视口底部行切掉或留在半空；
  简单贴底又错在用户在中间阅读时不该跳到底。→ 可见下边界锚（见上）；重复定位不回写是 v91 的修复，别退回。
- **P9 下拉关闭 vs 消息滚动**：只在消息区滚到顶才接管，`touchmove` 非 passive 且只在接管时
  `preventDefault`，输入框上的触摸不接管；拖过 110px 松手关闭，否则回弹。
  曾试过「滚动冻结」对抗 iOS 平移，已明确失败并移除，别重走。
- **P10 长按查词选区手柄泄漏**：系统选区/蓝点手柄有时松手后才冒出来浮在弹层上。
  → 松手后守候 2.5s 持续清选区（`lpSession` 令牌防旧定时器关掉新会话），回归用例在 `tests/test_lookup.js`。
- **P11 背景滚动穿透**：iOS 上 `overflow:hidden` 锁不住背景滚动。→ touchmove 源头拦截遮罩区滑动。
- **P12 iOS flex 百分比 max-height 失效**：内容长了把标题顶出屏。→ JS 实设 px maxHeight。
- **P13 污染式「修复」反复复发顶部白边**：容器必须往上多伸一个 `--sat` 盖住状态栏区，
  只调底边不调顶边会反复漏白边（历史多次）。
- **P14 双模式分叉**：standalone 走 JS 绝对定位，Safari 标签页走 CSS fixed。JS 几何全部以
  `html.standalone` 为门闩，别把两条路混了。

## 约束（改代码时遵守）

- standalone 继续使用 `position:absolute` + JS 闭环定位。不要只因桌面 Chrome 看起来正常就改 fixed；
  P1 的光标/点击错位必须真机验证。
- 保留聚焦前预缩（P2）、touchend 聚焦救援（P3）、吞尾随 click、余量沉底（P5/P6）、连续几何（P7）、可见下边界锚。
  几何热路径只缓存屏幕高/安全区；不要重新加入无条件轮询或每次强制回写滚动位置。
- 一次一个功能：部署验证后立即 commit + push（流程见 AGENTS.md）。
- 保持 `tests/test_md.js`、`tests/test_lookup.js` 的提取标记字符串不变；动了相关代码先跑这两个测试。
- 本地调试前端：`.venv/bin/uvicorn app.server:app --host 127.0.0.1 --port 8765`（数据是旧的，键盘行为需在真实 standalone 设备上验）。

## 真机验收清单（改对话页/几何后逐项过）

1. 背词页 ⋯ 点开：键盘立即弹、光标在框内、输入框在附件栏上方约 20px、无缝无重叠；详情页「AI」按钮同理。
2. 发一条消息：键盘按预期收回；等待动画三点、流式上屏、Markdown 渲染；流式时上滑看旧内容不被拽回。
3. 收起键盘后再点输入框：键盘唤醒、对话页还在、背词进度**没有**前进（没误点评分按钮）。
4. 键盘开着点空白处：键盘收回、不闪露词卡、不抖。
5. 长内容滚到中间任意位置，收起再弹键盘：输入框上方仍是收起前的底部那几行；内容不足一屏时贴最后一条消息底边。
6. 滚到最顶下拉：滚到顶后可拉出关闭（拖过 110px 关闭、否则回弹）；滚在中间下拉只滚消息。
7. 历史记录：关掉再打开同一词恢复上次对话可继续追问；新会话/恢复/删除旧会话正常。
8. 主题色：切几种主题色，发送按钮空态浅色/有字实心状态跟随；长按例句查词无选区蓝点泄漏（P10）；
   顶部状态栏无白边；Safari 标签页打开正常。
