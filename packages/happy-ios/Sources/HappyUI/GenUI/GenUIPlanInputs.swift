#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

// A Gen UI form's fields (FORMS.md, the `input` primitive), planned like
// every other element: off the main thread, from the document, the width
// and the text size alone. What is typed, picked or sent is the form's
// (`GenUIForm`), drawn over the plan; it never moves anything, so a field
// is as tall open, sent, expired or with its error showing (RENDER.md M2).

struct GenUIInputMark {
    let input: GenUIInput
}

struct GenUIFieldMark {
    enum Kind: Equatable {
        /// A typed field of this kind (`date` through its picker).
        case typed(GenUIInput.Kind)
        /// A single choice from a menu.
        case dropdown
        /// A select's free-form answer.
        case other
    }

    /// The field's input.
    let input: GenUIInput
    let kind: Kind
    let placeholder: String?
}

struct GenUIOptionMark {
    enum Look { case radio, check, chip, card }

    let name: String
    /// The option's value; nil for "Other".
    let value: String?
    let look: Look
    let label: String
    /// A radio's or check box's place, in the option's space.
    let indicator: CGRect?
}

struct GenUIFieldNoteMark {
    let name: String
    /// The help line, drawn when nothing is wrong.
    let help: GenUITextMark?
    /// How many lines an error takes: as many as the help, at least one.
    let lines: Int
    /// The text size the error is set at.
    let environment: TextEnvironment?
}

/// Text styles of a form's parts.
enum GenUIFormText {
    static let label = ChatTextStyles.genuiRowTitle
    static let option = ChatTextStyles.genuiLabel.with(.figtree(.medium))
    static let note = ChatTextStyles.genuiCaption
    /// What is typed in a field, and its placeholder.
    static let field = ChatTextStyles.genuiBody

    static func string(_ text: String, _ style: ChatTextStyle, _ color: ColorToken, in environment: TextEnvironment?, lines: Int = 0) -> NSAttributedString {
        let attributes = style.attributes(color: UIColor(color), lineBreakMode: lines == 1 ? .byTruncatingTail : .byWordWrapping, in: environment)
        return NSAttributedString(string: text, attributes: attributes)
    }

    static func mark(_ string: NSAttributedString, width: CGFloat, lines: Int = 0) -> GenUITextMark {
        GenUITextMark(layout: ChatTextLayout(string, width: width, maxLines: lines), links: [], plain: string.string)
    }

    static func height(_ string: NSAttributedString, width: CGFloat, lines: Int = 0) -> CGFloat {
        ceil(ChatTextLayout(string, width: width, maxLines: lines).size.height)
    }

    static func width(_ string: NSAttributedString) -> CGFloat {
        ceil(ChatTextLayout(string, width: .greatestFiniteMagnitude, maxLines: 1).size.width)
    }

    static func line(_ style: ChatTextStyle, _ environment: TextEnvironment?) -> CGFloat {
        environment.map { style.lineHeightValue(in: $0) } ?? style.lineHeightValue
    }
}

/// `input`: a field's label, its control and the line under it.
final class GenUIInputElement: GenUIElement {
    typealias M = GenUIFormMetrics

    private let input: GenUIInput
    private let environment: TextEnvironment?
    private let label: NSAttributedString
    private let help: NSAttributedString?
    /// A toggle's second line.
    private let description: NSAttributedString?
    /// Each option's label and description, "Other" last when offered.
    private let options: [Option]
    private typealias Option = (value: String?, label: NSAttributedString, description: NSAttributedString?, image: GenUIImage?, icon: String?)
    private let fieldHeight: CGFloat
    private let noteLine: CGFloat
    /// Whether anything can be wrong with it here: such a field keeps a
    /// line under it for that even without help.
    private let checks: Bool
    private var layouts: [CGFloat: Layout] = [:]

    private struct Layout {
        var field: GenUIFieldLayout
        var label: CGRect?
        /// Each part of the control, in the control's space.
        var parts: [GenUIPlaced]
        var noteLines: Int
    }

