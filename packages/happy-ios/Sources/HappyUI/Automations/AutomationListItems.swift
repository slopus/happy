#if canImport(UIKit)
import Foundation
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// What the Automations list derives from: the automata the engine last
/// read (nil before a read of them succeeded), whether the person may ask
/// the Chief of Staff, and the screen's width, text size, theme and clock.
struct AutomationListInput: Sendable {
    var automata: [Automaton]?
    var canAsk = false
    var words = AutomationWords.english
    var width: CGFloat = 0
    var maxWidth: CGFloat = .greatestFiniteMagnitude
    /// What the list shows between its insets: a note in place of the
    /// whole list stands in its middle.
    var height: CGFloat = 0
    var scale: CGFloat = 1
    var displayScale: CGFloat = 2
    var dark = false
    /// The custom theme, so a change of it lays the list out again.
    var theme: CustomTheme? = nil
    var now = Date()
}

/// The list's slots, worked out off the main thread (desktop's Automations
/// page on a phone): every automation not archived, in the server's
/// order, in one card: its face, its name with a lock where only some
/// people see it, its status's title, a pill with where it stands, and
/// when that last changed. With none, the empty state and an ask of the
/// Chief of Staff.
enum AutomationListItems {
    static func rowId(_ automaton: Automaton) -> String { "automaton:\(automaton.id)" }
    static let askId = "automations:ask"
    static let faceKind = "face"

    /// The overlay key of an automaton's face: its picture, or its placeholder.
    nonisolated static func faceKey(_ automaton: Automaton) -> String { "\(automaton.id)|\(automaton.avatar ?? "-")" }

    /// The face an automaton wears: its picture, else the placeholder its
    /// ID picks, as a bot's.
    nonisolated static func face(_ automaton: Automaton) -> Row.Mark {
        guard let path = automaton.avatarPath else { return .placeholder(seed: automaton.id) }
        return .image(path: path, thumbhash: automaton.avatar.flatMap { $0.isEmpty ? nil : $0 })
    }

    nonisolated static func items(_ input: AutomationListInput) -> [CardItem] {
        guard input.width > 0 else { return [] }
        let words = input.words
        func note(_ id: String, _ text: String, size: CGFloat = CardListMetrics.noteSize, padding: CGFloat = 12, scene: StateScene? = nil, fill: Bool = false) -> CardItem {
            CardItems.note("automations:note:\(id)", text, size: size, padding: padding, scene: scene, fill: fill ? input.height : nil, width: input.width,
                           maxWidth: input.maxWidth, scale: input.scale, dark: input.dark, displayScale: input.displayScale)
        }
        guard let automata = input.automata else { return [note("loading", words.loading, padding: 24, scene: .snail, fill: true)] }
        guard !automata.isEmpty else {
            var items = [note("empty", words.empty, size: 17, padding: 24, scene: .robot), note("detail", words.emptyDetail, padding: 0)]
            if input.canAsk {
                items.append(CardItems.heading("automations:gap", "", width: input.width, maxWidth: input.maxWidth, afterCard: false, dark: input.dark,
                                               displayScale: input.displayScale))
                items.append(ask(input))
            }
            return items
        }
        return zip(automata, CardPlace.run(automata.count)).map { row($0, place: $1, input: input) }
    }

