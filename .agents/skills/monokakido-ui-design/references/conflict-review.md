# 外部设计规则与仓库现状 review

来源：`thecuvii/skills` 的 `typography@0.3.0`、`controls@0.1.0`、`wording@0.1.0`，
检查提交 `bfd1155ea9e5fb74a88d96662531346dcced44e5`。这里只记本次取舍与未决项；
已解决或不再适用的条目应删除，不维护外部规则变更史。

## 已有明确取舍，不再当开放冲突

| 外部规则 | 仓库现状 | 本次判断 |
| --- | --- | --- |
| dense app 的 14–15px 小字号与细 scale | 学习页有 44px 词形、19px 例句等阅读层级 | **项目对**：先分类表面；学习页不是 dense tools，不能全局套 scale。工具页新增文字仍复用现有规格。 |
| 所有 `h1–h4` 都 `text-wrap: balance` | 顶栏 `h1` 单行 nowrap + ellipsis | **项目对**：balance 只用于允许多行的标题；紧凑顶栏需要稳定高度与省略。 |
| 默认推荐 Inter/Geist、字体配对与 WebFont 加载 | 系统字体，不引 WebFont | **项目对**：外部 typefaces/font-loading 不采用；CJK 字体加载规则也不进入本 skill。 |
| dialog/menu 用 Base UI、Radix、React Aria | 无框架 PWA | **项目对**：不引入 primitives；只吸收原生语义、焦点与键盘检查。 |
| textarea 用 Cmd/Ctrl+Enter 提交 | AI 聊天 Enter 发送、Shift+Enter 换行，IME Enter 除外 | **项目对**：这是 `DESIGN.md` 已确认的移动聊天行为，不能因通用表单规则改掉。 |
| 可逆操作立即执行 + Undo | アーカイブ已有确认与復元路径 | **暂保留项目行为**：归档虽可恢复，但当前确认是已有产品流程；新操作才优先考虑 Undo。永久删除不享受这个例外。 |
| 默认禁止例行分割线 | 以留白分组，但例句、部分弹层内容仍留细分隔 | **基本一致**：不是机械删线；重复内容的扫描线索可以保留。 |
| 中文 UI 的简写、标点与措辞 | UI 全日文，只有中文释义层含中文 | **不适用**：不能把中文 localization 规则用于按钮；日文沿用现有词汇和文体。 |

## 待实测或待用户决定

优先级只表示后续评审顺序，不代表本次已批准修改。2026 年实测记录见文末「实测附记」。

### P1 — 键盘焦点目前只有颜色边框，外部规则更值得采纳

- **证据**：`style.css` 给 button/link/switch 明确的 `:focus-visible` outline，但 `.typebox input`、`.search input`、`.set-input`、`.ask-box textarea` 都在 `:focus` 中 `outline: none`，主要只改变 1px 边框颜色。
- **外部建议**：所有控件提供清晰可见的 `:focus-visible`，outline 至少 2px + 2px offset。
- **判断**：这不是单纯审美差异。现有按钮规格可直接扩展到输入类控件；保留触摸时的细边框，同时给键盘 focus-visible 加 outline，通常能兼顾安静视觉与可辨识性。
- **验证**：纯键盘走完搜索、设置、假名输入、AI 输入；深浅色和全部主题色截图，确认没有双层刺眼焦点或被圆角/overflow 裁切。

### P1 — AI 会话永久删除没有确认或 Undo

- **证据**：`chat.js` 的 `[data-del]` 直接 `DELETE /api/ask/conv/{id}`，没有确认，也没有 Undo；失败后只有 toast。
- **外部建议**：永久操作先确认，标题写对象，正文写损失，按钮写两种结果。
- **判断**：外部规则更合适；这是实际数据丢失风险，不是「可逆操作用不用 Undo」的口味问题。
- **验证**：删除当前会话/非当前会话、取消、失败、连续点击；确认焦点与历史列表状态。应作为独立功能改动，不与视觉改版混改。

### P2 — 紧凑视觉尺寸与 44px 触控目标，仓库内部也有口径差

- **证据**：`DESIGN.md` 允许对话页 38px 紧凑图标；旧 skill 曾写全部目标 ≥44px。实际还有 42px gear、38px filter/#more、36px 播放、34px theme swatch。
- **外部建议**：触摸目标至少 44×44px，图标本身可以小，用 padding 或伪元素扩命中区。
- **判断**：应统一成「**视觉尺寸与有效命中区分开验收**」，而不是把所有圆形图标画大到 44px，也不是承认 34–38px 点击框就合格。
- **验证**：量实际 hit rect 而非 `.ic` 尺寸；检查邻居重叠、父级裁剪和横滑手势。filter 的 `overflow:hidden` 与着色几何意味着不能无脑加外扩伪元素。