    init(key: String, _ input: GenUIInput, context: GenUIPlanContext) {
        self.input = input
        let environment = context.environment
        self.environment = environment
        label = GenUIFormText.string(input.label, GenUIFormText.label, Palette.cardTitle, in: environment)
        help = input.help.flatMap { $0.isEmpty ? nil : GenUIFormText.string($0, GenUIFormText.note, Palette.cardDetail, in: environment) }
        description = input.kind == .toggle ? input.description.flatMap { $0.isEmpty ? nil : GenUIFormText.string($0, GenUIFormText.note, Palette.cardDetail, in: environment) } : nil
        var options = input.options.map { option in
            (value: Optional(option.value), label: GenUIFormText.string(option.label, GenUIFormText.option, Palette.cardTitle, in: environment),
             description: option.description.flatMap { $0.isEmpty ? nil : GenUIFormText.string($0, GenUIFormText.note, Palette.cardDetail, in: environment) },
             image: option.image, icon: option.icon.flatMap { GenUIIcons.exists($0) ? $0 : nil })
        }
        if let other = input.other {
            options.append((value: nil, label: GenUIFormText.string(other.label, GenUIFormText.option, Palette.cardTitle, in: environment), description: nil, image: nil, icon: nil))
        }
        self.options = options
        let line = GenUIFormText.line(GenUIFormText.field, environment)
        fieldHeight = input.kind == .multiline ? max(M.multilineHeight, 4 * line + 2 * M.fieldPaddingV) : max(M.fieldHeight, line + 2 * M.fieldPaddingV)
        noteLine = GenUIFormText.line(GenUIFormText.note, environment)
        checks = input.required || input.minLength != nil || input.maxLength != nil || [.email, .url, .number, .date].contains(input.kind)
            || input.other != nil || (input.multiple && (input.min != nil || input.max != nil))
        super.init(key: key)
    }

    override var neighbour: GenUIMetrics.Neighbour { .other }

    override func natural(_ width: CGFloat) -> CGSize { layout(width).field.size }

    override func baseline(_ width: CGFloat) -> CGFloat { GenUIFormText.line(GenUIFormText.label, environment) * 0.75 }

    private func layout(_ width: CGFloat) -> Layout {
        if let layout = layouts[width] { return layout }
        let toggle = input.kind == .toggle
        let labelHeight = toggle ? 0 : GenUIFormText.height(label, width: width)
        var parts: [GenUIPlaced] = []
        var controlHeight: CGFloat = 0
        switch input.kind {
        case .toggle:
            let row = GenUIToggleLayout(width: width) { self.toggleText(width: $0) }
            parts.append(contentsOf: toggleTexts(in: row.text))
            parts.append(GenUIPlaced(key: "\(key).switch", frame: row.control, mark: .toggle(name: input.name)))
            controlHeight = row.size.height
        case .select:
            (parts, controlHeight) = select(width)
        default:
            let box = CGRect(x: 0, y: 0, width: width, height: fieldHeight)
            parts.append(field(box, .typed(input.kind), placeholder: input.placeholder, key: "\(key).field"))
            controlHeight = fieldHeight
        }
        let helpHeight = help.map { GenUIFormText.height($0, width: width) } ?? 0
        let noteHeight = helpHeight > 0 ? helpHeight : checks ? noteLine : 0
        let field = GenUIFieldLayout(width: width, label: labelHeight, control: controlHeight, note: noteHeight)
        let layout = Layout(field: field, label: toggle ? nil : field.label, parts: parts, noteLines: max(1, Int((noteHeight / max(1, noteLine)).rounded())))
        layouts[width] = layout
        return layout
    }

    private func toggleText(width: CGFloat) -> CGFloat {
        var height = GenUIFormText.height(label, width: width)
        if let description { height += 2 + GenUIFormText.height(description, width: width) }
        return height
    }

