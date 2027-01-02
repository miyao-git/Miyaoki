# 踩过的坑（别再踩）

从 AGENTS.md 拆出（2026-12 整理并精简）。按主题分类，动手前先扫相关分类；
细节与行号以代码现状为准，这里只记结论和判据。

## iOS 视口、安全区与外壳

- **standalone 下 `100dvh` ≠ 屏幕高度**：实测屏高 956pt 时 dvh 只有 894（扣掉状态栏 62），vh 才是 956。
  外壳在 standalone 下必须用 `100vh`，Safari 标签页才用 `dvh`；前端用 `html.standalone` 类区分。
- **外壳结构，不要 sticky/fixed 套壳**：学习页与子页面（単語一覧/補充待ち/設定/学習記録）都是
  flex 定高外壳（`#app.study`/`.scroller`、`#app.subshell`/`.subscroll`）+ 独立滚动区。sticky 在 iOS
  滚动时会漂移十几 px（真机实测），fixed 在内容不足一屏时贴布局视口底部——都不要加回。
- **subshellmode 三件套**（`setMode(false, true)` 同步切 html/body 的类，缺一不可）：
  ① body 基础样式带安全区 padding，外壳模式必须 `body.subshellmode { padding: 0 }` 关掉，安全区改由
  `#app.subshell` 的 `padding-top: calc(14px + var(--sat))` 承担一次；漏关会出现窗口能滚 62px、标题被顶走。
  ② 不要给 html/body.subshellmode 加 `height: 100%`——iOS 独立版下这会把布局视口压成 dvh（894），
  外壳按 vh（956）布局则底部 62px 落到屏幕外（列表截断/底部白边）。必须用
  `html.standalone.subshellmode { height: 100vh }` 覆盖（与 studymode 同理）；
  判据：设备端调试面板 innerH 正常 956，被压时 894。
  ③ `classList.toggle(name, undefined)` 是翻转不是移除，`setMode` 里的开关一律传 `!!xxx` 布尔值
  （曾因此冷启动进首页把模式翻开、标题顶进状态栏）。
- **homemode 同 subshellmode 三件套**：首页定高锁滚动（`setMode(false,false,true)` 在渲染那一刻挂）——
  `body.homemode{padding:0}` 安全区由 `#app.home` 的 `padding-top:calc(14px+var(--sat))` 承担一次；
  html/body.homemode 不加 `height:100%`，standalone 才覆盖 `height:100vh`；子页的 `#app:not(.study)>*` 的
  `pan-y` 在首页要上書き `touch-action:none`（光靠 overflow:hidden 弹不掉橡胶带）。
  矮屏/横屏内容一屏装不下（实测首页底边约 604+安全区、续学态再 +56），`max-height:740px` 时改外壳内滚，入口卡不能截断。
- **外壳类名在渲染那一刻才挂/才拆**：进子页面若在数据返回前就挂上外壳类，当前页面会被 flex 化变形
  （首页会先「放大」再播动画）；离开时同理，等渲染首页时才拆（学习页同理，注释在 `setMode` 调用处）。
- **底部控件要落在安全区里**：Face ID 机型底部安全区 34pt、屏幕圆角半径约 62pt，离底边 8pt 会被横向
  切掉约 31pt。评分栏底部内边距 = `8px + env(safe-area-inset-bottom)`（离底边 42pt）。
- **原生导航栏的框架与左边缘手势（iOS 単語一覧で実機検証済み）**：显示中の栏は枠の下端が
  約168ptまで伸び、その内側（导航栏直下の帯）に置いた content 側ボタンは描画されても
  タップが吞われる。逆に栏を隠すと左縁スワイプ戻るが無効化され、横ページングに奪われる。
  解は「栏は表示したまま透明・栏内項目なし・戻るは系统ピル」＋帯とタイトルを content 叠层に
  自前描画＋渐进模糊は material＋mask 帯。负 padding/offset で帯を上に上げても
  枠の外に出るだけで当たらない（何度もやったので再発防止）。

## 滚动、模糊与动效几何

