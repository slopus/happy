import CoreGraphics
import HappyCore
import HappyLayout

/// The tile a glyph mark stands on, by what its row opens.
public enum MarkTint {
    public static func of(_ row: Row) -> (ink: ColorToken, fill: ColorToken)? {
        // A built-in icon's tile is its own colour, faint.
        if case .icon(_, let color) = row.mark { return (Palette.text, icon(color)) }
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
        case "memory": return (Palette.tileTeal, Palette.tileTealFill)
        case "files": return (Palette.tileIndigo, Palette.tileIndigoFill)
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

    /// A built-in icon's tile: its colour at `EntityIconMark`'s opacity,
    /// fainter in light than in dark.
    public static func icon(_ color: String) -> ColorToken {
        let rgba = RGBA(hex: color) ?? RGBA(red: 0.5, green: 0.5, blue: 0.5)
        func at(_ alpha: CGFloat) -> RGBA { RGBA(red: rgba.red, green: rgba.green, blue: rgba.blue, alpha: Double(alpha)) }
        return ColorToken(light: at(EntityIconMark.lightFill), dark: at(EntityIconMark.darkFill))
    }
}
