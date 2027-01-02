import SwiftUI

/// 连续曲率（superellipse n=4）圆角矩形：SwiftUI 原生 continuous 角在半径取到短边一半时
/// 退化成胶囊（AI バー等で実際に確認），这里直接用超椭圆路径生成，形状与 web 端 squircle 一致。
/// 胶囊标签（chips・進捗）仍用 Capsule，不走这里。
struct Squircle: InsettableShape {
    var cornerRadius: CGFloat = 16
    private var insetAmount: CGFloat = 0

    func path(in rect: CGRect) -> Path {
        let r = rect.insetBy(dx: insetAmount, dy: insetAmount)
        let radius = min(max(0, cornerRadius - insetAmount), min(r.width, r.height) / 2)
        var path = Path()
        let corners: [(center: CGPoint, start: CGFloat)] = [
            (CGPoint(x: r.minX + radius, y: r.minY + radius), .pi),          // 左上: 从左点起
            (CGPoint(x: r.maxX - radius, y: r.minY + radius), -.pi / 2),      // 右上: 从上点起
            (CGPoint(x: r.maxX - radius, y: r.maxY - radius), 0),             // 右下: 从右点起
            (CGPoint(x: r.minX + radius, y: r.maxY - radius), .pi / 2),       // 左下: 从下点起
        ]
        for (index, corner) in corners.enumerated() {
            for step in 0...16 {
                let t = CGFloat(step) / 16 * (.pi / 2)
                let angle = corner.start + t
                let c = cos(angle), s = sin(angle)
                let x = corner.center.x + radius * pow(abs(c), 0.5) * (c >= 0 ? 1 : -1)
                let y = corner.center.y + radius * pow(abs(s), 0.5) * (s >= 0 ? 1 : -1)
                if index == 0 && step == 0 {
                    path.move(to: CGPoint(x: x, y: y))
                } else {
                    path.addLine(to: CGPoint(x: x, y: y))
                }
            }
        }
        path.closeSubpath()
        return path
    }

    func inset(by amount: CGFloat) -> Squircle {
        var copy = self
        copy.insetAmount += amount
        return copy
    }
}
