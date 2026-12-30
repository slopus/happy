import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// One access policy's page, in the card lists' column (`CardColumn`):
//
//     |16| card: |16| description …………………………… |16| |16|
//     |16| card: |16| label ………………………………………… |16| |16|   a row per fact:
//                     value ………………………………………… |16|         its quieter label over it
//     |16| card: |16| Show JSON ………………………… (⌄) |16| |16|
//                ――――――――――――――――――――――――――――――――         opened:
//                |16| the JSON, monospaced ………… |16|
//                ――――――――――――――――――――――――――――――――
//                |16| Copy JSON …………………………………… |16|

public enum PolicyPageMetrics {
    public static let cardGap: CGFloat = 20
    /// Above and under the description and the JSON.
    public static let padding: CGFloat = 14
    public static let chevron: CGFloat = 16
    public static let descriptionSize: CGFloat = 17
    public static let jsonSize: CGFloat = 12.5
}

public struct PolicyPageLayout: Equatable, Sendable {
    public struct Fact: Equatable, Sendable {
        public var label: CGRect
        public var value: CGRect
        /// Under it; nil under the last.
        public var separator: CGRect?
    }

    /// The JSON's card. A page without JSON has none.
    public struct JSON: Equatable, Sendable {
        public var card: CGRect
        /// The whole row a tap opens and folds it by.
        public var toggle: CGRect
        public var toggleLabel: CGRect
        public var chevron: CGRect
        /// Nil while folded, as are the two after it.
        public var text: CGRect?
        public var copy: CGRect?
        public var copyLabel: CGRect?
        /// Over the text and over the copy row.
        public var separators: [CGRect]
    }

    public struct JSONSpec {
        public var toggle: Measurable
        public var copy: Measurable
        /// The text's height at `textWidth`, once opened.
        public var textHeight: CGFloat?
        public init(toggle: Measurable, copy: Measurable, textHeight: CGFloat? = nil) { self.toggle = toggle; self.copy = copy; self.textHeight = textHeight }
    }

    /// A line over the cards, such as that the policy is gone.
    public var notice: CGRect?
    public var descriptionCard: CGRect
    public var description: CGRect
    public var factsCard: CGRect?
    public var facts: [Fact]
    public var json: JSON?
    public var contentHeight: CGFloat

    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, notice: Measurable? = nil, description: Measurable,
                facts specs: [(label: Measurable, value: Measurable)], json spec: JSONSpec? = nil, hairline: CGFloat) {
        typealias M = CardListMetrics
        typealias P = PolicyPageMetrics
        let column = CardColumn(width: width, maxWidth: maxWidth)
        let left = column.x + M.inset
        let inner = max(0, column.width - 2 * M.inset)
        func rule(_ y: CGFloat) -> CGRect { CGRect(x: left, y: y - hairline, width: max(0, column.maxX - left), height: hairline) }

        var y = M.contentTop
        if let notice {
            let frame = CGRect(x: left, y: y, width: inner, height: notice.height(fitting: inner))
            self.notice = frame
            y = frame.maxY + P.cardGap
        }
        let descriptionHeight = description.height(fitting: inner)
        descriptionCard = CGRect(x: column.x, y: y, width: column.width, height: max(M.plainRow, descriptionHeight + 2 * P.padding))
        self.description = CGRect(x: left, y: descriptionCard.minY + (descriptionCard.height - descriptionHeight) / 2, width: inner, height: descriptionHeight)
        y = descriptionCard.maxY

        var facts: [Fact] = []
        if !specs.isEmpty {
            let top = y + P.cardGap
            y = top
            for (index, spec) in specs.enumerated() {
                let label = CGRect(x: left, y: y + M.padding, width: inner, height: spec.label.height(fitting: inner))
                let value = CGRect(x: left, y: label.maxY + M.lineGap, width: inner, height: spec.value.height(fitting: inner))
                y = value.maxY + M.padding
                facts.append(Fact(label: label, value: value, separator: index == specs.count - 1 ? nil : rule(y)))
            }
            factsCard = CGRect(x: column.x, y: top, width: column.width, height: y - top)
        }
        self.facts = facts

        if let spec {
            let top = y + P.cardGap
            func row(_ y: CGFloat, _ words: Measurable, width: CGFloat) -> (row: CGRect, label: CGRect) {
                let height = words.height(fitting: width)
                let row = CGRect(x: column.x, y: y, width: column.width, height: max(M.plainRow, height + 2 * M.padding))
                return (row, CGRect(x: left, y: row.minY + (row.height - height) / 2, width: width, height: height))
            }
            let toggle = row(top, spec.toggle, width: max(0, inner - P.chevron - M.trailingGap))
            let chevron = CGRect(x: column.maxX - M.inset - P.chevron, y: toggle.row.midY - P.chevron / 2, width: P.chevron, height: P.chevron)
            var json = JSON(card: toggle.row, toggle: toggle.row, toggleLabel: toggle.label, chevron: chevron, separators: [])
            if let textHeight = spec.textHeight {
                let text = CGRect(x: left, y: toggle.row.maxY + P.padding, width: inner, height: textHeight)
                let copy = row(text.maxY + P.padding, spec.copy, width: inner)
                json.text = text
                json.copy = copy.row
                json.copyLabel = copy.label
                json.separators = [rule(toggle.row.maxY), rule(copy.row.minY)]
                json.card.size.height = copy.row.maxY - top
            }
            self.json = json
            y = json.card.maxY
        }
        contentHeight = y + M.contentBottom
    }

    /// The width the JSON is measured at on a page `width` wide.
    public static func textWidth(_ width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude) -> CGFloat {
        max(0, CardColumn(width: width, maxWidth: maxWidth).width - 2 * CardListMetrics.inset)
    }
}
