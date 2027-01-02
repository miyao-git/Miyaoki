import SwiftUI

/// 学習記録：学習日ごとに降順・漸進ロード（/api/activity）。
struct ActivityView: View {
    var onBack: () -> Void
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    @State private var days: [ActivityDay] = []
    @State private var total = 0
    @State private var nextOffset = 0
    @State private var loading = false
    @State private var loadedOnce = false
    @State private var errorMessage: String?

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        VStack(spacing: 0) {
                        content
        }
        .background(theme.bg(scheme).ignoresSafeArea())
        .subTopBar(title: "学習記録")
        .task { if !loadedOnce { await load(reset: true) } }
    }

    @ViewBuilder
    private var content: some View {
        if let errorMessage, days.isEmpty {
            VStack(spacing: 12) {
                Text(errorMessage).foregroundStyle(AppTheme.bad)
                Button("再読み込み") { Task { await load(reset: true) } }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if !loadedOnce {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if days.isEmpty {
            Text("まだ記録がありません")
                .foregroundStyle(theme.dim(scheme))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("記録のある日 \(total) 日")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.dim(scheme))
                        .padding(.bottom, 6)
                    ForEach(days) { day in
                        dayRow(day)
                        if day.id == days.last?.id {
                            sentinel
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 4)
                .padding(.bottom, 30)
            }
            .scrollEdgeEffectStyle(.soft, for: .top)
        }
    }

    private var sentinel: some View {
        Group {
            if nextOffset < total {
                HStack { Spacer(); ProgressView(); Spacer() }.padding(.vertical, 18)
            }
        }
        .onAppear { Task { await loadMore() } }
    }

    private func dayRow(_ d: ActivityDay) -> some View {
        let parts = d.date.split(separator: "-").compactMap { Int($0) }
        let weekday = parts.count == 3 ? weekdayLabel(year: parts[0], month: parts[1], day: parts[2]) : ""
        let minutes = (d.durationMs ?? 0) / 60000
        let duration = (d.durationN ?? 0) > 0 ? (minutes >= 1 ? "学習時間 約 \(minutes) 分" : "学習時間 1 分未満") : nil
        let modeOrder = ["kanji", "reading", "audio"]
        let modeLabels = ["kanji": "漢字", "reading": "読み", "audio": "聴解", "cloze": "穴埋め"]
        let modeText = (modeOrder.filter { d.byMode?[$0] != nil } + (d.byMode?.keys.filter { !modeOrder.contains($0) }.sorted() ?? []))
            .compactMap { k -> String? in
                guard let n = d.byMode?[k] else { return nil }
                return "\(modeLabels[k] ?? k) \(n)"
            }
            .joined(separator: "・")

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(parts.count == 3 ? "\(parts[0])年\(parts[1])月\(parts[2])日（\(weekday)）" : d.date)
                    .font(.system(size: 16, weight: .semibold))
                if isToday(d.date) {
                    Text("今日")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(theme.accent(scheme))
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .overlay { Capsule().strokeBorder(theme.accent(scheme), lineWidth: 1) }
                }
            }
            HStack(spacing: 18) {
                stat(value: d.distinctWords ?? 0, label: "学習した単語")
                stat(value: d.newWords ?? 0, label: "新規")
                stat(value: d.existingWords ?? 0, label: "復習")
                Spacer(minLength: 0)
            }
            HStack(spacing: 12) {
                ForEach(1...4, id: \.self) { r in
                    if let n = d.byRating?["\(r)"] {
                        HStack(spacing: 4) {
                            Circle().fill(rateColor(r, accent: theme.accent(scheme))).frame(width: 8, height: 8)
                            Text("\(rateLabel(r)) \(n)").font(.system(size: 13)).foregroundStyle(theme.dim(scheme))
                        }
                    }
                }
            }
            if !modeText.isEmpty || duration != nil {
                HStack(spacing: 10) {
                    if !modeText.isEmpty {
                        Text(modeText).font(.system(size: 13)).foregroundStyle(theme.dim(scheme))
                    }
                    if let duration {
                        Text(duration).font(.system(size: 13)).foregroundStyle(theme.dim(scheme))
                    }
                }
            }
        }
        .padding(.vertical, 14)
        .overlay(alignment: .bottom) {
            Rectangle().fill(theme.line(scheme).opacity(0.4)).frame(height: 1)
        }
    }

    private func stat(value: Int, label: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("\(value)").font(.system(size: 18, weight: .semibold)).monospacedDigit()
            Text(label).font(.system(size: 11)).foregroundStyle(theme.dim(scheme))
        }
    }

    private func weekdayLabel(year: Int, month: Int, day: Int) -> String {
        guard let date = Calendar(identifier: .gregorian).date(from: DateComponents(year: year, month: month, day: day)) else { return "" }
        let symbols = ["日", "月", "火", "水", "木", "金", "土"]
        return symbols[Calendar(identifier: .gregorian).component(.weekday, from: date) - 1]
    }

    private func isToday(_ dateString: String) -> Bool {
        // 学習日はサーバー口径（activity_end）だが、一覧側では自然日で当日のバッジを付ける近似
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM-dd"
        fmt.locale = Locale(identifier: "en_US_POSIX")
        return fmt.string(from: Date()) == dateString
    }

    private func load(reset: Bool) async {
        guard !loading else { return }
        loading = true
        do {
            let page: ActivityPage = try await APIClient.get("/api/activity?offset=\(reset ? 0 : nextOffset)&limit=30")
            if reset { days = page.days } else { days.append(contentsOf: page.days) }
            total = page.total
            nextOffset = page.nextOffset
            loadedOnce = true
            errorMessage = nil
        } catch {
            if days.isEmpty {
                errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
            }
        }
        loading = false
    }

    private func loadMore() async {
        guard !loading, loadedOnce, nextOffset < total else { return }
        await load(reset: false)
    }
}
