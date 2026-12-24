import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// An icon's mark (`Row.Mark.icon`): drawn as a glyph's tile is, tinted
/// with its own colour, the icon over the whole tile: the server bakes its
/// margin (a sixth a side) into the picture, the same in rows, pinned
/// tiles and headers.
public enum EntityIconMark {
    public static let scale: CGFloat = 1
    /// The tile's fill: the icon's colour at this opacity.
    public static let lightFill: CGFloat = 0.14
    public static let darkFill: CGFloat = 0.22

    /// The icon in a tile at `tile`, on whole points.
    public static func icon(in tile: CGRect) -> CGRect {
        let side = (min(tile.width, tile.height) * scale).rounded()
        return CGRect(x: (tile.midX - side / 2).rounded(), y: (tile.midY - side / 2).rounded(), width: side, height: side)
    }
}
