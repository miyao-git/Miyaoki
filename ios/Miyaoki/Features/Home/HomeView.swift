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
    var onFresh: () -> Void
    var onReload: () -> Void
    var onWords: () -> Void
    var onActivity: () -> Void
    var onPending: () -> Void
    var onSettings: () -> Void

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        // web #app.home と同じ骨格：頁眉（左の題字＋右上の補充待ち/設定）は原生导航栏として描く。
        // バーを隠すと、子ページから戻る（戻る）時にバーの表示/非表示の変形が走って
        // 戻るボタン・タイトルが跳ねてコンテンツとずれる（真机で確認）ため、バーは常駐させる。
        // 三版块（開始/記録/単語）は space-evenly で均等に配し下に 6vh の余白を残す。
        VStack(spacing: 0) {
            Spacer(minLength: 16)
            startBlock
            Spacer(minLength: 16)
            if let home {
                HeatmapView(activity: home.activity ?? [], activityEnd: home.activityEnd, activeDays: home.activeDays, onTap: onActivity)
                    .padding(.horizontal, 20)
            }
            Spacer(minLength: 16)
            wordsModule
                .padding(.horizontal, 20)
            Spacer(minLength: 16)
        }
        .padding(.bottom, 56)
        .background(theme.bg(scheme))
        .toolbar {
            // 題字は principal 内で左寄せにする（navigation 配置だと玻璃円ボタン扱いで切り詰められる）。
            ToolbarItem(placement: .principal) {
                HStack {
                    Text("Miyaoki")
                        .font(.system(size: 20, weight: .semibold))
                    Spacer()
                }
                .frame(maxWidth: .infinity)
            }
            ToolbarItem(placement: .topBarTrailing) {
                // 系统导航栏已给工具栏项加一层液态玻璃，这里不要再自己叠 .glassEffect（会双层）。
                HStack(spacing: 18) {
                    headButton(systemImage: "tray", label: "補充待ち", action: onPending)
                    headButton(systemImage: "gearshape", label: "設定", action: onSettings)
                }
                .padding(.horizontal, 12)
                .frame(height: 42)
            }
        }
        .toolbarBackground(.visible, for: .navigationBar)
    }

    private var startBlock: some View {
        VStack(spacing: 0) {
            if let home {
                if home.due == 0 && home.newLeft == 0 {
                    doneBox(home)
                } else {
                    HStack(spacing: 10) {
                        stat(value: home.due, label: "復習待ち")
                        stat(value: home.newLeft, label: "新規の残り")
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.bottom, 20)
                }
            } else if loading {
                ProgressView()
                    .padding(.bottom, 20)
            }

            if let errorMessage {
                Text(errorMessage)
                    .font(.system(size: 14))
                    .foregroundStyle(AppTheme.bad)
                    .multilineTextAlignment(.center)
                Button("再読み込み", action: onReload)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(theme.accent(scheme))
                    .padding(.bottom, 12)
            }

            startButton
            if let home, home.due > 0 || home.newLeft > 0 {
                Text("新規 \(home.newToday ?? 0) / \(home.settings.newPerDay ?? 0)　復習 \(home.reviewsToday ?? 0) / \(home.settings.reviewCap ?? 0)")
                    .font(.system(size: 12))
                    .foregroundStyle(theme.dim(scheme))
                    .monospacedDigit()
                    .padding(.top, 10)
            }
            if resumableCount != nil {
                freshButton
                    .padding(.top, 8)
            }
        }
        .padding(.horizontal, 20)
    }

    private func headButton(systemImage: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 19))
                .foregroundStyle(theme.dim(scheme))
                .frame(width: 42, height: 42)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    /// web #start と同じ太描边スタイル（塗りなし・accent 太罫・accent 文字、幅は最大300で中央寄せ）。
    private var startButton: some View {
        Button(action: onStart) {
            ZStack {
                if loading {
                    ProgressView().tint(theme.accent(scheme))
                } else {
                    Text(startTitle)
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(theme.accent(scheme))
                }
            }
            .frame(maxWidth: 300)
            .frame(height: 62)
            .contentShape(Squircle(cornerRadius: Radius.md))
            .overlay {
                Squircle(cornerRadius: Radius.md)
                    .strokeBorder(theme.accent(scheme), lineWidth: 2.55)
            }
        }
        .buttonStyle(.plain)
        .disabled(loading || home == nil)
        .padding(.horizontal, 20)
    }

    private var freshButton: some View {
        Button(action: onFresh) {
            Text("新しいセットを始める")
                .font(.system(size: 15))
                .foregroundStyle(theme.fg(scheme))
                .frame(maxWidth: 300)
                .frame(height: 48)
                .contentShape(Squircle(cornerRadius: Radius.md))
                .overlay {
                    Squircle(cornerRadius: Radius.md)
                        .strokeBorder(theme.line(scheme), lineWidth: 1)
                }
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 20)
        .padding(.top, 4)
    }

    /// web の完了表示（今日の分が済んだときだけ統計と差し替え）。
    private func doneBox(_ home: HomeInfo) -> some View {
        VStack(spacing: 10) {
            HStack(spacing: 10) {
                DoneMarkView(color: theme.accent(scheme))
                Text("今日の学習は完了")
                    .font(.system(size: 20, weight: .semibold))
            }
            Text("新規 \(home.newToday ?? 0)・復習 \(home.reviewsToday ?? 0)")
                .font(.system(size: 13))
                .foregroundStyle(theme.dim(scheme))
                .monospacedDigit()
        }
        .padding(.bottom, 20)
    }

    // 単語一覧データモジュール：学習済みを最後の評点で分段表示（web と同じく
    // 見出し行＋内訳サブ行＋バー＋凡例の4段で一塊。サブ/凡例を落とすと高さが崩れる）
    private var wordsModule: some View {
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
        .padding(.vertical, 2)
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
                .tracking(0.5)
                .foregroundStyle(theme.dim(scheme))
        }
        .frame(maxWidth: .infinity)
    }
}

/// web の完了マーク（円＋対勾の一筆描き、viewBox 64 を 51pt 表示）。
private struct DoneMarkView: View {
    var color: Color
    @State private var drawn = false
    private let size: CGFloat = 51

    var body: some View {
        let s = size / 64
        ZStack {
            Circle()
                .trim(from: 0, to: drawn ? 1 : 0)
                .stroke(color, style: StrokeStyle(lineWidth: 3.2 * s, lineCap: .round))
                .frame(width: 52 * s, height: 52 * s)
            Path { p in
                p.move(to: CGPoint(x: 21.5 * s, y: 33.5 * s))
                p.addLine(to: CGPoint(x: 29 * s, y: 41 * s))
                p.addLine(to: CGPoint(x: 43 * s, y: 25 * s))
            }
            .trim(from: 0, to: drawn ? 1 : 0)
            .stroke(color, style: StrokeStyle(lineWidth: 3.2 * s, lineCap: .round, lineJoin: .round))
        }
        .frame(width: size, height: size)
        .onAppear {
            withAnimation(.easeOut(duration: 0.5)) { drawn = true }
        }
    }
}
