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
    /// 横スクロールの位置（id ではなく点位で持つ：並び替えと offset を同一事務で付け替えられる）
    @State private var pagePosition = ScrollPosition(x: 0)
    @State private var pageWidthState: CGFloat = 0
    @State private var scrollX: CGFloat = 0
    @State private var paintProgress: Double?
    @State private var scrollPhase: ScrollPhase = .idle
    /// 落地した頁（web の .on 相当）。遷移中は旧頁のまま持ち、着色の受け渡し時に更新する。
    @State private var settledIndex = 0
    @State private var clickSwitching = false
    @State private var paintToken = UUID()
    /// ページ並び。跨タブ點擊では [現在地, 目標地, …残り]（戻り方向は逆順）に並べ替えて
    /// コンテンツを一段だけ滑らせるため一時的に変える（web の peek と同じ担当）。
    @State private var displayOrder: [Int] = [0, 1, 2, 3, 4, 5, 6]
    @State private var chipFrames: [String: CGRect] = [:]
    @State private var chipViewportFrame: CGRect = .zero
    @State private var counts: [String: Int] = [:]
    @State private var selectedItem: WordListItem?
    @State private var models: [String: WordListModel] = Dictionary(
        uniqueKeysWithValues: Self.kindDefs.map { ($0.0, WordListModel()) })
    @State private var searching = false
    @State private var keyboardFrame: CGRect?
    @FocusState private var searchFocused: Bool
    @Namespace private var searchNS

    private var theme: AppTheme { themeStore.theme }

    static let kindDefs: [(String, String)] = [
        ("all", "すべて"), ("new", "未学習"), ("r1", "忘れた"), ("r2", "難しい"),
        ("r3", "できた"), ("r4", "かんたん"), ("archived", "アーカイブ"),
    ]

    private var pageIndex: Int { max(0, min(pageID ?? 0, Self.kindDefs.count - 1)) }

    private var kind: String { Self.kindDefs[pageIndex].0 }

    /// チップ着色の連続座標（0…6、弹簧の過冲分だけ区間外へ出る）。
    /// 指が追従中（および着地の受け渡し前）はスクロール位置そのまま＝web の updateTabPaint と 1:1。
    /// 點擊／離手後の着色 tween 中は paintProgress が web の仮想進捗（跨タブ時は中間を走る側）を担う。
    private func displayedPage(pageWidth: CGFloat) -> Double {
        if let paintProgress { return paintProgress }
        guard pageWidth > 0 else { return Double(settledIndex) }
        return Double(max(0, min(scrollX / pageWidth, CGFloat(Self.kindDefs.count - 1))))
    }

    var body: some View {
        GeometryReader { geo in
            let pageWidth = geo.size.width
            // 横ページングはシステムの ScrollView。ページ内は各々縦スクロールするが、
            // 方向はシステムが切り分ける（旧 TabView と同じ担当）。contentOffset から連続進捗を取りチップ着色に回す。
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(displayOrder, id: \.self) { idx in
                        let def = Self.kindDefs[idx]
                        WordsPage(model: models[def.0]!, kind: def.0, query: query,
                                  onSelect: { selectedItem = $0 },
                                  onCounts: { counts = $0 })
                            .frame(width: pageWidth, height: geo.size.height)
                            .id(idx)
                    }
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.paging)
            .scrollPosition($pagePosition, anchor: .leading)
            .scrollEdgeEffectStyle(.soft, for: .top)
            .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { newWidth in
                let oldWidth = pageWidthState
                pageWidthState = newWidth
                // 点位は旧幅基準の数値のまま残るため、幅が変わったら落地頁のスロットへ付け直す
                if oldWidth > 0, abs(newWidth - oldWidth) > 0.5, !clickSwitching {
                    var tx = Transaction(); tx.animation = nil
                    withTransaction(tx) { pagePosition.scrollTo(x: CGFloat(settledIndex) * newWidth, y: 0) }
                }
            }
            .onScrollGeometryChange(for: CGFloat.self, of: { $0.contentOffset.x }) { _, newX in
                scrollX = newX
                guard pageWidthState > 0, !clickSwitching else { return }
                let landed = max(0, min(Int(round(newX / pageWidthState)), Self.kindDefs.count - 1))
                if scrollPhase == .idle {
                    if landed != pageIndex { pageID = landed }
                } else if (scrollPhase == .animating || scrollPhase == .decelerating), landed != pageIndex {
                    // 減速中の着地予測：半分を越えた頁を先に確定し、着色の弹簧もそこへ向ける（web は離手直後に仕上げる）
                    pageID = landed
                    if paintProgress == nil {
                        let follow = Double(max(0, min(newX / pageWidthState, CGFloat(Self.kindDefs.count - 1))))
                        startSettlePaint(to: landed, from: follow)
                    }
                }
            }
            .onScrollPhaseChange { oldPhase, newPhase in
                scrollPhase = newPhase
                switch newPhase {
                case .tracking:
                    // 新しい手勢が着色 tween を奪う：旧トークンを無効化し、並び替え中の點擊は復元する。
                    paintToken = UUID()
                    if clickSwitching {
                        var tx = Transaction(); tx.animation = nil
                        withTransaction(tx) {
                            displayOrder = Self.kindDefs.indices.map { $0 }
                            pagePosition.scrollTo(x: CGFloat(pageIndex) * pageWidthState, y: 0)
                            clickSwitching = false
                        }
                    }
                    paintProgress = nil
                case .animating, .decelerating:
                    // 離手直後：現在の進捗から最も近い頁を予測して着色だけ先行仕上げする（速度込みで外れた場合は減速中の確定で引き直す）
                    if oldPhase == .tracking || oldPhase == .interacting, !clickSwitching, paintProgress == nil, pageWidthState > 0 {
                        let follow = displayedPage(pageWidth: pageWidthState)
                        let predicted = max(0, min(Int(round(follow)), Self.kindDefs.count - 1))
                        if predicted != settledIndex {
                            pageID = predicted
                            startSettlePaint(to: predicted, from: follow)
                        }
                    }
                case .idle:
                    if paintProgress == nil, pageWidthState > 0 {
                        let landed = max(0, min(Int(round(scrollX / pageWidthState)), Self.kindDefs.count - 1))
                        pageID = landed
                        settledIndex = landed
                    }
                case .interacting:
                    break
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .safeAreaBar(edge: .top, alignment: .leading, spacing: 0) {
                chipStrip(pageWidth: pageWidth)
            }
            .overlay(alignment: .bottomTrailing) {
                searchOverlay()
                    .padding(.horizontal, 20)
                    .padding(.bottom, 16)
                    .offset(y: searching ? -keyboardOffset(containerBottom: geo.frame(in: .global).maxY) : 0)
            }
        }
        .ignoresSafeArea(.keyboard)
        .background(theme.bg(scheme).ignoresSafeArea())
        .subTopBar(title: "単語一覧")
        .task { await preloadAll() }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)
            .merge(with: NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification))) { note in
            guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
            keyboardFrame = frame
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
    private func searchOverlay() -> some View {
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

    private func keyboardOffset(containerBottom: CGFloat) -> CGFloat {
        guard let keyboardFrame, keyboardFrame.minY < containerBottom else { return 0 }
        return containerBottom - keyboardFrame.minY + 80
    }

    // MARK: - Filter chips

    private func chipStrip(pageWidth: CGFloat) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(Self.kindDefs.enumerated()), id: \.offset) { idx, def in
                        filterChip(index: idx, key: def.0, label: def.1,
                                   progress: displayedPage(pageWidth: pageWidth))
                            .id(def.0)
                            .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { frame in
                                chipFrames[def.0] = frame
                            }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 6)
            }
            .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { frame in
                chipViewportFrame = frame
            }
            .onChange(of: pageID) { _, newID in
                guard let idx = newID, Self.kindDefs.indices.contains(idx) else { return }
                scrollChipIntoView(idx, proxy: proxy)
                // 横滑りの離手後（減速中）の着色だけ web の finishFilterSwipe と同じ弹簧で仕上げる：
                // 380ms・easeOutBack 係数 1.4 の過冲で目標を抜けて戻る。追従中は scrollX のまま（1:1）。
                // pageID が追従中に先に切り替わった場合はここで発火せず、着地までスクロール位置に追従する。
                guard !clickSwitching, scrollPhase != .tracking, paintProgress == nil else { return }
                let from = displayedPage(pageWidth: pageWidth)
                if abs(from - Double(idx)) > 0.001 {
                    startSettlePaint(to: idx, from: from)
                } else {
                    settledIndex = idx
                }
            }
        }
    }

    /// 目標チップがバー外なら最小限だけ入れる（web の startPeekPrefetch と同じく中央揃えにはしない）。
    private func scrollChipIntoView(_ idx: Int, proxy: ScrollViewProxy) {
        let key = Self.kindDefs[idx].0
        guard let chip = chipFrames[key], chipViewportFrame.width > 0 else {
            withAnimation(.easeInOut(duration: 0.28)) { proxy.scrollTo(key, anchor: .center) }
            return
        }
        let anchor: UnitPoint
        if chip.maxX > chipViewportFrame.maxX - 14 {
            anchor = .trailing
        } else if chip.minX < chipViewportFrame.minX + 14 {
            anchor = .leading
        } else {
            return
        }
        withAnimation(.easeInOut(duration: 0.28)) { proxy.scrollTo(key, anchor: anchor) }
    }

    /// 横滑り離手後の着色仕上げ（web の tweenTabPaint(spring: true)、380ms）。
    /// 減速中に目標頁がさらに切り替わったら現在の着色位置から引き直す。
    private func startSettlePaint(to target: Int, from: Double) {
        let token = UUID()
        paintToken = token
        paintProgress = from
        withAnimation(Self.paintSpring(duration: 0.38)) { paintProgress = Double(target) }
        Task { @MainActor in
            var currentTarget = target
            while true {
                try? await Task.sleep(for: .milliseconds(380))
                guard paintToken == token else { return }
                if pageIndex == currentTarget {
                    settledIndex = currentTarget
                    paintProgress = nil
                    return
                }
                currentTarget = pageIndex
                withAnimation(Self.paintSpring(duration: 0.38)) { paintProgress = Double(currentTarget) }
            }
        }
    }

    /// web の easeOutBack（係数 1.4、過冲約 7%）に合わせた bezier。--ease-overshoot(1.56) は約 10% 過冲で強すぎる。
    private static func paintSpring(duration: Double) -> Animation {
        .timingCurve(0.34, 1.45, 0.64, 1, duration: duration)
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
    /// fill の平行移動は全チップ共通で `進捗 − 自分の位置`（web の入場→退出の二区間を一本化した形）：
    /// 現在地は重なりの端から退色し、目標・中間は同じ方向に入って抜けていく。方向で符号を分岐させない。
    private func filterChip(index: Int, key: String, label: String, progress: Double) -> some View {
        let selected = index == settledIndex
        let tint = chipColor(for: key)
        // bar-chip-bg = card 90%（ページ底上に合成した実色）。底=wc8%混色、fill=wc20%混色。
        let barBase = mixed(theme.bg(scheme), theme.card(scheme), 0.90)
        let baseColor = mixed(barBase, tint, 0.08)
        let fillColor = mixed(barBase, tint, 0.20)
        return Button {
            selectFilter(index)
        } label: {
            FilterChipLabel(progress: progress, index: index, label: label,
                            count: counts[key] ?? 0, selected: selected,
                            baseColor: baseColor, fillColor: fillColor,
                            fgLit: mixed(theme.fg(scheme), tint, 0.9),
                            fgBase: mixed(theme.fg(scheme), tint, 0.78))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }

    /// web の clickFilterSwitch → finishFilterSwipe：コンテンツは一段だけ滑り（strip は
    /// --ease-out-strong で tweenMs）、着色だけ仮想進捗で中間チップを走る。跨タブ時は
    /// 目標を一段先に並べて一段分のアニメにし、着地で並びを戻す（表示頁は同一なので受け渡しで閃かない）。
    /// 時長は距離で延ばす（405ms＋跨距 80ms、上限 685ms）。
    private func selectFilter(_ index: Int) {
        guard !clickSwitching, paintProgress == nil, scrollPhase != .tracking, pageWidthState > 0, index != pageIndex else { return }
        let origin = pageIndex
        let dist = abs(index - origin)
        let step = index > origin ? 1 : -1
        let totalMs = min(685, 405 + max(0, dist - 1) * 80)
        let tweenSec = Double(totalMs - 25) / 1000
        let token = UUID()
        paintToken = token
        clickSwitching = true
        paintProgress = Double(origin)
        // コンテンツの行き先はスロット座標（跨タブ時は一段先のスロット、一段點擊は通常座標）
        let targetSlotX: CGFloat = dist > 1 ? (step > 0 ? pageWidthState : 0) : CGFloat(index) * pageWidthState
        let startAnimations = {
            withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: tweenSec)) {
                pagePosition.scrollTo(x: targetSlotX, y: 0)
                pageID = index
            }
            let paintAnimation: Animation = dist > 1
                ? Self.paintSpring(duration: tweenSec)
                : .timingCurve(0.22, 1, 0.36, 1, duration: tweenSec)
            withAnimation(paintAnimation) { paintProgress = Double(index) }
        }
        if dist > 1 {
            let rest = Self.kindDefs.indices.filter { $0 != origin && $0 != index }
            let originSlotX: CGFloat = step > 0 ? 0 : pageWidthState
            var tx = Transaction(); tx.animation = nil
            withTransaction(tx) {
                displayOrder = step > 0 ? [origin, index] + rest : [index, origin] + rest
                pagePosition.scrollTo(x: originSlotX, y: 0)
            }
            DispatchQueue.main.async {
                guard paintToken == token else { return }
                startAnimations()
            }
        } else {
            startAnimations()
        }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(totalMs))
            guard paintToken == token else { return }
            var tx = Transaction(); tx.animation = nil
            withTransaction(tx) {
                displayOrder = Self.kindDefs.indices.map { $0 }
                pagePosition.scrollTo(x: CGFloat(index) * pageWidthState, y: 0)
                settledIndex = index
                paintProgress = nil
            }
            clickSwitching = false
        }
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

