import SwiftUI

/// Web 版の動的アイコン（core.js の kubai SVG と同じ図形・同じタイミング）：
/// bot（思考中、目パチ）/ activity（実行中、線の走査）/ okcheck・ngcross（脚注、描画イン）。
/// 図形は web SVG のパスをそのまま SwiftUI Path 化したもの（24 単位系）。

private func scale(_ size: CGFloat) -> CGFloat { size / 24 }

/// 思考中：アンテナ＋ロボ頭＋パチパチ瞬く目（web .bot-eyes: 1.05s 周期、70%以後瞬き）。
struct BotIcon: View {
    var size: CGFloat = 21
    var color: Color

    var body: some View {
        let s = scale(size)
        TimelineView(.periodic(from: Date(timeIntervalSinceReferenceDate: 0), by: 1.0 / 30.0)) { ctx in
            let phase = ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.05) / 1.05
            let eyeScale = BotIcon.eyeScale(phase: phase)
            ZStack {
                // アンテナ
                Capsule().fill(color).frame(width: 2 * s, height: 2.5 * s)
                    .offset(y: -9.5 * s)
                Path { p in p.move(to: CGPoint(x: 12 * s, y: 3.5 * s)); p.addLine(to: CGPoint(x: 12 * s, y: 6 * s)) }
                    .stroke(color, style: StrokeStyle(lineWidth: 2 * s, lineCap: .round))
                // 頭（web path は丸角矩形 x1..23 y6..22 r5）
                RoundedRectangle(cornerRadius: 5 * s)
                    .stroke(color, lineWidth: 2 * s)
                    .frame(width: 22 * s, height: 16 * s)
                    .offset(y: 2 * s)
                // 目（瞬き：scaleY）
                HStack(spacing: 4 * s) {
                    Capsule().fill(color).frame(width: 2 * s, height: 4 * s)
                    Capsule().fill(color).frame(width: 2 * s, height: 4 * s)
                }
                .offset(y: 2 * s)
                .scaleEffect(y: max(0.12, eyeScale))
            }
            .frame(width: size, height: size)
        }
    }

    /// web @keyframes botBlink: 0%,70%,100% scaleY(1) / 76%,84% scaleY(.12)
    private static func eyeScale(phase: Double) -> CGFloat {
        if phase < 0.70 { return 1 }
        if phase < 0.76 { return CGFloat(1 - (phase - 0.70) / 0.06 * 0.88) }
        if phase < 0.84 { return 0.12 }
        if phase < 0.90 { return CGFloat(0.12 + (phase - 0.84) / 0.06 * 0.88) }
        return 1
    }
}

/// 実行中：activity の折れ線を走査がなぞる（web .act-path: dash 34/66 を 1.05s、待機時は 2.3s）。
struct ActivityIcon: View {
    var size: CGFloat = 21
    var color: Color
    var fast: Bool = true   // false = 待機中（web .st-waiting の 2.3s）

    var body: some View {
        let s = scale(size)
        let pts: [CGPoint] = [
            CGPoint(x: 2, y: 12), CGPoint(x: 6.5, y: 12), CGPoint(x: 9.25, y: 4),
            CGPoint(x: 14.75, y: 20), CGPoint(x: 17.5, y: 12), CGPoint(x: 22, y: 12),
        ].map { CGPoint(x: $0.x * s, y: $0.y * s) }
        let period = fast ? 1.05 : 2.3
        TimelineView(.periodic(from: Date(timeIntervalSinceReferenceDate: 0), by: 1.0 / 30.0)) { ctx in
            let phase = ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: period) / period
            ZStack {
                path(pts).stroke(color.opacity(0.28), style: StrokeStyle(lineWidth: 2 * s, lineCap: .round, lineJoin: .round))
                let from = phase
                let to = min(1.0, phase + 0.34)
                path(pts).trim(from: from, to: to)
                    .stroke(color, style: StrokeStyle(lineWidth: 2 * s, lineCap: .round, lineJoin: .round))
                if phase + 0.34 > 1 {
                    path(pts).trim(from: 0, to: phase + 0.34 - 1)
                        .stroke(color, style: StrokeStyle(lineWidth: 2 * s, lineCap: .round, lineJoin: .round))
                }
            }
            .frame(width: size, height: size)
        }
    }

    private func path(_ pts: [CGPoint]) -> Path {
        var p = Path()
        for (i, pt) in pts.enumerated() {
            if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
        }
        return p
    }
}

/// 脚注の ✓ / ✗：一筆描きで引く（web .mk-path: dashoffset 100→0 を .42s ease-out）。
struct DrawCheckIcon: View {
    var size: CGFloat = 16
    var color: Color
    @State private var drawn = false

    var body: some View {
        let s = scale(size)
        Path { p in
            p.move(to: CGPoint(x: 2.991 * s, y: 11.784 * s))
            p.addLine(to: CGPoint(x: 9.316 * s, y: 18.11 * s))
            p.addLine(to: CGPoint(x: 20.991 * s, y: 5.29 * s))
        }
        .trim(from: 0, to: drawn ? 1 : 0)
        .stroke(color, style: StrokeStyle(lineWidth: 2 * s, lineCap: .round, lineJoin: .round))
        .frame(width: size, height: size)
        .onAppear {
            withAnimation(.easeOut(duration: 0.42)) { drawn = true }
        }
    }
}

struct DrawCrossIcon: View {
    var size: CGFloat = 16
    var color: Color
    @State private var drawn = false

    var body: some View {
        let s = scale(size)
        ZStack {
            line(from: CGPoint(x: 4 * s, y: 4 * s), to: CGPoint(x: 20 * s, y: 20 * s))
            line(from: CGPoint(x: 20 * s, y: 4 * s), to: CGPoint(x: 4 * s, y: 20 * s))
        }
        .frame(width: size, height: size)
        .onAppear {
            withAnimation(.easeOut(duration: 0.42)) { drawn = true }
        }
    }

    private func line(from a: CGPoint, to b: CGPoint) -> some View {
        Path { p in p.move(to: a); p.addLine(to: b) }
            .trim(from: 0, to: drawn ? 1 : 0)
            .stroke(color, style: StrokeStyle(lineWidth: 2 * scale(size), lineCap: .round))
    }
}