- **边缘滑动返回**：`applyDragCover` 的上拉补偿（`margin-top:-sat`）是给文档流页面的，外壳已全屏且
  padding 已含安全区，再套用会整页上移一个安全区、结束再落回——对外壳（study/subshell）直接跳过。
  下层首页克隆（`showHomeBehind`）的 `marginTop` 直接写 `var(--sat)`，不要读 body 的 paddingTop
  （外壳模式下是 0，克隆会向上错位 62px）。另外带 transform 的祖先下，overflow 滚动区只画顶部瓷砖
  （拖动时下半白）：拖动期间把 `.subscroll` 改 `overflow:visible` 并 `translateY(-scrollTop)`，
  结束由 `undragSubScroll` 还原 overflow 与 scrollTop。
  收尾动画的超时点不要冻结/清空过渡（230ms 到点时 220ms 过渡可能因掉帧没跑完，冻结会把子页面
  半截留在右缘、请求等待期可见、落地又被清——看起来像「消失后弹回再闪」）：让过渡自己跑完停在
  屏外，请求等待期不碰它，`viewHome` 落地渲染的同一任务里用 `clearDragStyles()` 原子清位移与
  拖拽残留样式（background/borderRadius/opacity 只清 transform 会留残留闪动）。清
  `boxShadow` 要瞬间消失：把 `transition-property` 收窄到 `transform` 再清，否则淡出会在屏缘闪一条。
  慢动作缩放（`scaleSlowAnims`）：`updateTiming` 扩时长须同步乘 `currentTime` 保进度连续（否则
  进度%被压回、画面左跳一格）；防重复缩放的标记用 target+属性+startTime 的 WeakMap，expando
  在 WebKit 上可能因包装对象不稳定而失效、导致时长反复乘倍率。
- **模糊层几何（裁剪线）**：滚动区上沿是一条物理裁剪线。设置/记录页不能把这条线放在渐变带起点：
  iOS backdrop blur 会跨线采样，源内容却在线处从无跳到有，即使 tint 在线处满不透明也会露出水平接缝
  （v252 真机截图；只调渐变停靠/带宽修不掉）。滚动区要向上探入整个标题行 + 渐变带
  （`margin-top:-98px; padding-top:98px` = 46px 标题行 + 52px 渐变带），把裁剪线藏进标题实色区；
  padding 等量补偿后，静止内容位置与最大滚动量不变。渐变仍从标题下沿开始，用多档 color-mix 停靠点
  非线性淡出，到顶栏下边缘全透明（不探入内容静止区）；快照层也必须复制这条几何。
  旧 -84px 会让首行标题静止在带内（常开模糊糊字，真机实测）、且把可用渐变带压到 20px 看着像截断。
  单词一览/待补充改为 wl-fixed 单层一体模糊（v246，v249 修订）：实色区延伸到裁剪线（层下端-52px，
  与滚动区探入量同值），渐变只在最后 52px（筛选条区）到首行静止位置（层下端）消尽——裁剪线以上
  的内容已被物理裁掉，渐变放那里看不见，只会露截断线；搜索隐藏时自动跟随。停靠一律纯加法 calc
  （`calc(100% - 52px)` 式）：百分率的乘法/除法在 iOS WebKit 会让整条渐变失效（v248 真机实测：
  无 tint 无模糊、行锐利到裁剪线硬切）；长度×数字则正常。搜索框与筛选胶囊改半透明浮层（--bar-chip-bg）叠在层上。
  模糊层（`::before`）必须 `pointer-events:none`，否则它探进滚动区的部分会拦截触摸、列表滚不动。
  层级：单词一览/待补充的顶栏 `::before` 在 wl-fixed 内直接 `display:none`，模糊只由 wl-fixed 那层
  负责且在胶囊层之下（空隙透出模糊的列表行）；不要提升该层的 z-index 把它压到顶栏之上——
  它向上延伸的模糊层会连带盖住标题。水平滑动期间（`body.swiping`）关 backdrop-filter
  （模糊每帧对着移动的列表重算会卡）。到顶不再关模糊（v245 起）：筛选分页两页滚动进度不同时
  at-top 翻转会造成模糊跳变，且顶栏渐变终点已收在栏下沿、内容静止区不在带内，该开关无必要。
  这套统一在 `wireSubScroll()` 里处理，正文滚动监听不要各处重复写。
