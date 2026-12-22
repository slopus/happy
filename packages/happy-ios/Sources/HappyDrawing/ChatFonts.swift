#if canImport(UIKit)
import HappyLayout
import UIKit

extension ChatWeight {
    public var uiWeight: UIFont.Weight {
        switch self {
        case .regular: .regular
        case .medium: .medium
        case .semibold: .semibold
        case .bold: .bold
        }
    }

    public var figtree: Fonts.Weight {
        switch self {
        case .regular: .regular
        case .medium: .medium
        case .semibold: .semiBold
        case .bold: .bold
        }
    }
}

extension ChatTextStyle {
    public var font: UIFont {
        switch face {
        case .plex(let face): LegacyFonts.font(face, size: size)
        case .system(let weight): .systemFont(ofSize: size, weight: weight.uiWeight)
        case .systemItalic: .italicSystemFont(ofSize: size)
        case .menlo: UIFont(name: "Menlo-Regular", size: size) ?? .monospacedSystemFont(ofSize: size, weight: .regular)
        case .menloBold: UIFont(name: "Menlo-Bold", size: size) ?? .monospacedSystemFont(ofSize: size, weight: .semibold)
        case .menloItalic: UIFont(name: "Menlo-Italic", size: size) ?? .monospacedSystemFont(ofSize: size, weight: .regular)
        case .figtree(let weight): Fonts.ui(weight.figtree, size: size)
        case .figtreeOblique(let weight):
            // A browser's synthetic oblique: a quarter of the height across.
            UIFont(descriptor: Fonts.ui(weight.figtree, size: size).fontDescriptor.withMatrix(CGAffineTransform(a: 1, b: 0, c: 0.25, d: 1, tx: 0, ty: 0)), size: size)
        }
    }

    /// The face `**strong**` swaps in: desktop's 700 in Figtree, IBM Plex
    /// SemiBold everywhere else, as before.
    public var strongFace: ChatFace {
        if case .figtree = face { return .figtree(.bold) }
        return .plex(.semiBold)
    }

    /// The face `*em*` swaps in.
    public var emphasisFace: ChatFace {
        if case .figtree(let weight) = face { return .figtreeOblique(weight) }
        return .plex(.italic)
    }

    /// One line of this style.
    public var lineHeightValue: CGFloat {
        lineHeight ?? font.lineHeight.rounded(.up)
    }
}
#endif
