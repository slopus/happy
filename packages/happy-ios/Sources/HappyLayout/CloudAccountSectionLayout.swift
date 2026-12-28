import Foundation

/// The heading, its menu, and the account's server rows. In an empty or
/// unavailable section the status/action occupies the first row's place.
public struct CloudAccountSectionLayout: Equatable, Sendable {
    public let title, create, more, status: CGRect
    public let rows: [CGRect]
    public let height: CGFloat

    public init(width: CGFloat, rowHeights: [CGFloat], showsCreate: Bool, rightToLeft: Bool = false) {
        let action = min(44, width / 2)
        let buttons = showsCreate ? 2 : 1
        let available = max(0, width - action * CGFloat(buttons))
        title = CGRect(x: rightToLeft ? width - available : 0, y: 0, width: available, height: 44)
        more = CGRect(x: rightToLeft ? 0 : width - action, y: 0, width: action, height: 44)
        create = showsCreate ? CGRect(x: rightToLeft ? action : available, y: 0, width: action, height: 44) : .zero
        let stack = CloudColumnLayout.stack([.init(height: 44), .init(height: rowHeights.isEmpty ? 48 : 0, gap: 2)]
            + rowHeights.enumerated().map { .init(height: $0.element, gap: $0.offset == 0 ? 2 : 8) }, width: width)
        status = stack.frames[1]
        rows = Array(stack.frames.dropFirst(2))
        height = stack.height
    }
}