    nonisolated static func row(_ automaton: Automaton, place: CardPlace, input: AutomationListInput) -> CardItem {
        typealias M = CardListMetrics
        typealias A = AutomationRowMetrics
        let words = input.words
        let titleFont = CardFont(.medium, M.titleSize, scale: input.scale)
        let small = CardFont(.regular, M.subtitleSize, scale: input.scale)
        let pillFont = CardFont(.medium, A.pillSize, scale: input.scale)
        let name = automaton.name.isEmpty ? (automaton.username ?? "") : automaton.name
        let status = automaton.status.flatMap { $0.title.isEmpty ? nil : $0.title }
        let pill = automaton.status.map(words.pill)
        let updated = automaton.status.map { words.updated($0.updatedAt, now: input.now) }
        let pillText = pill.map { CardText.measure($0, font: pillFont, width: input.width / 2, maxLines: 1, scale: input.displayScale) } ?? .zero
        let updatedSize = updated.map { CardText.measure($0, font: small, width: 10_000, maxLines: 1, scale: input.displayScale) } ?? .zero
        let layout = AutomationRowLayout(
            width: input.width, maxWidth: input.maxWidth, place: place,
            title: CardText.measurable(name, font: titleFont, maxLines: 1, scale: input.displayScale), titleLine: CardText.line(titleFont, scale: input.displayScale),
            locked: automaton.restricted, pillText: pillText,
            status: status.map { CardText.measurable($0, font: small, maxLines: 2, scale: input.displayScale) },
            updated: updatedSize, hairline: 1 / max(1, input.displayScale), scale: input.displayScale
        )
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        drawing.text(name, titleFont, Palette.text, layout.title)
        if let lock = layout.lock { drawing.icon(.ionicons("lock-closed"), size: A.lock, Palette.settingsSecondary, in: lock) }
        if let pill, let state = automaton.status {
            let look = tint(state)
            drawing.marks.append(.tile(layout.pill, radius: layout.pill.height / 2, look.fill))
            drawing.text(pill, pillFont, look.ink, layout.pillText)
        }
        if let status, let frame = layout.status { drawing.text(status, small, Palette.settingsSecondary, frame, wraps: true) }
        if let updated { drawing.text(updated, small, Palette.settingsSecondary, layout.updated) }
        drawing.rule(layout.separator)
        var item = CardItem(id: rowId(automaton), kind: .row, size: layout.size, card: layout.card, place: place, drawing: drawing, opens: automaton.agentId != nil)
        item.overlays = [CardOverlay(kind: faceKind, key: faceKey(automaton), frame: layout.avatar, radius: M.tileRadius)]
        item.accessibilityLabel = name
        item.accessibilityValue = [automaton.restricted ? words.restricted : nil, pill, status, updated].compactMap { $0 }.joined(separator: ", ")
        return item
    }

    /// The pill's ink and fill, by where it stands: blocked asks for the
    /// reader, as a question waiting does; how a completed one ended.
    nonisolated static func tint(_ status: Automaton.Status) -> (ink: ColorToken, fill: ColorToken) {
        switch (status.state, status.outcome) {
        case (.ongoing, _): (Palette.tileBlue, Palette.tileBlueFill)
        case (.blocked, _): (Palette.tileOrange, Palette.tileOrangeFill)
        case (.completed, .success?): (Palette.tileGreen, Palette.tileGreenFill)
        case (.completed, .failure?): (Palette.tileRed, Palette.tileRedFill)
        default: (Palette.settingsSecondary, Palette.surfaceHighest)
        }
    }

    /// The empty list's one action: the Chief of Staff's conversation,
    /// with the ask typed in.
    nonisolated static func ask(_ input: AutomationListInput) -> CardItem {
        typealias M = CardListMetrics
        let font = CardFont(.regular, M.titleSize, scale: input.scale)
        let title = input.words.ask
        let layout = CardRowLayout(width: input.width, maxWidth: input.maxWidth, place: .alone, leading: CGSize(width: M.tile, height: M.tile),
                                   title: CardText.measurable(title, font: font, maxLines: 2, scale: input.displayScale), hairline: 1 / max(1, input.displayScale),
                                   scale: input.displayScale)
        var drawing = CardDrawing(dark: input.dark, displayScale: input.displayScale)
        if let tile = layout.leading {
            drawing.marks.append(.tile(tile, radius: M.tileRadius, Palette.tileOrangeFill))
            drawing.icon(.ionicons(Rows.automatonGlyph), size: M.tileGlyph, Palette.tileOrange, in: tile)
        }
        drawing.text(title, font, Palette.text, layout.title, wraps: true)
        var item = CardItem(id: askId, kind: .row, size: layout.size, card: layout.card, place: .alone, drawing: drawing, opens: true)
        item.accessibilityLabel = title
        return item
    }
}
#endif
