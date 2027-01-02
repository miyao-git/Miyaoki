import SwiftUI

struct ChatTarget: Identifiable, Hashable {
    let identifier: String
    let headline: String
    var id: String { identifier }
}

private struct ChatMsg: Identifiable {
    var id = UUID()
    var role: String // user / ai
    var content: String
    var thoughtSec: Double?
    var calls: [AskCall]?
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
    var onClose: () -> Void

    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    @State private var messages: [ChatMsg] = []
    @State private var convId: Int?
    @State private var convs: [AskConv] = []
    @State private var input = ""
    @State private var sending = false
    @State private var streamingText = ""
    @State private var statusLine: String?
    @State private var liveCalls: [AskCall]?
    @State private var liveDone: [ToolResult] = []
    @State private var liveThoughtSec: Double?
    @State private var sendStartedAt: Date?
    @State private var sendTask: Task<Void, Never>?
    @State private var showHistory = false
    @State private var pendingDelete: AskConv?
    @State private var loadError: String?
    @FocusState private var inputFocused: Bool
    /// 消息区是否贴底。键盘开合只跟随贴底状态：贴底时内容随键盘同步抬起/落下，
    /// 用户上滑看旧消息时不把人拽回底部。
    @State private var wasAtBottom = true

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        // 栈内整页（push）：系統の互动返還（左縁でも画面中央からでも左→右滑り）で
        // 背詞ページ／単語一覧へ戻る。以前の fullScreenCover は自前手勢でないと戻れなかった。
        // 系统返回ボタンは残す：隐藏すると SwiftUI は互動ポップも一緒に切ってしまう（真机で確認）。
        messageList
            .background(theme.bg(scheme).ignoresSafeArea())
            // 入力バーは safeAreaBar で消息流の上に浮かせる（底色面なし、下端の漸変ぼけなし）。
            // キーボード开合时内容同步抬起靠下面 messageList 的安全区追随（贴底时跟到最底）。
            .safeAreaBar(edge: .bottom, spacing: 0) {
                inputBar
            }
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("AIアシスタント")
                        .font(.system(size: 11, weight: .semibold))
                        .tracking(1)
                        .foregroundStyle(theme.dim(scheme))
                    Text(target.headline)
                        .font(.system(size: 17, weight: .semibold))
                        .lineLimit(1)
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                iconButton(systemImage: "clock.arrow.circlepath", label: "履歴") { showHistory = true }
            }
            ToolbarItem(placement: .topBarTrailing) {
                iconButton(systemImage: "square.and.pencil", label: "新しい会話") { newConversation() }
            }
            ToolbarItem(placement: .topBarTrailing) {
                iconButton(systemImage: "xmark", label: "閉じる") { onClose() }
            }
        }
        .toolbarBackground(.visible, for: .navigationBar)
        .task { await loadHistory(convId: nil) }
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
        .contentPop(enabled: true)
        // 入場聚焦は push 転場の完了を待ってから（転場中に聚焦するとキーボードが横から滑り込む）
        .background(FocusAfterTransitionProbe(focused: $inputFocused))
    }

    private var deletePresented: Binding<Bool> {
        Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } })
    }

    private func newConversation() {
        convId = nil
        convs = []
        messages = []
        streamingText = ""
        statusLine = nil
        liveCalls = nil
        liveDone = []
        liveThoughtSec = nil
        sendStartedAt = nil
    }

    private func iconButton(systemImage: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(theme.dim(scheme))
                .frame(width: 38, height: 38)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    // MARK: Messages

    private var messageList: some View {
        ScrollViewReader { proxy in
            ScrollView {
                // web .ask-log と同じ骨格：間隔10・横18・上下余白。連発グループの
                // 群内4／群間16は各メッセージの上余白で作る（grp 規則は web と同じ）。
                VStack(alignment: .leading, spacing: 10) {
                    if messages.isEmpty && !sending {
                        emptyState
                    }
                    ForEach(Array(messages.enumerated()), id: \.element.id) { index, msg in
                        bubble(msg, index: index)
                            .id(msg.id)
                            .padding(.top, topMargin(index: index, msg: msg))
                    }
                    if sending {
                        liveTurn
                            .id("streaming")
                            .padding(.top, 6)
                    }
                    if let loadError, messages.isEmpty {
                        Text(loadError)
                            .font(.system(size: 14))
                            .foregroundStyle(AppTheme.bad)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 18)
                .padding(.top, 12)
                .padding(.bottom, 32)
            }
            .scrollEdgeEffectStyle(.soft, for: .top)
            .scrollDismissesKeyboard(.interactively)
            .onTapGesture { inputFocused = false }
            .onScrollGeometryChange(for: Bool.self, of: {
                $0.contentOffset.y + $0.visibleRect.height >= $0.contentSize.height - 1
            }) { _, isBottom in
                wasAtBottom = isBottom
            }
            // 键盘升起同一时刻跟到底（与键盘动画并行）：贴底时内容同步抬起，
            // 不贴底（在看旧消息）时保持位置。safeAreaBar 只推 inset、不动 offset。
            .onChange(of: inputFocused) { _, focused in
                if focused && wasAtBottom { scrollToBottom(proxy) }
            }
            .onChange(of: messages.count) { _, _ in scrollToBottom(proxy) }
            .onChange(of: statusLine) { _, _ in scrollToBottom(proxy) }
            .onChange(of: streamingText) { _, _ in scrollToBottom(proxy) }
        }
    }

    /// web grpOf と同じ：同方連発の single/first は +6、middle/last は -6（基底間隔10と合わせて群内4・群間16）。
    /// meta 付き AI ターンは .turn の margin-top 6 が常時付く。
    private func topMargin(index: Int, msg: ChatMsg) -> CGFloat {
        if index == 0 { return msg.role == "ai" && msg.calls != nil ? 6 : 0 }
        if msg.role == "ai", msg.calls != nil { return 6 }
        let prevSame = messages[index - 1].role == msg.role
        let nextSame = index + 1 < messages.count && messages[index + 1].role == msg.role
        return prevSame && nextSame ? -6 : prevSame ? -6 : 6
    }

    /// 送信中のライブターン：確定した行は上、本文は下（web の实时構造と同じ）。
    @ViewBuilder
    private var liveTurn: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let thought = liveThoughtSec, thought >= 1 {
                turnLine(label: "考えました", sec: thought, ng: false)
            }
            actionLines(calls: liveCalls, done: liveDone)
            if streamingText.isEmpty {
                statusRow(statusLine ?? "考え中…")
                    .padding(.top, 3)
            } else {
                MarkdownBlocks(text: streamingText)
                    .padding(.top, 12)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var emptyState: some View {
        VStack(spacing: 12) {
            Image(systemName: "bubble.left.and.bubble.right.fill")
                .font(.system(size: 24))
                .foregroundStyle(theme.accent(scheme))
                .frame(width: 56, height: 56)
                .background(theme.card(scheme), in: Squircle(cornerRadius: 18))
                .overlay {
                    Squircle(cornerRadius: 18)
                        .fill(theme.accent(scheme).opacity(0.12))
                        .overlay(Squircle(cornerRadius: 18).strokeBorder(theme.accent(scheme).opacity(0.18), lineWidth: 1))
                }
            Text("この単語について聞けます")
                .font(.system(size: 17, weight: .semibold))
            Text("読み・意味・例文の修正や、混同しやすい語との違いなど、そのまま日本語で聞いてください。")
                .font(.system(size: 14))
                .foregroundStyle(theme.dim(scheme))
                .lineSpacing(4)
                .multilineTextAlignment(.center)
            // web .ask-suggestions と同じ3件：表示ラベルと送信文は別（ラベルは短く、文は丁寧体でそのまま送る）
            FlowLayout(spacing: 8, rowSpacing: 8, alignment: .center) {
                ForEach([
                    (label: "意味のニュアンス", prompt: "この単語の意味のニュアンスを教えてください。"),
                    (label: "覚え方を教えて", prompt: "この単語の覚え方を教えてください。"),
                    (label: "例文を解説して", prompt: "この単語の例文を解説してください。"),
                ], id: \.0) { s in
                    suggestionChip(s.label, prompt: s.prompt)
                }
            }
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 28)
    }

    private func suggestionChip(_ label: String, prompt: String) -> some View {
        Button { send(text: prompt) } label: {
            Text(label)
                .font(.system(size: 13))
                .foregroundStyle(theme.fg(scheme))
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(theme.card(scheme), in: Capsule())
                .overlay { Capsule().strokeBorder(theme.line(scheme).opacity(0.8), lineWidth: 1) }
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
    private func bubble(_ msg: ChatMsg, index: Int) -> some View {
        if msg.role == "user" {
            // web .msg-user：accent 面・右寄せ。尻尾角は単独/組末だけ小さくする。
            let lastOfGroup = index + 1 >= messages.count || messages[index + 1].role != "user"
            HStack {
                Spacer(minLength: 48)
                Text(msg.content)
                    .font(.system(size: 15))
                    .foregroundStyle(.white)
                    .lineSpacing(5)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(theme.accent(scheme), in: UnevenRoundedRectangle(cornerRadii: RectangleCornerRadii(topLeading: 18, bottomLeading: 18, bottomTrailing: lastOfGroup ? 6 : 18, topTrailing: 18), style: .continuous))
                    .frame(alignment: .trailing)
            }
        } else if msg.isError {
            Text(msg.content)
                .font(.system(size: 15))
                .lineSpacing(5)
                .foregroundStyle(AppTheme.bad)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 2)
        } else {
            // web .turn：補助行（考えました/動作/音声）→ 無枠の本文 → 脚注、の三段。
            VStack(alignment: .leading, spacing: 0) {
                if let thought = msg.thoughtSec, thought >= 1 {
                    turnLine(label: "考えました", sec: thought, ng: false)
                }
                if let calls = msg.calls, !calls.isEmpty {
                    actionLines(calls: calls, done: msg.done)
                    if let audioSec = msg.audioSec {
                        turnLine(label: "音声を生成しました", sec: audioSec, ng: false)
                    }
                    if !msg.content.isEmpty {
                        MarkdownBlocks(text: msg.content)
                            .padding(.top, 12)
                    }
                    if !msg.done.isEmpty {
                        footLine(done: msg.done, total: msg.totalSec ?? ((msg.thoughtSec ?? 0) + msg.done.reduce(0) { $0 + ($1.sec ?? 0) }))
                    }
                } else {
                    if !msg.content.isEmpty {
                        MarkdownBlocks(text: msg.content)
                    }
                    ForEach(Array(msg.done.enumerated()), id: \.offset) { _, d in
                        turnLine(label: (d.ok ? "✓ " : "✗ ") + (d.message ?? ""), sec: d.sec, ng: !d.ok)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 2)
        }
    }

    /// web .turn-line：ラベル左・秒数右。失敗時は赤。
    private func turnLine(label: String, sec: Double?, ng: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(label)
                .font(.system(size: 14.5))
                .foregroundStyle(ng ? AppTheme.bad : theme.dim(scheme).opacity(0.8))
                .lineSpacing(3)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let sec {
                Text(fmtSec(sec))
                    .font(.system(size: 12.5))
                    .foregroundStyle(theme.dim(scheme).opacity(0.7))
                    .monospacedDigit()
            }
        }
        .padding(.horizontal, 2)
        .padding(.vertical, 3)
    }

    /// web turnHTML の動作行：calls[i] と done[i] を対にし、成功時はラベル、失敗時は message を出す。
    @ViewBuilder
    private func actionLines(calls: [AskCall]?, done: [ToolResult]) -> some View {
        if let calls, !calls.isEmpty {
            ForEach(Array(calls.enumerated()), id: \.offset) { i, call in
                let d = i < done.count ? done[i] : nil
                let label = actionLabel(call)
                let text = (d?.ok ?? true) ? label : (d?.message ?? label)
                turnLine(label: text, sec: d?.sec, ng: d.map { !$0.ok } ?? false)
            }
        }
    }

    /// web ACTION_LABEL と同じ。
    private func actionLabel(_ call: AskCall) -> String {
        switch call.doAction {
        case "set_reading": return "読みを変更" + (call.reading.map { " \($0)" } ?? "")
        case "add_alt_reading": return "異読を追加" + (call.reading.map { " \($0)" } ?? "")
        case "remove_alt_reading": return "異読を削除" + (call.reading.map { " \($0)" } ?? "")
        case "set_tts_text": return "読み上げテキストを変更" + (call.text.map { " \($0)" } ?? "")
        case "drop_example": return "例文を削除" + (call.id.map { " #\($0)" } ?? "")
        case "add_example":
            let ja = call.ja ?? ""
            return "例文を追加 「" + ja.prefix(18) + (ja.count > 18 ? "…" : "") + "」"
        default: return call.doAction ?? ""
        }
    }

    /// web .foot-line：完了/失敗アイコン＋「修正しました · 合計 Xs」。
    private func footLine(done: [ToolResult], total: Double) -> some View {
        let anyNg = done.contains { !$0.ok }
        let anyOk = done.contains { $0.ok }
        let label = anyNg ? (anyOk ? "一部失敗しました" : "修正に失敗しました") : "修正しました"
        return HStack(alignment: .center, spacing: 8) {
            if anyNg {
                DrawCrossIcon(size: 16, color: AppTheme.bad)
            } else {
                DrawCheckIcon(size: 16, color: AppTheme.good)
            }
            Text("\(label) · 合計 \(fmtSec(total))")
                .font(.system(size: 13.5))
                .foregroundStyle(theme.dim(scheme).opacity(0.85))
                .monospacedDigit()
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 2)
        .padding(.top, 10)
    }

    private func fmtSec(_ s: Double) -> String { String(format: "%.1fs", s) }

    /// web .msg-typing のアイコン家族：考える=bot（瞬き）/ 実行=activity（走査）/ 待機=activity（低速・淡色）。
    private enum LiveKind { case thinking, working, waiting }

    private var liveKind: LiveKind {
        guard let s = statusLine else { return .thinking }
        if s.contains("音声を生成") { return .waiting }
        if s == "考え中…" { return .thinking }
        return .working
    }

    private func statusRow(_ text: String) -> some View {
        HStack(spacing: 8) {
            Group {
                switch liveKind {
                case .thinking:
                    BotIcon(size: 21, color: theme.accent(scheme))
                case .working:
                    ActivityIcon(size: 21, color: theme.accent(scheme), fast: true)
                case .waiting:
                    ActivityIcon(size: 21, color: theme.accent(scheme), fast: false)
                }
            }
            .opacity(liveKind == .waiting ? 0.65 : 1)
            Text(text)
                .font(.system(size: 14))
                .foregroundStyle(theme.dim(scheme).opacity(0.85))
            Spacer(minLength: 8)
            if let start = sendStartedAt {
                TimelineView(.periodic(from: start, by: 1)) { ctx in
                    Text("\(Int(ctx.date.timeIntervalSince(start)))s")
                        .font(.system(size: 12.5))
                        .foregroundStyle(theme.dim(scheme).opacity(0.7))
                        .monospacedDigit()
                }
            }
        }
        .padding(.horizontal, 2)
        .padding(.vertical, 3)
    }


    // MARK: Input

    /// Claude 式のガラス膠囊バー：勉強ページのAIバーと同一様式（interactive ガラス膠囊＋罫）。
    /// 送信アイコン arrow.up は勉強ページのAI入口ボタンと共通。
    private var inputBar: some View {
        HStack(alignment: .center, spacing: 8) {
            TextField("メッセージを入力", text: $input, axis: .vertical)
                .font(.system(size: 16))
                .lineLimit(1...5)
                .submitLabel(.send)
                .focused($inputFocused)
                .onSubmit { send() }
                .padding(.leading, 16)
                .accessibilityLabel("メッセージ")
            Button { send() } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Color.white)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(theme.accent(scheme)))
                    .opacity(canSend ? 1 : 0.35)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
            .accessibilityLabel("送信")
        }
        .padding(6)
        .frame(minHeight: 56)
        .glassEffect(.regular.interactive(), in: Capsule())
        .overlay {
            Capsule().strokeBorder(theme.line(scheme).opacity(0.55), lineWidth: 1)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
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
                        calls: m.meta?.calls,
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
        inputFocused = false   // 送信したらキーボードを畳む（web の送信後の感じに合わせる）
        messages.append(ChatMsg(role: "user", content: text))
        sending = true
        streamingText = ""
        statusLine = nil
        liveCalls = nil
        liveDone = []
        liveThoughtSec = nil
        sendStartedAt = Date()
        let request = AskRequest(identifier: target.identifier, message: text, convId: convId)
        sendTask = Task {
            var streamed = ""
            var finalReply: String?
            var finalDone: [ToolResult] = []
            var finalCalls: [AskCall]?
            var changed = false
            do {
                let stream = try APIClient.askStream(request)
                for try await event in stream {
                    if Task.isCancelled { break }
                    switch event.t {
                    case "conv":
                        convId = event.id
                    case "d":
                        if liveThoughtSec == nil, let start = sendStartedAt {
                            liveThoughtSec = Date().timeIntervalSince(start)
                        }
                        streamed += event.v ?? ""
                        streamingText = streamed
                        statusLine = nil
                    case "tool":
                        if let calls = event.calls {
                            finalCalls = calls
                            liveCalls = calls
                        }
                        statusLine = "実行しています"
                    case "tool_start":
                        statusLine = toolLabel(event.call?.doAction)
                    case "tool_done":
                        finalDone.append(ToolResult(ok: event.ok ?? false, message: event.message, sec: event.sec))
                        liveDone = finalDone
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
                        streamingText = ""
                        liveCalls = nil
                        liveDone = []
                        liveThoughtSec = nil
                        sendStartedAt = nil
                        return
                    default:
                        break
                    }
                }
            } catch {
                messages.append(ChatMsg(role: "ai", content: "送信に失敗しました：\((error as? APIError)?.errorDescription ?? error.localizedDescription)", isError: true))
                sending = false
                streamingText = ""
                liveCalls = nil
                liveDone = []
                liveThoughtSec = nil
                sendStartedAt = nil
                return
            }
            let content = finalReply ?? streamed
            messages.append(ChatMsg(role: "ai", content: content, thoughtSec: liveThoughtSec, calls: finalCalls, done: finalDone))
            sending = false
            streamingText = ""
            statusLine = nil
            liveCalls = nil
            liveDone = []
            liveThoughtSec = nil
            sendStartedAt = nil
            if changed { onCardChanged?() }
            Task { await loadHistory(convId: convId) }
        }
    }
}

/// 入场聚焦探针：push 转场在飞时聚焦，iOS 会把键盘升起和平移合成，
/// 看起来键盘从右侧滑入（真机确认，固定延迟也压不住首次进入）。
/// 这里挂 navigationController.transitionCoordinator 的完成回调，
/// 等页面横滑落定（且未取消）才聚焦，键盘随后从底部正常升起。
private struct FocusAfterTransitionProbe: UIViewRepresentable {
    var focused: FocusState<Bool>.Binding

    func makeUIView(context: Context) -> FocusAfterTransitionProbeView {
        let view = FocusAfterTransitionProbeView()
        view.focusBinding = focused
        return view
    }

    func updateUIView(_ uiView: FocusAfterTransitionProbeView, context: Context) {
        uiView.focusBinding = focused
    }
}

private final class FocusAfterTransitionProbeView: UIView {
    var focusBinding: FocusState<Bool>.Binding?
    private var requested = false

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else {
            requested = false
            return
        }
        guard !requested else { return }
        requested = true
        guard let coordinator = navigationController?.transitionCoordinator else {
            // 已不在转场中（或无导航栏在场）：直接聚焦，键盘从底部升起。
            DispatchQueue.main.async { [weak self] in self?.focusBinding?.wrappedValue = true }
            return
        }
        coordinator.animate(alongsideTransition: nil) { [weak self] context in
            guard let self, !context.isCancelled, window != nil else { return }
            DispatchQueue.main.async { self.focusBinding?.wrappedValue = true }
        }
        // 转场协调器偶有不回调：看门狗兜底（仍在窗口内才聚焦）。
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            guard let self, window != nil else { return }
            focusBinding?.wrappedValue = true
        }
    }

    private var navigationController: UINavigationController? {
        var responder: UIResponder? = self
        while let current = responder {
            if let nav = current as? UINavigationController { return nav }
            responder = current.next
        }
        return nil
    }
}
