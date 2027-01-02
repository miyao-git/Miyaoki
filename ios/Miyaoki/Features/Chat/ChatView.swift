import SwiftUI

struct ChatTarget: Identifiable {
    let identifier: String
    let headline: String
    var id: String { identifier }
}

private struct ChatMsg: Identifiable {
    var id = UUID()
    var role: String // user / ai
    var content: String
    var thoughtSec: Double?
    var done: [ToolResult] = []
    var audioSec: Double?
    var totalSec: Double?
    var isError = false
}

/// AI チャット（/api/ask NDJSON 流）：全画面、履歴常駐。
/// 動作系の返事は end.reply + done で確定し、実行結果の行と一緒に出す（web 版と同じ三段）。
struct AIChatView: View {
    var target: ChatTarget
    var onCardChanged: (() -> Void)?

    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme
    @Environment(\.dismiss) var dismiss

    @State private var messages: [ChatMsg] = []
    @State private var convId: Int?
    @State private var convs: [AskConv] = []
    @State private var input = ""
    @State private var sending = false
    @State private var streamingText = ""
    @State private var statusLine: String?
    @State private var sendTask: Task<Void, Never>?
    @State private var showHistory = false
    @State private var pendingDelete: AskConv?
    @State private var loadError: String?
    @FocusState private var inputFocused: Bool

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(theme.line(scheme).opacity(0.5)).frame(height: 1)
            messageList
            inputBar
        }
        .background(theme.bg(scheme).ignoresSafeArea())
        .task { await loadHistory(convId: nil) }
        .onAppear { inputFocused = true }
        .onDisappear { sendTask?.cancel() }
        .sheet(isPresented: $showHistory) { historySheet }
        .confirmationDialog("この会話を削除しますか？",
                            isPresented: deletePresented,
                            titleVisibility: .visible) {
            Button("削除", role: .destructive) { Task { await deletePending() } }
            Button("キャンセル", role: .cancel) {}
        } message: {
            Text(pendingDelete?.snippet?.isEmpty == false ? pendingDelete!.snippet! : "（内容なしの会話）")
        }
    }

    private var deletePresented: Binding<Bool> {
        Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })
    }

    // MARK: Header

    private var header: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text("AIアシスタント")
                    .font(.system(size: 11, weight: .semibold))
                    .tracking(1)
                    .foregroundStyle(theme.dim(scheme))
                Text(target.headline)
                    .font(.system(size: 17, weight: .semibold))
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            iconButton(systemImage: "clock.arrow.circlepath", label: "履歴") { showHistory = true }
            iconButton(systemImage: "square.and.pencil", label: "新しい会話") {
                convId = nil
                convs = []
                messages = []
                streamingText = ""
                statusLine = nil
            }
            iconButton(systemImage: "xmark", label: "閉じる") { dismiss() }
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 10)
    }

    private func iconButton(systemImage: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(theme.dim(scheme))
                .frame(width: 38, height: 38)
                .contentShape(Circle())
                .glassEffect(.regular.interactive(), in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    // MARK: Messages

    private var messageList: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if messages.isEmpty && !sending {
                        emptyState
                    }
                    ForEach(messages) { msg in
                        bubble(msg).id(msg.id)
                    }
                    if sending {
                        VStack(alignment: .leading, spacing: 4) {
                            if !streamingText.isEmpty {
                                Text(markdown(streamingText))
                                    .font(.system(size: 15))
                                    .lineSpacing(4)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .id("streaming")
                            } else if let statusLine {
                                statusRow(statusLine)
                            } else {
                                statusRow("考え中…")
                            }
                        }
                    }
                    if let loadError, messages.isEmpty {
                        Text(loadError)
                            .font(.system(size: 14))
                            .foregroundStyle(AppTheme.bad)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: messages.count) { _, _ in scrollToBottom(proxy) }
            .onChange(of: statusLine) { _, _ in scrollToBottom(proxy) }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 12) {
            Image(systemName: "bubble.left.and.bubble.right.fill")
                .font(.system(size: 24))
                .foregroundStyle(theme.accent(scheme))
                .frame(width: 56, height: 56)
                .background(theme.accent(scheme).opacity(0.12), in: Circle())
            Text("この単語について聞けます")
                .font(.system(size: 17, weight: .semibold))
            Text("読み・意味・例文の修正や、混同しやすい語との違いなど、そのまま日本語で聞いてください。")
                .font(.system(size: 14))
                .foregroundStyle(theme.dim(scheme))
                .lineSpacing(4)
                .multilineTextAlignment(.center)
            VStack(spacing: 8) {
                ForEach(["意味を言い換えて説明して", "例文を1つ作って", "間違えやすい読み方を教えて"], id: \.self) { s in
                    suggestionChip(s)
                }
            }
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 28)
    }

    private func suggestionChip(_ text: String) -> some View {
        Button { send(text: text) } label: {
            Text(text)
                .font(.system(size: 14))
                .foregroundStyle(theme.accent(scheme))
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(theme.card2(scheme), in: Capsule())
                .overlay { Capsule().strokeBorder(theme.line(scheme), lineWidth: 1) }
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(sending)
    }

    private func scrollToBottom(_ proxy: ScrollViewProxy) {
        let last = messages.last?.id
        withAnimation(.easeOut(duration: 0.25)) {
            if sending, streamingText.isEmpty {
                proxy.scrollTo("streaming", anchor: .bottom)
            } else if let last {
                proxy.scrollTo(last, anchor: .bottom)
            }
        }
    }

    @ViewBuilder
    private func bubble(_ msg: ChatMsg) -> some View {
        if msg.role == "user" {
            HStack {
                Spacer(minLength: 48)
                Text(msg.content)
                    .font(.system(size: 15))
                    .foregroundStyle(.white)
                    .lineSpacing(4)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(theme.accent(scheme), in: UnevenRoundedRectangle(cornerRadii: RectangleCornerRadii(topLeading: 18, bottomLeading: 18, bottomTrailing: 6, topTrailing: 18), style: .continuous))
                    .frame(alignment: .trailing)
            }
        } else {
            VStack(alignment: .leading, spacing: 5) {
                if let thought = msg.thoughtSec, thought >= 1 {
                    Text(String(format: "考えました %.1fs", thought))
                        .font(.system(size: 12))
                        .foregroundStyle(theme.dim(scheme))
                }
                ForEach(Array(msg.done.enumerated()), id: \.offset) { _, r in
                    HStack(spacing: 6) {
                        Image(systemName: r.ok ? "checkmark" : "xmark")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(r.ok ? theme.dim(scheme) : AppTheme.bad)
                        Text(r.message ?? (r.ok ? "完了" : "失敗"))
                            .font(.system(size: 13))
                            .foregroundStyle(r.ok ? theme.dim(scheme) : AppTheme.bad)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if let sec = r.sec {
                            Text(String(format: "%.1fs", sec))
                                .font(.system(size: 12))
                                .foregroundStyle(theme.dim(scheme))
                                .monospacedDigit()
                        }
                    }
                }
                if let audioSec = msg.audioSec {
                    HStack(spacing: 6) {
                        Text("音声を生成しました")
                            .font(.system(size: 13))
                            .foregroundStyle(theme.dim(scheme))
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(String(format: "%.1fs", audioSec))
                            .font(.system(size: 12))
                            .foregroundStyle(theme.dim(scheme))
                            .monospacedDigit()
                    }
                }
                if !msg.content.isEmpty {
                    if msg.isError {
                        Text(msg.content)
                            .font(.system(size: 15))
                            .lineSpacing(4)
                            .foregroundStyle(AppTheme.bad)
                    } else {
                        Text(markdown(msg.content))
                            .font(.system(size: 15))
                            .lineSpacing(4)
                            .foregroundStyle(theme.fg(scheme))
                    }
                }
                if let total = msg.totalSec, !msg.done.isEmpty {
                    Text(String(format: "合計 %.1fs", total))
                        .font(.system(size: 12))
                        .foregroundStyle(theme.dim(scheme))
                        .monospacedDigit()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func statusRow(_ text: String) -> some View {
        HStack(spacing: 6) {
            ProgressView().controlSize(.small)
            Text(text)
                .font(.system(size: 13))
                .foregroundStyle(theme.dim(scheme))
        }
    }

    private func markdown(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text)) ?? AttributedString(text)
    }

    // MARK: Input

    private var inputBar: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField("メッセージを入力", text: $input, axis: .vertical)
                .font(.system(size: 16))
                .lineLimit(1...5)
                .submitLabel(.send)
                .focused($inputFocused)
                .onSubmit { send() }
                .padding(.leading, 8)
                .accessibilityLabel("メッセージ")
            Button { send() } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 36, height: 36)
                    .background(theme.accent(scheme).opacity(canSend ? 1 : 0.35), in: Squircle(cornerRadius: 12))
                    .contentShape(Squircle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
            .accessibilityLabel("送信")
        }
        .padding(6)
        .background(theme.card(scheme), in: Squircle(cornerRadius: 20))
        .overlay { Squircle(cornerRadius: 20).strokeBorder(theme.line(scheme), lineWidth: 1) }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(theme.bg(scheme))
    }

    private var canSend: Bool {
        !sending && !input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    // MARK: History sheet

    private var historySheet: some View {
        NavigationStack {
            Group {
                if convs.isEmpty {
                    Text("履歴はまだありません")
                        .foregroundStyle(theme.dim(scheme))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    List {
                        ForEach(convs) { conv in
                            Button {
                                showHistory = false
                                Task { await loadHistory(convId: conv.id) }
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(conv.snippet?.isEmpty == false ? conv.snippet! : "（内容なし）")
                                        .font(.system(size: 15))
                                        .lineLimit(2)
                                        .foregroundStyle(theme.fg(scheme))
                                    Text(dateText(conv.updatedAt))
                                        .font(.system(size: 12))
                                        .foregroundStyle(theme.dim(scheme))
                                }
                            }
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) { pendingDelete = conv } label: {
                                    Label("削除", systemImage: "trash")
                                }
                            }
                        }
                    }
                    .listStyle(.plain)
                }
            }
            .background(theme.bg(scheme))
            .navigationTitle("履歴")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("閉じる") { showHistory = false }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func dateText(_ iso: String?) -> String {
        guard let iso else { return "" }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime]
        guard let date = parser.date(from: iso) else { return iso }
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "ja_JP")
        fmt.dateFormat = "M/d HH:mm"
        return fmt.string(from: date)
    }

    // MARK: Actions

    private func loadHistory(convId: Int?) async {
        do {
            var path = "/api/ask/history?identifier=\(target.identifier)"
            if let convId { path += "&conv_id=\(convId)" }
            let history: AskHistory = try await APIClient.get(path)
            convs = history.convs
            if let active = history.convId {
                self.convId = active
            }
            messages = history.messages.map { m in
                ChatMsg(role: m.role, content: m.content,
                        thoughtSec: m.meta?.thoughtSec,
                        done: m.meta?.done ?? [],
                        audioSec: m.meta?.audio == true ? m.meta?.audioSec : nil,
                        totalSec: m.meta?.totalSec)
            }
            loadError = nil
        } catch {
            loadError = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }

    private func deletePending() async {
        guard let conv = pendingDelete else { return }
        pendingDelete = nil
        do {
            try await APIClient.delete("/api/ask/conv/\(conv.id)")
            convs.removeAll { $0.id == conv.id }
            if convId == conv.id {
                convId = nil
                messages = []
            }
        } catch {
            loadError = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }

    private func toolLabel(_ action: String?) -> String {
        switch action {
        case "set_reading": return "読みを修正しています"
        case "add_alt_reading": return "異読を追加しています"
        case "remove_alt_reading": return "異読を削除しています"
        case "set_tts_text": return "発音用テキストを修正しています"
        case "drop_example": return "例文を削除しています"
        case "add_example": return "例文を追加しています"
        default: return "実行しています"
        }
    }

    private func send() {
        send(text: input)
    }

    private func send(text raw: String) {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !sending else { return }
        input = ""
        messages.append(ChatMsg(role: "user", content: text))
        sending = true
        streamingText = ""
        statusLine = nil
        let request = AskRequest(identifier: target.identifier, message: text, convId: convId)
        sendTask = Task {
            var streamed = ""
            var finalReply: String?
            var finalDone: [ToolResult] = []
            var changed = false
            do {
                let stream = try APIClient.askStream(request)
                for try await event in stream {
                    if Task.isCancelled { break }
                    switch event.t {
                    case "conv":
                        convId = event.id
                    case "d":
                        streamed += event.v ?? ""
                        streamingText = streamed
                        statusLine = nil
                    case "tool":
                        statusLine = "実行しています"
                    case "tool_start":
                        statusLine = toolLabel(event.call?.doAction)
                    case "tool_done":
                        finalDone.append(ToolResult(ok: event.ok ?? false, message: event.message, sec: event.sec))
                        statusLine = toolLabel(event.call?.doAction)
                    case "phase" where event.name == "audio":
                        statusLine = "音声を生成しています…"
                    case "end":
                        finalReply = event.reply
                        if let done = event.done, !done.isEmpty { finalDone = done }
                        if finalDone.contains(where: \.ok) { changed = true }
                    case "err":
                        finalReply = "失敗しました：" + (event.msg ?? "")
                        messages.append(ChatMsg(role: "ai", content: finalReply ?? "", isError: true))
                        sending = false
                        return
                    default:
                        break
                    }
                }
            } catch {
                messages.append(ChatMsg(role: "ai", content: "送信に失敗しました：\((error as? APIError)?.errorDescription ?? error.localizedDescription)", isError: true))
                sending = false
                return
            }
            let content = finalReply ?? streamed
            messages.append(ChatMsg(role: "ai", content: content, done: finalDone))
            sending = false
            streamingText = ""
            statusLine = nil
            if changed { onCardChanged?() }
            Task { await loadHistory(convId: convId) }
        }
    }
}