    private func toggleTexts(in frame: CGRect) -> [GenUIPlaced] {
        let labelHeight = GenUIFormText.height(label, width: frame.width)
        var placed = [GenUIPlaced(key: "\(key).label", frame: CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: labelHeight),
                                  mark: .text(GenUIFormText.mark(label, width: frame.width)))]
        if let description {
            let height = GenUIFormText.height(description, width: frame.width)
            placed.append(GenUIPlaced(key: "\(key).description", frame: CGRect(x: frame.minX, y: frame.minY + labelHeight + 2, width: frame.width, height: height),
                                      mark: .text(GenUIFormText.mark(description, width: frame.width))))
        }
        return placed
    }

    private func field(_ frame: CGRect, _ kind: GenUIFieldMark.Kind, placeholder: String?, key: String) -> GenUIPlaced {
        GenUIPlaced(key: key, frame: frame, mark: .field(GenUIFieldMark(input: input, kind: kind, placeholder: placeholder)))
    }

    /// A select's options in its layout, then the box its "Other" answer
    /// is typed in, kept whether or not it is picked.
    private func select(_ width: CGFloat) -> ([GenUIPlaced], CGFloat) {
        var parts: [GenUIPlaced] = []
        var y: CGFloat = 0
        let other = options.last.flatMap { $0.value == nil ? $0 : nil }
        let listed = other == nil ? options : Array(options.dropLast())
        switch input.layout {
        case .dropdown:
            parts.append(field(CGRect(x: 0, y: 0, width: width, height: fieldHeight), .dropdown, placeholder: input.placeholder, key: "\(key).field"))
            y = fieldHeight
        case .chips:
            let chips = options.enumerated().map { index, option in (index, option, chipSize(option.label)) }
            let flow = GenUIBoxLayout(
                width: width, row: true, gaps: Array(repeating: M.chipGap, count: chips.count), lineGap: M.chipGap, align: .start, wrap: true,
                children: chips.map { _, _, size in .fixed(CGSize(width: min(size.width, width), height: size.height)) }
            )
            for ((index, option, _), frame) in zip(chips, flow.frames) {
                parts.append(chip(option.value, option.label, frame: frame, index: index))
            }
            y = flow.size.height
        case .cards:
            let picture = listed.contains { $0.image != nil }
            let cards = GenUICardsLayout(width: width, count: listed.count) { index, cardWidth in self.cardHeight(listed[index], width: cardWidth, picture: picture) }
            for (index, frame) in cards.frames.enumerated() {
                parts.append(card(listed[index], frame: frame, index: index, picture: picture))
            }
            y = cards.size.height
            if let other {
                y += M.cardGap
                let row = optionRow(nil, other.label, nil, icon: nil, width: width, index: listed.count)
                parts.append(row.offset(y: y))
                y += row.frame.height
            }
        case .list:
            for (index, option) in options.enumerated() {
                let row = optionRow(option.value, option.label, option.description, icon: option.icon, width: width, index: index)
                parts.append(row.offset(y: y))
                y += row.frame.height
            }
        }
        if let other {
            y += M.noteGap
            parts.append(field(CGRect(x: 0, y: y, width: width, height: fieldHeight), .other, placeholder: input.other?.placeholder ?? other.label.string, key: "\(key).other"))
            y += fieldHeight
        }
        return (parts, y)
    }

    private var indicatorLook: GenUIOptionMark.Look { input.multiple ? .check : .radio }

    private func optionKey(_ index: Int, _ value: String?) -> String { value == nil ? "\(key).other-option" : "\(key).option.\(index)" }

    private func optionRow(_ value: String?, _ label: NSAttributedString, _ description: NSAttributedString?, icon: String?, width: CGFloat, index: Int) -> GenUIPlaced {
        let layout = GenUIOptionLayout(width: width, icon: icon == nil ? 0 : GenUIMetrics.leadingIcon) { textWidth in
            GenUIFormText.height(label, width: textWidth) + (description.map { 2 + GenUIFormText.height($0, width: textWidth) } ?? 0)
        }
        let key = optionKey(index, value)
        let labelHeight = GenUIFormText.height(label, width: layout.text.width)
        var children = [GenUIPlaced(key: "\(key).label", frame: CGRect(x: layout.text.minX, y: layout.text.minY, width: layout.text.width, height: labelHeight),
                                    mark: .text(GenUIFormText.mark(label, width: layout.text.width)))]
        if let description {
            let height = GenUIFormText.height(description, width: layout.text.width)
            children.append(GenUIPlaced(key: "\(key).description", frame: CGRect(x: layout.text.minX, y: layout.text.minY + labelHeight + 2, width: layout.text.width, height: height),
                                        mark: .text(GenUIFormText.mark(description, width: layout.text.width))))
        }
        if let icon {
            children.append(GenUIPlaced(key: "\(key).icon", frame: layout.icon,
                                        mark: .glyph(name: icon, ink: GenUITone.neutral.ink, rect: CGRect(origin: .zero, size: layout.icon.size))))
        }
        let mark = GenUIOptionMark(name: input.name, value: value, look: indicatorLook, label: label.string, indicator: layout.indicator)
        return GenUIPlaced(key: key, frame: CGRect(origin: .zero, size: layout.size), mark: .option(mark), children: children)
    }

    private func chipSize(_ label: NSAttributedString) -> CGSize {
        let line = GenUIFormText.line(GenUIFormText.option, environment)
        return CGSize(width: GenUIFormText.width(label) + 2 * GenUIMetrics.chipPaddingH, height: max(GenUIMetrics.chipHeight, line + 16))
    }

    private func chip(_ value: String?, _ label: NSAttributedString, frame: CGRect, index: Int) -> GenUIPlaced {
        let key = optionKey(index, value)
        let line = ChatTextLayout(label, width: max(0, frame.width - 2 * GenUIMetrics.chipPaddingH), maxLines: 1)
        let text = GenUIPlaced(key: "\(key).label", frame: CGRect(x: GenUIMetrics.chipPaddingH, y: (frame.height - line.size.height) / 2,
                                                                  width: max(0, frame.width - 2 * GenUIMetrics.chipPaddingH), height: line.size.height),
                               mark: .text(GenUITextMark(layout: line, links: [], plain: label.string)))
        return GenUIPlaced(key: key, frame: frame, mark: .option(GenUIOptionMark(name: input.name, value: value, look: .chip, label: label.string, indicator: nil)), children: [text])
    }

    private func cardHeight(_ option: Option, width: CGFloat, picture: Bool) -> CGFloat {
        let inner = max(0, width - 2 * M.cardPadding)
        var height = picture ? GenUICardsLayout.picture(width: width).height : 0
        height += M.cardPadding + GenUIFormText.height(option.label, width: inner, lines: 2)
        if let description = option.description { height += 2 + GenUIFormText.height(description, width: inner, lines: 2) }
        return height + M.cardPadding
    }

    private func card(_ option: Option, frame: CGRect, index: Int, picture: Bool) -> GenUIPlaced {
        let key = optionKey(index, option.value)
        let inner = max(0, frame.width - 2 * M.cardPadding)
        var children: [GenUIPlaced] = []
        var y: CGFloat = 0
        if picture {
            let size = GenUICardsLayout.picture(width: frame.width)
            if var image = option.image {
                image.role = .tile
                image.viewer = nil
                children.append(GenUIPlaced(key: "\(key).image", frame: CGRect(origin: .zero, size: size), mark: .image(image, radius: 0)))
            } else {
                children.append(GenUIPlaced(key: "\(key).image", frame: CGRect(origin: .zero, size: size), mark: .surface(GenUISurface(fill: GenUITone.neutral.fill))))
            }
            y = size.height
        }
        y += M.cardPadding
        let labelHeight = GenUIFormText.height(option.label, width: inner, lines: 2)
        children.append(GenUIPlaced(key: "\(key).label", frame: CGRect(x: M.cardPadding, y: y, width: inner, height: labelHeight),
                                    mark: .text(GenUIFormText.mark(option.label, width: inner, lines: 2))))
        y += labelHeight
        if let description = option.description {
            let height = GenUIFormText.height(description, width: inner, lines: 2)
            children.append(GenUIPlaced(key: "\(key).description", frame: CGRect(x: M.cardPadding, y: y + 2, width: inner, height: height),
                                        mark: .text(GenUIFormText.mark(description, width: inner, lines: 2))))
        }
        let mark = GenUIOptionMark(name: input.name, value: option.value, look: .card, label: option.label.string, indicator: nil)
        return GenUIPlaced(key: key, frame: frame, mark: .option(mark), children: children)
    }

    override func place(_ frame: CGRect, below: CGFloat) -> GenUIPlaced {
        let layout = layout(frame.width)
        var children: [GenUIPlaced] = []
        if let labelFrame = layout.label, labelFrame.height > 0 {
            children.append(GenUIPlaced(key: "\(key).label", frame: labelFrame, mark: .text(GenUIFormText.mark(label, width: labelFrame.width))))
        }
        let control = layout.field.control
        children += layout.parts.map { $0.offset(x: control.minX, y: control.minY) }
        let note = layout.field.note
        if note.height > 0 {
            let helpMark = help.map { GenUIFormText.mark($0, width: note.width) }
            children.append(GenUIPlaced(key: "\(key).note", frame: note, mark: .fieldNote(GenUIFieldNoteMark(name: input.name, help: helpMark, lines: layout.noteLines, environment: environment))))
        }
        return GenUIPlaced(key: key, frame: frame, mark: .input(GenUIInputMark(input: input)), children: children)
    }
}

