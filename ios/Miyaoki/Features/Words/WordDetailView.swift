import SwiftUI

/// 単語詳細（/api/word/{id}）：精査用なので分段注音込みで全層を一度に出す。
/// 背詞ページの見出し（B案+読み行）とは違い、こちらは ruby で逐段対応を見せる（web 詳細弹层と同じ担当）。
/// 一覧からの浮動シートとして出す（presentationDetents は呼び出し側＝WordsView が付ける）。
struct WordDetailView: View {
    var identifier: String
    var onAsk: (WordCard) -> Void
    var onArchivedChange: (() -> Void)?

    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme
    @Environment(\.dismiss) var dismiss

    @State private var card: WordCard?
    @State private var errorMessage: String?
    @State private var showArchiveConfirm = false
    @State private var busyArchive = false

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(card?.headline ?? card?.primaryForm ?? "")
                    .font(.system(size: 17, weight: .semibold))
                    .lineLimit(1)
                Spacer(minLength: 0)
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(theme.dim(scheme))
                        .frame(width: 38, height: 38)
                        .contentShape(Circle())
                        .glassEffect(.regular.interactive(), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("閉じる")
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 10)
            .background(theme.bg(scheme))

            Group {
                if let card {
                    content(card)
                } else if let errorMessage {
                    VStack(spacing: 14) {
                        Text(errorMessage).foregroundStyle(AppTheme.bad)
                        Button("再読み込み") { Task { await load() } }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .background(theme.bg(scheme))
            .task { await load() }
            .alert("アーカイブしますか？", isPresented: $showArchiveConfirm) {
                Button("キャンセル", role: .cancel) {}
                Button(card?.archived == true ? "復元" : "アーカイブ") { Task { await toggleArchive() } }
            } message: {
                Text("\(card?.headline ?? card?.primaryForm ?? "") を学習セットから外します。単語一覧から復元できます。")
            }
        }
    }

    private func load() async {
        do {
            card = try await APIClient.get("/api/word/\(identifier)")
            errorMessage = nil
        } catch {
            errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }

    private func toggleArchive() async {
        guard let card, !busyArchive else { return }
        busyArchive = true
        defer { busyArchive = false }
        do {
            let _: OkResponse = try await APIClient.post(
                "/api/word/\(identifier)/archive", body: ArchiveRequest(archived: card.archived != true))
            await load()
            onArchivedChange?()
        } catch {
            errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }

    @ViewBuilder
    private func content(_ c: WordCard) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                head(c)
                meta(c)
                if !c.examples.isEmpty {
                    divider()
                    examples(c)
                }
                if !c.jpnDefs.isEmpty {
                    divider()
                    jpn(c)
                }
                if !c.senses.isEmpty {
                    divider()
                    zh(c)
                }
                actions(c)
                    .padding(.top, 22)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.top, 16)
            .padding(.bottom, 32)
        }
    }

    private func divider() -> some View {
        Rectangle().fill(theme.line(scheme).opacity(0.45)).frame(height: 1).padding(.top, 10)
    }

    @ViewBuilder
    private func head(_ c: WordCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(c.primaryForm)
                .font(.system(size: 34, weight: .semibold))
            HStack(spacing: 2) {
                if let reading = c.reading, !reading.isEmpty {
                    Text(reading).font(.system(size: 17)).foregroundStyle(theme.dim(scheme))
                }
                if let audio = c.audio {
                    speakerButton { AudioService.shared.play(path: audio) }
                }
            }
            .padding(.top, 6)
            if !c.variantForms.isEmpty {
                Text(c.variantForms.joined(separator: "・"))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(theme.dim(scheme))
                    .padding(.top, 4)
            }
            // 分段注音：拼合が primary_form と一致するときだけ（背詞ページの見出しと分担）
            if !c.ruby.isEmpty, c.ruby.map(\.t).joined() == c.primaryForm {
                RubyLine(segments: c.ruby)
                    .padding(.top, 10)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func meta(_ c: WordCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(c.altReadings, id: \.r) { alt in
                HStack(spacing: 2) {
                    Text(alt.r).font(.system(size: 17)).foregroundStyle(theme.dim(scheme))
                    if let audio = alt.audio {
                        speakerButton { AudioService.shared.play(path: audio) }
                    }
                }
            }
            HStack(spacing: 6) {
                if let jlpt = c.jlpt, !jlpt.isEmpty { WordChip(text: jlpt) }
                if let freq = c.freqRank { WordChip(text: "頻度 \(freq)") }
                WordChip(text: c.isNew ? "新規" : "学習 \(c.reps) 回")
                if c.archived { WordChip(text: "アーカイブ済み", weak: true) }
            }
            .padding(.top, 6)
        }
        .padding(.top, 14)
    }

    @ViewBuilder
    private func examples(_ c: WordCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SectionTitle(title: "例文").padding(.top, 18)
            ForEach(Array(c.examples.enumerated()), id: \.offset) { i, e in
                HStack(alignment: .top, spacing: 4) {
                    Text(marked(e))
                        .font(.system(size: 17))
                        .lineSpacing(5)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let audio = e.audio {
                        speakerButton { AudioService.shared.play(path: audio) }
                    }
                }
                .padding(.top, i == 0 ? 0 : 14)
            }
        }
    }

