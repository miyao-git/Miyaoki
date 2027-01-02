import SwiftUI

/// 与 web 端 style.css :root 同色（深/浅两套），主题色（accent）随设置页的 theme 走。
/// 语义色 --good/--warn/--bad 与 --mark 深浅共用 web 端的定义值。
struct AppTheme {
    var accentName: String

    func accent(_ scheme: ColorScheme) -> Color {
        switch (accentName, scheme) {
        case ("violet", .dark): return Color(red: 0.655, green: 0.541, blue: 0.980)
        case ("violet", .light): return Color(red: 0.486, green: 0.227, blue: 0.929)
        case ("green", .dark): return Color(red: 0.431, green: 0.906, blue: 0.718)
        case ("green", .light): return Color(red: 0.020, green: 0.588, blue: 0.412)
        case ("rose", .dark): return Color(red: 0.984, green: 0.443, blue: 0.522)
        case ("rose", .light): return Color(red: 0.882, green: 0.114, blue: 0.278)
        case ("orange", .dark): return Color(red: 0.984, green: 0.573, blue: 0.235)
        case ("orange", .light): return Color(red: 0.925, green: 0.345, blue: 0.047)
        case ("cyan", .dark): return Color(red: 0.133, green: 0.827, blue: 0.933)
        case ("cyan", .light): return Color(red: 0.035, green: 0.698, blue: 0.831)
        case (_, .dark): return Color(red: 0.486, green: 0.612, blue: 1.0)
        default: return Color(red: 0.231, green: 0.357, blue: 0.859)
        }
    }

    func bg(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0.071, green: 0.078, blue: 0.102) : Color(red: 0.961, green: 0.965, blue: 0.973)
    }

    func card(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0.106, green: 0.118, blue: 0.149) : .white
    }

    func card2(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0.137, green: 0.153, blue: 0.200) : Color(red: 0.941, green: 0.949, blue: 0.965)
    }

    func line(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0.180, green: 0.200, blue: 0.251) : Color(red: 0.875, green: 0.890, blue: 0.918)
    }

    func fg(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0.910, green: 0.918, blue: 0.941) : Color(red: 0.102, green: 0.114, blue: 0.141)
    }

    func dim(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0.604, green: 0.631, blue: 0.698) : Color(red: 0.420, green: 0.447, blue: 0.502)
    }

    static let good = Color(red: 0.435, green: 0.812, blue: 0.592)
    static let warn = Color(red: 1.0, green: 0.706, blue: 0.329)
    static let bad = Color(red: 1.0, green: 0.420, blue: 0.420)
    static let markDark = Color(red: 1.0, green: 0.847, blue: 0.400)
    static let markLight = Color(red: 0.902, green: 0.722, blue: 0)

    func mark(_ scheme: ColorScheme) -> Color { scheme == .dark ? Self.markDark : Self.markLight }
}

final class ThemeStore: ObservableObject {
    @Published var themeName: String {
        didSet { UserDefaults.standard.set(themeName, forKey: "themeName") }
    }

    init() {
        themeName = UserDefaults.standard.string(forKey: "themeName") ?? ""
    }

    var theme: AppTheme { AppTheme(accentName: themeName) }
}

enum Radius {
    static let sm: CGFloat = 12
    static let md: CGFloat = 16
    static let lg: CGFloat = 20
    static let xl: CGFloat = 26
}
