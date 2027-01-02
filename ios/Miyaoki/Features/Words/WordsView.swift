import SwiftUI

/// 単語一覧の1種別分の状態とロード（web の S.witems 相当を種別ごとに保持し、
/// 横滑りで戻ってきても続きから見られるようにする）。
@MainActor
@Observable
final class WordListModel {
    var items: [WordListItem] = []
    var total = 0
    var loading = false
    var loadedOnce = false
    var errorMessage: String?
    var loadedQuery: String = "\u{1}never"
    private var generation = 0

    func load(query: String, kind: String, reset: Bool,
              onCounts: @escaping ([String: Int]) -> Void) async {
        guard !loading || reset else { return }
        let myGen: Int
        if reset {
            generation += 1
            myGen = generation
            loading = true
            errorMessage = nil
        } else {
            myGen = generation
        }
        let offset = reset ? 0 : items.count
        do {
            let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
            let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
            let page: WordListPage = try await APIClient.get("/api/words?q=\(encoded)&kind=\(kind)&limit=50&offset=\(offset)")
            guard myGen == generation else { return }
            if reset {
                items = page.items
            } else {
                items.append(contentsOf: page.items)
            }
            total = page.total
            onCounts(page.counts)
            loadedOnce = true
            if reset { loadedQuery = query }
        } catch is CancellationError {
            return
        } catch {
            guard myGen == generation else { return }
            if items.isEmpty {
                errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
            }
        }
        if myGen == generation { loading = false }
    }
}

/// 単語一覧：種別切替は TabView のページング（システム横滑り）、検索は右下の
/// ガラス検索ボタン→タップで膠囊検索欄に変形する浮動式（リストの上に浮く）。
/// 行タップで詳細を下から上がる浮動シートで開く（web の弹层と同じ担当）。
struct WordsView: View {
    var onBack: () -> Void
    var onAsk: (WordCard) -> Void
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    @State private var query = ""
    @State private var pageID: Int? = 0
    @State private var scrollX: CGFloat = 0
    @State private var paintProgress: Double?
    @State private var scrollPhase: ScrollPhase = .idle
    @State private var counts: [String: Int] = [:]
    @State private var selectedItem: WordListItem?
    @State private var models: [String: WordListModel] = Dictionary(
        uniqueKeysWithValues: Self.kindDefs.map { ($0.0, WordListModel()) })
    @State private var searching = false
    @State private var keyboardHeight: CGFloat = 0
    @FocusState private var searchFocused: Bool
    @Namespace private var searchNS

    private var theme: AppTheme { themeStore.theme }

    static let kindDefs: [(String, String)] = [
        ("all", "すべて"), ("new", "未学習"), ("r1", "忘れた"), ("r2", "難しい"),
        ("r3", "できた"), ("r4", "かんたん"), ("archived", "アーカイブ"),
    ]

    private var pageIndex: Int { max(0, min(pageID ?? 0, Self.kindDefs.count - 1)) }

    private var kind: String { Self.kindDefs[pageIndex].0 }

    /// ページングの連続位置（0…6）。チップ着色は web の paintTabFills と同じくこの進捗に追従する。
    /// ただし落着き時は paintProgress が弹簧で目標を少し行き過ぎて戻る（web の easeOutBack 過冲に相当）：
    /// 指が追従中は nil でスクロール位置そのまま、離した後/點擊時は弹簧が引き継ぐ。
    private func continuousPage(pageWidth: CGFloat) -> Double {
        guard pageWidth > 0 else { return Double(pageIndex) }
        return Double(max(0, min(scrollX / pageWidth, CGFloat(Self.kindDefs.count - 1))))
    }

    private func displayedPage(pageWidth: CGFloat) -> Double {
        paintProgress ?? continuousPage(pageWidth: pageWidth)
    }

