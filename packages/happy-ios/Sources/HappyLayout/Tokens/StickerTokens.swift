import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Stickers (happy-cluster `docs/stickers.md`, section 6): the same recipe
/// in a conversation, the preview and a pack's page, in light and dark.
public enum StickerMetrics {
    /// A sent sticker's longest side.
    public static let side: CGFloat = 180
    /// The faint light line round its outline, and the soft shadow under both.
    public static let border: CGFloat = 1.5
    public static let borderOpacity: CGFloat = 0.85
    public static let shadowDrop: CGFloat = 1
    public static let shadowBlur: CGFloat = 3
    public static let shadowOpacity: CGFloat = 0.18
    /// How far past the picture its drawing reaches: the line, the blur
    /// and its drop, on whole points.
    public static let outset: CGFloat = 6
    /// Between stickers of one message.
    public static let gap: CGFloat = 8
    /// Under their author's name.
    public static let nameGap: CGFloat = 6

    /// The small bubble over one that answers a message or was forwarded:
    /// the room round its lines, its corners, its widest, and what is under it.
    public static let leadPadding = CGSize(width: 10, height: 6)
    public static let leadRadius: CGFloat = 14
    public static let leadWidth: CGFloat = 280
    public static let leadGap: CGFloat = 6

    // The panel, in the keyboard's place.
    /// The height without a keyboard to match yet, its safe area aside.
    /// What a 402 wide iPhone's keyboard has on iOS 27, its suggestions included.
    public static let panelHeight: CGFloat = 294
    public static let strip: CGFloat = 44
    public static let stripIcon: CGFloat = 28
    public static let stripButton: CGFloat = 36
    public static let stripGap: CGFloat = 4
    public static let stripInset: CGFloat = 8
    public static let tabs: CGFloat = 44
    public static let tabHeight: CGFloat = 32
    public static let tabWidth: CGFloat = 96
    public static let tabsRadius: CGFloat = 16
    public static let search: CGFloat = 36
    public static let searchGap: CGFloat = 8
    public static let header: CGFloat = 32
    public static let headerSize: CGFloat = 13
    public static let gridInset: CGFloat = 8
    public static let gridGap: CGFloat = 4
    /// About this wide, stretched to fill the row.
    public static let cell: CGFloat = 72
    public static let cellPadding: CGFloat = 4
    public static let emojiCell: CGFloat = 44
    public static let emojiSize: CGFloat = 32
    public static let footer: CGFloat = 48

    // Offered for a draft of one emoji.
    public static let offer: CGFloat = 64
    public static let offerPadding: CGFloat = 8
    public static let offerRadius: CGFloat = 20

    // A pack's page.
    public static let packInset: CGFloat = 16
    public static let packGap: CGFloat = 16
    public static let packCell: CGFloat = 76
    public static let packAuthor: CGFloat = 36

    /// The preview over the conversation while a sticker is held.
    public static let preview: CGFloat = 220
    public static let previewEmoji: CGFloat = 28
    public static let previewGap: CGFloat = 16
}

extension Palette {
    /// Behind the preview.
    public static let stickerPreviewGround = ColorToken(light: RGBA(red: 1, green: 1, blue: 1, alpha: 0.82), dark: RGBA(red: 0, green: 0, blue: 0, alpha: 0.72))
    /// Under the time at a sticker's foot: darker than on a photo, as it
    /// lies half on the sticker's white line.
    public static let stickerPill = ColorToken(light: RGBA(red: 0, green: 0, blue: 0, alpha: 0.45), dark: RGBA(red: 0, green: 0, blue: 0, alpha: 0.6))
    /// The lit icon and the search field, over the keyboard's own ground.
    public static let stickerPanelFill = ColorToken(light: RGBA(red: 0, green: 0, blue: 0, alpha: 0.07), dark: RGBA(red: 1, green: 1, blue: 1, alpha: 0.16))
}
