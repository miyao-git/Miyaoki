import SwiftUI

/// 子页面顶栏：返回（chevron+ホーム）+ 标题，与 web subTopbar 同构。
struct SubTopBar: View {
    var title: String
    var onBack: () -> Void
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    var body: some View {
        HStack(spacing: 10) {
            Button(action: onBack) {
                Image(systemName: "chevron.backward")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(themeStore.theme.dim(scheme))
                    .frame(width: 38, height: 38)
                    .contentShape(Circle())
                    .glassEffect(.regular.interactive(), in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("ホームに戻る")
            Text(title)
                .font(.system(size: 20, weight: .semibold))
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(themeStore.theme.bg(scheme))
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
    @State private var stillHere = true

    func body(content: Content) -> some View {
        content
            .simultaneousGesture(
                DragGesture(minimumDistance: 20)
                    .onEnded { value in
                        guard value.startLocation.x < 24,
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
    func edgeBackPop(onBack: @escaping () -> Void) -> some View {
        modifier(EdgeBackPop(onBack: onBack))
    }
}
