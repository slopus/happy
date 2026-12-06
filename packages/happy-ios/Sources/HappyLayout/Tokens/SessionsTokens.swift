import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

// Sessions' folder headings (Kirill): a project's or a worktree's row is a
// row like any other, its mark in the same column and its title where a
// title starts, only smaller and quieter, so it reads as a heading over
// what is under it and not as something to tap.
extension GroupedSidebarMetrics {
    /// A heading row's height: less than a row's 48.
    public static let folderHeadingHeight: CGFloat = 40
    /// Its corners where it ends a card: half its height, since the cards'
    /// 26 on so short a row is squashed by iOS and leaves a step.
    public static let folderHeadingCorner: CGFloat = folderHeadingHeight / 2
    /// Its mark, centred where a row's 30 would be.
    public static let folderHeadingMark: CGFloat = 20
    /// Its title's size, in the secondary ink.
    public static let folderHeadingSize: CGFloat = 13
    /// A glyph on its tile.
    public static let folderHeadingGlyph: CGFloat = 12
    /// Its tile's rounding, as the tile's is for its size.
    public static let folderHeadingTileRadius: CGFloat = 6
}
