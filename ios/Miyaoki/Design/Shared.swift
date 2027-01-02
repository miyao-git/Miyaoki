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

/// 左縁右滑で戻る兜底：ナビバー非表示のページではシステムのインタラクティブポップが
/// 効かないことがあるため、ページ側で受けて戻る。システム側が先にポップした場合は
/// onDisappear で気配が消えるので二重に戻らない（遅延してから現存を確認する）。
/// 背詞ページの兜底（StudyView.edgeDrag）とは別に、全サブページ共通で使う。
struct EdgeBackPop: ViewModifier {
    var onBack: () -> Void
    /// 横滑り専用ジェスチャが無いページ（記録/設定）は画面のどこから始めても戻れるようにする。
    /// システムのインタラクティブポップは左縁起手しか受け付けないため、その穴を埋める兜底。
    var anywhere: Bool = false
    @State private var stillHere = true

    func body(content: Content) -> some View {
        content
            .simultaneousGesture(
                DragGesture(minimumDistance: 20)
                    .onEnded { value in
                        guard (anywhere || value.startLocation.x < 24),
                              value.translation.width > 70,
                              value.translation.width > abs(value.translation.height) * 1.5 else { return }
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                            if stillHere { onBack() }
                        }
                    }
            )
            .onAppear { stillHere = true }
            .onDisappear { stillHere = false }
    }
}

extension View {
    func edgeBackPop(onBack: @escaping () -> Void, anywhere: Bool = false) -> some View {
        modifier(EdgeBackPop(onBack: onBack, anywhere: anywhere))
    }
}
