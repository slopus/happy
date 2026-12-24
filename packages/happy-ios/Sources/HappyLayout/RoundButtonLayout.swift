import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

public enum RoundButtonSize: Sendable, CaseIterable {
    case large
    case normal
    case small
}

public enum RoundButtonDisplay: Sendable {
    /// The filled pill.
    case filled
    /// A text action: no fill, secondary text colour, may wrap.
    case inverted
}

/// From components/RoundButton.tsx: heights follow the platform control
/// sizes, and line height is round(fontSize × 1.3).
public struct RoundButtonMetrics: Equatable, Sendable {
    public var height: CGFloat
    public var fontSize: CGFloat
    public var lineHeight: CGFloat
    public var paddingHorizontal: CGFloat
    /// How far beyond its frame a touch still counts.
    public var hitSlop: CGFloat

    public init(height: CGFloat, fontSize: CGFloat, lineHeight: CGFloat, paddingHorizontal: CGFloat, hitSlop: CGFloat) {
        self.height = height
        self.fontSize = fontSize
        self.lineHeight = lineHeight
        self.paddingHorizontal = paddingHorizontal
        self.hitSlop = hitSlop
    }

    public static func of(_ size: RoundButtonSize) -> RoundButtonMetrics {
        switch size {
        case .large: RoundButtonMetrics(height: 50, fontSize: 17, lineHeight: 22, paddingHorizontal: 24, hitSlop: 0)
        case .normal: RoundButtonMetrics(height: 44, fontSize: 15, lineHeight: 20, paddingHorizontal: 20, hitSlop: 4)
        case .small: RoundButtonMetrics(height: 32, fontSize: 13, lineHeight: 17, paddingHorizontal: 14, hitSlop: 8)
        }
    }

    public static let minimumWidth: CGFloat = 64
    /// Vertical padding of the inverted (wrapping) variant.
    public static let invertedPaddingVertical: CGFloat = 8
    /// Over and under a filled pill's words where they may wrap.
    public static let wrappedPaddingVertical: CGFloat = 6
    /// Between the spinner and the loading title.
    public static let inlineSpinnerSpacing: CGFloat = 10
    /// Between a glyph and the title after it.
    public static let iconSpacing: CGFloat = 6
}

/// A RoundButton stretched to the width it is offered.
public struct RoundButtonLayout: Equatable, Sendable {
    public enum Loading {
        case none
        /// The spinner replaces the label in place; the label keeps its frame.
        case overlay(spinner: CGSize)
        /// The spinner sits beside a loading title, centred together.
        case inline(spinner: CGSize)
    }

    public struct Input {
        public var width: CGFloat
        public var size: RoundButtonSize
        public var display: RoundButtonDisplay
        /// The visible label: the title, or the loading title when inline.
        public var label: Measurable
        public var loading: Loading
        /// A glyph before the title, the pair centred together (a check
        /// before "Connected"); left out while loading.
        public var icon: CGSize?
        /// A filled pill whose words may take more than one line.
        public var wraps: Bool

        public init(width: CGFloat, size: RoundButtonSize = .large, display: RoundButtonDisplay = .filled, label: Measurable, loading: Loading = .none,
                    icon: CGSize? = nil, wraps: Bool = false) {
            self.width = width
            self.size = size
            self.display = display
            self.label = label
            self.loading = loading
            self.icon = icon
            self.wraps = wraps
        }
    }

    public var size: CGSize
    public var label: CGRect
    public var spinner: CGRect?
    /// The glyph before the title; nil without one, or while loading.
    public var icon: CGRect?
    public var cornerRadius: CGFloat

    public init(_ input: Input) {
        let metrics = RoundButtonMetrics.of(input.size)
        let width = max(RoundButtonMetrics.minimumWidth, input.width)
        let innerWidth = max(0, width - metrics.paddingHorizontal * 2)

        let spinnerSize: CGSize?
        let labelWidthLimit: CGFloat
        var iconSize: CGSize?
        switch input.loading {
        case .none:
            spinnerSize = nil
            iconSize = input.icon
            labelWidthLimit = max(0, innerWidth - (iconSize.map { $0.width + RoundButtonMetrics.iconSpacing } ?? 0))
        case .overlay(let spinner):
            spinnerSize = spinner
            labelWidthLimit = innerWidth
        case .inline(let spinner):
            spinnerSize = spinner
            labelWidthLimit = max(0, innerWidth - spinner.width - RoundButtonMetrics.inlineSpinnerSpacing)
        }

        let labelSize = input.label.size(fitting: labelWidthLimit)
        let paddingVertical = input.display == .inverted ? RoundButtonMetrics.invertedPaddingVertical
            : input.wraps ? RoundButtonMetrics.wrappedPaddingVertical : 0
        let height = max(metrics.height, labelSize.height + paddingVertical * 2, spinnerSize?.height ?? 0, iconSize?.height ?? 0)
        let midY = height / 2
        size = CGSize(width: width, height: height)
        cornerRadius = height / 2

        switch input.loading {
        case .inline(let spinner):
            let groupWidth = spinner.width + RoundButtonMetrics.inlineSpinnerSpacing + labelSize.width
            let x = (width - groupWidth) / 2
            self.spinner = CGRect(x: x, y: midY - spinner.height / 2, width: spinner.width, height: spinner.height)
            label = CGRect(
                x: x + spinner.width + RoundButtonMetrics.inlineSpinnerSpacing,
                y: midY - labelSize.height / 2,
                width: labelSize.width,
                height: labelSize.height
            )
        case .overlay(let spinner):
            self.spinner = CGRect(x: (width - spinner.width) / 2, y: midY - spinner.height / 2, width: spinner.width, height: spinner.height)
            label = CGRect(x: metrics.paddingHorizontal, y: midY - labelSize.height / 2, width: innerWidth, height: labelSize.height)
        case .none:
            self.spinner = nil
            if let iconSize {
                let groupWidth = iconSize.width + RoundButtonMetrics.iconSpacing + labelSize.width
                let x = (width - groupWidth) / 2
                icon = CGRect(x: x, y: midY - iconSize.height / 2, width: iconSize.width, height: iconSize.height)
                label = CGRect(x: x + iconSize.width + RoundButtonMetrics.iconSpacing, y: midY - labelSize.height / 2, width: labelSize.width, height: labelSize.height)
            } else {
                // The label spans the inner width so centred text stays centred.
                label = CGRect(x: metrics.paddingHorizontal, y: midY - labelSize.height / 2, width: innerWidth, height: labelSize.height)
            }
        }
    }
}