/// チップのラベル＋底色。進捗を Animatable データとして持ち、fill の平行移動と文字色を
/// 親の進捗から毎フレーム再計算する。こうしないと SwiftUI は各チップの offset を
/// 旧値→新値で個別に補間してしまい、跨タブ時に全膠囊が同期して同じ行程を走って見える
/// （web が rAF で paintTabFills を逐帧再計算するのと同じ担当をここで担う）。
private struct FilterChipLabel: View, Animatable {
    var progress: Double
    var index: Int
    var label: String
    var count: Int
    var selected: Bool
    var baseColor: Color
    var fillColor: Color
    var fgLit: Color
    var fgBase: Color

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        let shift = CGFloat(max(-1, min(progress - Double(index), 1)))
        let lit = (1 - abs(progress - Double(index))) > 0.5
        HStack(spacing: 0) {
            Text(label)
            Text("\(count)")
                .font(.system(size: 12))
                .opacity(selected ? 0.8 : 0.68)
                .monospacedDigit()
                .padding(.leading, 6)
        }
        .fixedSize(horizontal: true, vertical: false)
        .font(.system(size: 13, weight: selected ? .semibold : .medium))
        .foregroundStyle(lit ? fgLit : fgBase)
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
                }
                .clipShape(Capsule())
            }
        }
        .contentShape(Capsule())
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
                .padding(.top, 6)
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