### P2 — 设置错误行会撑动内容【已修 v309】，外部「预留状态行」有现实依据

- **证据**：`settings.js` 在 focusout 写入 `.set-warn`；`style.css` 的 `.set-warn:empty { display:none }`，错误出现/消失会改变行高。当前保存栏是否被按丢尚需操作验证，但字段下移可以确定。
- **外部建议**：可失败字段预留一行，错误替换帮助文本；提交按钮不得因失焦校验而移动。
- **判断**：方向合理，但只改可失败字段，不给所有设置行加空白。需要决定保留空白与页面密度的取舍。
- **验证**：375px 下让每个字段出错/清除，记录输入、后续行和保存按钮的 rect；错误换行也要测。实测修复后 delta=0（见附记）。

### P2 — 弹层缺少通用 dialog 语义与焦点闭环【trap/Escape/焦点恢复已修 v309】

- **证据**：`sheet()` 创建普通 `div`，未见通用 `role=dialog` / `aria-modal` / 标题关联、初始焦点或关闭后焦点恢复；AI 打开即聚焦输入是明确的特殊体验。
- **外部建议**：使用 headless primitive 管焦点、Escape、outside click 和焦点恢复。
- **判断**：不采用库，但语义与焦点问题值得单独审查。不能为统一焦点破坏现有键盘预测、下拉关闭、多弹层堆叠或 AI 自动弹键盘。
- **验证**：普通查词、确认弹层、全屏 AI、嵌套弹层分别走键盘和触摸；关闭后焦点落在仍存在且合理的触发器。实测单词详情 Tab 循环在层内、Escape 关闭、焦点回 `#wq`（见附记）；未做 `inert`。

### P2 — 搜索框只有 placeholder，没有可访问名称

- **证据**：`words.js` 的 `#wq` 有 `placeholder="漢字・かなで検索"`，没有 label 或 `aria-label`。
- **外部建议**：紧凑搜索可以没有可见 label，但必须有 accessible name。
- **判断**：外部规则更合适，补日文 `aria-label` 的成本低；仍应在实际辅助技术下验证，而不是只查 DOM。
- **验证**：搜索框朗读名称、清除按钮、键盘提交与焦点恢复。

### P2 — 用户错误文案常只有失败和技术异常，没有下一步

- **证据**：多处 toast 使用 `失敗：${err.message}` / `保存に失敗しました`；模型列表只报「取得できませんでした」。个人项目里原始异常有调试价值。
- **外部建议**：说明失败与下一步，技术细节记日志而非直接展示。
- **判断**：外部方向对普通用户更清楚，但本仓库是单用户调试友好的私有 PWA，不必一刀切隐藏异常。可分成短用户说明 + debug 详情，至少让可重试错误明确「もう一度お試しください」或提供重试入口。
- **验证**：断网、端点错误、服务端校验失败时，输入是否保留、能否重试、toast 是否过长；不得把 key 或敏感响应写进日志。

### P2 — 全局禁止缩放与通用可访问性建议冲突

- **证据**：`index.html` 使用 `user-scalable=no`；主要输入已经 16px，能避免聚焦自动放大，但这不等于用户不需要双指缩放。
- **外部建议**：多数页面靠 16px 输入避免聚焦缩放；只在短期少字段页面谨慎限制 maximum-scale，同时保留阅读缩放需求。
- **判断**：外部方向更符合可访问性，但本项目 standalone 视口和手势坑多，不能直接删 viewport 属性后当作排版小改交付。
- **验证**：用户先确认是否允许双指缩放；再真机测 Safari/standalone、键盘、弹层、左右滑和双击行为。

### P3 — 日文负字距：通用规则合理，但需 A/B 而不是机械清零

- **证据**：`.msg` 有 `letter-spacing: -.01em`，会作用于日文 AI 正文；外部 CJK 规则建议 `0` 到正值、不要负值。
- **判断**：外部规则有字形依据，现有负值可能来自拉丁排版经验。但幅度很小，是否实际碰撞或更紧凑可读要看系统字体与内容，不断言现状错误。
- **验证**：同一段含假名、汉字、「」、 Latin/数字混排的 AI 回复，在 0 与 -.01em 下真机截图比较；同时检查用户气泡和 Markdown。

### P3 — CJK ≥12px 与热力图 9–11px 微标签冲突

