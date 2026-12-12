import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// V2 settings, after Telegram's settings (techniques only): under
/// the navigation bar, scrolling, the profiles as a
/// strip of circles, the chosen one's name and line, and grouped cards.
///
/// The profiles as circles: the chosen one centred, larger and
/// ringed, the others smaller either side; each grows as it nears the
/// middle, so a drag scales them continuously and a stop snaps to one.
public enum ProfileCarousel {
    public enum Metrics {
        public static let selected: CGFloat = 92
        public static let other: CGFloat = 60
        /// Centre to centre.
        public static let pitch: CGFloat = 84
        public static let ringWidth: CGFloat = 3
        /// Between the picture and its ring.
        public static let ringGap: CGFloat = 3
        /// The strip: the chosen circle with its ring.
        public static let height: CGFloat = selected + 2 * (ringWidth + ringGap)
    }

    public struct Item: Equatable, Sendable {
        /// The picture, in the strip's content space.
        public var frame: CGRect
        /// 1 in the middle, 0 a pitch or more away: the ring's alpha.
        public var emphasis: CGFloat
    }

    public static func contentWidth(count: Int, width: CGFloat) -> CGFloat {
        width + CGFloat(max(0, count - 1)) * Metrics.pitch
    }

    /// The offset that centres item `index`.
    public static func offset(for index: Int) -> CGFloat {
        CGFloat(index) * Metrics.pitch
    }

    /// The item nearest the middle at `offset`.
    public static func index(at offset: CGFloat, count: Int) -> Int {
        guard count > 0 else { return 0 }
        return min(count - 1, max(0, Int((offset / Metrics.pitch).rounded())))
    }

    /// Where a flick that would stop at `target` comes to rest: on an item.
    public static func snapped(_ target: CGFloat, count: Int) -> CGFloat {
        offset(for: index(at: target, count: count))
    }

    public static func item(_ index: Int, offset: CGFloat, width: CGFloat) -> Item {
        typealias M = Metrics
        let center = width / 2 + CGFloat(index) * M.pitch
        let distance = abs(center - (offset + width / 2))
        let emphasis = 1 - min(1, distance / M.pitch)
        let side = M.other + (M.selected - M.other) * emphasis
        return Item(
            frame: CGRect(x: center - side / 2, y: (M.height - side) / 2, width: side, height: side),
            emphasis: emphasis
        )
    }
}

/// The scrolling part: the strip, the chosen profile's name and line under
/// it, then the cards.
public struct SettingsLayout: Equatable, Sendable {
    public enum Metrics {
        public static let stripTop: CGFloat = 8
        public static let nameGap: CGFloat = 12
        public static let subtitleGap: CGFloat = 2
        public static let textSide: CGFloat = 24
        public static let cardsTop: CGFloat = 28
        /// Telegram's inset cards on a phone, in its glass style.
        public static let side: CGFloat = 16
        public static let radius: CGFloat = 26
        public static let cardGap: CGFloat = 24
        public static let row: CGFloat = 52
        /// The coloured square a row's glyph sits on, and the glyph.
        public static let tile: CGFloat = 30
        public static let tileRadius: CGFloat = 8
        public static let glyph: CGFloat = 20
        /// The title's start with a tile (Telegram's 16 + 46), and without.
        public static let textX: CGFloat = 62
        public static let plainTextX: CGFloat = 16
        public static let titleHeight: CGFloat = 22
        public static let chevron = CGSize(width: 8, height: 14)
        public static let trailing: CGFloat = 16
        public static let valueGap: CGFloat = 8
        public static let toggle = CGSize(width: 63, height: 28)
        public static let separator: CGFloat = 1 / 3
        public static let bottom: CGFloat = 32
        /// A field typed in (a page's text rows): kept this far clear of
        /// the bar and the keyboard.
        public static let fieldMargin: CGFloat = 24
        /// Searching with nothing found: the line, under the bar.
        public static let emptyTop: CGFloat = 32
        public static let emptyHeight: CGFloat = 24
        /// A card's footer: under it by this, inset from its sides by this.
        public static let footerGap: CGFloat = 8
        public static let footerInset: CGFloat = 16
        /// A card's header (desktop's group names: Agents, Team,
        /// Advanced): over it by this, inset as a footer is.
        public static let headerGap: CGFloat = 8
        /// A text row (a key, a long line): its text this far from the
        /// row's top and bottom.
        public static let textPadding: CGFloat = 14
        /// A row with a quieter line under its title (a path, an ID):
        /// taller, its title this far from its top, the line under it.
        public static let subtitledRow: CGFloat = 62
        public static let subtitledTitleTop: CGFloat = 10
        public static let subtitleHeight: CGFloat = 18
        /// A row led by art (Support's boba): the art a tile's square, where
        /// a plain row's tile sits, and the words where its title starts,
        /// wrapping; the row grows down for them, the art staying at the top.
        public static let art: CGFloat = tile
        /// Between an art row's title and the line under it.
        public static let artLineGap: CGFloat = 2
    }

