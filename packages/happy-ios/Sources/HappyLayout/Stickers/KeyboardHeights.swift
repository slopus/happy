import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// How tall the system's keyboard last was on each shape of screen: the
/// window's size (so each orientation, each side of a foldable and each
/// size of an iPad's window has its own) and whether the hinge is half
/// open. The composer's panel is as tall, so nothing moves as they swap.
public struct KeyboardHeights: Equatable, Sendable {
    public struct Shape: Hashable, Sendable {
        public var width: Int
        public var height: Int
        public var bent: Bool

        public init(_ size: CGSize, bent: Bool = false) {
            width = Int(size.width.rounded())
            height = Int(size.height.rounded())
            self.bent = bent
        }

        public var key: String { "\(width)x\(height)" + (bent ? "-bent" : "") }
    }

    /// Less than any keyboard: the strip over a hardware one is not a
    /// height to match. A phone's shortest, on its side, is 162.
    public static let least: CGFloat = 140

    /// By shape (`Shape.key`), safe area included, as it is kept.
    public private(set) var kept: [String: Double]

    public init(kept: [String: Double] = [:]) {
        self.kept = kept.filter { $0.value >= Double(Self.least) && $0.value.isFinite }
    }

    public subscript(shape: Shape) -> CGFloat? { kept[shape.key].map { CGFloat($0) } }

    /// The last one counts, taller or shorter. Whether it is news.
    public mutating func learn(_ height: CGFloat, for shape: Shape) -> Bool {
        guard height >= Self.least, height < CGFloat(shape.height), kept[shape.key] != Double(height) else { return false }
        kept[shape.key] = Double(height)
        return true
    }

    /// How much of a screen a keyboard ending at `end` covers; nil unless
    /// it is docked: across the whole foot, and up.
    public static func docked(_ end: CGRect, screen: CGRect) -> CGFloat? {
        guard !end.isEmpty, end.maxY >= screen.maxY - 1, end.minY < screen.maxY, end.width >= screen.width - 1 else { return nil }
        return screen.maxY - end.minY
    }
}
