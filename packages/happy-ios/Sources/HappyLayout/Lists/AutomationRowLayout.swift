import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// One automation in the Automations list (desktop's Automations page), a
// row of a card (`CardRowLayout`'s column, padding and hairline):
//
//     |16| avatar |12| name [lock] …………………… [ pill ] |16|
//                      status title ………………………………………
//                      Updated 5m ago

public enum AutomationRowMetrics {
    /// The avatar's square, as a tile's.
    public static let avatar: CGFloat = CardListMetrics.tile
    /// The lock after the name, and its gap from it.
    public static let lock: CGFloat = 12
    public static let lockGap: CGFloat = 4
    /// The pill's words, its padding around them and its height's floor.
    public static let pillSize: CGFloat = 12
    public static let pillPadding: CGFloat = 8
    public static let pillHeight: CGFloat = 20
}

public struct AutomationRowLayout: Equatable, Sendable {
    public var size: CGSize
    /// The row's part of its card.
    public var card: CGRect
    public var avatar: CGRect
    public var title: CGRect
    public var lock: CGRect?
    public var pill: CGRect
    /// The pill's words, centred in it.
    public var pillText: CGRect
    public var status: CGRect?
    public var updated: CGRect
    public var separator: CGRect?

    /// `pillText` is the pill's words' size, `updated` the time's; the
    /// name and the status are measured at the width left them. The name
    /// and the lock after it stop short of the pill, centred on the name's
    /// first line (`titleLine` tall).
    public init(width: CGFloat, maxWidth: CGFloat = .greatestFiniteMagnitude, place: CardPlace, title: Measurable, titleLine: CGFloat, locked: Bool,
                pillText: CGSize, status: Measurable?, updated: CGSize, hairline: CGFloat, scale: CGFloat = 1) {
        typealias M = CardListMetrics
        typealias A = AutomationRowMetrics
        func pixel(_ value: CGFloat) -> CGFloat { (value * max(1, scale)).rounded() / max(1, scale) }
        let column = CardColumn(width: width, maxWidth: maxWidth)
        let right = column.maxX - M.inset
        let textX = column.x + M.inset + A.avatar + M.tileGap
        let pillSize = CGSize(width: pillText.width + 2 * A.pillPadding, height: max(A.pillHeight, pillText.height + 4))
        let titleRight = right - pillSize.width - M.trailingGap - (locked ? A.lockGap + A.lock : 0)
        let titleSize = title.size(fitting: max(0, titleRight - textX))
        let statusSize = status?.size(fitting: max(0, right - textX))
        let line = min(titleLine, titleSize.height)
        let firstLine = max(line, pillSize.height)
        let textHeight = titleSize.height + (firstLine - line) + (statusSize.map { M.lineGap + $0.height } ?? 0) + M.lineGap + updated.height
        let height = max(M.tiledRow, pixel(textHeight + 2 * M.padding))
        let top = pixel((height - textHeight) / 2)
        // The name's line is as tall as the pill where the pill is taller.
        let titleTop = top + pixel((firstLine - line) / 2)
        size = CGSize(width: max(0, width), height: height)
        card = CGRect(x: column.x, y: 0, width: column.width, height: height)
        avatar = CGRect(x: column.x + M.inset, y: pixel((height - A.avatar) / 2), width: A.avatar, height: A.avatar)
        self.title = CGRect(x: textX, y: titleTop, width: titleSize.width, height: titleSize.height)
        lock = locked ? CGRect(x: textX + titleSize.width + A.lockGap, y: pixel(titleTop + (line - A.lock) / 2), width: A.lock, height: A.lock) : nil
        pill = CGRect(x: right - pillSize.width, y: pixel(titleTop + (line - pillSize.height) / 2), width: pillSize.width, height: pillSize.height)
        self.pillText = CGRect(x: pill.minX + A.pillPadding, y: pixel(pill.midY - pillText.height / 2), width: pillText.width, height: pillText.height)
        var y = titleTop + titleSize.height + (firstLine - line) - pixel((firstLine - line) / 2)
        if let statusSize {
            self.status = CGRect(x: textX, y: y + M.lineGap, width: max(0, right - textX), height: statusSize.height)
            y += M.lineGap + statusSize.height
        } else {
            self.status = nil
        }
        self.updated = CGRect(x: textX, y: y + M.lineGap, width: min(updated.width, max(0, right - textX)), height: updated.height)
        separator = place.last ? nil : CGRect(x: textX, y: height - hairline, width: max(0, column.maxX - textX), height: hairline)
    }
}
