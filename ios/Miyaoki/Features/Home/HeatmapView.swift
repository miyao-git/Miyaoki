import SwiftUI

struct HeatPoint: Codable, Equatable {
    var d: String
    var n: Int
}

/// 首页热力图（直近26週・每天学んだ単語数）：格子の深さで量を示し、整块点按進学習記録。
/// 网页版 home.js heatmapHTML と同じ切り口（182 日窓・月初ラベルは 3 週以上間隔・今日を強調）。
struct HeatmapView: View {
    var activity: [HeatPoint]
    var activityEnd: String
    var activeDays: Int?
    var onTap: () -> Void

    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    private var theme: AppTheme { themeStore.theme }

    private struct Cell {
        var level: Int
        var isFuture: Bool
        var isToday: Bool
    }

    private var data: (weeks: [[Cell]], monthLabels: [Int: String], rowWeekdays: [Int], total: Int, streak: Int) {
        Self.build(activity: activity, endString: activityEnd)
    }

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("学習記録")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(theme.fg(scheme))
                    Spacer()
                    Text("直近26週・\(data.total)語")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.dim(scheme))
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(theme.dim(scheme))
                }
                grid
                HStack {
                    Text("累計 \(activeDays ?? 0)日 ・ 最大連続 \(data.streak)日")
                        .font(.system(size: 12))
                        .foregroundStyle(theme.dim(scheme))
                    Spacer()
                    legend
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("直近26週で\(data.total)語を学習")
        .accessibilityHint("タップで学習記録を開く")
    }

    /// web .heat-inner と同じ切り方：内幅は最大460、曜日レールは16幅の列＋隙間3、26列（セルは端数切り捨てせず整幅に分配）。
    private var heatCell: CGFloat {
        let inner = min(UIScreen.main.bounds.width - 40, 460)
        return (inner - 16 - 3 * 26) / 26
    }

    private var gridHeight: CGFloat {
        14 + 5 + 7 * heatCell + 6 * 3
    }

    private var grid: some View {
        let labelWidth: CGFloat = 16
        let gap: CGFloat = 3
        let cell = heatCell
        let weeks = data.weeks
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: gap) {
                Color.clear.frame(width: labelWidth)
                ForEach(0..<26, id: \.self) { w in
                    Color.clear
                        .frame(width: cell, height: 14)
                        .overlay(alignment: .leading) {
                            if let label = data.monthLabels[w] {
                                Text(label)
                                    .font(.system(size: 10))
                                    .foregroundStyle(theme.dim(scheme))
                                    .fixedSize(horizontal: true, vertical: false)
                            }
                        }
                }
            }
            .padding(.bottom, 5)
            HStack(alignment: .top, spacing: gap) {
                VStack(spacing: gap) {
                    ForEach(0..<7, id: \.self) { r in
                        Text(weekdayLabel(data.rowWeekdays[r]))
                            .font(.system(size: 9))
                            .foregroundStyle(theme.dim(scheme))
                            .frame(width: labelWidth, height: cell)
                    }
                }
                ForEach(0..<26, id: \.self) { w in
                    VStack(spacing: gap) {
                        ForEach(0..<7, id: \.self) { r in
                            cellView(weeks[w][r], size: cell)
                        }
                    }
                }
            }
        }
        .frame(height: gridHeight, alignment: .topLeading)
    }

    private func cellView(_ cellData: Cell, size: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
            .fill(cellData.isFuture ? Color.clear : levelColor(cellData.level))
            .frame(width: size, height: size)
            .overlay {
                // web .heat-card i 的 inset 勾边（line 32%）：空格子也要有边框轮廓
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .strokeBorder(theme.line(scheme).opacity(0.32), lineWidth: 1)
            }
            .overlay {
                if cellData.isToday {
                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                        .strokeBorder(theme.accent(scheme), lineWidth: 1.5)
                }
            }
    }

    private func levelColor(_ level: Int) -> Color {
        let accent = theme.accent(scheme)
        switch level {
        case 1: return accent.opacity(0.22)
        case 2: return accent.opacity(0.45)
        case 3: return accent.opacity(0.68)
        case 4: return accent
        default: return theme.card2(scheme)
        }
    }

    private var legend: some View {
        HStack(spacing: 3) {
            Text("少ない").font(.system(size: 11)).foregroundStyle(theme.dim(scheme))
            ForEach(0...4, id: \.self) { level in
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(levelColor(level))
                    .frame(width: 10, height: 10)
            }
            Text("多い").font(.system(size: 11)).foregroundStyle(theme.dim(scheme))
        }
    }

    private func weekdayLabel(_ weekday: Int) -> String {
        switch weekday {
        case 2: return "月"
        case 4: return "水"
        case 6: return "金"
        default: return ""
        }
    }

    private static func build(activity: [HeatPoint], endString: String) -> (weeks: [[Cell]], monthLabels: [Int: String], rowWeekdays: [Int], total: Int, streak: Int) {
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.dateFormat = "yyyy-MM-dd"
        let calendar = Calendar(identifier: .gregorian)
        guard let end = fmt.date(from: endString) else {
            return (Array(repeating: Array(repeating: Cell(level: 0, isFuture: false, isToday: false), count: 7), count: 26), [:], [1, 2, 3, 4, 5, 6, 7], 0, 0)
        }
        let byDay = Dictionary(activity.map { ($0.d, $0.n) }, uniquingKeysWith: +)
        // web home.js と同じく起点を直近の日曜まで巻き戻す（行0=日曜固定。戻さないと曜日行と月ラベル列がずれる）
        let endWeekday = calendar.component(.weekday, from: end)
        let start = calendar.date(byAdding: .day, value: -(endWeekday - 1) - 25 * 7, to: end)!
        let startWeekday = calendar.component(.weekday, from: start)
        let rowWeekdays = (0..<7).map { ((startWeekday - 1 + $0) % 7) + 1 }

        var weeks: [[Cell]] = []
        var monthLabels: [Int: String] = [:]
        var total = 0
        var prevMonth = -1
        var lastLabelWeek = -10
        for w in 0..<26 {
            var column: [Cell] = []
            for d in 0..<7 {
                let date = calendar.date(byAdding: .day, value: w * 7 + d, to: start)!
                let key = fmt.string(from: date)
                if d == 0 {
                    let month = calendar.component(.month, from: date)
                    if month != prevMonth && w - lastLabelWeek >= 3 {
                        monthLabels[w] = "\(month)月"
                        lastLabelWeek = w
                    }
                    prevMonth = month
                }
                let n = byDay[key] ?? 0
                if date <= end { total += n }
                let level = n == 0 ? 0 : n < 10 ? 1 : n < 25 ? 2 : n < 45 ? 3 : 4
                column.append(Cell(level: level, isFuture: date > end, isToday: key == endString))
            }
            weeks.append(column)
        }

        // 最大連続：記録のある日の連番
        let sortedDays = byDay.keys.sorted()
        var streak = 0
        var run = 0
        var previous: Date?
        for key in sortedDays {
            guard let date = fmt.date(from: key) else { continue }
            if let previous, calendar.dateComponents([.day], from: previous, to: date).day == 1 {
                run += 1
            } else {
                run = 1
            }
            streak = max(streak, run)
            previous = date
        }
        return (weeks, monthLabels, rowWeekdays, total, streak)
    }
}
