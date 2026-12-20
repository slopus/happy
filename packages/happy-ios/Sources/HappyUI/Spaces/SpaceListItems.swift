#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The catalog's two independently paged lists, projected through the
/// same grouped cards, type sizes and leading slots as Artifacts.
struct SpaceListInput: Sendable {
    typealias W = Strings.Spaces
    var joined = SpaceApp.Pages()
    var discover = SpaceApp.Pages()
    var note: String? = W.loading
    var width: CGFloat = 0
    var maxWidth: CGFloat = .greatestFiniteMagnitude
    var scale: CGFloat = 1
    var displayScale: CGFloat = 2
    var dark = false
    /// The custom theme, so a change of it lays the list out again.
    var theme: CustomTheme? = nil
    /// A Space's own icon over its tile's glyph, keyed by its ThumbHash, so a new one is read again.
    static let iconKind = "icon"
    static let joinedMore = "spaces:joined-more"
    static let discoverMore = "spaces:discover-more"

    func rows() -> [CardItem] {
        guard width > 0 else { return [] }
        if let note {
            return [CardItems.note("spaces:note", note, width: width, maxWidth: maxWidth, scale: scale, dark: dark, displayScale: displayScale)]
        }
        var rows: [CardItem] = []
        var seen = Set<String>()
        for (group, label, more, discover) in [(joined, W.joined, Self.joinedMore, false), (discover, W.discover, Self.discoverMore, true)] {
            let items = group.items.filter { seen.insert($0.id).inserted }
            let count = items.count + (group.cursor == nil ? 0 : 1)
            guard count > 0 else { continue }
            rows.append(CardItems.heading("spaces:" + label, label, width: width, maxWidth: maxWidth, afterCard: !rows.isEmpty, dark: dark, displayScale: displayScale))
            for (index, place) in CardPlace.run(count).enumerated() {
                let app = index < items.count ? items[index] : nil
                rows.append(row(app, id: app?.id ?? more, place: place, join: app != nil && discover))
            }
        }
        return rows
    }

    private func row(_ app: SpaceApp?, id: String, place: CardPlace, join: Bool) -> CardItem {
        typealias M = CardListMetrics
        let title = app?.title ?? W.more
        let detail = app.map(W.detail)
        let font = CardFont(.regular, M.titleSize, scale: scale)
        let small = CardFont(.regular, M.subtitleSize, scale: scale)
        let layout = CardRowLayout(
            width: width, maxWidth: maxWidth, place: place, leading: app == nil ? nil : ArtifactListMetrics.slot,
            title: CardText.measurable(title, font: font, maxLines: 1, scale: displayScale),
            subtitle: detail.map { CardText.measurable($0, font: small, maxLines: 1, scale: displayScale) },
            trailing: app == nil ? nil : CGSize(width: join ? 104 : 44, height: 44),
            titleLine: CardText.line(font, scale: displayScale), hairline: 1 / max(1, displayScale), scale: displayScale
        )
        var drawing = CardDrawing(dark: dark, displayScale: displayScale)
        if let leading = layout.leading {
            let draft = app?.publishedVersion == nil
            drawing.marks.append(.tile(leading, radius: ArtifactListMetrics.slotRadius, draft ? Palette.tileOrangeFill : Palette.tileIndigoFill))
            drawing.icon(.ionicons("layers-outline"), size: M.tileGlyph, draft ? Palette.tileOrange : Palette.tileIndigo, in: leading)
        }
        drawing.text(title, font, app == nil ? Palette.textLink : Palette.text, layout.title)
        if let detail, let frame = layout.subtitle { drawing.text(detail, small, Palette.settingsSecondary, frame) }
        drawing.rule(layout.separator)
        var item = CardItem(id: id, kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing, opens: true)
        if let frame = layout.trailing { item.overlays = [CardOverlay(kind: join ? "join" : "more", key: (join ? "join-" : "more-") + id, frame: frame)] }
        // Its own icon lands over the glyph, which stays while it loads.
        if let frame = layout.leading, case .image(_, let thumbhash)? = app?.icon {
            item.overlays.append(CardOverlay(kind: Self.iconKind, key: "icon|\(id)|\(thumbhash ?? "")", frame: frame, radius: ArtifactListMetrics.slotRadius))
        }
        item.accessibilityLabel = title
        item.accessibilityValue = detail
        return item
    }
}
#endif