- **筛选分页滑动**：
  - `.pager` 必须全宽出血（`#app.subshell .pager { margin-inline: -20px }`）+ `.pager-page` 内侧
    padding 14px，否则裁剪线离屏缘 14px，滑出动画没到边就被截断。
  - 着色是相邻边锚定（旧按钮靠相邻边退色、新按钮从相邻边长大，中间空白不涂）；fill 层之下要露出
    未选中态浅底（baseBg），按钮自身底色在着色期间设为浅底而不是透明。
  - 上色は「同形胶囊平移 × 按钮胶囊」的交集：fill 本体不能靠宽度+单边角丸（片宽<高时半径被缩放、先端变直；
    固定半圆帽又会凸出成镜片）。fill 做成与按钮同尺寸的胶囊按 `translateX(±p/∓p)` 平移，溢出由按钮
    `overflow:hidden` 裁掉，裁剩自然是交集、边界恒为圆弧。两胶囊同向行：旧胶囊从重合滑出（自远离目标侧起退色）、
    新胶囊自目标反侧滑入重合（v181；旧胶囊若与页面同向滑会从目标侧退色，是错的）。
  - 当前页短（如忘れた4条）、邻页长时 peek 被裁闪烁：strip 高度由当前页撑、peek 绝对定位超出部分被
    `.pager{overflow:hidden}` 裁掉，落地重渲染才长出余下条目。`renderPeek` 时把 strip 撑到 max(当前页,peek)，
    回弹/重新预取时清掉该高度。
  - 筛选切换（横滑与点击页签同一规则）：起手那刻拍快照 `pagerSwitchSnap()`（横滑=`touchstart`、点击=点中页签），
    记来源页实际渲染 kind 的 `scrollTop` 与搜索框显隐，存 `S.switchSnap`；落地由 `pagerRestore()` 统一入账/恢复：
    来源页进度按快照存 `scrollByKind`（落地动画/取数期间的惯性竖滚漂移不入账）、目标页恢复自身记录（无记录落顶部 0）、
    搜索框显隐无条件沿用快照（目标页在顶部也一样，不按恢复位置判断）。append 同页续载与搜索打字重绘不走快照：
    前者位置/显隐原样保留，后者回顶部+搜索框显示。回首页 `viewHome` 清全部记录，详情弹层不算退出。
  - 横滑期间冻结搜索框显隐：`body.swiping`（跟手〜落地等待）中 `wireSubScroll` 只更新 `lastY` 不翻转
    `search-hidden`——手指纵漂/惯性滚动在 iOS 上会触发原生纵滚事件，不冻结会把状态翻掉、落地保留错误态。
    快照已在起手定格，冻结是防跟手期间肉眼可见的翻转。
  - peek 跟手阶段要按目标页签记着的位置纵向偏移（`translateY(当前y-目标y)`，无记录时目标位置按 0）：只落地时恢复的话，
    跟手看到的是当前页位置的切片、落地再跳到目标位置（先重置再跳回）。该偏移必须由 `syncPeekY()` 跟随实时
    `scrollTop` 同步（横滑 touchmove 与横滑期间的 scroll 事件都调）：横移带竖漂时 `.subscroll` 会竖滚，
    只渲染时算一次的固定 transform 会让 peek 相对屏幕偏掉漂移量（顶部内容被推到筛选条下藏起来、松手重渲染再跳回）。
    目标页比当前页深时 transform 为负，`.pager{overflow:hidden}` 会把顶出 strip 上沿的 peek 裁掉——正好裁掉
    保存位置以上、header 区那几行（标题/读音），下面行不受影响，落地新 DOM 才出现（同症状的另一半根因，
    只改同步偏移治不好）：`syncPeekY()` 同时把裁剪上界上移等量（pager 负 `margin-top` + 等量 `padding-top`，
    布局位置不变只扩裁剪盒），回弹收尾/重新预取时 `resetPagerClip()` 清掉。短页/空页目标的偏移与落地 `scrollTop`
    都靠浏览器对超界赋值自动 clamp 到最大滚动量，peek 高度仍由 `renderPeek` 的 strip 撑高处理。
  - 全量重绘会清掉新 DOM 的 `scrollLeft`/`scrollTop`：渲染前捕获 `prevTabScroll`/`prevSubScroll`，
    渲染后先恢复再做可见性检查；追加加载恢复纵向位置；sentinel 的 IntersectionObserver root 必须
    设为 `.subscroll`。
  - 目标按钮露出用最小滚动（ensure-visible），居中式定位会让按钮列在拖动中跳位；拖动中的露出滚动用 smooth。
  - 收尾：松手即同时启动着色 tween 与纸片滑出，邻页数据并行等待，至少等满 405ms 再换页渲染
    （CSS 过渡与 rAF 时钟不同步时以晚的为准），且渲染前不要 clearTabPaint（旧完成态直接由新 DOM 选中态接替）。
    双时钟（CSS .38s + rAF 380ms + 405ms 下限）是刻意保留的现状：该动画已验收满意，
    统一时钟（WAAPI 单时钟）等下次被迫改这块时一并做，不要单独为整洁重构（2026-12 确认）。
