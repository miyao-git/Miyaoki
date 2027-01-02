import SwiftUI

@main
struct MiyaokiApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}

/// 全アプリのキーボードを日本語既定にする。
/// SwiftUI の TextField は底層が通常の UITextField でないため子クラス重写が効かず、
/// 窓側の textInputMode を差し替えるのが確実（日本語キーボード未導入の端末では既定へ戻る）。
extension UIWindow {
    public override var textInputMode: UITextInputMode? {
        if let jaMode = UITextInputMode.activeInputModes.first(where: { $0.primaryLanguage?.hasPrefix("ja") == true }) {
            return jaMode
        }
        return super.textInputMode
    }
}