    var body: some View {
        // 外層で先に安全区を読む（内層が .ignoresSafeArea(.top) すると自身の safeAreaInsets.top は 0 になるため）
        GeometryReader { outer in
        GeometryReader { geo in
            let chipTop: CGFloat = 8
            let chipHeight: CGFloat = 50
            // 内容は顶欄の下まで延伸する：行が原生顶欄と筛选帯の漸変模糊の下を潜る（真の渐変ぼかしには内容がその下を通る必要がある）
            let safeTop = outer.safeAreaInsets.top
            let topInset = safeTop + chipTop + chipHeight
            let pageWidth = geo.size.width
            ZStack(alignment: .top) {
                // 横ページングはシステムの ScrollView。ページ内は各々縦スクロールするが、
                // 方向はシステムが切り分ける（旧 TabView と同じ担当）。contentOffset から連続進捗を取りチップ着色に回す。
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 0) {
                        ForEach(Array(Self.kindDefs.enumerated()), id: \.offset) { idx, def in
                            WordsPage(model: models[def.0]!, kind: def.0, query: query,
                                      topPadding: topInset,
                                      onSelect: { selectedItem = $0 },
                                      onCounts: { counts = $0 })
                                .frame(width: pageWidth, height: geo.size.height)
                                .id(idx)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollTargetBehavior(.paging)
                .scrollPosition(id: $pageID, anchor: .leading)
                .onScrollGeometryChange(for: CGFloat.self, of: { $0.contentOffset.x }) { _, newX in
                    scrollX = newX
                }
                .onScrollPhaseChange { _, newPhase in
                    scrollPhase = newPhase
                    if newPhase == .tracking { paintProgress = nil }
                }

                VStack(spacing: 0) {
                    Color.clear.frame(height: safeTop + chipTop).allowsHitTesting(false)
                    chipStrip(pageWidth: pageWidth)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .allowsHitTesting(true)
                // 帯は背景透明＋渐変模糊だけ：膠囊自体は不透明色で列表の上に浮き、列表はその下を潜る。
                // 实色帯は顶欄（原生マテリアル）と色が割れて見えるため置かない。
                .background(alignment: .top) {
                    let bandHeight = safeTop + chipTop + chipHeight + 52
                    Rectangle()
                        .fill(.ultraThinMaterial)
                        .frame(height: bandHeight)
                    .mask(
                        LinearGradient(
                            stops: [
                                .init(color: .black, location: 0),
                                .init(color: .black, location: Double((safeTop + chipTop + chipHeight) / bandHeight)),
                                .init(color: .clear, location: 1),
                            ],
                            startPoint: .top, endPoint: .bottom
                        )
                    )
                    .allowsHitTesting(false)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(alignment: .bottomTrailing) {
                // 位置の基準：この ZStack は安全区内にあり、キーボード表示時は底辺が既にキーボード上端まで押し上げられる
                // （安全区がキーボード分に変わる）ため、展開時はそこから12ptだけでよい。ここへキーボード高を足すと二重に浮く（実測で画面中段へ浮いた）。
                // 閉状態は画面下端から16pt・右20pt（電話アプリの浮動検索ボタンと同じ余白）：容器底は安全区分だけ画面下端より上にあるので負のパディングで下げる。
                searchOverlay(safeBottom: geo.safeAreaInsets.bottom)
                    .padding(.horizontal, 20)
                    .padding(.bottom, searching ? 12 : 16 - geo.safeAreaInsets.bottom)
            }
        }
        .ignoresSafeArea(edges: .top)
        }
        .background(theme.bg(scheme).ignoresSafeArea())
        .subTopBar(title: "単語一覧")
        .task { await preloadAll() }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { note in
            if let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect {
                withAnimation(.easeOut(duration: 0.25)) { keyboardHeight = frame.height }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            withAnimation(.easeOut(duration: 0.25)) { keyboardHeight = 0 }
        }
        .onChange(of: searchFocused) { _, focused in
            if !focused { searching = false }
        }
        .sheet(item: $selectedItem) { item in
            WordDetailView(identifier: item.identifier, onAsk: { card in
                selectedItem = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { onAsk(card) }
            }, onArchivedChange: {
                Task { await models[kind]?.load(query: query, kind: kind, reset: true) { counts = $0 } }
            })
            .environment(themeStore)
            .presentationDetents([.fraction(0.85)])
            .presentationDragIndicator(.hidden)
            .presentationBackground(theme.bg(scheme))
        }
    }

    /// 全種別を先読みしておく：切替時にスピナーが挟まるとシステムの滑りアニメが死ぬため。
    private func preloadAll() async {
        for def in Self.kindDefs {
            await models[def.0]?.load(query: query, kind: def.0, reset: true) { counts = $0 }
        }
    }

    // MARK: - Floating search（右下のガラス検索ボタン→膠囊検索欄に変形）

    @ViewBuilder
    private func searchOverlay(safeBottom: CGFloat) -> some View {
        if searching {
            HStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(theme.dim(scheme))
                    TextField("検索（表記・読み）", text: $query)
                        .font(.system(size: 16))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled(true)
                        .submitLabel(.search)
                        .focused($searchFocused)
                        .accessibilityLabel("単語を検索")
                }
                .padding(.horizontal, 16)
                .frame(height: 56)
                .frame(maxWidth: .infinity)
                .background {
                    Capsule()
                        .fill(Color.clear)
                        .glassEffect(.regular, in: Capsule())
                        .matchedGeometryEffect(id: "searchMorph", in: searchNS)
                }
                .overlay {
                    Capsule().strokeBorder(theme.line(scheme).opacity(0.55), lineWidth: 1)
                }

                Button {
                    closeSearch()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(theme.fg(scheme))
                        .frame(width: 56, height: 56)
                        .contentShape(Circle())
                        .glassEffect(.regular.interactive(), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("検索を閉じる")
                .transition(.scale(scale: 0.6, anchor: .trailing).combined(with: .opacity))
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
            .transition(.asymmetric(
                insertion: .scale(scale: 0.85, anchor: .bottomTrailing).combined(with: .opacity),
                removal: .opacity))
        } else {
            Button {
                withAnimation(.spring(response: 0.38, dampingFraction: 0.82)) {
                    searching = true
                    searchFocused = true
                }
            } label: {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(theme.fg(scheme))
                    .frame(width: 56, height: 56)
                    .contentShape(Circle())
                    .background {
                        Circle()
                            .fill(Color.clear)
                            .glassEffect(.regular.interactive(), in: Circle())
                            .matchedGeometryEffect(id: "searchMorph", in: searchNS)
                    }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("検索")
            .transition(.scale(scale: 0.7, anchor: .bottomTrailing).combined(with: .opacity))
        }
    }

    private func closeSearch() {
        withAnimation(.spring(response: 0.38, dampingFraction: 0.82)) {
            searching = false
            query = ""
            searchFocused = false
        }
    }

    // MARK: - Filter chips

    private func chipStrip(pageWidth: CGFloat) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(Self.kindDefs.enumerated()), id: \.offset) { idx, def in
                        filterChip(index: idx, key: def.0, label: def.1, progress: displayedPage(pageWidth: pageWidth))
                            .id(def.0)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 6)
            }
            .onChange(of: pageID) { _, newID in
                guard let idx = newID, Self.kindDefs.indices.contains(idx) else { return }
                withAnimation(.easeInOut(duration: 0.28)) {
                    proxy.scrollTo(Self.kindDefs[idx].0, anchor: .center)
                }
                // 指が離れた後（減速中/プログラム切替）の着色だけ弹簧で目標へ：行き過ぎて戻る弾性は web の跨タブ過冲と同じ担当。
                // 追従中を scrollX のままにするのは finger-tracking の間だけ。
                if scrollPhase != .tracking {
                    let from = displayedPage(pageWidth: pageWidth)
                    if abs(from - Double(idx)) > 0.001 {
                        withAnimation(.spring(response: 0.45, dampingFraction: 0.72), {
                            paintProgress = Double(idx)
                        }, completion: {
                            paintProgress = nil
                        })
                    }
                }
            }
        }
    }

    private func chipColor(for key: String) -> Color {
        switch key {
        case "r1": return AppTheme.bad
        case "r2": return AppTheme.warn
        case "r3": return AppTheme.good
        case "all", "r4": return theme.accent(scheme)
        default: return theme.dim(scheme)
        }
    }

    /// web .wtabs.filter-tabs の再現：底は全チップ共通の浅色（wc 8%）、選中色（wc 20%）はチップと同寸の胶囊が
    /// 横に平移して切り取られる交集で見せる（旧 matchedGeometry はサイズの違う胶囊同士を伸縮させてしまいアニメが崩壊していた）。
    /// 文字色は着色の重なりが半分を超えた時点で選中色（wc 90%）へ切り替わる（web paintTabFills と同条件）。
    private func filterChip(index: Int, key: String, label: String, progress: Double) -> some View {
        let selected = index == pageIndex
        let tint = chipColor(for: key)
        let shift = CGFloat(max(-1, min(progress - Double(index), 1)))
        let coverage = 1 - abs(progress - Double(index))
        let lit = coverage > 0.5
        // bar-chip-bg = card 90%（ページ底上に合成した実色）。底=wc8%混色、fill=wc20%混色。
        let barBase = mixed(theme.bg(scheme), theme.card(scheme), 0.90)
        let baseColor = mixed(barBase, tint, 0.08)
        let fillColor = mixed(barBase, tint, 0.20)
        return Button {
            withAnimation(.spring(response: 0.42, dampingFraction: 0.86)) {
                pageID = index
            }
        } label: {
            HStack(spacing: 0) {
                Text(label)
                Text("\(counts[key] ?? 0)")
                    .font(.system(size: 12))
                    .opacity(selected ? 0.8 : 0.68)
                    .monospacedDigit()
                    .padding(.leading, 6)
            }
            .font(.system(size: 13, weight: selected ? .semibold : .medium))
            .foregroundStyle(mixed(theme.fg(scheme), tint, lit ? 0.9 : 0.78))
            .padding(.horizontal, 13)
            .padding(.vertical, 7)
            .frame(minHeight: 38)
            .background {
                GeometryReader { geo in
                    ZStack {
                        Capsule().fill(baseColor)
                        Capsule().fill(fillColor)
                            .frame(width: geo.size.width)
                            .offset(x: shift * geo.size.width)
                        // 高光：上半分の白漸変（SDR の擬似 HDR。真の EDR は Metal 層が要り小面積の膠囊には見合わない）
                        Capsule().fill(LinearGradient(
                            colors: [Color.white.opacity(lit ? 0.38 : 0.20), Color.white.opacity(0)],
                            startPoint: .top, endPoint: .center))
                    }
                    .clipShape(Capsule())
                }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }

    /// color-mix(in srgb, tint t%, base) の近似。
    private func mixed(_ base: Color, _ tint: Color, _ t: Double) -> Color {
        func rgb(_ c: Color) -> (CGFloat, CGFloat, CGFloat) {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            UIColor(c).getRed(&r, green: &g, blue: &b, alpha: &a)
            return (r, g, b)
        }
        let (r1, g1, b1) = rgb(base)
        let (r2, g2, b2) = rgb(tint)
        let f = CGFloat(t)
        return Color(red: Double(r1 + (r2 - r1) * f),
                     green: Double(g1 + (g2 - g1) * f),
                     blue: Double(b1 + (b2 - b1) * f))
    }
}

/// 一種別分のページ本体（内部に縦スクロール、横は TabView ページングが取る）。
private struct WordsPage: View {
    var model: WordListModel
    var kind: String
    var query: String
    var topPadding: CGFloat
    var onSelect: (WordListItem) -> Void
    var onCounts: ([String: Int]) -> Void

    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        content
            .task(id: "\(kind)|\(query)") {
                if model.loadedQuery != query {
                    await model.load(query: query, kind: kind, reset: true, onCounts: onCounts)
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        if let errorMessage = model.errorMessage, model.items.isEmpty {
            VStack(spacing: 12) {
                Text(errorMessage).foregroundStyle(AppTheme.bad)
                Button("再読み込み") {
                    Task { await model.load(query: query, kind: kind, reset: true, onCounts: onCounts) }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.top, topPadding)
        } else if !model.loadedOnce {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if model.items.isEmpty {
            Text("該当なし")
                .foregroundStyle(theme.dim(scheme))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(.top, topPadding)
        } else {
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(model.items) { item in
                        row(item)
                        if item.identifier == model.items.last?.identifier {
                            sentinel
                        }
                    }
                    Rectangle().fill(theme.line(scheme).opacity(0.4)).frame(height: 1)
                        .opacity(0)
                        .onAppear { Task { await loadMoreIfNeeded() } }
                }
                .padding(.horizontal, 20)
                .padding(.top, topPadding)
                .padding(.bottom, 110)
            }
            .scrollEdgeEffectStyle(.soft, for: .top)
            .scrollDismissesKeyboard(.interactively)
        }
    }

    private var sentinel: some View {
        Group {
            if model.items.count < model.total {
                HStack { Spacer(); ProgressView(); Spacer() }.padding(.vertical, 18)
            }
        }
        .onAppear { Task { await loadMoreIfNeeded() } }
    }

    private func loadMoreIfNeeded() async {
        guard !model.loading, model.items.count < model.total else { return }
        await model.load(query: query, kind: kind, reset: false, onCounts: onCounts)
    }

    private func row(_ item: WordListItem) -> some View {
        Button {
            onSelect(item)
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text(item.headline ?? item.primaryForm ?? item.identifier)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(theme.fg(scheme))
                if let reading = item.reading, !reading.isEmpty {
                    Text(reading).font(.system(size: 14)).foregroundStyle(theme.dim(scheme))
                }
                HStack(spacing: 6) {
                    if let jlpt = item.jlpt, !jlpt.isEmpty { WordChip(text: jlpt) }
                    if let freq = item.freqRank { WordChip(text: "頻度 \(freq)") }
                    if let r = item.lastRating {
                        WordChip(text: "\(rateLabel(r))・\(item.reps ?? 0) 回", ratedColor: rateColor(r, accent: theme.accent(scheme)))
                    } else {
                        WordChip(text: "未学習")
                    }
                    if item.hasExample == 0 { WordChip(text: "例文なし") }
                    if item.status == "no_dict" { WordChip(text: "辞書なし") }
                    if item.archived == 1 { WordChip(text: "アーカイブ済み", weak: true) }
                }
                .padding(.top, 2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.vertical, 12)
        .overlay(alignment: .bottom) {
            Rectangle().fill(theme.line(scheme).opacity(0.4)).frame(height: 1)
        }
    }
}