    public enum Accessory: Equatable, Sendable {
        case chevron
        case toggle
        case none
    }

    public struct RowSpec: Equatable, Sendable {
        public var hasIcon: Bool
        /// The value's width before the chevron or at the end, if any.
        public var valueWidth: CGFloat?
        public var accessory: Accessory
        /// A text row's measured text, at `SettingsLayout.textWidth`: the
        /// row grows to hold it, its title the whole width.
        public var textHeight: CGFloat?
        /// A quieter line under the title.
        public var subtitle: Bool
        /// That line wrapped, measured at `titleWidth`: the row grows for it.
        /// Nil is one line.
        public var subtitleHeight: CGFloat?
        /// A row led by art: its title's and line's heights, measured at
        /// `SettingsLayout.artTextWidth`. The row grows to hold them; the
        /// art never changes size.
        public var art: ArtText?
        public init(hasIcon: Bool, valueWidth: CGFloat? = nil, accessory: Accessory, textHeight: CGFloat? = nil, subtitle: Bool = false, subtitleHeight: CGFloat? = nil, art: ArtText? = nil) {
            self.hasIcon = hasIcon
            self.valueWidth = valueWidth
            self.accessory = accessory
            self.textHeight = textHeight
            self.subtitle = subtitle
            self.subtitleHeight = subtitleHeight
            self.art = art
        }
    }

    /// An art row's words, as measured.
    public struct ArtText: Equatable, Sendable {
        public var title: CGFloat
        public var subtitle: CGFloat
        public init(title: CGFloat, subtitle: CGFloat) {
            self.title = title
            self.subtitle = subtitle
        }
    }

    /// One row, in its card's space.
    public struct Row: Equatable, Sendable {
        public var box: CGRect
        public var icon: CGRect?
        public var title: CGRect
        public var value: CGRect?
        public var chevron: CGRect?
        public var toggle: CGRect?
        /// Under the row, from the title's start; nil under a card's last row.
        public var separator: CGRect?
        /// The quieter line under the title, for a row that has one.
        public var subtitle: CGRect? = nil
        /// An art row's art.
        public var art: CGRect? = nil
    }

    public struct Card: Equatable, Sendable {
        public var frame: CGRect
        public var rows: [Row]
        /// The line under the card that says what it is for, in the
        /// page's space.
        public var footer: CGRect?
        /// The group's name over the card, in the page's space.
        public var header: CGRect? = nil
    }

    public var strip: CGRect
    /// The profile's picture over its name, on either kind of page; zero
    /// without one, or while searching.
    public var picture: CGRect
    public var name: CGRect
    public var subtitle: CGRect
    public var cards: [Card]
    public var rating: CGRect?
    public static func cardWidth(_ width: CGFloat) -> CGFloat { max(0, width - 2 * Metrics.side) }
    /// "Nothing found", while searching.
    public var empty: CGRect
    public var contentHeight: CGFloat