- **证据**：热力图月份 10px、星期 9px，部分图例/统计 11px；外部建议可读 CJK 标签至少 12px。
- **判断**：不能把图表微标签与正文同一标准，也不能因「装饰」豁免真实阅读困难。9px 日文星期是最值得怀疑的一处，其他 11px 不批量上调。
- **验证**：真机普通尺寸与较大文字设置下检查识别、对比、格子对齐；如果只能二选一，减少非必要标签比挤压整个图表更合理。

### P3 — 请求中 `disabled` 与 `aria-disabled` 是工程取舍，不建议全局重写

- **证据**：`act()` 在 pending 时设置原生 `disabled`，会阻止重复提交，但可能丢键盘焦点；外部建议 `aria-disabled=true` + handler 防重。
- **判断**：外部对焦点连续性的提醒成立，但改全局 `act()` 会影响所有请求按钮，收益尚不足以覆盖回归成本。当前先保留；新表单若确有焦点连续性需求，再单独设计并加处理层防重。实测已确认 pending 期间焦点掉到 `BODY`（见附记）。
- **验证**：只有决定修改时，才跑全部 `act()` 入口的快速双击、键盘、失败恢复与焦点测试。

## 实测附记（390×844 移动模拟 + 副本库）

截图在 `.scratch/ui-review/`；测量时序与本地副本库结论，正式库未触碰。

- **命中区实测**（CSS px）：home gear/pending 42×42；words nav-back 72×38、filter chips 高 38；study nav-back 38 高、`#more` 38×38；detail sheet `w-ask` 38×38、small 按钮高 36.4；settings nav-back 38 高、`#s-llm-refresh` 38 wide×48、theme swatch 34×34、switch 52×32。扩区可行性：swatch 间距 14px，扩到 44 命中仍剩 4px 间隙；filter 的 overflow 裁剪是主要约束。
- **设置错误跳位实测**：`#s-new` 空值失焦后 `#s-rev` 下移 20.2px（warn 16.2 + margin 4），后续行同样下移；保存栏本身 fixed 不受影响，所以「按钮被按丢」不成立，受影响的是后续字段位置。**v309 修复**：`.set-warn` 常时 `min-height:1.35em` 预留一行，复测 warn 出现时后续行 delta=0，数值/URL 字段补 `aria-describedby`。
- **弹层焦点实测**（已定性）：sheet 打开时 `document.activeElement` 仍是背景搜索框；真实 Tab 前 8 站都在背景（filter chips、subscroll、sheet 内按钮第 9 站才到）；Escape 不关 sheet；sheet 无 `role`/`aria-modal`/`aria-labelledby`。**v309 修复**：`sheet()` 加 dialog 语义与标题关联（异步标题在首次键盘操作时补挂）、全局 keydown 的 Tab 陷阱与 Escape、关闭后焦点回 `returnFocus`；复测 Tab 在层内 4 项循环、Escape 关闭、焦点回 `#wq`，AI 聊天自动聚焦输入不回归。未引入 `inert`——trap 已闭环。
- **搜索框可访问名实测**：`#wq` 的 `aria-label`/`aria-labelledby` 为 null、`labels.length=0`，只有 placeholder。
- **输入框焦点样式实测**：`#wq`、`.set-input` focus 时 `outline-style: none`，仅边框色变化（3px outline-width 是 UA 默认残留，不显示）。
- **`act()` 焦点实测**：设置页保存按钮聚焦后点击，1.5s 延迟 fetch 期间 `activeElement` 从按钮掉到 `BODY` 且 `disabled=true`；完成后不自动恢复。
- **日文字距 A/B**：同一段日文两条 `.msg`，A=现状 `-.01em`、B=`0em`。初次注入未同步藏空态，flex 横排造成左右分区假象（消息区被挤到 155px），已按真实路径（藏空态）重拍 `letterspacing-ab-fixed.png`：全宽 354px 时两条高度同为 127.5px，密度肉眼无差（15px 下每字仅 0.15px）。桌面 Chromium 下可判定无实际影响；iPhone Hiragino 仍以真机为准，但优先级降为不建议为此改。
- **热力图微标签**：10px 月份、9px 星期（月/水/金），3× 放大截图（`heatmap-crop3.png`）笔画完整；390px 原尺寸下星期字偏弱但位置可辨。是否保留 9px 待用户看原图决定。
- **`user-scalable=no`**：桌面模拟无法复现 iOS 双指缩放行为，此项未测，必须真机验，不能用本次结果背书删除或保留。
