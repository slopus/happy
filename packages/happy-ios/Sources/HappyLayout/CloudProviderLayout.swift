import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// One of Happy Cloud's sign-ins, in the welcome's order.
public enum CloudSignInProvider: CaseIterable, Sendable {
    case apple, google, github, email, anonymous

    /// Nil for Apple's, whose logo is Apple's own file
    /// (`CloudProviderButtonLayout.logo`), never a redrawn one.
    public var mark: CloudProviderMark? {
        switch self {
        case .apple, .anonymous: nil
        case .google: CloudProviderMark.google
        case .github: CloudProviderMark.github
        case .email: CloudProviderMark.email
        }
    }

    /// The least room after the words, as a share of the width: Apple's
    /// custom buttons keep 8% (Human Interface Guidelines, Sign in with
    /// Apple); the others just the padding.
    public var endMargin: CGFloat { self == .apple ? 0.08 : 0 }
}

/// A sign-in's mark, as the accounts service's `choose` page draws it
/// (happy-accounts' pages.rs): GitHub's and an envelope in the words'
/// colour (`Palette.startText`), Google's "G" in its own four.
public struct CloudProviderMark: Equatable, Sendable {
    public var graphic: VectorGraphic
    /// Outlined this wide, in the view box's units; nil fills.
    public var stroke: CGFloat?
    /// Grown by this about the square's centre, then moved down by `nudge`
    /// (the page's `scale` and `translateY`), so the marks look one size.
    public var scale: CGFloat = 1
    public var nudge: CGFloat = 0

    /// Where the graphic is fitted for a mark in `square`.
    public func rect(in square: CGRect) -> CGRect {
        let side = square.width * scale
        return CGRect(x: square.midX - side / 2, y: square.midY - side / 2 + nudge, width: side, height: side)
    }

    private static let box = CGRect(x: 0, y: 0, width: 24, height: 24)

    private static func ink(_ paths: String...) -> VectorGraphic {
        VectorGraphic(viewBox: box, layers: paths.map { VectorGraphic.Layer(path: (try? VectorPath(svg: $0)) ?? VectorPath(), color: Palette.startText) })
    }

    public static let google = CloudProviderMark(graphic: GoogleMark.graphic)
    public static let github = CloudProviderMark(graphic: ink(githubPath), scale: 0.96)
    public static let email = CloudProviderMark(graphic: ink(envelopePath, flapPath), stroke: 2)

    static let githubPath = "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
    // The page's `<rect x="2.5" y="4.5" width="19" height="15" rx="3"/>`,
    // its corners as the curves a circle's quarter is drawn with.
    static let envelopePath = "M5.5 4.5H18.5C20.157 4.5 21.5 5.843 21.5 7.5V16.5C21.5 18.157 20.157 19.5 18.5 19.5H5.5C3.843 19.5 2.5 18.157 2.5 16.5V7.5C2.5 5.843 3.843 4.5 5.5 4.5Z"
    static let flapPath = "m3.5 7 8.5 6.5L20.5 7"
}

/// Google's standard "G", as its sign-in buttons draw it (the Google
/// Identity Services button's own SVG), so it needs no image. Google's
/// branding guidelines allow it only as it is: four colours, unaltered.
public enum GoogleMark {
    public static let viewBox = CGRect(x: 0, y: 0, width: 48, height: 48)

    /// Empty only if the data below is broken, which `CloudProviderLayoutTests`
    /// catches.
    public static let graphic = VectorGraphic(
        viewBox: viewBox,
        layers: [
            (redPath, Palette.googleRed), (bluePath, Palette.googleBlue), (yellowPath, Palette.googleYellow), (greenPath, Palette.googleGreen),
        ].map { VectorGraphic.Layer(path: (try? VectorPath(svg: $0)) ?? VectorPath(), color: $1) }
    )

    static let redPath = "M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    static let bluePath = "M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    // The source's one `s`, written out as the `c` it stands for.
    static let yellowPath = "M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59c0-1.6.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    static let greenPath = "M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
}

/// A sign-in button on Happy Cloud's welcome (CloudProviderButton), the
/// accounts service's: the mark, 12, then the words, from
/// max(16, half the width − 102) in. Buttons of one width so have their
/// marks in one column and their words starting together, the pair a
/// little left of centre; the words are cut 16 short of the end, or
/// `endMargin` of the width where that is more (Apple's 8%).
public struct CloudProviderButtonLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 50
        /// The mark's square.
        public static let mark: CGFloat = 20
        /// Between the mark and the words.
        public static let gap: CGFloat = 12
        /// The least room at either end.
        public static let padding: CGFloat = 16
        /// How far left of the middle the mark starts.
        public static let lead: CGFloat = 102
        /// Sign in with Apple's logo file, "Logo - SIWA - Left-aligned -
        /// Black - Medium" (Apple Design Resources), as Apple draws it for
        /// a 44 tall button: the logo in the middle of its own padding.
        public static let appleLogoFile = CGSize(width: 31, height: 44)
    }

    public var mark: CGRect
    public var label: CGRect
    /// Where Apple's logo file goes, by Apple's rules for a custom button:
    /// as tall as the button, uncropped, with no padding added, centred on
    /// the mark's square so it stands in the marks' column.
    public var logo: CGRect

    /// The narrowest the button can be with `label` on one line: wide
    /// enough for each of the start's two rules with each of the end's.
    public static func width(label: CGSize, endMargin: CGFloat = 0) -> CGFloat {
        let content = Metrics.mark + Metrics.gap + ceil(label.width)
        var widths = [Metrics.padding + content + Metrics.padding, 2 * (content + Metrics.padding - Metrics.lead)]
        if endMargin > 0 {
            widths += [(Metrics.padding + content) / (1 - endMargin), (content - Metrics.lead) / (0.5 - endMargin)]
        }
        return ceil(widths.max() ?? 0)
    }

    /// `label` is the words' own size; past the end's room they are cut.
    public init(size: CGSize, label: CGSize, endMargin: CGFloat = 0) {
        let x = max(Metrics.padding, (size.width / 2 - Metrics.lead).rounded())
        mark = CGRect(x: x, y: ((size.height - Metrics.mark) / 2).rounded(), width: Metrics.mark, height: Metrics.mark)
        let labelX = mark.maxX + Metrics.gap
        let end = max(Metrics.padding, size.width * endMargin)
        let labelWidth = min(ceil(label.width), max(0, size.width - end - labelX))
        self.label = CGRect(x: labelX, y: ((size.height - ceil(label.height)) / 2).rounded(), width: labelWidth, height: ceil(label.height))
        let file = Metrics.appleLogoFile
        let logoWidth = file.width * size.height / file.height
        logo = CGRect(x: mark.midX - logoWidth / 2, y: 0, width: logoWidth, height: size.height)
    }
}
