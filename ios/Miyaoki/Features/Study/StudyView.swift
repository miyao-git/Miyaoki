import SwiftUI

/// 背詞ページ（パイロット）：一面が設問から答えへ育つ。
/// 設問 → 第1タップで見出し（大単語＋直下の読み行）へ変形 → meta が続く同一ブロック →
/// 例文・日本語の意味・中国語の意味が細い罫で区切られて足される。評点は常時フルカラーで底栏に常駐。
struct StudyView: View {
    var vm: StudyViewModel
    var home: HomeInfo?
    var starting: Bool
    var onAgain: () -> Void
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme
    var onQuit: () -> Void
    var onAI: () -> Void

    @State private var showArchiveConfirm = false
    @State private var typedText = ""
    @FocusState private var typedFocused: Bool

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        Group {
            if vm.isFinished {
                DoneView(vm: vm, home: home, busy: starting,
                         onHome: onQuit,
                         onAgain: onAgain)
            } else {
                // 揭示のタップはスクロールビュー全体に掛ける（内容が視口より矮いとき、
                // 内容自身に掛けると下方の空白が全て死区になるため）。
                // 子のボタン/入力欄は自分のタップを優先消費するので発音・入力では進まない。
                // 底栏 overlay 在滚动区之上：内容滚到底栏下走渐进模糊渐隐，不在底栏上沿硬切。
                ScrollViewReader { proxy in
                    ScrollView {
                        content
                            .padding(.horizontal, 8)
                            .padding(.top, 10)
                            .padding(.bottom, 28)
                    }
                    .scrollEdgeEffectStyle(.soft, for: .top)
                    .onTapGesture { vm.nextLayer() }
                    .onChange(of: vm.revealedCount) { _, count in
                        guard count > 0, vm.current != nil else { return }
                        // 锚到内容末尾的留白哨兵（高度含底栏占位）：层底部跟随元素
                        // （「もっと見る」等）完整留在胶囊上方，不被推到胶囊下切掉。
                        withAnimation(.easeOut(duration: 0.3)) {
                            proxy.scrollTo("study-end", anchor: .bottom)
                        }
                    }
                    .overlay(alignment: .bottom) {
                        bottombar
                    }
                }
            }
        }
        .background(theme.bg(scheme).ignoresSafeArea())
        .toolbar {
            if !vm.isFinished {
                ToolbarItem(placement: .principal) {
                    HStack(spacing: 10) {
                        // 进度条固定宽170直接算填充宽：不用 GeometryReader（放导航栏 principal 里
                        // 量到 0 宽会塌成短线、数字被截断，布局时序变化后稳定复现）。
                        ZStack(alignment: .leading) {
                            Capsule().fill(scheme == .dark ? theme.card2(scheme) : theme.line(scheme).opacity(0.7))
                                .frame(width: 170, height: 6)
                            Capsule().fill(theme.accent(scheme))
                                .frame(width: 170 * progressFraction, height: 6)
                        }
                        .frame(width: 170, height: 6)
                        .animation(.easeInOut(duration: 0.3), value: progressFraction)
                        Text("\(min(vm.index + 1, vm.cards.count))/\(vm.cards.count)")
                            .font(.system(size: 14))
                            .foregroundStyle(theme.dim(scheme))
                            .monospacedDigit()
                            .fixedSize(horizontal: true, vertical: false)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showArchiveConfirm = true } label: {
                        Image(systemName: "archivebox")
                            .font(.system(size: 19))
                    }
                    .foregroundStyle(theme.dim(scheme))
                    .disabled(vm.current == nil)
                    .accessibilityLabel("アーカイブ")
                }
            }
        }
        .toolbarBackground(.visible, for: .navigationBar)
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
                    .background(theme.card2(scheme), in: Squircle(cornerRadius: Radius.md))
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
                // 末尾留白哨兵：60pt 呼吸 + 底栏高138pt 占位（描边见 bottombar 各固定高之和）。
                Color.clear.frame(height: 198)
                    .id("study-end")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 6)
        .padding(.top, 10)
        .padding(.bottom, 20)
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
            case "kanji":
                Text(c.primaryForm)
                    .font(.system(size: 44, weight: .semibold))
                    .multilineTextAlignment(.center)
                Text("読みと意味は？")
                    .foregroundStyle(theme.dim(scheme))
                    .padding(.top, 10)
                if c.weak != nil {
                    typebox
                        .padding(.top, 14)
                }
            default: // reading
                let rd = ([c.reading] + c.altReadings.map(\.r)).compactMap { $0 }.joined(separator: "／")
                Text(rd.isEmpty ? c.primaryForm : rd)
                    .font(.system(size: 44, weight: .semibold))
                    .multilineTextAlignment(.center)
                Text("漢字と意味は？")
                    .foregroundStyle(theme.dim(scheme))
                    .padding(.top, 10)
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
                .background(theme.card2(scheme), in: Squircle(cornerRadius: Radius.sm))
                .overlay {
                    Squircle(cornerRadius: Radius.sm)
                        .strokeBorder(theme.line(scheme), lineWidth: 1)
                }
                .onSubmit { confirmTyped() }
                .accessibilityLabel("読みを入力")
            Button("確認") { confirmTyped() }
                .font(.system(size: 14))
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(theme.card2(scheme), in: Squircle(cornerRadius: Radius.sm))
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
            // 見出し自体はタップで次層へ進む（発音は読み行のスピーカーボタンだけが担当する）。
            // 以前は見出し全体が発音ボタンで、タップしても層が進まず「点不动」に見えた。
            Text(c.primaryForm)
                .font(.system(size: 36, weight: .semibold))
                .multilineTextAlignment(.center)
                .padding(.top, 8)

            if (c.hasKanji && c.primaryForm != c.reading && !(c.reading ?? "").isEmpty) || c.audio != nil {
            HStack(spacing: 2) {
                if c.hasKanji, c.primaryForm != c.reading, let reading = c.reading, !reading.isEmpty {
                    Text(reading)
                        .font(.system(size: 17))
                        .foregroundStyle(theme.dim(scheme))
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
        .background(theme.accent(scheme).opacity(0.10), in: Squircle(cornerRadius: Radius.sm))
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
        .background(AppTheme.warn.opacity(0.09), in: Squircle(cornerRadius: Radius.sm))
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
            // Claude 式ガラス膠囊：AI対話ページの入力バーと同一様式に統一（全体がボタン）。
            // アイコンも対話ページの送信ボタン（画面の内側）に合わせ arrow.up に統一。
            Button(action: onAI) {
                HStack(spacing: 10) {
                    Text("この単語についてAIに聞く")
                        .font(.system(size: 15))
                        .foregroundStyle(theme.dim(scheme))
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "arrow.up")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Color.white)
                        .frame(width: 40, height: 40)
                        .background(Circle().fill(theme.accent(scheme)))
                        .contentShape(Circle())
                }
                .padding(.leading, 22).padding(.trailing, 6)
                .frame(maxWidth: .infinity)
                .frame(height: 56)
                .contentShape(Capsule())
                .glassEffect(.regular.interactive(), in: Capsule())
                .overlay {
                    Capsule().strokeBorder(theme.line(scheme).opacity(0.55), lineWidth: 1)
                }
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
        // 下层铺底：渐进模糊溢出层。矩形上下都溢出底栏（上48压到滚动区下沿、
        // 下80落到屏幕外），边缘不露线；mask 自上而下淡入，AI 输入框顶部附近透明、
        // 到评点行满强度，底色渐变同步加深到底部落到页面底色（无白色横条）。
        // 本层不接管点击，压住的滚动区仍可点可滑。
        .background {
            GeometryReader { geo in
                // 溢出矩形内的纵向位置（自矩形顶起算）：底栏顶48、胶囊顶54、胶囊底110、评点行顶128。
                let rectH = geo.size.height + 128
                let capsuleTop = 54 / rectH
                let capsuleBottom = 110 / rectH
                let ratingsFull = 148 / rectH
                let solidBg = 208 / rectH
                ZStack {
                    Rectangle()
                        .fill(.ultraThinMaterial)
                        .mask {
                            LinearGradient(stops: [
                                .init(color: .black.opacity(0), location: 0),
                                .init(color: .black.opacity(0), location: capsuleTop),
                                .init(color: .black.opacity(0.35), location: capsuleBottom),
                                .init(color: .black, location: ratingsFull),
                                .init(color: .black, location: 1),
                            ], startPoint: .top, endPoint: .bottom)
                        }
                    Rectangle()
                        .fill(LinearGradient(stops: [
                            .init(color: .clear, location: 0),
                            .init(color: .clear, location: capsuleTop),
                            .init(color: theme.bg(scheme).opacity(0.3), location: capsuleBottom),
                            .init(color: theme.bg(scheme).opacity(0.65), location: ratingsFull),
                            .init(color: theme.bg(scheme), location: solidBg),
                            .init(color: theme.bg(scheme), location: 1),
                        ], startPoint: .top, endPoint: .bottom))
                }
                .frame(height: rectH)
                .offset(y: -48)
                .allowsHitTesting(false)
            }
        }
    }

    /// ガラス上の評点文字色（浅色では元のパステル色が白地で読めないため寄せる）
    private func rateLabelColor(_ color: Color, rating: Int) -> Color {
        guard scheme == .light else { return color }
        switch rating {
        case 1: return Color(red: 0.85, green: 0.16, blue: 0.20)
        case 2: return Color(red: 0.70, green: 0.34, blue: 0.02)
        case 3: return Color(red: 0.02, green: 0.45, blue: 0.25)
        default: return color
        }
    }

    /// 評点ボタンは web の様式に戻す（color-mix の淡い色面＋同色寄りの罫＋同色文字）。
    /// 液態ガラス化した版は地味な背景の上で発光して見え、カードの色分けの役目を果たさなかった。
    private func rateButton(rating: Int, label: String, color: Color) -> some View {
        let busy = vm.ratingInFlight == rating
        let dimmed = vm.ratingInFlight != nil && !busy
        return Button { vm.rate(rating) } label: {
            ZStack {
                if busy {
                    ProgressView()
                } else {
                    Text(label)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(rateLabelColor(color, rating: rating))
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: 50)
            .contentShape(Squircle(cornerRadius: Radius.md))
            .background {
                Squircle(cornerRadius: Radius.md)
                    .fill(theme.card(scheme))
                    .overlay(Squircle(cornerRadius: Radius.md).fill(color.opacity(0.12)))
            }
            .overlay {
                Squircle(cornerRadius: Radius.md)
                    .strokeBorder(theme.line(scheme), lineWidth: 1)
                    .overlay(Squircle(cornerRadius: Radius.md).strokeBorder(color.opacity(0.6), lineWidth: 1))
            }
            .opacity(dimmed ? 0.45 : 1)
        }
        .buttonStyle(.plain)
        .disabled(vm.ratingInFlight != nil || vm.current == nil)
        .accessibilityLabel(label)
    }

    // MARK: Gestures

    /// 非左縁の右滑りで「直前の語に戻る」。左縁の右滑りはシステムの互动返回が優先し、
    /// 届かない場合だけ閾値超過でプログラムに戻る（戻る遷移の角はシステムのもの）。
    private var edgeDrag: some Gesture {
        DragGesture(minimumDistance: 22)
            .onEnded { value in
                let dx = value.translation.width
                let dy = value.translation.height
                if value.startLocation.x < 28 {
                    if dx > 90 { onQuit() }
                } else if dx > 60, dx > abs(dy) * 1.5 {
                    vm.back()
                }
            }
    }
}
