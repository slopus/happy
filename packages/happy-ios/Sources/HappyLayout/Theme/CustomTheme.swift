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

extension RGBA {
    /// WCAG's relative luminance; a translucent colour as if it were solid.
    public var luminance: Double {
        func linear(_ value: Double) -> Double { value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4) }
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }

    /// WCAG's contrast ratio with `other`, 1 to 21.
    public func contrast(with other: RGBA) -> Double {
        let (a, b) = (luminance, other.luminance)
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    /// This colour with `share` of it replaced by `other`.
    public func mixed(with other: RGBA, _ share: Double) -> RGBA {
        func mix(_ a: Double, _ b: Double) -> Double { a + (b - a) * share }
        return RGBA(red: mix(red, other.red), green: mix(green, other.green), blue: mix(blue, other.blue), alpha: alpha)
    }

    /// Black or white, whichever reads better on this colour.
    public var readableInk: RGBA { contrast(with: .white) >= contrast(with: .black) ? .white : .black }

    /// This hue, moved towards `ink` a tenth at a time until it reads on
    /// `ground` at `least`, as Desktop and Android do it.
    public func legible(on ground: RGBA, towards ink: RGBA, least: Double) -> RGBA {
        for step in 0..<10 {
            let color = mixed(with: ink, Double(step) / 10)
            if color.contrast(with: ground) >= least { return color }
        }
        return ink
    }
}

/// A bubble a fixed hue stands on, and how well it has to read there.
public enum ThemeGround: Hashable, Sendable {
    case incomingBubble
    case agentBubble
    /// The read mark in the reader's own bubble: a mark, not words.
    case ownBubble

    var role: ThemeRole {
        switch self {
        case .incomingBubble: .incomingMessageBackground
        case .agentBubble: .agentMessageBackground
        case .ownBubble: .userMessageBackground
        }
    }

    var ink: ThemeRole {
        switch self {
        case .incomingBubble: .text
        case .agentBubble: .agentMessageText
        case .ownBubble: .userMessageText
        }
    }

    var least: Double { self == .ownBubble ? 3 : 4.5 }
}

extension CustomTheme {
    /// What the theme paints `role`, nil where it leaves the token's own
    /// value. A few roles it leaves out follow another it does set
    /// (happy-cluster's `docs/themes/README.md`).
    public func color(_ role: ThemeRole) -> RGBA? {
        if let color = colors[role] { return color }
        switch role {
        case .channelBackground: return color(.grouppedBackground)
        case .incomingMessageBackground: return (base == .dark ? colors[.surfaceHighest] : nil) ?? color(.surface)
        case .agentMessageBackground: return color(.incomingMessageBackground)
        case .userMessageText: return colors[.userMessageBackground]?.readableInk
        case .fabBackground: return colors[.buttonPrimaryBackground]
        case .fabIcon: return colors[.fabBackground]?.readableInk ?? colors[.buttonPrimaryTint]
        case .inputText: return colors[.text]
        default: return tint(role)
        }
    }

    /// The grounds and fills a theme may leave out, each a step from one it
    /// does set, so a tinted theme never shows the base's grey: whether it
    /// steps from the floor or the panel, how far a light one deepens in its
    /// own hue (multiplied by itself, so pink stays pink), then the share of
    /// the theme's text over it in light and in dark. A share below 0 goes the
    /// other way: to white in light, black in dark. Desktop and Android have
    /// the same table (happy-cluster's `docs/themes/README.md`).
    private static let tints: [ThemeRole: (floor: Bool, deepen: Double, light: Double, dark: Double)] = [
        .surface: (true, 0, -0.7, 0.03),
        .grouppedBackground: (false, 0.3, 0.03, -0.1),
        .headerBackground: (false, 0, 0, 0),
        .surfaceSelected: (true, 0.6, 0.04, 0.08),
        .surfacePressed: (true, 0.35, 0.025, 0.05),
        .surfaceHigh: (false, 0.15, 0.02, -0.25),
        .surfaceHighest: (false, 0.4, 0.04, 0.04),
        .inputBackground: (false, 0.3, 0.03, 0.07),
        .divider: (false, 0.5, 0.06, 0.06),
        .switchTrackInactive: (false, 0.5, 0.12, 0.11),
        .composerSendBackground: (false, 0.5, 0.22, 0.75),
    ]

    /// `role` tinted from the theme's own ground, nil where it sets neither.
    private func tint(_ role: ThemeRole) -> RGBA? {
        guard let step = Self.tints[role], let set = colors[.surface] ?? colors[.grouppedBackground] else { return nil }
        // A ground itself steps from the one that is set.
        let own = role == .surface || role == .grouppedBackground
        var ground = own ? set : color(step.floor ? .grouppedBackground : .surface) ?? set
        if base == .light {
            ground = ground.mixed(with: RGBA(red: ground.red * ground.red, green: ground.green * ground.green, blue: ground.blue * ground.blue), step.deepen)
        }
        let share = base == .light ? step.light : step.dark
        return ground.mixed(with: share < 0 ? (base == .light ? .white : .black) : colors[.text] ?? ink, abs(share))
    }

    /// The base's default text.
    private var ink: RGBA { base == .dark ? .white : .black }

    /// A channel's ground and the ink of the doodles on it, nil where the
    /// built-in wallpaper stays.
    public var wallpaper: (ground: RGBA, doodle: RGBA)? {
        guard let ground = color(.channelBackground) else { return nil }
        return (ground, ground.mixed(with: colors[.text] ?? ink, base == .dark ? 0.09 : 0.08))
    }

    fileprivate func paint(_ token: ColorToken) -> RGBA? {
        if let role = token.role, var color = color(role) {
            color.alpha *= token.opacity
            return color
        }
        if let pair = token.pair, let other = colors[pair] { return other.readableInk }
        guard let over = token.over, let ground = color(over.role) else { return nil }
        return (base == .dark ? token.dark : token.light).legible(on: ground, towards: color(over.ink) ?? ink, least: over.least)
    }
}

extension ColorToken {
    /// Whether any theme can change it.
    public var themable: Bool { role != nil || over != nil }

    /// What this token paints under `theme`: the theme's colour where the
    /// token comes from a role the theme overrides, else the token's own
    /// value for the theme's base. Without a theme, the token's own value
    /// for `dark`. Tokens with no role change only to read on a bubble the
    /// theme recolours (`over`).
    public func resolve(dark: Bool, theme: CustomTheme?) -> RGBA {
        guard let theme else { return dark ? self.dark : light }
        return theme.paint(self) ?? (theme.base == .dark ? self.dark : light)
    }

    /// This token with `theme`'s colour for its role in both appearances,
    /// for arithmetic that mixes a token's light and dark values (a
    /// shimmer's band); itself where the theme leaves it.
    public func applying(_ theme: CustomTheme?) -> ColorToken {
        guard let color = theme?.paint(self) else { return self }
        return ColorToken(light: color, dark: color)
    }
}
