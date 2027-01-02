import SwiftUI

/// AI 回复的分块 Markdown 渲染（対応 web mdHTML の .msg 内ミニ markdown）。
/// AttributedString(markdown:) 単独だと表・引用・見出しの階層が崩れるため、
/// ブロックに切ってから各ブロックを描く。インライン装飾は AttributedString に任せる。
struct MarkdownBlocks: View {
    var text: String
    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    private var theme: AppTheme { themeStore.theme }

    var body: some View {
        let blocks = Self.parse(text)
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { i, block in
                blockView(block, isFirst: i == 0, isLast: i == blocks.count - 1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func blockView(_ block: Block, isFirst: Bool, isLast: Bool) -> some View {
        switch block {
        case .paragraph(let s):
            Text(inline(s))
                .font(.system(size: 15))
                .lineSpacing(5)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, isLast ? 0 : 8)
        case .heading(let s):
            Text(inline(s))
                .font(.system(size: 15, weight: .bold))
                .lineSpacing(5)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, isFirst ? 0 : 10)
                .padding(.bottom, 5)
        case .list(let items, let ordered):
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(ordered ? "\(i + 1)." : "•")
                            .font(.system(size: 15))
                            .foregroundStyle(theme.dim(scheme))
                            .frame(width: ordered ? 20 : 12, alignment: .leading)
                        Text(inline(item))
                            .font(.system(size: 15))
                            .lineSpacing(5)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.bottom, 3)
                }
            }
            .padding(.bottom, isLast ? 0 : 8)
        case .blockquote(let s):
            HStack(alignment: .top, spacing: 0) {
                Rectangle().fill(theme.line(scheme)).frame(width: 3)
                Text(inline(s))
                    .font(.system(size: 15))
                    .foregroundStyle(theme.dim(scheme))
                    .lineSpacing(5)
                    .padding(.leading, 11)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.bottom, isLast ? 0 : 8)
        case .code(let s):
            Text(s)
                .font(.system(size: 13, design: .monospaced))
                .lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
                .background(theme.card2(scheme), in: Squircle(cornerRadius: 10))
                .padding(.bottom, isLast ? 0 : 10)
        case .hr:
            Rectangle().fill(theme.line(scheme)).frame(height: 1)
                .padding(.vertical, 10)
        case .table(let header, let rows):
            ScrollView(.horizontal, showsIndicators: false) {
                VStack(spacing: 0) {
                    tableRow(header, isHeader: true)
                    Rectangle().fill(theme.line(scheme)).frame(height: 1)
                    ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                        tableRow(row, isHeader: false)
                        if i < rows.count - 1 {
                            Rectangle().fill(theme.line(scheme)).frame(height: 1)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .overlay { Squircle(cornerRadius: 10).strokeBorder(theme.line(scheme), lineWidth: 1) }
            .padding(.bottom, isLast ? 0 : 10)
        }
    }

    private func tableRow(_ cells: [String], isHeader: Bool) -> some View {
        HStack(spacing: 0) {
            ForEach(Array(cells.enumerated()), id: \.offset) { i, cell in
                Text(inline(cell))
                    .font(.system(size: 13, weight: isHeader ? .semibold : .regular))
                    .lineSpacing(3)
                    .frame(minWidth: 90, maxWidth: 230, alignment: .leading)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 7)
                    .background(isHeader ? theme.card2(scheme) : Color.clear)
                    .overlay(alignment: .trailing) {
                        if i < cells.count - 1 {
                            Rectangle().fill(theme.line(scheme)).frame(width: 1)
                        }
                    }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// 行内装饰按 web mdInlineLite の規則で切る（Foundation の markdown は
    /// 日文の句読点に挟まれた **…** を強調と認めず記号が残るため使わない。未閉合の記号は原文のまま）。
    private func inline(_ s: String) -> AttributedString {
        enum Kind { case code, link, strong, del, em, emUnderscore }
        let regexes: [(NSRegularExpression, Kind)] = [
            (try! NSRegularExpression(pattern: "`([^`\\n]+)`"), .code),
            (try! NSRegularExpression(pattern: "\\[([^\\]\\n]+)\\]\\((https?://[^\\s)]+)\\)"), .link),
            (try! NSRegularExpression(pattern: "\\*\\*([^*]+?)\\*\\*"), .strong),
            (try! NSRegularExpression(pattern: "__([^_]+?)__"), .strong),
            (try! NSRegularExpression(pattern: "~~([^~]+?)~~"), .del),
            (try! NSRegularExpression(pattern: "\\*([^\\*\\s](?:[^*]*[^*\\s])?)\\*"), .em),
            (try! NSRegularExpression(pattern: "_([^_\\s](?:[^_]*[^_\\s])?)_"), .emUnderscore),
        ]
        let ns = s as NSString
        var out = AttributedString()
        var pos = 0
        while pos < ns.length {
            var best: (match: NSTextCheckingResult, kind: Kind)?
            for (re, kind) in regexes {
                guard let m = re.firstMatch(in: s, range: NSRange(location: pos, length: ns.length - pos)) else { continue }
                if kind == .emUnderscore, m.range.location > 0 {
                    // web: 前が単語文字でない場合のみ（snake_case を壊さない）
                    let prev = Character(UnicodeScalar(ns.character(at: m.range.location - 1))!)
                    if prev.isLetter || prev.isNumber || prev == "_" { continue }
                }
                if let b = best, m.range.location >= b.match.range.location { continue }
                best = (m, kind)
            }
            guard let (m, kind) = best else {
                out += AttributedString(ns.substring(from: pos))
                break
            }
            if m.range.location > pos {
                out += AttributedString(ns.substring(with: NSRange(location: pos, length: m.range.location - pos)))
            }
            var run = AttributedString(ns.substring(with: m.range(at: 1)))
            switch kind {
            case .code: run.inlinePresentationIntent = .code
            case .strong: run.inlinePresentationIntent = .stronglyEmphasized
            case .em, .emUnderscore: run.inlinePresentationIntent = .emphasized
            case .del: run.strikethroughStyle = .single
            case .link:
                if let url = URL(string: ns.substring(with: m.range(at: 2))) { run.link = url }
            }
            out += run
            pos = m.range.location + m.range.length
        }
        return out
    }

    // MARK: - Parse

    enum Block {
        case paragraph(String)
        case heading(String)
        case list([String], ordered: Bool)
        case blockquote(String)
        case code(String)
        case hr
        case table([String], [[String]])
    }

    static func parse(_ text: String) -> [Block] {
        var blocks: [Block] = []
        let lines = text.components(separatedBy: "\n")
        var i = 0
        func trimmed(_ s: String) -> String { s.trimmingCharacters(in: .whitespaces) }
        func isTableSep(_ s: String) -> Bool {
            let t = trimmed(s)
            return t.contains("|") && t.allSatisfy { "|-: ".contains($0) } && t.contains("-")
        }
        func cells(_ s: String) -> [String] {
            var t = trimmed(s)
            if t.hasPrefix("|") { t.removeFirst() }
            if t.hasSuffix("|") { t.removeLast() }
            return t.components(separatedBy: "|").map { trimmed($0) }
        }
        while i < lines.count {
            let line = lines[i]
            let t = trimmed(line)
            if t.isEmpty { i += 1; continue }
            // コードフェンス
            if t.hasPrefix("```") {
                var code: [String] = []
                i += 1
                while i < lines.count, !trimmed(lines[i]).hasPrefix("```") {
                    code.append(lines[i]); i += 1
                }
                i += 1
                blocks.append(.code(code.joined(separator: "\n")))
                continue
            }
            // 表（見出し行＋区切り行）
            if t.contains("|"), i + 1 < lines.count, isTableSep(lines[i + 1]) {
                let header = cells(line)
                i += 2
                var rows: [[String]] = []
                while i < lines.count, trimmed(lines[i]).contains("|"), !trimmed(lines[i]).isEmpty {
                    rows.append(cells(lines[i])); i += 1
                }
                blocks.append(.table(header, rows))
                continue
            }
            // 区切り
            if t.count >= 3, t.allSatisfy({ $0 == "-" || $0 == "*" || $0 == "_" }) {
                blocks.append(.hr); i += 1; continue
            }
            // 見出し
            if t.hasPrefix("#") {
                let stripped = String(t.drop(while: { $0 == "#" })).trimmingCharacters(in: .whitespaces)
                if !stripped.isEmpty { blocks.append(.heading(stripped)) }
                i += 1; continue
            }
            // 引用
            if t.hasPrefix(">") {
                var quote: [String] = []
                while i < lines.count, trimmed(lines[i]).hasPrefix(">") {
                    quote.append(trimmed(String(trimmed(lines[i]).dropFirst())).removingPrefixSpace())
                    i += 1
                }
                blocks.append(.blockquote(quote.joined(separator: "\n")))
                continue
            }
            // リスト
            if let _ = listItemText(t) {
                let ordered = isOrderedItem(t)
                var items: [String] = []
                while i < lines.count, let item = listItemText(trimmed(lines[i])), isOrderedItem(trimmed(lines[i])) == ordered {
                    items.append(item); i += 1
                }
                blocks.append(.list(items, ordered: ordered))
                continue
            }
            // 段落（空行まで）
            var para: [String] = []
            while i < lines.count, !trimmed(lines[i]).isEmpty, !isBlockStart(trimmed(lines[i]), lines: lines, i: i) {
                para.append(lines[i]); i += 1
            }
            if para.isEmpty { i += 1; continue }
            blocks.append(.paragraph(para.joined(separator: "\n")))
        }
        return blocks
    }

    private static func listItemText(_ t: String) -> String? {
        if t.hasPrefix("- ") || t.hasPrefix("* ") || t.hasPrefix("• ") {
            return String(t.dropFirst(2))
        }
        if isOrderedItem(t), let dot = t.firstIndex(of: ".") {
            let num = t[..<dot]
            if !num.isEmpty, num.allSatisfy({ $0.isNumber }) {
                let rest = t[t.index(after: dot)...]
                if rest.hasPrefix(" ") { return String(rest.dropFirst()) }
            }
        }
        return nil
    }

    private static func isOrderedItem(_ t: String) -> Bool {
        guard let dot = t.firstIndex(of: ".") else { return false }
        let num = t[..<dot]
        return !num.isEmpty && num.allSatisfy({ $0.isNumber })
    }

    private static func isBlockStart(_ t: String, lines: [String], i: Int) -> Bool {
        if t.hasPrefix("#") || t.hasPrefix(">") || t.hasPrefix("```") { return true }
        if listItemText(t) != nil { return true }
        if t.count >= 3, t.allSatisfy({ $0 == "-" || $0 == "*" || $0 == "_" }) { return true }
        if !t.isEmpty { return false }
        return false
    }
}

private extension String {
    func removingPrefixSpace() -> String { hasPrefix(" ") ? String(dropFirst()) : self }
}
