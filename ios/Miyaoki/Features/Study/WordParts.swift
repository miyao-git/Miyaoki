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

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var rows: [[CGSize]] = [[]]
        var rowWidth: CGFloat = 0
        for sub in subviews {
            let size = sub.sizeThatFits(.unspecified)
            if rowWidth + size.width > maxWidth, !rows[rows.count - 1].isEmpty {
                rows.append([])
                rowWidth = 0
            }
            rows[rows.count - 1].append(size)
            rowWidth += size.width + spacing
        }
        let height = rows.map { $0.map(\.height).max() ?? 0 }.reduce(0, +)
        let width = rows.map { $0.map(\.width).reduce(0, +) + spacing * CGFloat(max(0, $0.count - 1)) }.max() ?? 0
        return CGSize(width: min(width, maxWidth), height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Void) {
        let maxWidth = bounds.width
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0
        for sub in subviews {
            let size = sub.sizeThatFits(.unspecified)
            if x + size.width > bounds.minX + maxWidth, x > bounds.minX {
                x = bounds.minX
                y += rowHeight
                rowHeight = 0
            }
            sub.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}
