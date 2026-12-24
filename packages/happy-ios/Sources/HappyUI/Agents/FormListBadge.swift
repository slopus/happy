#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// A home row whose conversation has GenUI Forms waiting
/// (`Row.formAlert`), quietly: the first form's label under its title in
/// the secondary ink, after the small shield when it is Happy's own
/// security prompt (and nothing otherwise), and how many wait in a grey
/// capsule at its end.
enum FormListBadge {
    nonisolated static var font: UIFont { Fonts.ui(.bold, size: 12) }
    nonisolated static var labelFont: UIFont { Fonts.ui(.regular, size: GroupedSidebarMetrics.detailSize) }

    nonisolated static func ink(_ summary: FormSummary) -> ColorToken { Palette.settingsSecondary }

    nonisolated static func glyph(_ summary: FormSummary) -> String? {
        summary.security ? FormLook.shield : nil
    }

    nonisolated static func words(_ summary: FormSummary) -> String { MessagingRules.countText(summary.count) }

    nonisolated static func textSize(_ summary: FormSummary) -> CGSize {
        let size = NSAttributedString(string: words(summary), attributes: [.font: font]).size()
        return CGSize(width: size.width.rounded(.up), height: size.height.rounded(.up))
    }

    /// The lane its capsule takes at the row's end.
    nonisolated static func laneWidth(_ summary: FormSummary) -> CGFloat {
        MessagingBadgeLayout.width(text: textSize(summary))
    }

    /// The capsule in `lane`, in the current context.
    nonisolated static func draw(_ summary: FormSummary, in lane: CGRect, scale: CGFloat) {
        let layout = MessagingBadgeLayout(text: textSize(summary), lane: lane, scale: scale)
        UIColor(Palette.textSecondary).withAlphaComponent(0.18).setFill()
        UIBezierPath(roundedRect: layout.capsule, cornerRadius: layout.capsule.height / 2).fill()
        NSAttributedString(string: words(summary), attributes: [.font: font, .foregroundColor: UIColor(Palette.text)]).draw(in: layout.text)
    }

    /// The label line in `box`: the shield, if it has one, then the server's label.
    nonisolated static func drawLabel(_ summary: FormSummary, in box: CGRect, scale: CGFloat) {
        let side: CGFloat = 12
        let color = UIColor(ink(summary))
        var x = box.minX
        if let name = glyph(summary) {
            let image = UIImage.icon(.ionicons(name), size: side, scale: scale)
            SidebarItemDrawing.drawGlyph(image, color: color, in: CGRect(x: box.minX, y: box.minY, width: image.size.width, height: box.height))
            x += image.size.width + 4
        }
        let text = NSAttributedString(string: FormAlert.label(summary), attributes: [.font: labelFont, .foregroundColor: color])
        SidebarItemDrawing.drawLine(text, in: CGRect(x: x, y: box.minY, width: max(0, box.maxX - x), height: box.height), scale: scale)
    }
}
#endif
