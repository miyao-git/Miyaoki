# Miyaoki iOS

原生 iOS 工程。SwiftUI，不嵌入 PWA，不引入第三方依赖；现有后端、PWA 与 VPS 构建链不变。
最低系统版本 iOS 17。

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

## 当前已实现（背词页试点）

- 首页：復習待ち / 新規の残り数字、开始按钮（枚数按 web 端同口径估算；有本地快照时显示「続きから」）、服务器 URL 设置。
- 背词页：五層漸進披露（表記見出し変形 → 例文 → 日本語の意味（振仮名）→ 中国語の意味＋もっと見る）、
  3 题型（漢字 / 読み / 聴解，聴解自动播放）、单词与例句发音（揭示时自动连播、尾音前 0.22s 切下一条）、
  苦手詞假名输入判定、例句提示（hint）、苦手辨析块、评分常驻（繁忙时按钮内转圈）、右滑回退上一词并撤销评分、
  左缘跟手拖拽回首页、顶栏归档（确认后跳过该卡）、本地快照断点续学（跨学习日作废）、完成画面（主按钮按当日完了状态切换）。
- 底栏 AI 输入框目前是占位：点击提示「AI チャット画面は次のステップで実装します」。

未实现（下一步）：AI 聊天页、单词一览、学习记录、设置页、本地通知、长按查词。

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
