import SwiftUI

/// パイロットのホーム：開始ボタンとサーバーURL設定だけ。
/// 学習記録・単語一覧・設定の本体は次ステップ（PWA 側が引き続き使える）。
struct HomeView: View {
    @EnvironmentObject var themeStore: ThemeStore
    @Environment(\.colorScheme) var scheme

    var home: HomeInfo?
    var isStudyActive: Bool = false
    var resumableCount: Int?
    var loading: Bool
    var errorMessage: String?
    var onStart: () -> Void
    var onReload: () -> Void

    @State private var serverURLText: String = APIClient.baseURLString
    @State private var showURLSaved = false
    @FocusState private var urlFocused: Bool

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Miyaoki")
                    .font(.system(size: 20, weight: .semibold))
                Spacer()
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

                Button(action: onStart) {
                    ZStack {
                        RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                            .fill(theme.card(scheme))
                        RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                            .strokeBorder(theme.accent(scheme), lineWidth: 1.5)
                        if loading {
                            ProgressView().tint(theme.accent(scheme))
                        } else {
                            Text(startTitle)
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(theme.accent(scheme))
                        }
                    }
                    .frame(height: 54)
                    .contentShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                }
                .buttonStyle(.plain)
                .disabled(loading || home == nil)
                .padding(.horizontal, 20)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 48)

            Spacer()

            serverSettings
                .padding(.horizontal, 20)
                .padding(.bottom, 24)
        }
        .background(theme.bg(scheme))
        .onChange(of: isStudyActive) { _, active in
            if active { urlFocused = false }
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

    private func saveURL() {
        APIClient.setBaseURLString(serverURLText)
        urlFocused = false
        showURLSaved = true
        onReload()
    }

    private var serverSettings: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("サーバーURL")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(theme.dim(scheme))
            HStack(spacing: 8) {
                TextField("http://…:8765", text: $serverURLText)
                    .font(.system(size: 15))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled(true)
                    .keyboardType(.URL)
                    .focused($urlFocused)
                    .submitLabel(.done)
                    .onSubmit { saveURL() }
                    .padding(.horizontal, 12).padding(.vertical, 10)
                    .background(theme.card2(scheme), in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
                    .accessibilityLabel("サーバーURL")
                Button { saveURL() } label: {
                    Text("保存")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(theme.accent(scheme))
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if showURLSaved {
                Text("保存しました。読み込み直します。")
                    .font(.system(size: 12))
                    .foregroundStyle(theme.dim(scheme))
            }
            Text("既定は http://127.0.0.1:8765（Mac で開発サーバーを起動したときのシミュレータ用）。実機では VPS のアドレスを入れてください。")
                .font(.system(size: 12))
                .foregroundStyle(theme.dim(scheme))
        }
    }
}
