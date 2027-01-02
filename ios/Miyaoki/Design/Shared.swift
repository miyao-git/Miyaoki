import SwiftUI

/// 子页面顶栏走原生导航栏：toolbarBackground 可见（iOS のガラス/マテリアルで背後がぼける）、
/// 左端に戻るボタン＋タイトル。バーが表示されるのでシステムの左縁スワイプも効く。
/// 以前は自前 VStack 頂栏＋ナビバー非表示で、ぼけもスワイプ戻るも失われていた。
struct SubTopBarModifier: ViewModifier {
    var title: String

    func body(content: Content) -> some View {
        content
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Text(title)
                        .font(.system(size: 17, weight: .semibold))
                        .lineLimit(1)
                }
            }
            .toolbarBackground(.visible, for: .navigationBar)
    }
}

extension View {
    func subTopBar(title: String) -> some View {
        modifier(SubTopBarModifier(title: title))
    }
}

/// フィルタの横滑り切替（web の横滑り＋着色 tween の原生版）：
/// 指に追従して寄り、離したら閾値超過で隣タブへ二段スライド。端では跳ね返るだけ。
/// canPrev/canNext は切替可否（端で見当違いに寄らないラバー抵抗用）。
struct TabSwipeSwitch: ViewModifier {
    var canPrev: Bool
    var canNext: Bool
    var onSwitch: (Int) -> Void   // -1 = 前, +1 = 次
    @State private var offset: CGFloat = 0
    @State private var switching = false
    @State private var dragDir: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .offset(x: offset)
            .simultaneousGesture(
                DragGesture(minimumDistance: 20)
                    .onChanged { value in
                        guard !switching else { return }
                        let dx = value.translation.width
                        dragDir = dx
                        let limit: CGFloat = (dx < 0 ? (canNext ? 200 : 44) : (canPrev ? 200 : 44))
                        offset = max(-limit, min(limit, dx * 0.9))
                    }
                    .onEnded { value in
                        guard !switching else { return }
                        let dx = value.translation.width
                        let dy = abs(value.translation.height)
                        let dir: Int? = dx < -64 && dx < -dy * 1.4 ? 1 : (dx > 64 && dx > dy * 1.4 ? -1 : nil)
                        guard let dir, dir > 0 ? canNext : canPrev else {
                            withAnimation(.easeOut(duration: 0.25)) { offset = 0 }
                            return
                        }
                        switching = true
                        withAnimation(.easeOut(duration: 0.22)) { offset = dir > 0 ? -720 : 720 }
                        Task {
                            try? await Task.sleep(nanoseconds: 180_000_000)
                            onSwitch(dir)
                            var t = Transaction(); t.animation = nil
                            withTransaction(t) { offset = dir > 0 ? 720 : -720 }
                            withAnimation(.easeOut(duration: 0.32)) { offset = 0 }
                            switching = false
                        }
                    }
            )
    }
}

extension View {
    func tabSwipeSwitch(canPrev: Bool, canNext: Bool, onSwitch: @escaping (Int) -> Void) -> some View {
        modifier(TabSwipeSwitch(canPrev: canPrev, canNext: canNext, onSwitch: onSwitch))
    }
}

/// 单词信息小标签（頻度・JLPT・学習状態等），与背詞ページの chips 共用形式。
struct WordChip: View {
    var text: String
    var weak: Bool = false
    var ratedColor: Color?
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    var body: some View {
        Text(text)
            .font(.system(size: 12))
            .foregroundStyle(weak ? AppTheme.warn : (ratedColor ?? themeStore.theme.dim(scheme)))
            .padding(.horizontal, 9).padding(.vertical, 4)
            .overlay {
                Capsule().strokeBorder(
                    weak ? AppTheme.warn.opacity(0.55) : (ratedColor?.opacity(0.6) ?? themeStore.theme.line(scheme)),
                    lineWidth: 1)
            }
            .background(weak || ratedColor != nil ? Color.clear : themeStore.theme.card(scheme), in: Capsule())
    }
}

