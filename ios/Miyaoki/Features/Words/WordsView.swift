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
            guard myGen == generation else { return }   // 検索語が変わっていたら捨てる
            if reset {
                items = page.items
            } else {
                items.append(contentsOf: page.items)
            }
            total = page.total
            onCounts(page.counts)
            loadedOnce = true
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

/// 単語一覧：検索はシステムの .searchable、種別切替は TabView のページング（システム横滑り）。
/// 行タップで詳細を下から上がる浮動シートで開く（web の弹层と同じ担当。ページ遷移にしない）。
struct WordsView: View {
    var onBack: () -> Void
    var onAsk: (WordCard) -> Void
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    @State private var query = ""
    @State private var tabIndex = 0
    @State private var counts: [String: Int] = [:]
    @State private var selectedItem: WordListItem?
    @State private var models: [String: WordListModel] = Dictionary(
        uniqueKeysWithValues: Self.kindDefs.map { ($0.0, WordListModel()) })
    @Namespace private var chipNS

    private var theme: AppTheme { themeStore.theme }

    static let kindDefs: [(String, String)] = [
        ("all", "すべて"), ("new", "未学習"), ("r1", "忘れた"), ("r2", "難しい"),
        ("r3", "できた"), ("r4", "かんたん"), ("archived", "アーカイブ"),
    ]

    private var kind: String { Self.kindDefs[tabIndex].0 }

    var body: some View {
        VStack(spacing: 0) {
            searchField
                .padding(.horizontal, 16)
                .padding(.top, 6)
            chipStrip
            TabView(selection: $tabIndex) {
                ForEach(Array(Self.kindDefs.enumerated()), id: \.offset) { idx, def in
                    WordsPage(model: models[def.0]!, kind: def.0, query: query,
                              onSelect: { selectedItem = $0 },
                              onCounts: { counts = $0 })
                        .tag(idx)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
        }
        .background(theme.bg(scheme).ignoresSafeArea())
        .subTopBar(title: "単語一覧")
        .sheet(item: $selectedItem) { item in
            WordDetailView(identifier: item.identifier, onAsk: { card in
                // シートを閉じてからチャットを開く（重ねて出すと両方残る）
                selectedItem = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { onAsk(card) }
            }, onArchivedChange: {
                Task { await models[kind]?.load(query: query, kind: kind, reset: true) { counts = $0 } }
            })
            .environment(themeStore)
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
            .presentationBackground(theme.bg(scheme))
        }
    }

    /// 検索欄：システム .searchable はフォーカス時にナビバーを取り替えてしまうため自前で置く。
    /// 形はシステム検索欄と同じガラス膠囊、頂欄の真下に密着させる（隙間を作らない）。
    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(theme.dim(scheme))
            TextField("検索（表記・読み）", text: $query)
                .font(.system(size: 16))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .submitLabel(.search)
                .accessibilityLabel("単語を検索")
        }
        .padding(.horizontal, 16)
        .frame(height: 48)
        .glassEffect(.regular, in: Capsule())
        .overlay {
            Capsule().strokeBorder(theme.line(scheme).opacity(0.55), lineWidth: 1)
        }
    }

    /// web .filter-tabs：各種別に色（--wc）を持ち、選択時はその色の20%面＋90%寄せ文字、
    /// 非選択時は8%面＋78%寄せ。面は膠囊、選択胶囊だけ matchedGeometry で滑る。
    private var chipStrip: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(Self.kindDefs.enumerated()), id: \.offset) { idx, def in
                        filterChip(index: idx, key: def.0, label: def.1)
                            .id(def.0)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 6)
            }
            .onChange(of: tabIndex) { _, idx in
                withAnimation(.easeInOut(duration: 0.28)) {
                    proxy.scrollTo(Self.kindDefs[idx].0, anchor: .center)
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

    private func filterChip(index: Int, key: String, label: String) -> some View {
        let selected = index == tabIndex
        let tint = chipColor(for: key)
        return Button {
            withAnimation(.easeInOut(duration: 0.28)) { tabIndex = index }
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
            .foregroundStyle(mixed(theme.fg(scheme), tint, selected ? 0.9 : 0.78))
            .padding(.horizontal, 13)
            .padding(.vertical, 7)
            .frame(minHeight: 38)
            .background {
                ZStack {
                    Capsule().fill(theme.card(scheme))
                    if selected {
                        Capsule().fill(tint.opacity(0.20))
                            .matchedGeometryEffect(id: "chipFill", in: chipNS)
                    } else {
                        Capsule().fill(tint.opacity(0.08))
                    }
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
    var onSelect: (WordListItem) -> Void
    var onCounts: ([String: Int]) -> Void

    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        content
            .task(id: "\(kind)|\(query)") {
                await model.load(query: query, kind: kind, reset: true, onCounts: onCounts)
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
        } else if !model.loadedOnce {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if model.items.isEmpty {
            Text("該当なし")
                .foregroundStyle(theme.dim(scheme))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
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
                .padding(.bottom, 30)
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
