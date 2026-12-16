import Foundation

/// Overlay in the safe content column. The transparent five points above
/// and below the capsule are part of its hit target.
public struct UnreadAboveLayout {
    public let button: CGRect
    public let capsule: CGRect
    public let arrow: CGRect
    public let title: CGRect
    public static let radius: CGFloat = 17

    public init(column: CGRect, header: CGFloat, text: CGSize) {
        let width = min(column.width, max(44, ceil(text.width) + 52))
        button = CGRect(x: (column.midX - width / 2).rounded(), y: header + 3, width: width, height: 44)
        capsule = CGRect(x: 0, y: 5, width: width, height: 34)
        arrow = CGRect(x: 14, y: 13, width: 18, height: 18)
        title = CGRect(x: 37, y: 0, width: max(0, width - 52), height: 44)
    }

    public static func offset(for rowTop: CGFloat, contentTop: CGFloat) -> CGFloat {
        max(-contentTop, rowTop - contentTop - 48)
    }
}
