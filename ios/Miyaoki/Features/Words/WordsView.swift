import SwiftUI

/// 単語一覧：検索 + フィルタ + 漸進ロード。行タップで詳細を下から上がる浮動シートで開く
/// （web の弹层と同じ担当。ページ遷移にしない）。
struct WordsView: View {
    var onBack: () -> Void
    var onAsk: (WordCard) -> Void
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    @State private var query = ""
    @State private var kind = "all"
    @State private var items: [WordListItem] = []
    @State private var total = 0
    @State private var counts: [String: Int] = [:]
    @State private var loading = false
    @State private var loadedOnce = false
    @State private var errorMessage: String?
    @State private var selectedItem: WordListItem?
    @Namespace private var chipNS

    private var theme: AppTheme { themeStore.theme }

    private var tabs: [(String, String)] {
        [("all", "すべて"), ("new", "未学習"), ("r1", "忘れた"), ("r2", "難しい"),
         ("r3", "できた"), ("r4", "かんたん"), ("archived", "アーカイブ")]
    }

    var body: some View {
        VStack(spacing: 0) {

            searchField
                .padding(.horizontal, 20)

            ScrollViewReader { stripProxy in
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(tabs, id: \.0) { key, label in
                            filterChip(key: key, label: label)
                                .id(key)
                        }
                    }
                    .padding(.horizontal, 20)
                    .padding(.vertical, 10)
                }
                .onChange(of: kind) { _, newKind in
                    withAnimation(.easeInOut(duration: 0.28)) { stripProxy.scrollTo(newKind, anchor: .center) }
                }
            }

            content
                .tabSwipeSwitch(canPrev: kindIndex > 0, canNext: kindIndex < tabs.count - 1) { dir in
                    selectKind(tabs[kindIndex + dir].0)
                }
        }
        .background(theme.bg(scheme).ignoresSafeArea())
        .subTopBar(title: "単語一覧")
        .task { await load(reset: true) }
        .onChange(of: query) { _, _ in
            Task { await load(reset: true) }
        }
        .sheet(item: $selectedItem) { item in
            WordDetailView(identifier: item.identifier, onAsk: { card in
                // シートを閉じてからチャットを開く（重ねて出すと両方残る）
                selectedItem = nil
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { onAsk(card) }
            }, onArchivedChange: {
                Task { await load(reset: true) }
            })
            .environment(themeStore)
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
            .presentationBackground(theme.bg(scheme))
        }
    }

    private var searchField: some View {
        TextField("検索（表記・読み）", text: $query)
            .font(.system(size: 16))
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled(true)
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(theme.card2(scheme), in: Squircle(cornerRadius: Radius.md))
            .overlay { Squircle(cornerRadius: Radius.md).strokeBorder(theme.line(scheme), lineWidth: 1) }
            .accessibilityLabel("単語を検索")
    }

    private func filterChip(key: String, label: String) -> some View {
        let selected = kind == key
        let count = counts[key] ?? 0
        return Button {
            selectKind(key)
        } label: {
            HStack(spacing: 4) {
                Text(label)
                Text("\(count)").foregroundStyle(theme.dim(scheme))
            }
            .font(.system(size: 14, weight: selected ? .semibold : .regular))
            .foregroundStyle(selected ? .white : theme.fg(scheme))
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background {
                ZStack {
                    Capsule().fill(theme.card2(scheme))
                    if selected {
                        Capsule().fill(theme.accent(scheme))
                            .matchedGeometryEffect(id: "chipFill", in: chipNS)
                    }
                }
            }
            .overlay { Capsule().strokeBorder(selected ? Color.clear : theme.line(scheme), lineWidth: 1) }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }

    @ViewBuilder
    private var content: some View {
        if let errorMessage, items.isEmpty {
            VStack(spacing: 12) {
                Text(errorMessage).foregroundStyle(AppTheme.bad)
                Button("再読み込み") { Task { await load(reset: true) } }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if !loadedOnce {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if items.isEmpty {
            Text("該当なし")
                .foregroundStyle(theme.dim(scheme))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(items) { item in
                        row(item)
                        if item.identifier == items.last?.identifier {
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
        }
    }

    private var sentinel: some View {
        Group {
            if items.count < total {
                HStack { Spacer(); ProgressView(); Spacer() }.padding(.vertical, 18)
            }
        }
        .onAppear { Task { await loadMoreIfNeeded() } }
    }

    private func row(_ item: WordListItem) -> some View {
        // 発音ボタンはリンクの外に置く（内包すると行全体の遷移が効かなくなる）
        HStack(alignment: .top, spacing: 8) {
            Button {
                selectedItem = item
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
        }
        .padding(.vertical, 12)
        .overlay(alignment: .bottom) {
            Rectangle().fill(theme.line(scheme).opacity(0.4)).frame(height: 1)
        }
    }

    private var kindIndex: Int {
        tabs.firstIndex(where: { $0.0 == kind }) ?? 0
    }

    private func selectKind(_ key: String) {
        withAnimation(.easeInOut(duration: 0.28)) { kind = key }
        Task { await load(reset: true) }
    }

    private func load(reset: Bool) async {
        guard !loading || reset else { return }
        if reset {
            loading = true
            errorMessage = nil
        }
        let offset = reset ? 0 : items.count
        do {
            let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
            let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
            let page: WordListPage = try await APIClient.get("/api/words?q=\(encoded)&kind=\(kind)&limit=50&offset=\(offset)")
            if reset {
                items = page.items
            } else {
                items.append(contentsOf: page.items)
            }
            total = page.total
            counts = page.counts
            loadedOnce = true
        } catch {
            if items.isEmpty {
                errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
            }
        }
        loading = false
    }

    private func loadMoreIfNeeded() async {
        guard !loading, items.count < total else { return }
        await load(reset: false)
    }
}
