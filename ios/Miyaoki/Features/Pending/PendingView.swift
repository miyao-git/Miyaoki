import SwiftUI

/// 補充待ち：辞書なし / 例文なし の一覧と手動補充（/api/pending, /api/manual）。
struct PendingView: View {
    var onBack: () -> Void
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    @State private var kind = "no_dict"
    @State private var items: [PendingItem] = []
    @State private var total = 0
    @State private var counts: [String: Int] = [:]
    @State private var loading = false
    @State private var loadedOnce = false
    @State private var errorMessage: String?
    @State private var editing: PendingItem?

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        VStack(spacing: 0) {

            HStack(spacing: 8) {
                filterChip(key: "no_dict", label: "辞書なし")
                filterChip(key: "no_example", label: "例文なし")
                Spacer()
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 6)

            content
                .tabSwipeSwitch(canPrev: kind == "no_example", canNext: kind == "no_dict") { dir in
                    kind = dir > 0 ? "no_example" : "no_dict"
                    Task { await load(reset: true) }
                }
        }
        .background(theme.bg(scheme).ignoresSafeArea())
        .subTopBar(title: "補充待ち")
        .task { await load(reset: true) }
        .sheet(item: $editing) { item in
            ManualEditView(item: item) {
                Task { await load(reset: true) }
            }
        }
    }

    private func filterChip(key: String, label: String) -> some View {
        let selected = kind == key
        return Button {
            kind = key
            Task { await load(reset: true) }
        } label: {
            HStack(spacing: 4) {
                Text(label)
                Text("\(counts[key] ?? 0)").foregroundStyle(selected ? Color.white.opacity(0.75) : theme.dim(scheme))
            }
            .font(.system(size: 14, weight: selected ? .semibold : .regular))
            .foregroundStyle(selected ? .white : theme.fg(scheme))
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(Capsule().fill(selected ? theme.accent(scheme) : theme.card2(scheme)))
            .overlay { Capsule().strokeBorder(selected ? Color.clear : theme.line(scheme), lineWidth: 1) }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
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
            Text("補充待ちはありません")
                .foregroundStyle(theme.dim(scheme))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(items) { item in
                        row(item)
                    }
                    if items.count < total {
                        HStack { Spacer(); ProgressView(); Spacer() }
                            .padding(.vertical, 18)
                            .onAppear { Task { await loadMore() } }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 30)
            }
            .scrollEdgeEffectStyle(.soft, for: .top)
        }
    }

    private func row(_ item: PendingItem) -> some View {
        Button { editing = item } label: {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.headline ?? item.primaryForm ?? item.identifier)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(theme.fg(scheme))
                    if let reading = item.reading, !reading.isEmpty {
                        Text(reading).font(.system(size: 14)).foregroundStyle(theme.dim(scheme))
                    }
                    HStack(spacing: 6) {
                        if item.status == "no_dict" { WordChip(text: "辞書なし") }
                        if item.hasExample == 0 { WordChip(text: "例文なし") }
                        if item.manual?.isEmpty == false { WordChip(text: "手動済み") }
                    }
                    .padding(.top, 2)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(theme.dim(scheme))
                    .padding(.top, 4)
            }
            .contentShape(Rectangle())
            .padding(.vertical, 12)
        }
        .buttonStyle(.plain)
        .overlay(alignment: .bottom) {
            Rectangle().fill(theme.line(scheme).opacity(0.4)).frame(height: 1)
        }
    }

    private func load(reset: Bool) async {
        guard !loading else { return }
        loading = true
        let offset = reset ? 0 : items.count
        do {
            let page: PendingPage = try await APIClient.get("/api/pending?kind=\(kind)&limit=100&offset=\(offset)")
            if reset { items = page.items } else { items.append(contentsOf: page.items) }
            total = page.total
            counts = page.counts
            loadedOnce = true
            errorMessage = nil
        } catch {
            if items.isEmpty {
                errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
            }
        }
        loading = false
    }

    private func loadMore() async {
        guard !loading, items.count < total else { return }
        await load(reset: false)
    }
}

/// 手動補充フォーム：辞書なしの語は中国語/日本語の意味も、例文だけの語は例文だけ出す。
private struct ManualEditView: View {
    var item: PendingItem
    var onSaved: () -> Void

    @Environment(\.dismiss) var dismiss
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    @State private var zhText = ""
    @State private var jpnText = ""
    @State private var exText = ""
    @State private var saving = false
    @State private var errorMessage: String?

    private var theme: AppTheme { themeStore.theme }
    private var needDef: Bool { item.status != "ok" }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(item.headline ?? item.primaryForm ?? item.identifier)
                        .font(.system(size: 17, weight: .semibold))
                    if let reading = item.reading, !reading.isEmpty {
                        Text(reading).foregroundStyle(theme.dim(scheme))
                    }
                }
                if needDef {
                    Section("中国語の意味（1 行 1 件）") {
                        TextField("zh", text: $zhText, axis: .vertical).lineLimit(2...6)
                    }
                    Section("日本語の意味（1 行 1 件）") {
                        TextField("日本語の意味", text: $jpnText, axis: .vertical).lineLimit(2...6)
                    }
                }
                Section("例文（1 行 1 件）") {
                    TextField("例文", text: $exText, axis: .vertical).lineLimit(2...6)
                }
                if let errorMessage {
                    Section {
                        Text(errorMessage).foregroundStyle(AppTheme.bad)
                    }
                }
            }
            .navigationTitle("内容を追加")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("キャンセル") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button { Task { await save() } } label: {
                        if saving { ProgressView() } else { Text("保存") }
                    }
                    .disabled(saving)
                }
            }
            .onAppear { prefill() }
        }
    }

    private func prefill() {
        guard let m = item.manual else { return }
        zhText = (m.senses ?? []).map { ($0.zh ?? []).joined(separator: "；") }.joined(separator: "\n")
        jpnText = (m.jpnDefs ?? []).map(\.text).joined(separator: "\n")
        exText = (m.examples ?? []).map(\.ja).joined(separator: "\n")
    }

    private func lines(_ text: String) -> [String] {
        text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    private func save() async {
        guard !saving else { return }
        saving = true
        defer { saving = false }
        do {
            let _: OkResponse = try await APIClient.post("/api/manual", body: ManualRequest(
                identifier: item.identifier,
                senses: needDef ? lines(zhText) : [],
                jpnDefs: needDef ? lines(jpnText) : [],
                examples: lines(exText)
            ))
            onSaved()
            dismiss()
        } catch {
            errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }
}
