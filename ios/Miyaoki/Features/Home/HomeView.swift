import SwiftUI

/// ホーム：開始ボタン → 学習記録 → 単語一覧データモジュール（web ホームと同順）。
/// 右上のアイコンは補充待ち（inbox）と設定。
struct HomeView: View {
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    var home: HomeInfo?
    var resumableCount: Int?
    var loading: Bool
    var errorMessage: String?
    var onStart: () -> Void
    var onReload: () -> Void
    var onWords: () -> Void
    var onActivity: () -> Void
    var onPending: () -> Void
    var onSettings: () -> Void

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Miyaoki")
                    .font(.system(size: 20, weight: .semibold))
                Spacer()
                headButton(systemImage: "tray", label: "補充待ち", action: onPending)
                headButton(systemImage: "gearshape", label: "設定", action: onSettings)
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)

            VStack(spacing: 26) {
                if let home {
                    HStack(spacing: 10) {
                        stat(value: home.due, label: "復習待ち")
                        stat(value: home.newLeft, label: "新規の残り")
                    }
                    .frame(maxWidth: .infinity)
                } else if loading {
                    ProgressView()
                }

                if let errorMessage {
                    Text(errorMessage)
                        .font(.system(size: 14))
                        .foregroundStyle(AppTheme.bad)
                        .multilineTextAlignment(.center)
                    Button("再読み込み", action: onReload)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(theme.accent(scheme))
                }

                startButton
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 48)

            modules
                .padding(.top, 34)

            Spacer()
        }
        .background(theme.bg(scheme))
    }

    private func headButton(systemImage: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 19))
                .foregroundStyle(theme.dim(scheme))
                .frame(width: 42, height: 42)
                .contentShape(Circle())
                    .glassEffect(.regular.interactive(), in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var startButton: some View {
        Button(action: onStart) {
            ZStack {
                if loading {
                    ProgressView().tint(.white)
                } else {
                    Text(startTitle)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.white)
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: 54)
            .contentShape(Squircle(cornerRadius: Radius.md))
        }
        .buttonStyle(.glassProminent)
        .tint(theme.accent(scheme))
        .disabled(loading || home == nil)
        .padding(.horizontal, 20)
    }

    @ViewBuilder
    private var modules: some View {
        VStack(alignment: .leading, spacing: 22) {
            // 学習記録モジュール（熱力図、タップで記録一覧へ）
            if let home {
                HeatmapView(activity: home.activity ?? [], activityEnd: home.activityEnd, activeDays: home.activeDays, onTap: onActivity)
            }

            // 単語一覧データモジュール：学習済みを最後の評点で分段表示（web と同じく
            // 見出し行＋内訳サブ行＋バー＋凡例の4段で一塊。サブ/凡例を落とすと高さが崩れる）
            Button(action: onWords) {
                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        Text("単語一覧")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(theme.fg(scheme))
                        Spacer()
                        if let total = home?.totalWords {
                            Text("全 \(total) 語")
                                .font(.system(size: 13))
                                .foregroundStyle(theme.dim(scheme))
                        }
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(theme.dim(scheme))
                    }
                    .padding(.bottom, 10)

                    let counts = [1, 2, 3, 4].map { home?.ratingCounts?["\($0)"] ?? 0 }
                    let learned = counts.reduce(0, +)
                    if learned > 0 {
                        Text("学習済み \(learned) 語の内訳")
                            .font(.system(size: 13))
                            .foregroundStyle(theme.dim(scheme))
                            .padding(.bottom, 8)
                    }
                    ratingBar
                    if learned > 0 {
                        HStack(spacing: 14) {
                            ForEach(1...4, id: \.self) { r in
                                if counts[r - 1] > 0 {
                                    HStack(spacing: 5) {
                                        RoundedRectangle(cornerRadius: 2)
                                            .fill(heatColor(r))
                                            .frame(width: 8, height: 8)
                                        Text("\(rateLabel(r)) \(counts[r - 1])")
                                            .font(.system(size: 11))
                                            .foregroundStyle(theme.dim(scheme))
                                            .monospacedDigit()
                                    }
                                }
                            }
                        }
                        .padding(.top, 10)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 20)
    }

    private var ratingBar: some View {
        let counts = [1, 2, 3, 4].map { home?.ratingCounts?["\($0)"] ?? 0 }
        let learned = counts.reduce(0, +)
        return GeometryReader { geo in
            HStack(spacing: 2) {
                ForEach(1...4, id: \.self) { r in
                    if counts[r - 1] > 0 {
                        Rectangle()
                            .fill(heatColor(r))
                            .frame(width: max(2, geo.size.width * CGFloat(counts[r - 1]) / CGFloat(max(learned, 1))))
                    }
                }
            }
            .background(theme.card2(scheme))
            .clipShape(Capsule())
        }
        .frame(height: 10)
    }

    private func heatColor(_ rating: Int) -> Color {
        let accent = theme.accent(scheme)
        switch rating {
        case 1: return accent.opacity(0.22)
        case 2: return accent.opacity(0.45)
        case 3: return accent.opacity(0.68)
        default: return accent
        }
    }

    private var startTitle: String {
        if let resumableCount {
            return "続きから（あと \(resumableCount) 枚）"
        }
        guard let home else { return "スタート" }
        let nothing = home.due == 0 && home.newLeft == 0
        if nothing { return "もう 1 セット" }
        let sessionSize = max(1, home.settings.sessionSize)
        let picked = Self.sessionCounts(home: home, sessionSize: sessionSize)
        return "スタート（\(picked) 枚）"
    }

    /// web home.js sessionCounts と同じ切り方：組まれる見込み枚数を出す
    static func sessionCounts(home: HomeInfo, sessionSize: Int) -> Int {
        let reviewLeft = home.reviewLeft ?? sessionSize
        let revN = min(home.due, sessionSize, max(0, reviewLeft))
        var nextN = revN + min(sessionSize - revN, max(0, home.newLeft))
        if nextN == 0, home.due > 0 { nextN = sessionSize }
        return nextN
    }

    private func stat(value: Int, label: String) -> some View {
        VStack(spacing: 2) {
            Text("\(value)")
                .font(.system(size: 25, weight: .semibold))
                .monospacedDigit()
            Text(label)
                .font(.system(size: 12))
                .foregroundStyle(theme.dim(scheme))
        }
        .frame(maxWidth: .infinity)
    }
}