- **快照层复现外壳（pop-sub）**：子页面被 `snapshotLayer()` 移进层时（直接把原节点搬进层），层内要按外壳复现——
  `.pop-inner` flex 列 + `height:100vh`（不要 dvh，独立版下快照底部同样会被截 62px）+
  `padding-top: calc(14px + var(--sat))`，wl-fixed/topbar 改 `position:relative; top:auto; flex:none`，
  且 `#app.subshell` 的后代规则要逐条在 `.pop-layer.pop-sub` 下复现（topbar/wl-head/subscroll 的左右 20px、
  設定/記録の `.topbar + .subscroll` 的 `-84px`、`.pager` 出血 `-20px`）；`.pop-inner` 本身左右 padding 必须为 0，
  否则与子要素规则二重叠加、内容右移且 `.subscroll` 只剩 `-52px` 时下跳 32px——都是中途动画的闪动源。
  恢复 `.subscroll.scrollTop` 必须在层 append 到 body 之后（detach 中赋值会被浏览器丢弃归 0）；
  层内的 backdrop-filter 关掉（260ms 动画里实时重算模糊会卡）。
- **动效曲线对齐令牌（五批已落地，入口指引见 ANIMATIONS.md）**：曲线/时长统一定义在 `style.css` `:root` 的 `--ease-*`/`--duration-*`，按角色选（入场 `--ease-out`、退场 `--ease-in` 且更短、滞留移动 `--ease-in-out`、手放回弹才用 `--ease-spring`；`linear()` 不支持时 `@supports` 回退 `--ease-out-strong`）。过渡的进/出必须靠「后变更侧」规则区分（基底=退场、` .on`=入场），只写一条 transition 则进出同曲线；默认 `ease` 不是选择、要显式写令牌。已验收的筛选分页双时钟（CSS .38s + rAF 380ms + 405ms 下限）是例外，不为对齐令牌重构。
- **弹层打开时背景必须锁住滚动**：底部弹层卡片滚到底后滚动链会传给背后的列表。`sheet()` 打开时给
  body 加 `sheet-open`（`overflow:hidden`）、卡片加 `overscroll-behavior:contain`；iOS 上光靠
  overflow:hidden 锁不住，靠 `sheet.js` 里一个非 passive 的 touchmove 守卫拦遮罩区的滑动。

### 弹层键盘几何（AI 对话页）

- **standalone 弹层必须 absolute + JS 闭环定位，不要改 fixed**：fixed 走布局视口、原点差一个 `--sat`，
  症状是底边漏 62pt 白边、光标比输入框低 62pt（桌面 Chrome 看不出来，必须真机验）。
  容器高度要多伸一个 `--sat` 盖住状态栏区（只调底边不调顶边会反复漏白边）。
  设备坐标实测（Face ID iPhone）：屏高 956、`--sat` 62、`--sab` 34、dvh 894、vh/innerHeight 956、
  clientHeight 894、visualViewport 关态 956、拼音键盘开时 495。
- **键盘几何连续渐变，改公式先验算两端点**：`kbK = clamp((fullH - effVvh)/80, 0, 1)`（仅最上层弹层），
  `targetH = effVvh - sat + (260 + sat) * kbK`，卡片底部内边距 `18 + sab + 280*kbK`；
  端点校验：关态 956→targetH 894，开态 495→755。二值翻转会在收键盘尾段让输入框跳约 100px。
  聊天卡 max-height 必须 JS 实设 px（iOS flex 百分比 max-height 不生效）。
  底边校正（delta）只在高度变化/首次落位/预测聚焦时做，纯滚动跟随时再校正会与视口平移互放大成抽搐（scrollY 被顶到千余 px）；
  键盘打开时层底边高于物理屏底，`sheet()` 内置 `.sheet-underlay` 衬底向下补满（高度 `fullH-targetH`），否则键盘透出下层弹层内容。
- **聚焦流程**：点开即弹键盘必须在点击手势里同步 `focus()`；聚焦前按预测键盘高（`mk_kb_vvh` 缓存，
  无缓存按屏高 52%）预缩弹层防 iOS 平移文档（「上滑一下再回弹」）。手动点输入框：touchstart 只记录，
  touchend（移动小于 10px、600ms 内、未聚焦）先缩层再聚焦并吞尾随 click——**touchstart 绝不能动布局**
  （会把输入框移出手指命中区，键盘唤不醒、尾随 click 还会误关弹层/误触评分按钮）。
  发消息后收键盘、点空白收键盘都是预期行为，不要加防失焦。