struct SectionTitle: View {
    var title: String
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    var body: some View {
        Text(title)
            .font(.system(size: 13, weight: .semibold))
            .tracking(1)
            .foregroundStyle(themeStore.theme.dim(scheme))
            .padding(.bottom, 10)
    }
}

func rateColor(_ rating: Int, accent: Color) -> Color {
    switch rating {
    case 1: return AppTheme.bad
    case 2: return AppTheme.warn
    case 3: return AppTheme.good
    default: return accent
    }
}

func rateLabel(_ rating: Int) -> String {
    switch rating {
    case 1: return "忘れた"
    case 2: return "難しい"
    case 3: return "できた"
    default: return "かんたん"
    }
}

/// 系統の全画面互动返還（iOS 26+ `interactiveContentPopGestureRecognizer`）の開閉。
/// 栈顶が対象ページのときだけ有効化し、画面中央から始まる左→右滑りでも
/// 系統のインタラクティブポップ（追従・取消・完了の転場は全部系統）で戻る。
/// 自前ジェスチャ／アニメは書かない：ここは recognizer の開閉だけを応答鎖から見つける。
/// 横滑りに意味のあるページ（背詞=直前語へ、単語一覧=種別切替、補充待ち=種別切替）は対象外で閉じたまま。
struct ContentPopModifier: ViewModifier {
    var enabled: Bool

    func body(content: Content) -> some View {
        content.background(ContentPopBridge(enabled: enabled))
    }
}

private struct ContentPopBridge: UIViewRepresentable {
    var enabled: Bool

    func makeUIView(context: Context) -> ContentPopProbeView {
        let view = ContentPopProbeView()
        view.enabled = enabled
        return view
    }

    func updateUIView(_ uiView: ContentPopProbeView, context: Context) {
        uiView.enabled = enabled
    }
}

private final class ContentPopProbeView: UIView {
    var enabled = false { didSet { apply() } }
    private var configuredPans: Set<ObjectIdentifier> = []

    override func didMoveToWindow() {
        super.didMoveToWindow()
        apply()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        apply()
    }

    private func apply() {
        guard window != nil else { return }
        var responder: UIResponder? = self
        while let current = responder {
            if let nav = current as? UINavigationController {
                nav.interactiveContentPopGestureRecognizer?.isEnabled = enabled
                configureScrollPans(nav: nav)
                return
            }
            responder = current.next
        }
    }

    /// SwiftUI ScrollView（チャット画面）の pan recognizer が先に食って、
    /// 画面中央起手の横滑りでは系统の content pop が始まらない（設定の Form／
    /// スクロールしない一覧では起きないことを真机で確認）。
    /// 縦スクロール側に「content pop が失敗するまで待て」と付け、横滑りは
    /// 系统ポップ、縦滑りは content pop の方向判定の失敗後にスクロールへ渡す。
    /// 自前の手勢・転場は入れない（识别も転場も系统のまま）。
    private func configureScrollPans(nav: UINavigationController) {
        guard enabled,
              let contentPop = nav.interactiveContentPopGestureRecognizer,
              let root = nav.topViewController?.view else { return }
        for scrollView in verticalScrollViews(in: root) {
            let pan = scrollView.panGestureRecognizer
            let id = ObjectIdentifier(pan)
            guard !configuredPans.contains(id) else { continue }
            configuredPans.insert(id)
            pan.require(toFail: contentPop)
        }
    }

    /// 横にはスクロールしない（＝縦だけの）scroll view だけ対象にする。
    /// 横滑りで中身を動かす表の scroll view 等は触らない。
    private func verticalScrollViews(in view: UIView) -> [UIScrollView] {
        var found: [UIScrollView] = []
        if let scroll = view as? UIScrollView,
           scroll.bounds.width > 0,
           scroll.contentSize.height > scroll.bounds.height,
           scroll.contentSize.width <= scroll.bounds.width + 1 {
            found.append(scroll)
        }
        for subview in view.subviews {
            found.append(contentsOf: verticalScrollViews(in: subview))
        }
        return found
    }
}

extension View {
    func contentPop(enabled: Bool) -> some View {
        modifier(ContentPopModifier(enabled: enabled))
    }
}
