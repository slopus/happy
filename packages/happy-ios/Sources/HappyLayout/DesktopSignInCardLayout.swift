import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// What a desktop sign-in is asking for, on one glass card under the
/// step's line: a row each for the computer, the account and the server.
///
///     Computer            Alex’s MacBook Pro
///     ─────────────────────────────────────
///     Account                  Alex Chen  ›
///     ─────────────────────────────────────
///     Server                          @acme
///
/// A row's name is at the left on one line; its value ends at the right
/// and takes the rest, on more lines when one is too short for it, so a
/// long computer name is read whole rather than cut. A row that opens
/// something (the account, to switch it) ends in a chevron. Hairlines
/// between rows start at the text and run to the card's end.
public struct DesktopSignInCardLayout: Equatable, Sendable {
    public enum Metrics {
        public static let paddingH: CGFloat = 18
        public static let paddingV: CGFloat = 13
        /// The least a row is tall: one line of 22 and its padding, rounded up to a touch target.
        public static let rowHeight: CGFloat = 50
        /// Between a row's name and its value.
        public static let gap: CGFloat = 16
        /// The most of the row's text width its name takes.
        public static let labelShare: CGFloat = 0.45
        public static let chevron: CGFloat = 10
        public static let chevronGap: CGFloat = 8
        /// A server row's, so the card sits with the lists' rows.
        public static let radius: CGFloat = 22
    }

    public struct Item {
        public var label: Measurable
        public var value: Measurable
        public var opens: Bool

        public init(label: Measurable, value: Measurable, opens: Bool = false) {
            self.label = label
            self.value = value
            self.opens = opens
        }
    }

    public struct Row: Equatable, Sendable {
        /// The whole row, what a tap lands on.
        public var frame: CGRect
        public var label: CGRect
        public var value: CGRect
        /// Zero in a row that opens nothing.
        public var chevron: CGRect
    }

    public var rows: [Row]
    public var separators: [CGRect]
    public var height: CGFloat

    /// The card's height with `rows` rows of one line each, `line` tall:
    /// what it keeps before its values are known, so they arrive in place.
    public static func height(rows: Int, line: CGFloat) -> CGFloat {
        CGFloat(max(0, rows)) * max(Metrics.rowHeight, line + 2 * Metrics.paddingV)
    }

    /// `pixel` is a hairline's thickness on this screen.
    public init(width: CGFloat, items: [Item], pixel: CGFloat = 0.5) {
        typealias M = Metrics
        let width = max(0, width)
        var y: CGFloat = 0
        var rows: [Row] = []
        var separators: [CGRect] = []
        for (index, item) in items.enumerated() {
            if index > 0 {
                separators.append(CGRect(x: M.paddingH, y: y, width: max(0, width - M.paddingH), height: pixel))
            }
            let chevronRoom = item.opens ? M.chevron + M.chevronGap : 0
            let inner = max(0, width - 2 * M.paddingH - chevronRoom)
            let label = item.label.size(fitting: (inner * M.labelShare).rounded(.down))
            let value = item.value.size(fitting: max(0, inner - label.width - M.gap))
            let text = max(label.height, value.height)
            let height = max(M.rowHeight, text + 2 * M.paddingV)
            let top = y + ((height - text) / 2).rounded(.down)
            let valueMaxX = M.paddingH + inner
            rows.append(Row(
                frame: CGRect(x: 0, y: y, width: width, height: height),
                label: CGRect(x: M.paddingH, y: top, width: label.width, height: label.height),
                value: CGRect(x: valueMaxX - value.width, y: top, width: value.width, height: value.height),
                chevron: item.opens ? CGRect(x: valueMaxX + M.chevronGap, y: y, width: M.chevron, height: height) : .zero
            ))
            y += height
        }
        self.rows = rows
        self.separators = separators
        height = y
    }
}
