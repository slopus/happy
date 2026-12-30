#if canImport(CoreGraphics)
import CoreGraphics
#else
import Foundation
#endif
import HappyCore
import HappyLayout

/// The tile a glyph mark stands on, by what its row opens.
public enum MarkTint {
    public static func of(_ row: Row) -> (ink: ColorToken, fill: ColorToken)? {
        // An icon's tile is its own colour, faint; art's and an emoji's neutral.
        if case .icon(_, let face) = row.mark { return (Palette.text, tile(face)) }
        guard case .glyph = row.mark, row.kind == .space || row.kind == .session else { return nil }
        switch row.targetKind {
        case "bot": return (Palette.tileIndigo, Palette.tileIndigoFill)
        case "task": return (Palette.tileOrange, Palette.tileOrangeFill)
        case "artifacts": return (Palette.tilePurple, Palette.tilePurpleFill)
        case "automations": return (Palette.tileOrange, Palette.tileOrangeFill)
        case "feed": return (Palette.tileRed, Palette.tileRedFill)
        case "plugins": return (Palette.tileBlue, Palette.tileBlueFill)
        case "pipelines": return (Palette.tileTeal, Palette.tileTealFill)
        case "widgets", "widget": return (Palette.tilePurple, Palette.tilePurpleFill)
        case "handbook": return (Palette.tileGreen, Palette.tileGreenFill)
        case "quests": return (Palette.tileOrange, Palette.tileOrangeFill)
        case "memory": return (Palette.tileTeal, Palette.tileTealFill)
        case "files", "vault": return (Palette.tileIndigo, Palette.tileIndigoFill)
        case "surface":
            switch row.surfaceType {
            case "todo": return (Palette.tileGreen, Palette.tileGreenFill)
            case "calendar": return (Palette.tileRed, Palette.tileRedFill)
            case "system_monitor", "chat": return (Palette.tileTeal, Palette.tileTealFill)
            case "vault": return (Palette.tileIndigo, Palette.tileIndigoFill)
            default: return (Palette.tileBlue, Palette.tileBlueFill)
            }
        default: return (Palette.tileBlue, Palette.tileBlueFill)
        }
    }

    /// An icon's tile: its colour at `EntityIconMark`'s opacity, fainter
    /// in light than in dark, where its lighter `dark` tone stands in.
    public static func icon(_ color: String, dark: String? = nil) -> ColorToken {
        let grey = RGBA(red: 0.5, green: 0.5, blue: 0.5)
        let light = RGBA(hex: color) ?? grey, night = dark.flatMap { RGBA(hex: $0) } ?? light
        func at(_ rgba: RGBA, _ alpha: CGFloat) -> RGBA { RGBA(red: rgba.red, green: rgba.green, blue: rgba.blue, alpha: Double(alpha)) }
        return ColorToken(light: at(light, EntityIconMark.lightFill), dark: at(night, EntityIconMark.darkFill))
    }

    /// A face's tile: an icon's colour, else neutral.
    public static func tile(_ face: EntityFace) -> ColorToken {
        face.color.map { icon($0, dark: face.darkColor) } ?? Palette.tileNeutralFill
    }
}
