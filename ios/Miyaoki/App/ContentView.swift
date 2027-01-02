import SwiftUI

/// ルート：ホームの上に学習画面を重ねる（左縁の跟手ドラッグでホームが透けて見えるための置き方）。
/// パイロット範囲はホーム → 学習 → 完了まで。AI チャット・単語一覧などは未実装（PWA が引き続き使える）。
struct ContentView: View {
    @StateObject private var themeStore = ThemeStore()
    @State private var home: HomeInfo?
    @State private var homeLoading = true
    @State private var homeError: String?
    @State private var phase: Phase = .home
    @StateObject private var studyVM: StudyViewModelHolder = StudyViewModelHolder()
    @State private var resumable: StudyProgress?
    @State private var starting = false
    @State private var showAINotice = false

    enum Phase { case home, study }

    var body: some View {
        ZStack {
            HomeView(
                home: home,
                isStudyActive: phase == .study,
                resumableCount: resumable.map { $0.cards.count - $0.index },
                loading: homeLoading || starting,
                errorMessage: homeError,
                onStart: startTapped,
                onReload: { Task { await reloadHome() } }
            )

            if phase == .study, let vm = studyVM.model {
                Group {
                    if vm.isFinished {
                        DoneView(vm: vm, home: home, busy: starting,
                                 onHome: quitToHome,
                                 onAgain: { Task { await startNewSession() } })
                    } else {
                        StudyView(vm: vm, onQuit: quitToHome, onAI: { showAINotice = true })
                    }
                }
                .transition(.move(edge: .trailing))
            }
        }
        .environmentObject(themeStore)
        .task { await reloadHome() }
        .alert("AI チャット", isPresented: $showAINotice) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("AI チャット画面は次のステップで実装します。このバー自体は背詞ページの最終形です。")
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
            let vm = StudyViewModel(progress: resumable, dayKey: resumableDay())
            studyVM.model = vm
            withAnimation(.easeOut(duration: 0.3)) { phase = .study }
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
            let vm = StudyViewModel(cards: resp.cards, dueLeft: resp.dueLeft ?? 0, dayKey: home.activityEnd)
            studyVM.model = vm
            withAnimation(.easeOut(duration: 0.3)) { phase = .study }
        } catch {
            homeError = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }

    private func quitToHome() {
        AudioService.shared.stop()
        withAnimation(.easeOut(duration: 0.28)) { phase = .home }
        Task { await reloadHome() }
    }
}

/// StateObject で ViewModel を差し替えるための薄いホルダー（差し替え時に StudyView を作り直す）
final class StudyViewModelHolder: ObservableObject {
    @Published var model: StudyViewModel?
}

#Preview {
    ContentView()
}
