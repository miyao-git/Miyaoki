# Miyaoki iOS

原生 iOS 工程。SwiftUI，不嵌入 PWA，不引入第三方依赖；现有后端与 VPS 构建链不变。
**正式方向已切到原生 app，web UI（`static/`）冻结不再维护**，只留作回滚兜底。
最低系统版本 iOS 27（用 Liquid Glass 等当值系统组件，见根目录 `DESIGN.md` 第 8 节）。

## 打开

需要 Xcode 27.3 或兼容版本。

```bash
open ios/Miyaoki.xcodeproj
```

选择 iPhone 模拟器或已连接的 iPhone，运行 `Miyaoki` scheme。真机首次运行时，在 Xcode 的
Signing & Capabilities 中选择自己的 Team；Bundle ID 可按需修改。免费 Personal Team 直装
签名 7 天到期，插 Mac 点 Run 即续签（数据不丢）；常驻自签可配合 AltStore（走 Mac 端
AltServer，不占 VPN，Tailscale 照常连 VPS）。

命令行装机（已在 GUI 里选好 Team 的前提下）：不要传 `DEVELOPMENT_TEAM` 覆盖（传证书
CN 里的 team id 会报 No Account for Team），让 Xcode 按 xcuserstate 的选择解析即可：

```bash
xcodebuild -project ios/Miyaoki.xcodeproj -scheme Miyaoki \
  -destination id=<iPhone UDID> -derivedDataPath /tmp/mk-derived build
xcrun devicectl device install app --device <iPhone UDID> \
  /tmp/mk-derived/Build/Products/Debug-iphoneos/Miyaoki.app
xcrun devicectl device process launch --device <iPhone UDID> com.miyaoki.Miyaoki
```

## 服务器地址

默认连 `http://127.0.0.1:8765`（模拟器连本机开发服）。真机上在首页底部的「サーバーURL」
填 VPS 的内网地址（Tailscale 域名或 IP），保存后重新拉取。地址只存在本机 UserDefaults，
不写入仓库。

本机开发服（副本库调试）：

```bash
cp data/app.db /tmp/mk-test/app.db
MONOKAKIDO_DB=/tmp/mk-test/app.db MONOKAKIDO_OVERRIDES=/tmp/mk-test/overrides.json \
MONOKAKIDO_AUDIO=$PWD/data/audio .venv/bin/uvicorn app.server:app --host 127.0.0.1 --port 8765
```

## 当前已实现

- 首页：復習待ち / 新規の残り数字、开始ボタン（描边→玻璃主按钮）、学習記録熱力图（直近26週・累計/最大連続・点按進記録）
  と単語一覧データモジュール、右上の補充待ち/設定アイコン。
- 背词页：与其他页面一样是 `NavigationStack` 栈内整页（系统左缘互动返回、转场圆角系统自带）；
  五層漸進披露、3 题型（聴解自动播放）、单词与例句发音（自动连播）、苦手詞假名输入判定、例句提示与辨析块、
  评分常驻（液态玻璃 tint）、非左缘右滑回退上一词并撤销、顶栏归档、本地快照断点续学、完成画面（主按钮按当日完了切换）。
  底栏 AI 输入框点击 push 进 AI 聊天（键盘同步弹起，左缘/画面中央右滑均可系统返回背词页）。
- 単語一覧：検索・フィルタ（计数）・渐进加载，行点按 push 详情（分段注音・例句・释义・もっと見る・归档/復元・AI質問）。
- 学習記録：按学习日倒序的时间线（统计・评测分布・题型与学习时间，渐进加载）。
- 補充待ち：辞書なし/例文なし列表，手動補充表单（中国語/日本語释义・例句，缺例句的词只显示例句框）。
- 設定：主题色（即时预览）、学习规则数值、通知开关与时刻、AI 端点/模型/密钥（不回显）、服务器 URL，一次保存。
- AI 聊天：从背词页或单词详情打开；流式 NDJSON（思考/工具/音频阶段行、结果行、脚注秒数）、
  会话历史（切换/新建/删除确认）、修正动作完成后自动刷新当前词卡。

未实现（下一步）：本地通知（通知开关只保存设置，推送未接）、长按查词、单词详情的弱点辨析（接口不返回 weak）。
注音：VPS 当前这批词的释义 `tokens` 为空时走纯文本兜底；有 tokens 时按 token 注音行流排版显示
（`CTRubyAnnotation` 在 TextKit2 与手组 TextKit1 中都不绘制，详见根目录 `DESIGN.md` 第 8 节）。

## 结构

- `Miyaoki/App`：应用入口与根视图（Home / Study / Done 三阶段切换）。
- `Miyaoki/Features`：按页面组织 Home / Study（Words / Settings 为空目录，后续步骤填）。
- `Miyaoki/Models`：接口与业务数据类型（形状以 `app/server.py` 的 `card_payload` 为准）。
- `Miyaoki/Networking`：HTTP 客户端（外部数据的唯一校验入口）。
- `Miyaoki/Services`：音频播放、学习组快照。
- `Miyaoki/Design`：与 web 端同色的深/浅主题与主题色、圆角令牌（SwiftUI 原生 continuous 角）。
- `Miyaoki/Support`、`Miyaoki/Resources`：预留与资源。

工程使用 Xcode 文件系统同步目录：在以上目录中新增 Swift 文件后会自动加入编译，不需要
修改工程文件。
