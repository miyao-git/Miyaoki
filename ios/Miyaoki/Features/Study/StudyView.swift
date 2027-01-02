import SwiftUI

/// 背詞ページ（パイロット）：一面が設問から答えへ育つ。
/// 設問 → 第1タップで見出し（大単語＋直下の読み行）へ変形 → meta が続く同一ブロック →
/// 例文・日本語の意味・中国語の意味が細い罫で区切られて足される。評点は常時フルカラーで底栏に常駐。
struct StudyView: View {
    @ObservedObject var vm: StudyViewModel
    @EnvironmentObject var themeStore: ThemeStore
    @Environment(\.colorScheme) var scheme
    var onQuit: () -> Void
    var onAI: () -> Void

    @State private var dragX: CGFloat = 0
    @State private var dragLocked = false
    @State private var showArchiveConfirm = false
    @State private var typedText = ""
    @FocusState private var typedFocused: Bool

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        VStack(spacing: 0) {
            topbar
            ScrollViewReader { proxy in
                ScrollView {
                    content
                        .padding(.horizontal, 8)
                        .padding(.top, 40)
                        .padding(.bottom, 28)
                }
                .onChange(of: vm.revealedCount) { _, count in
                    guard count > 0, let c = vm.current else { return }
                    let key = c.layers[min(count - 1, c.layers.count - 1)]
                    withAnimation(.easeOut(duration: 0.3)) {
                        proxy.scrollTo(anchorID(for: key), anchor: .bottom)
                    }
                }
            }
            bottombar
        }
        .background(theme.bg(scheme))
        .offset(x: dragX)
        .simultaneousGesture(edgeDrag)
        .animation(.easeOut(duration: 0.3), value: vm.revealedCount)
        .onChange(of: vm.current?.identifier) { _, _ in typedText = "" }
        .onChange(of: vm.revealedCount) { _, count in
            if count > 0 { typedText = ""; typedFocused = false }
        }
        .alert("アーカイブしますか？", isPresented: $showArchiveConfirm) {
            Button("キャンセル", role: .cancel) {}
            Button("アーカイブ") { vm.archiveCurrent() }
        } message: {
            Text("\(currentHeadline) を学習セットから外します。単語一覧から復元できます。")
        }
        .alert("エラー", isPresented: errorPresented) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(vm.errorMessage ?? "")
        }
        .overlay(alignment: .bottom) {
            if let toast = vm.toastMessage {
                Text(toast)
                    .font(.system(size: 14))
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(theme.card2(scheme), in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    .padding(.bottom, 150)
                    .transition(.opacity)
                    .task {
                        try? await Task.sleep(nanoseconds: 2_200_000_000)
                        vm.toastMessage = nil
                    }
            }
        }
    }

    private var errorPresented: Binding<Bool> {
        Binding(get: { vm.errorMessage != nil }, set: { if !$0 { vm.errorMessage = nil } })
    }

    private var currentHeadline: String {
        vm.current?.headline ?? vm.current?.primaryForm ?? ""
    }

    // MARK: - Topbar

    private var topbar: some View {
        HStack(spacing: 10) {
            Button(action: onQuit) {
                HStack(spacing: 1) {
                    Image(systemName: "chevron.backward").font(.system(size: 15, weight: .semibold))
                    Text("ホーム").font(.system(size: 15))
                }
                .foregroundStyle(theme.dim(scheme))
                .frame(minHeight: 38)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(scheme == .dark ? theme.card2(scheme) : theme.line(scheme).opacity(0.7))
                    Capsule().fill(theme.accent(scheme))
                        .frame(width: geo.size.width * progressFraction)
                }
            }
            .frame(height: 6)
            .animation(.easeInOut(duration: 0.3), value: progressFraction)

            Text("\(min(vm.index + 1, vm.cards.count))/\(vm.cards.count)")
                .font(.system(size: 14))
                .foregroundStyle(theme.dim(scheme))
                .monospacedDigit()

            Button { showArchiveConfirm = true } label: {
                Image(systemName: "archivebox")
                    .font(.system(size: 19))
                    .foregroundStyle(theme.dim(scheme))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("アーカイブ")
            .disabled(vm.current == nil)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private var progressFraction: CGFloat {
        guard !vm.cards.isEmpty else { return 0 }
        return CGFloat(min(vm.index, vm.cards.count)) / CGFloat(vm.cards.count)
    }

    // MARK: - Content

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let c = vm.current {
                headSection(c)
                    .id("head")
                if vm.revealedCount >= 1 {
                    metaSection(c)
                        .transition(layerTransition)
                }
                if vm.revealedCount >= layerIndex(.examples, in: c) {
                    divider()
                    examplesSection(c)
                        .transition(layerTransition)
                }
                if vm.revealedCount >= layerIndex(.jpn, in: c) {
                    divider()
                    jpnSection(c)
                        .transition(layerTransition)
                }
                if vm.revealedCount >= layerIndex(.zh, in: c) {
                    divider()
                    zhSection(c)
                        .transition(layerTransition)
                }
                Color.clear.frame(height: 60)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 6)
        .padding(.top, 10)
        .padding(.bottom, 20)
        .onTapGesture { vm.nextLayer() }
    }

    private var layerTransition: AnyTransition {
        .asymmetric(insertion: .opacity.combined(with: .move(edge: .bottom)), removal: .opacity)
    }

    private func layerIndex(_ layer: Layer, in c: WordCard) -> Int {
        // 層が無いカードでは大きな値を返し、条件が成立しないようにする
        c.layers.firstIndex(of: layer).map { $0 + 1 } ?? .max
    }

    private func anchorID(for layer: Layer) -> String {
        switch layer {
        case .word: return "head"
        case .examples: return "layer-examples"
        case .jpn: return "layer-jpn"
        case .zh: return "layer-zh"
        }
    }

    private func divider() -> some View {
        Rectangle()
            .fill(theme.line(scheme).opacity(0.45))
            .frame(height: 1)
            .padding(.top, 10)
    }

    // MARK: Head / Question

    @ViewBuilder
    private func headSection(_ c: WordCard) -> some View {
        if vm.revealedCount == 0 {
            questionView(c)
                .frame(maxWidth: .infinity, minHeight: 216)
        } else {
            wordHeadView(c)
                .frame(maxWidth: .infinity)
                .transition(.opacity)
        }
    }

    @ViewBuilder
    private func questionView(_ c: WordCard) -> some View {
        VStack(spacing: 0) {
            switch c.mode {
            case "audio":
                Button {
                    AudioService.shared.play(path: c.audio)
                } label: {
                    Image(systemName: "speaker.wave.3.fill")
                        .font(.system(size: 44, weight: .semibold))
                        .foregroundStyle(theme.fg(scheme))
                        .frame(width: 76, height: 76)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("もう一度再生")
                .accessibilityHint("タップで発音を再生します")
                Text("発音を聞いて答える")
                    .foregroundStyle(theme.dim(scheme))
                    .padding(.top, 10)
                    .onTapGesture { vm.nextLayer() }
            case "kanji":
                Text(c.primaryForm)
                    .font(.system(size: 44, weight: .semibold))
                    .multilineTextAlignment(.center)
                    .onTapGesture { vm.nextLayer() }
                Text("読みと意味は？")
                    .foregroundStyle(theme.dim(scheme))
                    .padding(.top, 10)
                    .onTapGesture { vm.nextLayer() }
                if c.weak != nil {
                    typebox
                        .padding(.top, 14)
                }
            default: // reading
                let rd = ([c.reading] + c.altReadings.map(\.r)).compactMap { $0 }.joined(separator: "／")
                Text(rd.isEmpty ? c.primaryForm : rd)
                    .font(.system(size: 44, weight: .semibold))
                    .multilineTextAlignment(.center)
                    .onTapGesture { vm.nextLayer() }
                Text("漢字と意味は？")
                    .foregroundStyle(theme.dim(scheme))
                    .padding(.top, 10)
                    .onTapGesture { vm.nextLayer() }
            }
            if let hint = c.hint, !hint.isEmpty {
                hintBox(hint)
                    .padding(.top, 12)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 8)
        .padding(.vertical, 10)
        .onAppear { vm.cardDidAppear() }
        .onChange(of: c.identifier) { _, _ in vm.cardDidAppear() }
    }

    private var typebox: some View {
        HStack(spacing: 8) {
            TextField("よみ（かな）", text: $typedText)
                .font(.system(size: 16))
                .multilineTextAlignment(.center)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .submitLabel(.done)
                .focused($typedFocused)
                .padding(.horizontal, 12).padding(.vertical, 10)
                .frame(width: 190)
                .background(theme.card2(scheme), in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                        .strokeBorder(theme.line(scheme), lineWidth: 1)
                }
                .onSubmit { confirmTyped() }
                .accessibilityLabel("読みを入力")
            Button("確認") { confirmTyped() }
                .font(.system(size: 14))
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(theme.card2(scheme), in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
                .buttonStyle(.plain)
        }
    }

    private func confirmTyped() {
        typedFocused = false
        vm.confirmTyped(text: typedText)
        typedText = ""
    }

    @ViewBuilder
    private func wordHeadView(_ c: WordCard) -> some View {
        VStack(spacing: 0) {
            Group {
                if c.audio != nil {
                    Button {
                        AudioService.shared.play(path: c.audio)
                    } label: {
                        Text(c.primaryForm)
                            .font(.system(size: 36, weight: .semibold))
                            .multilineTextAlignment(.center)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("発音を再生")
                } else {
                    Text(c.primaryForm)
                        .font(.system(size: 36, weight: .semibold))
                        .multilineTextAlignment(.center)
                }
            }
            .padding(.top, 8)

            if (c.hasKanji && c.primaryForm != c.reading && !(c.reading ?? "").isEmpty) || c.audio != nil {
            HStack(spacing: 2) {
                if c.hasKanji, c.primaryForm != c.reading, let reading = c.reading, !reading.isEmpty {
                    if c.audio != nil {
                        Button { AudioService.shared.play(path: c.audio) } label: {
                            Text(reading)
                                .font(.system(size: 17))
                                .foregroundStyle(theme.dim(scheme))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    } else {
                        Text(reading)
                            .font(.system(size: 17))
                            .foregroundStyle(theme.dim(scheme))
                    }
                }
                if c.audio != nil {
                    Button {
                        AudioService.shared.play(path: c.audio)
                    } label: {
                        Image(systemName: "speaker.wave.2.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(theme.dim(scheme))
                            .frame(width: 38, height: 38)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("もう一度再生")
                }
            }
            .padding(.top, 12)
            }

            if !c.variantForms.isEmpty {
                Text(c.variantForms.joined(separator: "・"))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(theme.dim(scheme))
                    .padding(.top, 6)
            }

            if let typed = vm.typed, !typed.ok {
                Text("✗ 入力：\(typed.raw)")
                    .font(.system(size: 15))
                    .foregroundStyle(AppTheme.bad)
                    .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }

    // MARK: Meta (見出し直下、罫なしの同一ブロック)

    @ViewBuilder
    private func metaSection(_ c: WordCard) -> some View {
        VStack(spacing: 0) {
            ForEach(c.altReadings, id: \.r) { alt in
                HStack(spacing: 2) {
                    Text(alt.r)
                        .font(.system(size: 17))
                        .foregroundStyle(theme.dim(scheme))
                    if let audio = alt.audio {
                        speakerButton(audio) { AudioService.shared.play(path: audio) }
                    }
                }
                .frame(maxWidth: .infinity)
            }

            HStack(spacing: 6) {
                if let jlpt = c.jlpt, !jlpt.isEmpty { chip(jlpt) }
                if let freq = c.freqRank { chip("頻度 \(freq)") }
                chip(c.isNew ? "新規" : "学習 \(c.reps) 回")
                if c.weak != nil { chip("苦手", weak: true) }
                if let dir = c.weak?.dir, !dir.isEmpty { chip(dir) }
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 4)

            if let hint = c.hint, !hint.isEmpty {
                hintBox(hint)
                    .padding(.top, 12)
            }

            if let weak = c.weak, hasWeakContent(weak) {
                weakBox(weak)
                    .padding(.top, 10)
            }
        }
        .padding(.top, 12)
        .id(anchorID(for: .word))
    }

    private func hasWeakContent(_ w: WeakInfo) -> Bool {
        !(w.confusions ?? []).isEmpty || (w.hook?.isEmpty == false)
    }

    private func chip(_ text: String, weak: Bool = false) -> some View {
        Text(text)
            .font(.system(size: 12))
            .foregroundStyle(weak ? AppTheme.warn : theme.dim(scheme))
            .padding(.horizontal, 9).padding(.vertical, 4)
            .overlay {
                Capsule().strokeBorder(weak ? AppTheme.warn.opacity(0.55) : theme.line(scheme), lineWidth: 1)
            }
            .background(weak ? Color.clear : theme.card(scheme), in: Capsule())
    }

    private func hintBox(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 6) {
            Image(systemName: "lightbulb")
                .font(.system(size: 14))
                .foregroundStyle(theme.accent(scheme))
            Text(text)
                .font(.system(size: 14))
                .lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(theme.accent(scheme).opacity(0.10), in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
        .onTapGesture { vm.nextLayer() }
    }

    private func weakBox(_ w: WeakInfo) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            ForEach(Array((w.confusions ?? []).enumerated()), id: \.offset) { _, x in
                (Text("混同 ").font(.system(size: 11)).foregroundColor(AppTheme.warn)
                 + Text(x.word).font(.system(size: 14, weight: .semibold))
                 + Text("　\(x.hint)").font(.system(size: 14)))
            }
            if let hook = w.hook, !hook.isEmpty {
                (Text("覚え方 ").font(.system(size: 11)).foregroundColor(AppTheme.warn)
                 + Text(hook).font(.system(size: 14)))
            }
        }
        .lineSpacing(3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(AppTheme.warn.opacity(0.09), in: RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
        .onTapGesture { vm.nextLayer() }
    }

    // MARK: Layers

    @ViewBuilder
    private func examplesSection(_ c: WordCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            sectionTitle("例文")
            ForEach(Array(c.examples.enumerated()), id: \.offset) { i, e in
                HStack(alignment: .top, spacing: 4) {
                    Text(markedExample(e))
                        .font(.system(size: 17))
                        .lineSpacing(5)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let audio = e.audio {
                        speakerButton(audio) { AudioService.shared.play(path: audio) }
                    }
                }
                .padding(.top, i == 0 ? 0 : 14)
            }
        }
        .padding(.top, 18)
        .id(anchorID(for: .examples))
        .onTapGesture { vm.nextLayer() }
    }

    private func markedExample(_ e: Example) -> AttributedString {
        var out = AttributedString(e.ja)
        if let matched = e.matched, !matched.isEmpty,
           let range = out.range(of: matched) {
            out[range].foregroundColor = theme.mark(scheme)
            out[range].font = .system(size: 17, weight: .semibold)
        }
        return out
    }

    @ViewBuilder
    private func jpnSection(_ c: WordCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            sectionTitle("日本語の意味")
            ForEach(Array(c.jpnDefs.enumerated()), id: \.offset) { i, d in
                HStack(alignment: .top, spacing: 4) {
                    Text("\(i + 1).")
                        .font(.system(size: 17))
                        .foregroundStyle(theme.dim(scheme))
                        .padding(.top, d.tokens == nil ? 0 : 14)
                    TokenRubyView(def: d)
                        .font(.system(size: 17))
                }
                .padding(.top, i == 0 ? 0 : 8)
            }
        }
        .padding(.top, 18)
        .id(anchorID(for: .jpn))
        .onTapGesture { vm.nextLayer() }
    }

    @ViewBuilder
    private func zhSection(_ c: WordCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            sectionTitle("中国語の意味")
            ForEach(Array(c.senses.enumerated()), id: \.offset) { i, s in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("\(i + 1).")
                            .font(.system(size: 17))
                            .foregroundStyle(theme.dim(scheme))
                        ForEach(s.pos ?? [], id: \.self) { p in
                            Text(p)
                                .font(.system(size: 13))
                                .foregroundStyle(theme.dim(scheme))
                        }
                        Text((s.zh ?? []).joined(separator: "；"))
                            .font(.system(size: 17))
                            .lineSpacing(5)
                    }
                    if let note = s.note, !note.isEmpty {
                        Text(note)
                            .font(.system(size: 13))
                            .foregroundStyle(AppTheme.warn)
                    }
                }
                .padding(.top, i == 0 ? 0 : 10)
            }
            if let extras = c.extras, extras.hasContent {
                extrasBlock(extras)
                    .padding(.top, 14)
            }
        }
        .padding(.top, 18)
        .id(anchorID(for: .zh))
        .onTapGesture { vm.nextLayer() }
    }

    private func extrasBlock(_ ex: Extras) -> some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 8) {
                if let v = ex.variantNote {
                    extraLine("表記", body: (v.forms ?? []).map { "「\($0.form)」：\($0.note ?? "")" }.joined(separator: "\n"))
                    if let rec = v.recommend {
                        extraLine("推奨", body: rec)
                    }
                }
                ForEach(Array((ex.verbPairs ?? []).enumerated()), id: \.offset) { _, p in
                    extraLine("自他", body: "\(p.viDisplay ?? "")（\(p.viExample ?? "")）／\(p.vtDisplay ?? "")（\(p.vtExample ?? "")）" + (p.note.map { "\n\($0)" } ?? ""))
                }
                if let rel = ex.relations {
                    let body = (rel.items ?? []).map { item in
                        "\(item.word)\(item.reading.map { "（\($0)）" } ?? "")\(item.formality.map { "[\($0)]" } ?? "")：\(item.note ?? "")"
                    }.joined(separator: "\n")
                        + (rel.summary.map { "\nまとめ：\($0)" } ?? "")
                    extraLine("類義", body: body)
                }
                ForEach(Array((ex.contrast ?? []).enumerated()), id: \.offset) { _, x in
                    let head = "「\(x.cn ?? "")」→ \(x.ja ?? "")\(x.reading.map { "（\($0)）" } ?? "")\(x.register.map { "[\($0)]" } ?? "")：\(x.note ?? "")"
                    let tail = x.collocation.map { "\n連語：\($0)" } ?? ""
                    extraLine("対訳", body: head + tail)
                }
            }
            .font(.system(size: 14))
            .lineSpacing(4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
        } label: {
            Text("もっと見る（使い分け・自他・対訳）")
                .font(.system(size: 15))
                .foregroundStyle(theme.dim(scheme))
        }
        .tint(theme.dim(scheme))
        .padding(.top, 10)
        .overlay(alignment: .top) {
            Rectangle().fill(theme.line(scheme).opacity(0.5)).frame(height: 1)
        }
    }

    private func extraLine(_ label: String, body: String) -> Text {
        Text(label).foregroundColor(theme.dim(scheme)) + Text(" " + body)
    }

    private func sectionTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 13, weight: .semibold))
            .tracking(1)
            .foregroundStyle(theme.dim(scheme))
            .padding(.bottom, 10)
    }

    private func speakerButton(_ path: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: "speaker.wave.2.fill")
                .font(.system(size: 15))
                .foregroundStyle(theme.dim(scheme))
                .frame(width: 36, height: 36)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("再生")
    }

    // MARK: Bottombar

    private var bottombar: some View {
        VStack(spacing: 0) {
            Button(action: onAI) {
                HStack(spacing: 10) {
                    Text("この単語についてAIに聞く")
                        .font(.system(size: 15))
                        .foregroundStyle(theme.dim(scheme))
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "paperplane.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(theme.accent(scheme))
                        .frame(width: 40, height: 40)
                        .background(theme.accent(scheme).opacity(0.14), in: Circle())
                }
                .padding(.leading, 20).padding(.trailing, 6)
                .frame(height: 52)
                .background(theme.card(scheme), in: RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: Radius.xl, style: .continuous)
                        .strokeBorder(theme.line(scheme), lineWidth: 1)
                }
                .contentShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("AIに質問")
            .padding(.bottom, 18)

            HStack(spacing: 8) {
                rateButton(rating: 1, label: "忘れた", color: AppTheme.bad)
                rateButton(rating: 2, label: "難しい", color: AppTheme.warn)
                rateButton(rating: 3, label: "できた", color: AppTheme.good)
                rateButton(rating: 4, label: "かんたん", color: theme.accent(scheme))
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 8)
        .background(theme.bg(scheme))
    }

    private func rateButton(rating: Int, label: String, color: Color) -> some View {
        let busy = vm.ratingInFlight == rating
        return Button { vm.rate(rating) } label: {
            ZStack {
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .fill(theme.card(scheme))
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .fill(color.opacity(0.17))
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                    .strokeBorder(color.opacity(0.7), lineWidth: 1)
                if busy {
                    ProgressView()
                        .tint(theme.fg(scheme))
                } else {
                    Text(label)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(theme.fg(scheme))
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: 50)
            .contentShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(vm.ratingInFlight != nil || vm.current == nil)
        .accessibilityLabel(label)
    }

    // MARK: Gestures

    /// 左縁（28pt 以内）始手の右滑りだけがホームへ戻る跟手拖拽、それ以外は「直前の語に戻る」。
    private var edgeDrag: some Gesture {
        DragGesture(minimumDistance: 18)
            .onChanged { value in
                guard value.startLocation.x < 28 else { return }
                if !dragLocked, value.translation.width > 12, value.translation.width > abs(value.translation.height) {
                    dragLocked = true
                }
                if dragLocked {
                    dragX = max(0, value.translation.width)
                }
            }
            .onEnded { value in
                let dx = value.translation.width
                let dy = value.translation.height
                defer { dragLocked = false }
                if value.startLocation.x < 28, dragLocked {
                    if dx > 90 {
                        withAnimation(.easeIn(duration: 0.2)) { dragX = 0 }
                        onQuit()
                    } else {
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { dragX = 0 }
                    }
                } else if dx > 60, dx > abs(dy) * 1.5 {
                    vm.back()
                }
            }
    }
}

// MARK: - Ruby tokens（日本語の意味の振仮名）

/// token を行ごとに並べ、読みのある token の上に小さく読みを付ける。
/// 読みのない token も同じ高さの空行を持つので、本文の行がそろう。
private struct TokenRubyView: View {
    var def: JpnDef
    @Environment(\.colorScheme) var scheme
    @EnvironmentObject var themeStore: ThemeStore

    var body: some View {
        if let tokens = def.tokens, !tokens.isEmpty {
            FlowLayout(spacing: 1) {
                ForEach(Array(tokens.enumerated()), id: \.offset) { _, t in
                    // 箱幅は注音込みで取るが左揃えにする（中央揃えだと本文の前後両側に余白が割れて間延びする）
                    VStack(alignment: .leading, spacing: 1) {
                        if let reading = t.reading, !reading.isEmpty {
                            Text(reading)
                                .font(.system(size: 12))
                                .foregroundStyle(themeStore.theme.dim(scheme))
                        } else {
                            Color.clear.frame(width: 1, height: 13)
                        }
                        Text(t.text)
                    }
                    .fixedSize()
                }
            }
        } else {
            Text(def.text)
        }
    }
}

private struct FlowLayout: Layout {
    var spacing: CGFloat = 2

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var rows: [[CGSize]] = [[]]
        var rowWidth: CGFloat = 0
        for sub in subviews {
            let size = sub.sizeThatFits(.unspecified)
            if rowWidth + size.width > maxWidth, !rows[rows.count - 1].isEmpty {
                rows.append([])
                rowWidth = 0
            }
            rows[rows.count - 1].append(size)
            rowWidth += size.width + spacing
        }
        let height = rows.map { $0.map(\.height).max() ?? 0 }.reduce(0, +)
        let width = rows.map { $0.map(\.width).reduce(0, +) + spacing * CGFloat(max(0, $0.count - 1)) }.max() ?? 0
        return CGSize(width: min(width, maxWidth), height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) {
        let maxWidth = bounds.width
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0
        for sub in subviews {
            let size = sub.sizeThatFits(.unspecified)
            if x + size.width > bounds.minX + maxWidth, x > bounds.minX {
                x = bounds.minX
                y += rowHeight
                rowHeight = 0
            }
            sub.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}
