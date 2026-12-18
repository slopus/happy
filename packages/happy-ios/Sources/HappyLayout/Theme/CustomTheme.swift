import Foundation

/// The colour scheme a custom theme renders: the status bar, keyboard and
/// every role it leaves out follow it.
public enum ThemeBase: String, Equatable, Hashable, Sendable {
    case light
    case dark
}

/// A saved theme from the person's library (`ui.themes`), already read
/// tolerantly: only roles this app knows, only colours it could read.
public struct CustomTheme: Equatable, Hashable, Sendable {
    public var id: String
    public var name: String
    public var base: ThemeBase
    public var colors: [ThemeRole: RGBA]

    public init(id: String, name: String, base: ThemeBase, colors: [ThemeRole: RGBA] = [:]) {
        self.id = id
        self.name = name
        self.base = base
        self.colors = colors
    }

    /// `^[a-z0-9][a-z0-9-]{0,39}$`.
    public static func validID(_ id: String) -> Bool {
        guard let first = id.unicodeScalars.first, (1...40).contains(id.unicodeScalars.count) else { return false }
        func allowed(_ scalar: Unicode.Scalar) -> Bool { ("a"..."z").contains(scalar) || ("0"..."9").contains(scalar) }
        return allowed(first) && id.unicodeScalars.dropFirst().allSatisfy { allowed($0) || $0 == "-" }
    }
}

extension RGBA {
    /// A theme's colour: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, any case.
    /// Stricter than `init(hex:)`: the `#` is required.
    public init?(themeHex text: String) {
        guard text.hasPrefix("#") else { return nil }
        var digits = Substring(text.dropFirst())
        guard digits.allSatisfy(\.isHexDigit) else { return nil }
        if digits.count == 3 || digits.count == 4 {
            digits = Substring(digits.map { "\($0)\($0)" }.joined())
        }
        guard digits.count == 6 || digits.count == 8 else { return nil }
        self.init(hex: String(digits))
    }

    /// `#rrggbb`, or `#rrggbbaa` when not opaque, lowercase.
    public var hexString: String {
        func byte(_ value: Double) -> String {
            let text = String(Int((value * 255).rounded()), radix: 16)
            return text.count == 1 ? "0" + text : text
        }
        let rgb = "#" + byte(red) + byte(green) + byte(blue)
        return alpha >= 1 ? rgb : rgb + byte(alpha)
    }
}

extension ColorToken {
    /// What this token paints under `theme`: the theme's colour where the
    /// token comes from a role the theme overrides, else the token's own
    /// value for the theme's base. Without a theme, the token's own value
    /// for `dark`. Tokens with no role never change.
    public func resolve(dark: Bool, theme: CustomTheme?) -> RGBA {
        guard let theme else { return dark ? self.dark : light }
        if let role, let color = theme.colors[role] { return color }
        return theme.base == .dark ? self.dark : light
    }

    /// This token with `theme`'s colour for its role in both appearances,
    /// for arithmetic that mixes a token's light and dark values (a
    /// shimmer's band); itself where the theme leaves it.
    public func applying(_ theme: CustomTheme?) -> ColorToken {
        guard let role, let color = theme?.colors[role] else { return self }
        return ColorToken(light: color, dark: color)
    }
}