    /// Searching, the strip and the name are hidden and the cards move up
    /// into the strip's place. Without a strip (the accounts are a card
    /// among the others, not a row of circles) the name starts where the
    /// strip would have, and nothing else moves. A `picture` (its side)
    /// is centred there instead, the name under it. `footers` are the
    /// measured heights of the cards' footers, at `footerWidth`, by card;
    /// `headers` their headers', at the same width, each over its card,
    /// the gap above it kept.
    public init(width: CGFloat, nameHeight: CGFloat, subtitleHeight: CGFloat, cards specs: [[RowSpec]], footers: [CGFloat?] = [], headers: [CGFloat?] = [], searching: Bool = false, showsStrip: Bool = true, picture side: CGFloat? = nil, ratingBefore: Int? = nil, ratingHeight: CGFloat = 0) {
        typealias M = Metrics
        strip = showsStrip ? CGRect(x: 0, y: M.stripTop, width: width, height: ProfileCarousel.Metrics.height) : .zero
        picture = !showsStrip && !searching ? side.map { CGRect(x: ((width - $0) / 2).rounded(), y: M.stripTop, width: $0, height: $0) } ?? .zero : .zero
        let textWidth = max(0, width - 2 * M.textSide)
        let nameTop = showsStrip ? strip.maxY + M.nameGap : picture.isEmpty ? M.stripTop : picture.maxY + M.nameGap
        name = CGRect(x: M.textSide, y: nameTop, width: textWidth, height: nameHeight)
        subtitle = CGRect(x: M.textSide, y: name.maxY + M.subtitleGap, width: textWidth, height: subtitleHeight)
        let cardWidth = Self.cardWidth(width)
        var y = searching ? M.stripTop : subtitle.maxY + M.cardsTop
        empty = CGRect(x: 0, y: M.stripTop + M.emptyTop, width: width, height: M.emptyHeight)
        var cards: [Card] = []
        var bottom = searching ? M.stripTop : subtitle.maxY
        for (index, spec) in specs.enumerated() where !spec.isEmpty {
            if !searching, index == ratingBefore, ratingHeight > 0 {
                rating = CGRect(x: M.side, y: y, width: cardWidth, height: ratingHeight)
                y += ratingHeight + M.cardGap
            }
            var header: CGRect?
            if headers.indices.contains(index), let height = headers[index], height > 0 {
                header = CGRect(x: M.side + M.footerInset, y: y, width: Self.footerWidth(width), height: height)
                y += height + M.headerGap
            }
            var rows: [Row] = []
            var rowY: CGFloat = 0
            for (index, row) in spec.enumerated() {
                rows.append(Self.row(row, y: rowY, width: cardWidth, last: index == spec.count - 1))
                rowY += rows[index].box.height
            }
            let frame = CGRect(x: M.side, y: y, width: cardWidth, height: rowY)
            var footer: CGRect?
            if footers.indices.contains(index), let height = footers[index], height > 0 {
                footer = CGRect(x: M.side + M.footerInset, y: frame.maxY + M.footerGap, width: Self.footerWidth(width), height: height)
            }
            cards.append(Card(frame: frame, rows: rows, footer: footer, header: header))
            bottom = footer?.maxY ?? frame.maxY
            y = bottom + M.cardGap
        }
        self.cards = cards
        contentHeight = bottom + M.bottom
    }

    /// Where the page scrolls to show a row home's search found: its card's
    /// `row` in the middle of what shows between `insets` (the bar above,
    /// the home indicator below), as near as the content allows. Nil for a
    /// row there isn't.
    public func revealOffset(card: Int, row: Int, viewport: CGFloat, insets: LayoutInsets) -> CGFloat? {
        guard cards.indices.contains(card), cards[card].rows.indices.contains(row) else { return nil }
        let middle = cards[card].frame.minY + cards[card].rows[row].box.midY
        let shown = viewport - insets.top - insets.bottom
        let top = -insets.top
        let bottom = max(top, contentHeight + insets.bottom - viewport)
        return min(bottom, max(top, (middle - insets.top - shown / 2).rounded()))
    }

    /// Where the page rests after it changes under `offset` (another
    /// profile's rows, dissolved in place): where it was, unless this page
    /// ends sooner, then at its end; never above its top.
    public func keptOffset(_ offset: CGFloat, viewport: CGFloat, insets: LayoutInsets) -> CGFloat {
        let top = -insets.top
        let bottom = max(top, contentHeight + insets.bottom - viewport)
        return min(bottom, max(top, offset))
    }

