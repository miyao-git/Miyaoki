import SwiftUI
import Observation

/// ルート：NavigationStack で全画面を積む。
/// 推入・戻るの遷移とデバイス角のクリップはシステムのものを使う（iOS 26+ の標準挙動）。
/// 左縁の右滑りでホームへ戻るのもシステムのインタラクティブポップが担当し、
/// 背詞ページ固有の「右滑りで直前の語に戻る」はページ側のジェスチャーが担う。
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
    @State private var chatTarget: ChatTarget?

    enum Page: Hashable {
        case study, words, activity, pending, settings
    }

    var body: some View {
        NavigationStack(path: $path) {
            HomeView(
                home: home,
                resumableCount: resumable.map { $0.cards.count - $0.index },
                loading: homeLoading || starting,
                errorMessage: homeError,
                onStart: startTapped,
                onReload: { Task { await reloadHome() } },
                onWords: { path.append(.words) },
                onActivity: { path.append(.activity) },
                onPending: { path.append(.pending) },
                onSettings: { path.append(.settings) }
            )
            .toolbar(.hidden, for: .navigationBar)
            .background(PopGestureEnabler())
            .navigationDestination(for: Page.self) { page in
                destination(page)
                    .toolbar(.hidden, for: .navigationBar)
                    .background(PopGestureEnabler())
                    .edgeBackPop(onBack: popLast)
            }
        }
        .environment(themeStore)
        .background(themeStore.theme.bg(scheme))
        .onAppear { applyWindowBackground() }
        .onChange(of: scheme) { _, _ in applyWindowBackground() }
        .task { await reloadHome() }
        .fullScreenCover(item: $chatTarget) { target in
            AIChatView(target: target, onCardChanged: {
                Task { await vm?.refreshCurrentCard(identifier: target.identifier) }
            })
            .environment(themeStore)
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
                        chatTarget = ChatTarget(identifier: c.identifier, headline: c.headline ?? c.primaryForm)
                    }
                )
            }
        case .words:
            WordsView(onBack: popLast, onAsk: { card in
                chatTarget = ChatTarget(identifier: card.identifier, headline: card.headline ?? card.primaryForm)
            })
        case .activity:
            ActivityView(onBack: popLast)
        case .pending:
            PendingView(onBack: popLast)
        case .settings:
            SettingsView(initial: home?.settings, onBack: popLast, onSaved: { settings in
                themeStore.themeName = settings.theme ?? ""
                Task { await reloadHome() }
            })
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

/// 全部ページでナビバーを隠しているため、SwiftUI は interactivePopGestureRecognizer を
/// 無効化して左縁スワイプ戻るが効かなくなる。delegate を戻して有効化する（見た目は変えない）。
private struct PopGestureEnabler: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView { UIView(frame: .zero) }
    func updateUIView(_ uiView: UIView, context: Context) {
        DispatchQueue.main.async {
            guard let nav = uiView.findNavigationController() else { return }
            nav.interactivePopGestureRecognizer?.isEnabled = true
            nav.interactivePopGestureRecognizer?.delegate = nav
        }
    }
}

extension UINavigationController: UIGestureRecognizerDelegate {
    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard gestureRecognizer == interactivePopGestureRecognizer else { return true }
        return viewControllers.count > 1
    }
}

private extension UIView {
    func findNavigationController() -> UINavigationController? {
        var responder: UIResponder? = self
        while let next = responder?.next {
            if let nav = next as? UINavigationController { return nav }
            responder = next
        }
        return nil
    }
}
