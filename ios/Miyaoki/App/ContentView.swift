import SwiftUI
import Observation

/// ルート：NavigationStack で全画面を積む。
/// 推入・戻るの遷移とデバイス角のクリップはシステムのものを使う（iOS 26+ の標準挙動）。
/// 戻るは全部システムのインタラクティブポップ：左縁は最初から、横滑りに意味の無い
/// ページ（記録/設定/AIチャット）は画面中央起手も対象（contentPopEnabled で開閉）。
/// 背詞ページ固有の「非左縁の右滑りで直前の語に戻る」だけページ側ジェスチャーが担う。
struct ContentView: View {
    @Environment(\.colorScheme) var scheme
    @State private var themeStore = ThemeStore()
    @State private var home: HomeInfo?
    @State private var homeLoading = true
    @State private var homeError: String?
    @State private var path: [Page] = []
    @State private var vm: StudyViewModel?
    @State private var resumable: StudyProgress?
    @State private var starting = false

    enum Page: Hashable {
        case study, words, activity, pending, settings, chat(ChatTarget)
    }

    var body: some View {
        NavigationStack(path: $path) {
            HomeView(
                home: home,
                resumableCount: resumable.map { $0.cards.count - $0.index },
                loading: homeLoading || starting,
                errorMessage: homeError,
                onStart: startTapped,
                onFresh: { Task { await startNewSession() } },
                onReload: { Task { await reloadHome() } },
                onWords: { path.append(.words) },
                onActivity: { path.append(.activity) },
                onPending: { path.append(.pending) },
                onSettings: { path.append(.settings) }
            )
            .contentPop(enabled: contentPopEnabled)
            .navigationDestination(for: Page.self) { page in
                destination(page)
            }
        }
        .environment(themeStore)
        .background(themeStore.theme.bg(scheme))
        .onAppear { applyWindowBackground() }
        .onChange(of: scheme) { _, _ in applyWindowBackground() }
        .task { await reloadHome() }
        .onChange(of: path) { _, newPath in
            if !newPath.contains(.study) {
                AudioService.shared.stop()
                Task { await reloadHome() }
            }
        }
    }

    /// システムの全画面インタラクティブポップを開く栈顶ページ：横滑り専用ジェスチャの無い記録/設定/AIチャットだけ。
    /// 単語一覧（切替）・補充待ち（切替）・背詞（直前語へ）は閉じたままシステムの左縁ポップに任せる。
    private var contentPopEnabled: Bool {
        guard let last = path.last else { return false }
        switch last {
        case .activity, .settings, .chat: return true
        default: return false
        }
    }

    @ViewBuilder
    private func destination(_ page: Page) -> some View {
        switch page {
        case .study:
            if let vm {
                StudyView(
                    vm: vm,
                    home: home,
                    starting: starting,
                    onAgain: { Task { await startNewSession() } },
                    onQuit: quitToHome,
                    onAI: {
                        guard let c = vm.current else { return }
                        path.append(.chat(ChatTarget(identifier: c.identifier, headline: c.headline ?? c.primaryForm)))
                    }
                )
            }
        case .words:
            WordsView(onAsk: { card in
                path.append(.chat(ChatTarget(identifier: card.identifier, headline: card.headline ?? card.primaryForm)))
            })
        case .activity:
            ActivityView()
        case .pending:
            PendingView()
        case .settings:
            SettingsView(initial: home?.settings, learningDefaults: home?.learningDefaults, onBack: popLast, onSaved: { settings in
                themeStore.themeName = settings.theme ?? ""
                Task { await reloadHome() }
            })
        case .chat(let target):
            AIChatView(target: target, onCardChanged: {
                Task { await vm?.refreshCurrentCard(identifier: target.identifier) }
            }, onClose: popLast)
        }
    }

    private func popLast() {
        withAnimation(.easeOut(duration: 0.28)) {
            if !path.isEmpty { path.removeLast() }
        }
    }

    private func quitToHome() {
        AudioService.shared.stop()
        withAnimation(.easeOut(duration: 0.28)) { path.removeAll() }
        Task { await reloadHome() }
    }

    /// 窗口底色与页面底色对齐：键盘圆角与页面裁剪边角露出的是窗口底色，不设为系统白会露异色边
    private func applyWindowBackground() {
        guard let window = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first?.windows.first else { return }
        let color = UIColor(themeStore.theme.bg(scheme))
        window.backgroundColor = color
        // NavigationStack 容器的底色是系统色，页面安全区之外的边栏露出的是它，一并对齐
        if let navClass = NSClassFromString("UINavigationController") {
            func paint(_ view: UIView) {
                if view.isKind(of: navClass) { view.backgroundColor = color }
                view.subviews.forEach(paint)
            }
            window.subviews.forEach(paint)
        }
    }

    private func reloadHome() async {
        homeLoading = true
        homeError = nil
        do {
            let info: HomeInfo = try await APIClient.get("/api/home")
            home = info
            if let theme = info.settings.theme {
                themeStore.themeName = theme
            }
            resumable = SessionStore.load(day: info.activityEnd)
        } catch {
            homeError = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
        homeLoading = false
    }

    private func startTapped() {
        guard !starting else { return }
        if let resumable {
            vm = StudyViewModel(progress: resumable, dayKey: resumableDay())
            withAnimation(.easeOut(duration: 0.3)) { path = [.study] }
            return
        }
        Task { await startNewSession() }
    }

    private func resumableDay() -> String {
        home?.activityEnd ?? ""
    }

    private func startNewSession() async {
        guard !starting else { return }
        starting = true
        defer { starting = false }
        if home == nil {
            await reloadHome()
        }
        guard let home else { return }
        let n = max(1, home.settings.sessionSize)
        do {
            var resp: SessionResponse = try await APIClient.get("/api/session?n=\(n)")
            if resp.cards.isEmpty {
                // 今日の额度を使い切っていたら上限無視で組む（web と同じ）
                resp = try await APIClient.get("/api/session?n=\(n)&extra=1")
            }
            guard !resp.cards.isEmpty else {
                homeError = "カードがありません"
                return
            }
            resumable = nil
            vm = StudyViewModel(cards: resp.cards, dueLeft: resp.dueLeft ?? 0, dayKey: home.activityEnd)
            if !path.contains(.study) {
                withAnimation(.easeOut(duration: 0.3)) { path.append(.study) }
            }
        } catch {
            homeError = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }
}

#Preview {
    ContentView()
}