    /// What of a page `height` high the keyboard, its top at `keyboardTop`,
    /// covers above the home indicator (`safeBottom`, which the page keeps
    /// clear already): the inset that lets its last row scroll above the
    /// keyboard. A keyboard down (nil) or floating clear of the foot covers
    /// nothing.
    public static func keyboardInset(keyboardTop: CGFloat?, height: CGFloat, safeBottom: CGFloat) -> CGFloat {
        guard let keyboardTop else { return 0 }
        return max(0, height - safeBottom - keyboardTop)
    }

    /// Where the page scrolls so `field` (in the page) shows whole between
    /// `insets` (the bar above, the keyboard below), `Metrics.fieldMargin`
    /// clear of each: the least move from `offset`, its top first when it
    /// can't fit, as far as the page scrolls. Nil when it shows already.
    public func fieldOffset(_ field: CGRect, offset: CGFloat, viewport: CGFloat, insets: LayoutInsets) -> CGFloat? {
        let top = field.minY - Metrics.fieldMargin - insets.top
        let bottom = field.maxY + Metrics.fieldMargin + insets.bottom - viewport
        let wanted = offset > top ? top : offset < bottom ? min(top, bottom) : offset
        let kept = keptOffset(wanted, viewport: viewport, insets: insets)
        return kept == offset ? nil : kept
    }

    /// The width a card's footer is measured at.
    public static func footerWidth(_ width: CGFloat) -> CGFloat {
        max(0, width - 2 * Metrics.side - 2 * Metrics.footerInset)
    }

    /// The width an art row's words are measured at: beside the art, before
    /// the chevron.
    public static func artTextWidth(_ width: CGFloat) -> CGFloat {
        max(0, width - 2 * Metrics.side - Metrics.textX - Metrics.trailing - Metrics.chevron.width - Metrics.valueGap)
    }

    /// The width a plain row's title, and a wrapped line under it, has on
    /// a page `width` wide.
    public static func titleWidth(_ spec: RowSpec, width: CGFloat) -> CGFloat {
        row(spec, y: 0, width: max(0, width - 2 * Metrics.side), last: true).title.width
    }

    /// The width a text row's text is measured at.
    public static func textWidth(_ width: CGFloat) -> CGFloat {
        max(0, width - 2 * Metrics.side - Metrics.plainTextX - Metrics.trailing)
    }