    private func marked(_ e: Example) -> AttributedString {
        var out = AttributedString(e.ja)
        if let matched = e.matched, !matched.isEmpty, let range = out.range(of: matched) {
            out[range].foregroundColor = theme.mark(scheme)
            out[range].font = .system(size: 17, weight: .semibold)
        }
        return out
    }

    @ViewBuilder
    private func jpn(_ c: WordCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SectionTitle(title: "日本語の意味").padding(.top, 18)
            ForEach(Array(c.jpnDefs.enumerated()), id: \.offset) { i, d in
                HStack(alignment: .top, spacing: 4) {
                    Text("\(i + 1).")
                        .font(.system(size: 17))
                        .foregroundStyle(theme.dim(scheme))
                        .padding(.top, d.tokens == nil ? 0 : 14)
                    TokenRubyView(def: d).font(.system(size: 17))
                }
                .padding(.top, i == 0 ? 0 : 8)
            }
        }
    }

    @ViewBuilder
    private func zh(_ c: WordCard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SectionTitle(title: "中国語の意味").padding(.top, 18)
            ForEach(Array(c.senses.enumerated()), id: \.offset) { i, s in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(i + 1).").font(.system(size: 17)).foregroundStyle(theme.dim(scheme))
                    ForEach(s.pos ?? [], id: \.self) { p in
                        Text(p).font(.system(size: 13)).foregroundStyle(theme.dim(scheme))
                    }
                    Text((s.zh ?? []).joined(separator: "；")).font(.system(size: 17)).lineSpacing(5)
                }
                .padding(.top, i == 0 ? 0 : 10)
                if let note = s.note, !note.isEmpty {
                    Text(note).font(.system(size: 13)).foregroundStyle(AppTheme.warn)
                }
            }
            if let extras = c.extras, extras.hasContent {
                DisclosureGroup {
                    Text(extrasText(extras))
                        .font(.system(size: 14))
                        .lineSpacing(6)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 8)
                } label: {
                    Text("もっと見る（使い分け・自他・対訳）")
                        .font(.system(size: 15))
                        .foregroundStyle(theme.dim(scheme))
                }
                .tint(theme.dim(scheme))
                .padding(.top, 12)
            }
        }
    }

    private func extrasText(_ ex: Extras) -> String {
        var lines: [String] = []
        if let v = ex.variantNote {
            for f in v.forms ?? [] { lines.append("表記 \(f.form)：\(f.note ?? "")") }
            if let rec = v.recommend { lines.append("推奨 \(rec)") }
        }
        for p in ex.verbPairs ?? [] {
            lines.append("自他 \(p.viDisplay ?? "")（\(p.viExample ?? "")）／\(p.vtDisplay ?? "")（\(p.vtExample ?? "")）\(p.note.map { "\n\($0)" } ?? "")")
        }
        if let rel = ex.relations {
            for it in rel.items ?? [] {
                lines.append("類義 \(it.word)\(it.reading.map { "（\($0)）" } ?? "")\(it.formality.map { "[\($0)]" } ?? "")：\(it.note ?? "")")
            }
            if let s = rel.summary { lines.append("まとめ：\(s)") }
        }
        for x in ex.contrast ?? [] {
            lines.append("対訳 「\(x.cn ?? "")」→ \(x.ja ?? "")\(x.reading.map { "（\($0)）" } ?? "")\(x.register.map { "[\($0)]" } ?? "")：\(x.note ?? "")\(x.collocation.map { "\n連語：\($0)" } ?? "")")
        }
        return lines.joined(separator: "\n\n")
    }

    @ViewBuilder
    private func actions(_ c: WordCard) -> some View {
        HStack(spacing: 10) {
            Button {
                onAsk(c)
            } label: {
                Label("AIに質問", systemImage: "bubble.left.and.bubble.right")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity).frame(height: 48)
                    .contentShape(Squircle(cornerRadius: Radius.md))
            }
            .buttonStyle(.glassProminent)
            .tint(theme.accent(scheme))
            Button {
                showArchiveConfirm = true
            } label: {
                ZStack {
                    if busyArchive { ProgressView() } else {
                        Text(c.archived ? "復元" : "アーカイブ")
                            .font(.system(size: 15, weight: .semibold))
                    }
                }
                .frame(maxWidth: .infinity).frame(height: 48)
                .contentShape(Squircle(cornerRadius: Radius.md))
            }
            .buttonStyle(.glass)
            .disabled(busyArchive)
        }
    }

    private func speakerButton(action: @escaping () -> Void) -> some View {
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
}

/// 分段注音行（精査用）：読みのある断片の上に小さく読み
private struct RubyLine: View {
    var segments: [RubySegment]

    var body: some View {
        RubySegmentsView(segments: segments)
    }
}