- **消息区锚定**：只有高度真实变化时才按可见下边界重锚，上限为 `scrollHeight`（贴底跨键盘开合保持贴底（含底部 padding）；
  按末子元素底边封顶会吃掉 padding、内容贴视口底边并被 `f-bot` 淡出压住，内容不足一屏时两者等价），
  vv scroll/重复定位不回写 scrollTop，用户滚动中跳过；流式输出用 `nearBottom()` 判定再贴底。
- **下拉关闭与消息滚动分工**：只在消息区滚到顶才接管，non-passive touchmove 仅接管时 preventDefault，
  输入框上的触摸不接管，拖过 110px 松手关闭否则回弹；曾试「滚动冻结」对抗平移已明确失败，勿重走。
- **长按选区手柄泄漏**：长按查词后系统选区蓝点可能在松手后浮到弹层上。松手后守候 2.5s 持续清选区
  （`lpSession` 令牌防旧定时器关新会话），回归用例在 `tests/test_lookup.js`。

## 前端缓存与发布

- **静态资源缓存策略与版本号同步**：无版本号时手机会一直用启发式缓存里的旧前端 JS（SW 的 fetch 也走
  HTTP 缓存）。现在 `/` 与无版本号资源发 `no-cache`，`/api/*` 发 `no-store`，带 `?v=N` 的发 `immutable`。
  **改前端代码时把 `static/core.js` 的 `APP_VERSION`、`sw.js` 的 VERSION、`index.html` 全部资源的 `?v=N` 一起 +1**，
  否则手机上一直拿旧文件；`tools/sync.py push` 推送前会自动校验，不一致拒绝推送。
  没有可恢复会话时，首页渲染完会预取 `/api/session`，点「スタート」不用等。
- **service worker 作用域**：默认是脚本所在目录，`/static/sw.js` 只管 `/static/`。注册要显式
  `{scope:'/'}`，服务端给 `/static/sw.js` 发 `Service-Worker-Allowed: /`。

## 数据管道与查词正确性

- **例句匹配必须带假名读音**：Tatoeba 里很多词只写假名（切っ掛け 0 句，きっかけ 24 句）。
  候选表记 = 书签表记 + 词典条目全部表记 + 假名读音；假名形式的左边界要放行助词、挡住汉字。
  名词若是五段动词派生形（戸惑い←戸惑う）且词典里确有该动词，补动词活用匹配；>60 字条目按句拆分后
  ≤60 字的片段也参选。这两类是次级候选，只补位不抢主候选名额；片段 id 用 `原id+f序号`
  （共用原 id 会让不同片段的音频撞名串音）。
- **open_jtalk 只用来取 trace**：`-u` 用户词典无效，mei 音色孤立短词音调晚一拍，所以单词音频换成
  edge-tts（只在 VPS 生成）。`build_audio.py` 跑 open_jtalk 但音频丢 `/dev/null`，只解析 trace
  拿振假名/朗读文本/音调，本地不再产 m4a、也不需要 afconvert。
- **五段动词活用表不能混音便形**：促音便只属于 う/つ/る，イ音便只属于 く/ぐ，撥音便只属于 ぬ/む/ぶ，
  す行没有音便形（写错会把「湿った」当成「湿す」的变形拉进错例句）。
- **长按查词的还原候选宁缺毋滥**：一段动词的「+る」还原只对え段/汉字词干放行，`する/くる/いる`
  这类一字词干的例外单独补；分词器把叠词切碎时（如ますます）靠相邻等值段合并兜底。
  服务端只认精确命中，假阳性候选会顶掉「未登録」态。
- **模型判定缓存（`verdicts.json`）的 key 不绑模型**：判定是关于数据的事实，换模型不丢缓存；
  每条记 `_model`，复核过的把旧值留 `_prev`。模型不可达时只用缓存/规则，探活不要超时。
  并发默认 3 + 全局 0.5s 间隔（硬上限 2 req/s），别调高（触发风控）。