/// A framed form: its card, then the line its state is told on, one line
/// whatever the state.
final class GenUIFormFrameElement: GenUIElement {
    private let card: GenUIElement
    private let line: CGFloat
    private let inset: CGFloat
    private let environment: TextEnvironment?

    init(card: GenUIElement, context: GenUIPlanContext, inset: CGFloat = 0) {
        self.card = card
        self.inset = inset
        environment = context.environment
        line = GenUIFormText.line(GenUIFormText.note, context.environment)
        super.init(key: "#form")
    }

    override func natural(_ width: CGFloat) -> CGSize {
        CGSize(width: width, height: card.measure(width).height + GenUIFormMetrics.statusGap + line)
    }

    override func place(_ frame: CGRect, below: CGFloat) -> GenUIPlaced {
        let cardHeight = card.measure(frame.width).height
        let placed = card.place(CGRect(x: 0, y: 0, width: frame.width, height: cardHeight), below: 0)
        let status = GenUIPlaced(key: "#form.status", frame: CGRect(x: inset, y: cardHeight + GenUIFormMetrics.statusGap, width: max(0, frame.width - inset * 2), height: line), mark: .formStatus(environment))
        return GenUIPlaced(key: key, frame: frame, mark: .group, children: [placed, status])
    }
}

extension GenUIPlaced {
    func offset(x: CGFloat = 0, y: CGFloat) -> GenUIPlaced {
        var moved = self
        moved.frame = frame.offsetBy(dx: x, dy: y)
        return moved
    }
}
#endif
