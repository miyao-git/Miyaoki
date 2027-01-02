import SwiftUI

/// セット完了画面：✓＋題字＋枚数を一塊に中央へ。主ボタンは当日状態で切り替える
/// （未完了なら「もう1セット」、当日完了なら「ホーム」）。
struct DoneView: View {
    @ObservedObject var vm: StudyViewModel
    @EnvironmentObject var themeStore: ThemeStore
    @Environment(\.colorScheme) var scheme
    var home: HomeInfo?
    var busy: Bool
    var onHome: () -> Void
    var onAgain: () -> Void

    @State private var markProgress: CGFloat = 0

    private var theme: AppTheme { themeStore.theme }

    private var cleared: Bool {
        guard let home else { return false }
        return home.due == 0 && home.newLeft == 0
    }

    private var newCount: Int {
        vm.cards.filter(\.isNew).count
    }

    private var restLine: String? {
        guard let home, !cleared else { return nil }
        if home.due > 0 { return "残り \(home.due) 枚が復習待ち" }
        if home.newLeft > 0 { return "新規の残り \(home.newLeft) 枚" }
        return nil
    }

    var body: some View {
        VStack {
            Spacer()
            VStack(spacing: 0) {
                ZStack {
                    Circle()
                        .trim(from: 0, to: markProgress)
                        .stroke(theme.accent(scheme), lineWidth: 3.2)
                        .frame(width: 72, height: 72)
                        .rotationEffect(.degrees(-90))
                    Path { path in
                        path.move(to: CGPoint(x: 21.5, y: 33.5))
                        path.addLine(to: CGPoint(x: 29, y: 41))
                        path.addLine(to: CGPoint(x: 43, y: 25))
                    }
                    .trim(from: 0, to: markProgress)
                    .stroke(theme.accent(scheme), style: StrokeStyle(lineWidth: 3.2, lineCap: .round, lineJoin: .round))
                    .frame(width: 64, height: 64)
                }
                .onAppear {
                    withAnimation(.easeOut(duration: 0.72)) { markProgress = 1 }
                }

                Text("セット完了")
                    .font(.system(size: 22, weight: .semibold))
                    .padding(.top, 16)

                Text("全 \(vm.cards.count) 枚（新規 \(newCount) 枚）")
                    .font(.system(size: 16, weight: .semibold))
                    .monospacedDigit()
                    .padding(.top, 12)

                if let restLine {
                    Text(restLine)
                        .font(.system(size: 13))
                        .foregroundStyle(theme.dim(scheme))
                        .padding(.top, 4)
                }

                VStack(spacing: 10) {
                    actionButton(title: "もう 1 セット", primary: !cleared) { onAgain() }
                    actionButton(title: "ホーム", primary: cleared) { onHome() }
                    if !vm.done.isEmpty {
                        Button { vm.back() } label: {
                            HStack(spacing: 2) {
                                Image(systemName: "chevron.backward").font(.system(size: 14, weight: .semibold))
                                Text("直前の語に戻る")
                            }
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(theme.dim(scheme))
                            .frame(height: 46)
                            .padding(.horizontal, 16)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 14)
                    }
                }
                .padding(.top, 26)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 20)
            .padding(.bottom, 40)
            Spacer()
        }
        .background(theme.bg(scheme))
    }

    private func actionButton(title: String, primary: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ZStack {
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .fill(primary ? theme.accent(scheme) : theme.card(scheme))
                if !primary {
                    RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                        .strokeBorder(theme.line(scheme), lineWidth: 1)
                }
                if busy {
                    ProgressView().tint(primary ? .white : theme.fg(scheme))
                } else {
                    Text(title)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(primary ? .white : theme.fg(scheme))
                }
            }
            .frame(height: 54)
            .contentShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(busy)
    }
}
