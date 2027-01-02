import SwiftUI

/// 日本語の意味の振仮名：token ごとに注音を上に載せて行流しする。
/// （CTRubyAnnotation は TextKit2 でも TextKit1 手組みでも描画されなかったため、この自前配置が現行解）
struct TokenRubyView: View {
    var def: JpnDef
    @Environment(\.colorScheme) var scheme
    @Environment(ThemeStore.self) var themeStore

    var body: some View {
        if let tokens = def.tokens, !tokens.isEmpty {
            FlowLayout(spacing: 2) {
                ForEach(Array(tokens.enumerated()), id: \.offset) { _, t in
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

/// 分段注音の行（単語詳細の精査用）
struct RubySegmentsView: View {
    var segments: [RubySegment]
    @Environment(\.colorScheme) var scheme
    @Environment(ThemeStore.self) var themeStore

    var body: some View {
        FlowLayout(spacing: 2) {
            ForEach(Array(segments.enumerated()), id: \.offset) { _, s in
                VStack(alignment: .leading, spacing: 1) {
                    if let reading = s.r, !reading.isEmpty {
                        Text(reading)
                            .font(.system(size: 12))
                            .foregroundStyle(themeStore.theme.dim(scheme))
                    } else {
                        Color.clear.frame(width: 1, height: 13)
                    }
                    Text(s.t).font(.system(size: 17))
                }
                .fixedSize()
            }
        }
    }
}

struct FlowLayout: Layout {
    var spacing: CGFloat = 2
    var rowSpacing: CGFloat = 0
    var alignment: HorizontalAlignment = .leading

    private func pack(_ sizes: [CGSize], maxWidth: CGFloat) -> [[Int]] {
        var rows: [[Int]] = [[]]
        var rowWidth: CGFloat = 0
        for (i, size) in sizes.enumerated() {
            if rowWidth + size.width > maxWidth, !rows[rows.count - 1].isEmpty {
                rows.append([])
                rowWidth = 0
            }
            rows[rows.count - 1].append(i)
            rowWidth += size.width + spacing
        }
        return rows
    }

    private func width(of row: [Int], sizes: [CGSize]) -> CGFloat {
        guard !row.isEmpty else { return 0 }
        return row.map { sizes[$0].width }.reduce(0, +) + spacing * CGFloat(row.count - 1)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        let rows = pack(sizes, maxWidth: maxWidth)
        let height = rows.map { row in row.map { sizes[$0].height }.max() ?? 0 }.reduce(0, +)
            + rowSpacing * CGFloat(max(0, rows.count - 1))
        let width = rows.map { width(of: $0, sizes: sizes) }.max() ?? 0
        return CGSize(width: min(width, maxWidth), height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) {
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        let rows = pack(sizes, maxWidth: bounds.width)
        var y = bounds.minY
        for row in rows where !row.isEmpty {
            let rowWidth = width(of: row, sizes: sizes)
            let rowHeight = row.map { sizes[$0].height }.max() ?? 0
            var x: CGFloat
            switch alignment {
            case .center: x = bounds.minX + (bounds.width - rowWidth) / 2
            case .trailing: x = bounds.minX + bounds.width - rowWidth
            default: x = bounds.minX
            }
            for i in row {
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(sizes[i]))
                x += sizes[i].width + spacing
            }
            y += rowHeight + rowSpacing
        }
    }
}