    static func row(_ spec: RowSpec, y: CGFloat, width: CGFloat, last: Bool) -> Row {
        typealias M = Metrics
        if let text = spec.art {
            // The art where a plain row's tile is and the title where its
            // title is, both at the top; the line under the title, and the
            // row as tall as the words need, as far below them as the title
            // is from its top.
            let pad = (M.row - M.titleHeight) / 2
            let titleHeight = max(M.titleHeight, text.title)
            let words = titleHeight + (text.subtitle > 0 ? M.artLineGap + text.subtitle : 0)
            let height = max(M.row, words + 2 * pad)
            let chevron = CGRect(x: width - M.trailing - M.chevron.width, y: y + ((height - M.chevron.height) / 2).rounded(), width: M.chevron.width, height: M.chevron.height)
            let textWidth = max(0, chevron.minX - M.valueGap - M.textX)
            let title = CGRect(x: M.textX, y: y + pad, width: textWidth, height: titleHeight)
            return Row(
                box: CGRect(x: 0, y: y, width: width, height: height),
                icon: nil,
                title: title,
                value: nil,
                chevron: chevron,
                toggle: nil,
                separator: last ? nil : CGRect(x: M.textX, y: y + height - M.separator, width: width - M.textX, height: M.separator),
                subtitle: text.subtitle > 0 ? CGRect(x: M.textX, y: title.maxY + M.artLineGap, width: textWidth, height: text.subtitle) : nil,
                art: CGRect(x: (M.textX - M.art) / 2, y: y + (M.row - M.art) / 2, width: M.art, height: M.art)
            )
        }
        if let height = spec.textHeight {
            // A block of text the card's width, plain, nothing beside it.
            let box = max(M.row, height + 2 * M.textPadding)
            return Row(
                box: CGRect(x: 0, y: y, width: width, height: box),
                icon: nil,
                title: CGRect(x: M.plainTextX, y: y + (box - height) / 2, width: max(0, width - M.plainTextX - M.trailing), height: height),
                value: nil,
                chevron: nil,
                toggle: nil,
                separator: last ? nil : CGRect(x: M.plainTextX, y: y + box - M.separator, width: width - M.plainTextX, height: M.separator)
            )
        }
        let textX = spec.hasIcon ? M.textX : M.plainTextX
        let subtitleHeight = max(M.subtitleHeight, spec.subtitleHeight ?? 0)
        let height = spec.subtitle ? M.subtitledRow + subtitleHeight - M.subtitleHeight : M.row
        var right = width - M.trailing
        var chevron: CGRect?
        var toggle: CGRect?
        switch spec.accessory {
        case .chevron:
            chevron = CGRect(x: right - M.chevron.width, y: y + (height - M.chevron.height) / 2, width: M.chevron.width, height: M.chevron.height)
            right -= M.chevron.width + M.valueGap
        case .toggle:
            toggle = CGRect(x: right - M.toggle.width, y: y + (height - M.toggle.height) / 2, width: M.toggle.width, height: M.toggle.height)
            right -= M.toggle.width + M.valueGap
        case .none:
            break
        }
        var value: CGRect?
        if let valueWidth = spec.valueWidth {
            let fitted = min(valueWidth.rounded(.up), max(0, (right - textX) / 2))
            value = CGRect(x: right - fitted, y: y + (height - M.titleHeight) / 2, width: fitted, height: M.titleHeight)
            right -= fitted + M.valueGap
        }
        // A subtitled row's title sits over its line; a plain one's in the middle.
        let titleY = spec.subtitle ? y + M.subtitledTitleTop : y + (height - M.titleHeight) / 2
        let title = CGRect(x: textX, y: titleY, width: max(0, right - textX), height: M.titleHeight)
        return Row(
            box: CGRect(x: 0, y: y, width: width, height: height),
            icon: spec.hasIcon ? CGRect(x: (M.textX - M.tile) / 2, y: y + (height - M.tile) / 2, width: M.tile, height: M.tile) : nil,
            title: title,
            value: value,
            chevron: chevron,
            toggle: toggle,
            separator: last ? nil : CGRect(x: textX, y: y + height - M.separator, width: width - textX, height: M.separator),
            subtitle: spec.subtitle ? CGRect(x: textX, y: title.maxY, width: title.width, height: subtitleHeight) : nil
        )
    }
}

/// The QR sheet over the chosen profile, after Telegram's QR screen: the
/// picture and the name in capitals above a sheet with a close button, a
/// title, a line, and the two buttons. Nothing of a profile is safe to
/// show as a code (a direct computer's would carry its address, an
/// account's its key), so no code card is drawn and Scan is the first
/// button.
public struct QRSheetLayout: Equatable, Sendable {
    public enum Metrics {
        public static let avatar: CGFloat = 100
        public static let nameGap: CGFloat = 16
        /// Telegram's sheet: 38 round, its title in a 54 band.
        public static let radius: CGFloat = 38
        public static let close: CGFloat = SheetCloseLayout.size
        public static let titleBand: CGFloat = 54
        public static let titleCenter: CGFloat = 36
        public static let titleHeight: CGFloat = 22
        public static let textSide: CGFloat = 30
        public static let textGap: CGFloat = 4
        public static let buttonsGap: CGFloat = 24
        public static let button: CGFloat = 52
        public static let buttonGap: CGFloat = 10
        public static let bottom: CGFloat = 16
    }

    public var avatar: CGRect
    public var name: CGRect
    public var sheet: CGRect
    /// The rest in the sheet's own space.
    public var close: CGRect
    public var title: CGRect
    public var text: CGRect
    public var primary: CGRect
    public var secondary: CGRect