- **每日通知走 Web Push**：VAPID 密钥存 settings 表（`vapid_public`/`vapid_private`），
  私密鍵は raw の base64url で保存（PEM だと pywebpush の `from_string` が受け付けない）。
  换密钥会让既存購読全部失効するので気軽に初期化しない。pywebpush 只装在 VPS 的 .venv，缺了只是通知不可用。
  iOS はホーム画面 PWA（16.4+）からしか受けられない（設定 UI の状態出し分けはコード参照）。
  送信は常駐 `_notify_loop` が1分ごとに自查する。worker が複数あるとそれぞれ loop を持つため、「読んで書く」方式だと同時 tick で二重送信になる（本番は単一 worker。worker 数に依存しない形にしておく）——`notify_last_sent` の記録は WHERE 付き UPSERT で原子的に奪い合い、勝者（rowcount=1）だけが送る（庫内のみ、フロントには返さない）。

## 构建、部署与运维

- **书签导出需要完全磁盘访问权限**：launchd 拉起的进程要给 `.venv/bin/python` 指向的真实二进制授权
  （当前是 `~/.local/share/uv/python/cpython-3.12.16-macos-aarch64-none/bin/python3.12`，已授权好）。
  授权掉了也不会整体失败：
  `run_export.py` 的导出是 optional，失败沿用上次 `bookmarks.json` 继续推送，日志打 `!!! 导出书签 失败…`。
- **测试用数据库副本**：`data/app.db`（Mac）只是构建临时库、可能有用户复习记录；测试请复制一份用
  `MONOKAKIDO_DB=... MONOKAKIDO_OVERRIDES=... MONOKAKIDO_AUDIO=... uvicorn ... --port 8799`，
  不要往正式库写。正式库在 VPS `/opt/monokakido/data/app.db`。
  `MONOKAKIDO_DB` 只切服务端库；AI 修复动作的 overrides 路径仍按 `common.APP_DB` 推 `data/overrides.json`，
  务必同时设 `MONOKAKIDO_OVERRIDES`（否则会污染本地 `data/overrides.json`）。
- **VPS 运维细节单独在本地 `VPS.md`**（已 gitignore、不入库；文件不在先问用户，不要自己重建）。
  与本项目绑定的只有三条：服务以 `mk` 用户跑（`/opt/monokakido` 全归它）；`sync.py` 用 `rsync -rlptz`
  （不能带 `-o/-g`，会把属主改坏）；VPS 端构建用 `sudo -u mk`。
- **`sync.py push` 在 agent/手动跑时必须带 `--detach`**：构建链在 VPS 上是分钟到半小时级，挂前台等会被
  命令时限杀掉、VPS 那步跟着中断，一重跑又从头来。`--detach` 让构建在 VPS 后台 `setsid+nohup` 跑完
  （日志 `/tmp/mk-build.log`），本机立即返回，构建没跑完不要重复 push；launchd 无人值守跑不带它。
  构建产物/缓存都在 VPS `data/` 下（`data/build/` 判定/复核/匹配/读音 meta，`data/audio/` 音频），推送不覆盖；
  各步失效规则以各脚本头部注释为准；`tomoshi.db` 的索引必须在本机先建好再靠同步带到 VPS（VPS 上文件属 root、mk 写不进去）。
- **测构建的缓存『全命中』路径必须先删产物、再看退出码**：脚本中途崩了、旧产物还在盘上时拿旧文件比对会测出
  假通过。同类坑：把变量挪进 `if misses:` 这类条件分支时，务必确认全命中时下游引用仍有定义。
  验证看三样：退出码、产物 mtime 已更新、关键统计行（如含中文译文链接数）在。
- **轮询 VPS 构建别用 `pgrep -f 'merge_pending|build_dict|…'` 裸模式**：`-f` 匹配完整命令行，远程 shell
  自身的 cmdline 就含子串，构建跑完也永远 `RUNNING`。模式加中括号防自匹配：
  `'[t]ools/(merge_pending|build_dict|build_examples|build_audio|build_db|merge_variants|build_audio_edge)\.py'`。
  判断完成看三样：修正版 pgrep、`/tmp/mk-build.log` 的 mtime 与链尾输出、进程表为空。
- **edge-tts 单词必须带句号合成**：裸词会套疑问式升降调（峰在词中、词尾下坠），词的音调型被整个抹掉
  （「ぬの」听感音调不对就是这个）；文本补「。」才按引用调收尾。同文本输出确定，实测 F0：
  傘①/雨①頭高、さくら/水/ぬの平板均正确；中高型（如先生③）微软神经声库仍不保证。
  改合成文本规则后原地全量刷新：`build_audio_edge.py --what words --force`（临时文件原子替换，
  刷新期间旧音频照常播）；AI 改读音走 ensure_audio 同一脚本，无需另动。