    public init(size: CGSize, safeTop: CGFloat, safeBottom: CGFloat, nameHeight: CGFloat, text: Measurable) {
        typealias M = Metrics
        let inner = max(0, size.width - 2 * M.textSide)
        close = SheetCloseLayout.frame(width: size.width)
        title = CGRect(x: M.textSide + M.close, y: M.titleCenter - M.titleHeight / 2, width: max(0, size.width - 2 * (M.textSide + M.close)), height: M.titleHeight)
        self.text = CGRect(x: M.textSide, y: M.titleBand + M.textGap, width: inner, height: text.height(fitting: inner))
        primary = CGRect(x: M.textSide, y: self.text.maxY + M.buttonsGap, width: inner, height: M.button)
        secondary = CGRect(x: M.textSide, y: primary.maxY + M.buttonGap, width: inner, height: M.button)
        let height = secondary.maxY + max(safeBottom, M.bottom)
        sheet = CGRect(x: 0, y: size.height - height, width: size.width, height: height)
        let block = M.avatar + M.nameGap + nameHeight
        let top = safeTop + max(0, ((sheet.minY - safeTop - block) / 2).rounded())
        avatar = CGRect(x: ((size.width - M.avatar) / 2).rounded(), y: top, width: M.avatar, height: M.avatar)
        name = CGRect(x: M.textSide, y: avatar.maxY + M.nameGap, width: inner, height: nameHeight)
    }
}

/// The link sheet's content, over its buttons: the title, centred, then
/// what to do on the computer.
public struct LinkContentLayout: Equatable, Sendable {
    public enum Metrics {
        /// From the title to the first step, as the relay's checklist has it.
        public static let stepsGap: CGFloat = LinkComputerContentLayout.Metrics.checklistMarginTop
        public static let bottom: CGFloat = 12
    }

    public var title: CGRect
    /// Each step as a checklist row, its number where the box goes.
    public var steps: [ChecklistRowLayout]
    public var size: CGSize

    public init(width: CGFloat, title: Measurable, steps: [LinkComputerContentLayout.Row]) {
        typealias M = Metrics
        let width = max(0, width)
        self.title = CGRect(x: 0, y: 0, width: width, height: title.height(fitting: width))
        var y = self.title.maxY + M.stepsGap
        var rows: [ChecklistRowLayout] = []
        for (index, step) in steps.enumerated() {
            let row = ChecklistRowLayout(origin: CGPoint(x: 0, y: y), width: width, title: step.title, body: step.body)
            rows.append(row)
            y = row.maxY + (index < steps.count - 1 ? ChecklistRowLayout.Metrics.marginBottom : 0)
        }
        self.steps = rows
        size = CGSize(width: width, height: y + M.bottom)
    }
}

/// The link sheet's Relay | Direct switch: 60% as wide as the screen's
/// buttons and centred over them, just above the primary one
/// (`OnboardingLayout.accessory`), with the Beta tag astride its top edge
/// at Direct's end.
public struct LinkSwitchLayout: Equatable, Sendable {
    public enum Metrics {
        public static let height: CGFloat = 36
        /// Of the buttons' width.
        public static let widthShare: CGFloat = 0.6
        /// From the control's right end to the tag's.
        public static let tagInset: CGFloat = 10
    }

    public var control: CGRect
    public var tag: CGRect

    /// In the room the screen keeps for it, `accessory`.
    public init(accessory: CGRect, tag size: CGSize) {
        let width = (accessory.width * Metrics.widthShare).rounded()
        self.init(control: CGRect(x: accessory.minX + ((accessory.width - width) / 2).rounded(), y: accessory.minY, width: width, height: accessory.height), tag: size)
    }

    /// The tag on `control` where it stands now.
    public init(control: CGRect, tag size: CGSize) {
        typealias M = Metrics
        self.control = control
        let tagSize = CGSize(width: size.width.rounded(.up), height: size.height.rounded(.up))
        tag = CGRect(x: control.maxX - M.tagInset - tagSize.width, y: (control.minY - tagSize.height / 2).rounded(), width: tagSize.width, height: tagSize.height)
    }
}

