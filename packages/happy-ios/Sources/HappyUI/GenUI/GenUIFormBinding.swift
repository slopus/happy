#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit
import UltraView

// A Gen UI form at run time (FORMS.md "Wire contract (clients)"): what is
// typed and picked on this phone, the state the server keeps with the tool
// call, and the one answer sent through it. The plan never changes for any
// of it; the form only redraws the parts it owns and feeds the native
// controls laid over the plan's boxes.

/// What a form's drawn part shows now. Read by its drawing on Ultraview's
/// display queue, written on the main thread.
struct GenUIFormLook: Equatable, Sendable {
    var picked = false
    var enabled = true
    /// A field's error, or the line under the card.
    var text: String?
    var tone: GenUITone?
}

final class GenUIFormCell: @unchecked Sendable {
    private let lock = NSLock()
    private var value = GenUIFormLook()

    var look: GenUIFormLook {
        get { lock.withLock { value } }
        set { lock.withLock { value = newValue } }
    }
}

struct GenUIOptionNodes: @unchecked Sendable {
    let key: String
    let mark: GenUIOptionMark
    let node: UltraNode
    let cell: GenUIFormCell
    let indicator: UltraNode?
    /// A chip's or card's border, an accent ring once picked.
    let ring: UltraNode?
}

struct GenUINoteNodes: @unchecked Sendable {
    let name: String
    let node: UltraNode
    let cell: GenUIFormCell
    let help: String?
}

struct GenUIStatusNodes: @unchecked Sendable {
    let node: UltraNode
    let cell: GenUIFormCell
}

/// A plan's form parts as built.
struct GenUIFormNodes: @unchecked Sendable {
    var options: [GenUIOptionNodes] = []
    var notes: [GenUINoteNodes] = []
    var status: GenUIStatusNodes?
    /// The elements whose action is `submit`, by key.
    var submits: [String: GenUIChoiceNodes] = [:]
    /// Typed fields' borders, which take the danger ink on an error.
    var boxes: [UltraNode] = []
    /// Nodes drawn from their cells, drawn again when the form changes.
    var drawn: [(node: UltraNode, make: @Sendable (Bool) -> any Drawing)] = []

    var isEmpty: Bool { options.isEmpty && notes.isEmpty && status == nil && submits.isEmpty }
}

/// A select option's radio and check box.
enum GenUIFormMarks {
    static func indicator(_ look: GenUIOptionMark.Look, _ state: GenUIFormLook, in bounds: CGRect) {
        let ink = UIColor(state.picked ? GenUITone.accent.ink : Palette.genuiTertiary)
        let box = bounds.insetBy(dx: 1, dy: 1)
        switch look {
        case .check:
            let path = UIBezierPath(roundedRect: box, cornerRadius: 5)
            if state.picked {
                ink.setFill()
                path.fill()
                GenUIIcons.draw("check", in: box.insetBy(dx: 3, dy: 3), ink: UIColor(Palette.cardFill))
            } else {
                ink.setStroke()
                let ring = UIBezierPath(roundedRect: box.insetBy(dx: 0.75, dy: 0.75), cornerRadius: 4.5)
                ring.lineWidth = 1.5
                ring.stroke()
            }
        default:
            ink.setStroke()
            let ring = UIBezierPath(ovalIn: box.insetBy(dx: 0.75, dy: 0.75))
            ring.lineWidth = 1.5
            ring.stroke()
            if state.picked {
                ink.setFill()
                UIBezierPath(ovalIn: box.insetBy(dx: box.width / 4, dy: box.height / 4)).fill()
            }
        }
    }
}

/// One form, one tool call's: shared by every view that shows the call
/// (`of`), so an edit in one shows in the others. Main thread only.
@MainActor
final class GenUIForm {
    enum Phase: Equatable {
        case idle
        case sending(element: String)
        /// Fields are marked; nothing was sent.
        case invalid
        /// Never reached the server; pressing again tries again under the same ID.
        case failed
        case refused(String?)
    }

    let identity: String
    private(set) var inputs: [(key: String, input: GenUIInput)] = []
    private var draft: [String: GenUIFormValue] = [:]
    private(set) var issues: [String: GenUIFormIssue] = [:]
    private var server: GenUIFormState?
    /// What the server answered this phone's submission, until its update arrives.
    private var replied: GenUIFormState?
    private(set) var phase = Phase.idle
    /// The server takes answers (`capabilities.forms`) and the card is a call's.
    private(set) var served = false
    private(set) var call: (agentId: String, callId: String)?
    weak var client: AgentClient?
    /// Where `submit` sends a GenUI Forms request's answer (the tray's,
    /// through `FormInbox`), in place of a tool call's route.
    var sink: ((_ element: String, _ values: [String: JSONValue]) async -> GenUIFormReply)?
    private let shown = NSHashTable<GenUIFormBinding>.weakObjects()

    init(identity: String) {
        self.identity = identity
    }

    /// The state the server keeps, as this phone last heard it.
    var state: GenUIFormState? { GenUIFormState.latest(server, replied) }
    var isSending: Bool { if case .sending = phase { true } else { false } }
    /// Fields take edits, and `submit` sends.
    var editable: Bool { served && state?.isOpen == true && !isSending }

    /// The call's form as the server says it is now, and the document's fields.
    func update(document: GenUIRenderDocument, state: GenUIFormState?, served: Bool, call: (agentId: String, callId: String)?) {
        let inputs = document.inputs
        let changed = inputs.map(\.key) != self.inputs.map(\.key) || inputs.map(\.input) != self.inputs.map(\.input)
            || state != server || served != self.served || call?.agentId != self.call?.agentId || call?.callId != self.call?.callId
        guard changed else { return }
        self.inputs = inputs
        server = state
        self.served = served
        self.call = call
        // Closed, nothing local is left to show.
        if self.state?.isOpen == false {
            issues = [:]
            if !isSending { phase = .idle }
        }
        changedAll()
    }

    func input(_ name: String) -> GenUIInput? { inputs.first { $0.input.name == name }?.input }

    /// What a field shows: the answer sent, once sent; its first value once
    /// closed unanswered; what is typed here while open.
    func value(_ name: String) -> GenUIFormValue {
        guard let input = input(name) else { return .text("") }
        switch state?.state {
        case .submitted?:
            return state?.submission?.values[name].flatMap { GenUIFormValue($0, for: input) } ?? input.initial
        case .expired?, .cancelled?:
            return input.initial
        default:
            return draft[name] ?? input.initial
        }
    }

    func set(_ name: String, _ value: GenUIFormValue) {
        guard editable, input(name) != nil, value != self.value(name) else { return }
        draft[name] = value
        settle(name)
    }

    /// The text of a select's "Other" answer.
    func setOther(_ name: String, _ text: String) {
        guard editable, case .select(let selected, _) = value(name) else { return }
        draft[name] = .select(selected: selected, other: text)
        settle(name)
    }

    /// A tap on an option, nil for "Other": a single choice takes it, a
    /// multiple one takes or lets go of it. Returns whether "Other" was
    /// just picked, for its box to take the keyboard.
    @discardableResult
    func pick(_ name: String, _ option: String?) -> Bool {
        guard editable, let input = input(name), input.kind == .select else { return false }
        let now = value(name)
        var selected = now.selected
        var other = now.other
        if input.multiple {
            if let option {
                if let index = selected.firstIndex(of: option) { selected.remove(at: index) } else { selected.append(option) }
                // Kept in the options' order.
                selected = input.options.map(\.value).filter(selected.contains)
            } else {
                other = other == nil ? "" : nil
            }
        } else if let option {
            selected = [option]
            other = nil
        } else {
            selected = []
            other = other ?? ""
        }
        draft[name] = .select(selected: selected, other: other)
        settle(name)
        if input.submitOnPick, option != nil, let key = inputs.first(where: { $0.input.name == name })?.key {
            submit(element: key)
        }
        return option == nil && other != nil
    }

    private func settle(_ name: String) {
        issues[name] = nil
        if phase == .invalid, issues.isEmpty { phase = .idle }
        if case .failed = phase { phase = .idle }
        if case .refused = phase { phase = .idle }
        changedAll()
    }

    /// `element` (a submit button or press, or a `submitOnPick` select)
    /// was activated: every field is checked here first, then the answer
    /// goes, once, under one ID for every try.
    func submit(element: String) {
        let sink = sink
        guard editable, sink != nil || (call != nil && client != nil) else { return }
        let values = Dictionary(uniqueKeysWithValues: inputs.map { ($0.input.name, value($0.input.name)) })
        let found = GenUIFormCheck.issues(inputs.map(\.input), values)
        guard found.isEmpty else {
            issues = found
            phase = .invalid
            changedAll()
            if let first = inputs.first(where: { found[$0.input.name] != nil }) {
                for binding in shown.allObjects { binding.reveal(first.input.name) }
            }
            return
        }
        issues = [:]
        phase = .sending(element: element)
        changedAll()
        let answers = Dictionary(uniqueKeysWithValues: inputs.map { ($0.input.name, values[$0.input.name]!.json(for: $0.input)) })
        let call = call, client = client
        Task { [weak self] in
            let reply: GenUIFormReply
            if let sink { reply = await sink(element, answers) }
            else if let call, let client { reply = await client.formSubmissions.submit(agentId: call.agentId, callId: call.callId, element: element, values: answers, via: client) }
            else { reply = .failed }
            self?.heard(reply)
        }
    }

    private func heard(_ reply: GenUIFormReply) {
        switch reply {
        case .taken(let form), .closed(let form):
            replied = GenUIFormState.latest(replied, form)
            phase = .idle
            issues = [:]
            Haptics.play(.send)
        case .invalid(let fields):
            var named: [String: GenUIFormIssue] = [:]
            for (name, message) in fields where input(name) != nil { named[name] = .server(message) }
            issues = named
            // A field the card doesn't draw has its words on the card's line.
            phase = named.count == fields.count ? .invalid : .refused(fields.first { input($0.key) == nil }?.value)
            if let first = inputs.first(where: { named[$0.input.name] != nil }) {
                for binding in shown.allObjects { binding.reveal(first.input.name) }
            }
        case .refused(_, let message):
            phase = .refused(message)
        case .failed:
            phase = .failed
        }
        changedAll()
    }

    /// The line under the card, and its tone.
    var status: (text: String, tone: GenUITone) {
        switch phase {
        case .sending: return (Strings.GenUIForm.sending, .muted)
        case .invalid: return (Strings.GenUIForm.check, .danger)
        case .failed: return (Strings.GenUIForm.failed, .danger)
        case .refused(let message): return (message.flatMap { $0.isEmpty ? nil : $0 } ?? Strings.GenUIForm.refused, .danger)
        case .idle: break
        }
        switch state?.state {
        case .submitted?: return (Strings.GenUIForm.answered, .success)
        case .expired?: return (Strings.GenUIForm.expired, .muted)
        case .cancelled?: return (Strings.GenUIForm.cancelled, .muted)
        case .open?:
            guard served else { return (Strings.GenUIForm.unsupported, .muted) }
            guard state?.mode == .wait else { return (Strings.GenUIForm.open, .muted) }
            if let expires = state?.expiresAt {
                let time = DateFormatter.localizedString(from: Date(timeIntervalSince1970: expires / 1000), dateStyle: .none, timeStyle: .short)
                return (Strings.GenUIForm.waiting(until: time), .muted)
            }
            return (Strings.GenUIForm.waiting, .muted)
        case nil:
            return (served ? Strings.GenUIForm.open : Strings.GenUIForm.unsupported, .muted)
        }
    }

    fileprivate func watch(_ binding: GenUIFormBinding) { shown.add(binding) }

    private func changedAll() {
        for binding in shown.allObjects { binding.refresh() }
    }

    /// Each card's form, the latest `limit`, wherever it shows.
    private static var forms: [String: GenUIForm] = [:]
    private static var order: [String] = []
    static let limit = 64

    static func of(identity: String) -> GenUIForm {
        order.removeAll { $0 == identity }
        order.append(identity)
        if let form = forms[identity] { return form }
        let form = GenUIForm(identity: identity)
        forms[identity] = form
        if order.count > limit { forms[order.removeFirst()] = nil }
        return form
    }
}

/// One shown document's form: its drawn parts and native controls, kept
/// in step with its form.
@MainActor
final class GenUIFormBinding: NSObject {
    let form: GenUIForm
    private let nodes: GenUIFormNodes
    let controls: GenUIFormControls
    private let dark: () -> Bool
    /// The appearance the drawn parts were last drawn for.
    private var drawnDark: Bool?

    init(form: GenUIForm, nodes: GenUIFormNodes, plan: GenUIPlan, dark: @escaping () -> Bool) {
        self.form = form
        self.nodes = nodes
        self.dark = dark
        controls = GenUIFormControls(plan: plan)
        super.init()
        controls.form = form
        form.watch(self)
        refresh()
    }

    /// Draws again what the form decides that changed: a keystroke that
    /// changes no look redraws nothing.
    func refresh() {
        let editable = form.editable
        let state = form.state
        let sent = state?.state == .submitted ? state?.submission?.element : nil
        var changed = false
        for option in nodes.options {
            let value = form.value(option.mark.name)
            let picked = option.mark.value.map { value.selected.contains($0) } ?? (value.other != nil)
            let look = GenUIFormLook(picked: picked, enabled: editable)
            guard option.cell.look != look else { continue }
            option.cell.look = look
            changed = true
            option.node.updateStyle { style in
                style.opacity = editable || picked ? 1 : 0.45
                if option.mark.look == .chip || option.mark.look == .card {
                    style.backgroundColor = picked ? Color(GenUITone.accent.fill) : Color(Palette.button)
                }
            }
            option.ring?.updateStyle { style in
                style.borderColor = Color(picked ? GenUITone.accent.ink : Palette.divider)
                style.borderWidth = picked ? GenUIFormMetrics.pickedRing : 1
            }
            option.node.accessibility.hint = picked ? Strings.GenUI.selected : nil
            option.node.accessibility.role = editable ? .button : .none
        }
        for note in nodes.notes {
            let text = form.issues[note.name].map(Strings.GenUIForm.issue)
            let look = GenUIFormLook(text: text, tone: text == nil ? nil : .danger)
            guard note.cell.look != look else { continue }
            note.cell.look = look
            changed = true
            note.node.accessibility.label = text ?? note.help ?? ""
        }
        if let status = nodes.status {
            let (text, tone) = form.status
            let look = GenUIFormLook(text: text, tone: tone)
            if status.cell.look != look {
                status.cell.look = look
                status.node.accessibility.label = text
                changed = true
            }
        }
        for (key, submit) in nodes.submits {
            let chosen = sent == key
            let sending = { if case .sending(let element) = form.phase { element == key } else { false } }()
            submit.node.updateStyle { style in
                style.opacity = editable || chosen || sending ? (sending ? 0.6 : 1) : 0.4
                if case .button = submit.look, chosen {
                    style.backgroundColor = Color(GenUITone.accent.fill)
                    style.borderColor = Color(GenUITone.accent.ink)
                }
            }
            if let primary = submit.primary, chosen, !primary.chosen {
                primary.chosen = true
                changed = true
            }
            if case .press(let ground) = submit.look {
                ground.updateStyle { $0.backgroundColor = chosen ? Color(GenUITone.accent.fill) : nil }
            }
            submit.node.accessibility.hint = chosen ? Strings.GenUI.selected : editable ? nil : Strings.GenUI.unavailable
        }
        let dark = dark()
        if changed || drawnDark != dark {
            drawnDark = dark
            for (node, make) in nodes.drawn { node.drawing = make(dark) }
        }
        controls.refresh()
    }

    /// Brings a field into view, and a typed one its keyboard.
    func reveal(_ name: String) {
        controls.reveal(name)
    }
}

/// The conversation a form is in, found up the responder chain: where a
/// field is brought into view, and what lets its keyboard go as the
/// composer's goes, by a drag down the chat or a tap away.
@MainActor
protocol GenUIFieldRevealing: AnyObject {
    /// `above`: how much over the view to show with it, its label's room.
    func genUIReveal(_ view: UIView, above: CGFloat)
    /// `field` took the keyboard: shown now, and again once the keyboard
    /// has carried the composer up.
    func genUIFieldBeganEditing(_ field: UIView, above: CGFloat)
}

/// The native controls of a form, laid over the plan's boxes: text fields,
/// a text view, a date's button and its calendar, a dropdown's menu,
/// switches. Only the controls take touches; the drawn form under them
/// takes the rest. No bar rides a field's keyboard: return moves to the
/// next field (a multiline one takes a new line), and the keyboard goes
/// as the composer's does (`GenUIFieldRevealing`).
@MainActor
final class GenUIFormControls: UIView, UITextFieldDelegate, UITextViewDelegate {
    weak var form: GenUIForm?
    private struct Control {
        let name: String
        let field: GenUIFieldMark?
        let view: UIView
    }

    private var controls: [Control] = []
    /// The typed fields return moves through, in the document's order.
    private var chain: [UIView] = []
    private var placeholders: [ObjectIdentifier: UILabel] = [:]
    /// A date's clear button, by its field's name: an optional date's, once picked.
    private var clears: [String: UIButton] = [:]

    init(plan: GenUIPlan) {
        super.init(frame: CGRect(origin: .zero, size: plan.size))
        for (placed, frame) in plan.root.flattened() {
            switch placed.mark {
            case .field(let field): add(field, frame: frame)
            case .toggle(let name):
                let toggle = UISwitch()
                toggle.frame = CGRect(origin: CGPoint(x: frame.maxX - toggle.intrinsicContentSize.width, y: frame.midY - toggle.intrinsicContentSize.height / 2),
                                      size: toggle.intrinsicContentSize)
                toggle.accessibilityIdentifier = "genui-form-\(name)"
                toggle.addAction(UIAction { [weak self, weak toggle] _ in
                    guard let toggle else { return }
                    self?.form?.set(name, .toggle(toggle.isOn))
                }, for: .valueChanged)
                addSubview(toggle)
                controls.append(Control(name: name, field: nil, view: toggle))
            default:
                break
            }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        subviews.contains { !$0.isHidden && $0.isUserInteractionEnabled && $0.frame.contains(point) }
    }

    private func add(_ field: GenUIFieldMark, frame: CGRect) {
        let name = field.input.name
        let inset = frame.insetBy(dx: GenUIFormMetrics.fieldPaddingH, dy: 0)
        let font = GenUIFormText.field.font(in: nil)
        let view: UIView
        switch field.kind {
        case .typed(.multiline):
            let text = UITextView(frame: frame.insetBy(dx: GenUIFormMetrics.fieldPaddingH - 4, dy: 4))
            text.backgroundColor = .clear
            text.font = font
            text.textColor = UIColor(Palette.cardTitle)
            text.textContainerInset = UIEdgeInsets(top: GenUIFormMetrics.fieldPaddingV - 4, left: 0, bottom: GenUIFormMetrics.fieldPaddingV - 4, right: 0)
            text.delegate = self
            text.accessibilityLabel = field.input.label
            let placeholder = UILabel(frame: CGRect(x: 4, y: GenUIFormMetrics.fieldPaddingV - 4, width: text.bounds.width - 8, height: font.lineHeight))
            placeholder.font = font
            placeholder.textColor = UIColor(Palette.genuiTertiary)
            placeholder.text = field.placeholder
            text.addSubview(placeholder)
            placeholders[ObjectIdentifier(text)] = placeholder
            chain.append(text)
            view = text
        case .typed(.date):
            view = dateButton(field, frame: frame)
        case .dropdown:
            let button = UIButton(type: .system)
            button.frame = frame
            button.contentHorizontalAlignment = .fill
            var configuration = UIButton.Configuration.plain()
            configuration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: GenUIFormMetrics.fieldPaddingH, bottom: 0, trailing: GenUIFormMetrics.fieldPaddingH)
            configuration.image = Glyphs.image("chevron-down", size: 12)
            configuration.imagePlacement = .trailing
            configuration.imagePadding = 8
            button.configuration = configuration
            button.showsMenuAsPrimaryAction = true
            button.accessibilityLabel = field.input.label
            view = button
        default:
            let text = UITextField(frame: inset)
            text.font = font
            text.textColor = UIColor(Palette.cardTitle)
            text.delegate = self
            text.accessibilityLabel = field.kind == .other ? "\(field.input.label), \(field.input.other?.label ?? "")" : field.input.label
            text.attributedPlaceholder = field.placeholder.map { NSAttributedString(string: $0, attributes: [.font: font, .foregroundColor: UIColor(Palette.genuiTertiary)]) }
            text.clearButtonMode = .never
            switch field.kind {
            case .typed(.email):
                text.keyboardType = .emailAddress
                text.textContentType = .emailAddress
                text.autocapitalizationType = .none
                text.autocorrectionType = .no
            case .typed(.url):
                text.keyboardType = .URL
                text.textContentType = .URL
                text.autocapitalizationType = .none
                text.autocorrectionType = .no
            case .typed(.number):
                // Digits with a return key, which moves on, and a minus.
                text.keyboardType = .numbersAndPunctuation
                text.autocorrectionType = .no
            default:
                break
            }
            text.addAction(UIAction { [weak self, weak text] _ in
                guard let text, let form = self?.form else { return }
                if field.kind == .other { form.setOther(name, text.text ?? "") } else { form.set(name, .text(text.text ?? "")) }
            }, for: .editingChanged)
            chain.append(text)
            view = text
        }
        view.accessibilityIdentifier = field.kind == .other ? "genui-form-\(name)-other" : "genui-form-\(name)"
        addSubview(view)
        if let clear = clears[name] { addSubview(clear) }
        controls.append(Control(name: name, field: field, view: view))
    }

    /// A date's field: a button with the day picked, or what to do, that
    /// opens the system's calendar over it, as a compact date picker does.
    /// An optional date, once picked, has a clear button at its end.
    private func dateButton(_ field: GenUIFieldMark, frame: CGRect) -> UIButton {
        let name = field.input.name
        let button = UIButton(type: .system)
        button.frame = frame
        button.contentHorizontalAlignment = .fill
        var configuration = UIButton.Configuration.plain()
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: GenUIFormMetrics.fieldPaddingH, bottom: 0, trailing: GenUIFormMetrics.fieldPaddingH)
        configuration.image = Glyphs.image("calendar", size: 16)
        configuration.imagePlacement = .trailing
        configuration.imagePadding = 8
        button.configuration = configuration
        button.accessibilityLabel = field.input.label
        button.addAction(UIAction { [weak self, weak button] _ in
            guard let self, let button else { return }
            pickDate(name, from: button)
        }, for: .primaryActionTriggered)
        guard !field.input.required else { return button }
        let clear = UIButton(type: .system)
        var look = UIButton.Configuration.plain()
        look.image = Glyphs.image("close", size: 18)
        look.baseForegroundColor = UIColor(Palette.genuiTertiary)
        look.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: GenUIFormMetrics.fieldPaddingH, bottom: 0, trailing: GenUIFormMetrics.fieldPaddingH)
        clear.configuration = look
        clear.accessibilityLabel = Strings.GenUIForm.clear
        clear.accessibilityIdentifier = "genui-form-\(name)-clear"
        // Over the calendar glyph, a field tall and as wide as it needs.
        let size = CGSize(width: clear.intrinsicContentSize.width, height: frame.height)
        clear.frame = CGRect(origin: CGPoint(x: frame.maxX - size.width, y: frame.minY), size: size)
        clear.addAction(UIAction { [weak self] _ in self?.form?.set(name, .text("")) }, for: .primaryActionTriggered)
        clears[name] = clear
        return button
    }

    /// The calendar of `name`'s date over its field. A field's keyboard
    /// goes first; the day picked is the answer at once.
    private func pickDate(_ name: String, from button: UIButton) {
        guard form?.editable == true, let host = button.closestViewController, host.presentedViewController == nil else { return }
        window?.endEditing(true)
        let calendar = GenUIDateCalendar(date: form.flatMap { Self.date($0.value(name).text ?? "") }) { [weak self] date in
            self?.form?.set(name, .text(Self.iso(date)))
        }
        calendar.popoverPresentationController?.sourceView = button
        host.present(calendar, animated: true)
        // Opened on today with nothing picked: today is the answer, as the
        // system's compact picker shows it.
        if form?.value(name).text?.isEmpty != false { form?.set(name, .text(Self.iso(calendar.picker.date))) }
    }

    /// The next typed field takes the keyboard, or the last one lets it go.
    private func advance() {
        guard let current = chain.firstIndex(where: \.isFirstResponder) else { return }
        let next = chain[(current + 1)...].first { ($0 as? UITextField)?.isEnabled ?? ($0 as? UITextView)?.isEditable ?? false }
        if let next { next.becomeFirstResponder() } else { chain[current].resignFirstResponder() }
    }

    /// Shows the form's values, and what may be edited now.
    func refresh() {
        guard let form else { return }
        let editable = form.editable
        for control in controls {
            let value = form.value(control.name)
            let issue = form.issues[control.name] != nil
            switch control.view {
            case let toggle as UISwitch:
                if toggle.isOn != value.isOn { toggle.setOn(value.isOn, animated: window != nil) }
                toggle.isEnabled = editable
                toggle.onTintColor = UIColor(GenUITone.accent.ink)
                toggle.accessibilityLabel = form.input(control.name)?.label
            case let text as UITextField:
                let shown: String
                if control.field?.kind == .other {
                    shown = value.other ?? ""
                    text.isEnabled = editable && value.other != nil
                    if value.other == nil, text.isFirstResponder { text.resignFirstResponder() }
                } else {
                    shown = value.text ?? ""
                    text.isEnabled = editable
                }
                if text.text != shown { text.text = shown }
                text.textColor = UIColor(editable ? Palette.cardTitle : Palette.cardDetail)
                text.returnKeyType = chain.last === text ? .done : .next
                text.accessibilityValue = issue ? form.issues[control.name].map(Strings.GenUIForm.issue) : nil
            case let text as UITextView:
                let shown = value.text ?? ""
                if text.text != shown { text.text = shown }
                text.isEditable = editable
                text.textColor = UIColor(editable ? Palette.cardTitle : Palette.cardDetail)
                placeholders[ObjectIdentifier(text)]?.isHidden = !shown.isEmpty
            case let button as UIButton where control.field?.kind == .typed(.date):
                let raw = value.text ?? ""
                let picked = raw.isEmpty ? nil : Self.display(raw)
                var configuration = button.configuration ?? .plain()
                var title = AttributedString(picked ?? control.field?.placeholder ?? Strings.GenUIForm.pickDate)
                title.font = GenUIFormText.field.font(in: nil)
                title.foregroundColor = UIColor(picked == nil || !editable ? Palette.genuiTertiary : Palette.cardTitle)
                configuration.attributedTitle = title
                configuration.baseForegroundColor = UIColor(Palette.genuiTertiary)
                // The clear button stands where the glyph is.
                let clear = clears[control.name]
                clear?.isHidden = picked == nil || !editable
                configuration.image = clear?.isHidden == false ? nil : Glyphs.image("calendar", size: 16)
                button.configuration = configuration
                button.isEnabled = editable
                button.accessibilityValue = picked
            case let button as UIButton:
                guard let input = form.input(control.name) else { continue }
                let picked = value.selected.first.map { input.label(of: $0) } ?? (value.other != nil ? input.other?.label : nil)
                var configuration = button.configuration ?? .plain()
                var title = AttributedString(picked ?? control.field?.placeholder ?? Strings.GenUIForm.choose)
                title.font = GenUIFormText.field.font(in: nil)
                title.foregroundColor = UIColor(picked == nil || !editable ? Palette.genuiTertiary : Palette.cardTitle)
                configuration.attributedTitle = title
                configuration.baseForegroundColor = UIColor(Palette.genuiTertiary)
                button.configuration = configuration
                button.isEnabled = editable
                button.menu = menu(input, value: value)
                button.accessibilityValue = picked
            default:
                break
            }
        }
    }

    private func menu(_ input: GenUIInput, value: GenUIFormValue) -> UIMenu {
        var actions = input.options.map { option in
            UIAction(title: option.label, subtitle: option.description, state: value.selected.contains(option.value) ? .on : .off) { [weak self] _ in
                self?.form?.pick(input.name, option.value)
            }
        }
        if let other = input.other {
            actions.append(UIAction(title: other.label, state: value.other != nil ? .on : .off) { [weak self] _ in
                guard self?.form?.pick(input.name, nil) == true else { return }
                self?.focusOther(input.name)
            })
        }
        return UIMenu(options: .singleSelection, children: actions)
    }

    /// "Other" was picked: its box takes the keyboard.
    func focusOther(_ name: String) {
        guard let control = controls.first(where: { $0.name == name && $0.field?.kind == .other }) else { return }
        DispatchQueue.main.async { control.view.becomeFirstResponder() }
    }

    /// Brings `name`'s field into view; a typed one takes the keyboard.
    func reveal(_ name: String) {
        guard let control = controls.first(where: { $0.name == name }) else {
            (self.superview).map { revealing?.genUIReveal($0, above: 0) }
            return
        }
        if control.view is UITextField || control.view is UITextView, form?.editable == true {
            control.view.becomeFirstResponder()
        } else {
            revealing?.genUIReveal(control.view, above: Self.labelRoom)
        }
    }

    private var revealing: GenUIFieldRevealing? {
        var responder: UIResponder? = self
        while let current = responder {
            if let host = current as? GenUIFieldRevealing { return host }
            responder = current.next
        }
        return nil
    }

    // MARK: Keyboard

    /// A field's label and the gap under it, shown with the field.
    static let labelRoom: CGFloat = 32

    func textFieldDidBeginEditing(_ textField: UITextField) {
        revealing?.genUIFieldBeganEditing(textField, above: Self.labelRoom)
    }

    func textViewDidBeginEditing(_ textView: UITextView) {
        revealing?.genUIFieldBeganEditing(textView, above: Self.labelRoom)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        advance()
        return false
    }

    func textViewDidChange(_ textView: UITextView) {
        guard let control = controls.first(where: { $0.view === textView }) else { return }
        placeholders[ObjectIdentifier(textView)]?.isHidden = !textView.text.isEmpty
        form?.set(control.name, .text(textView.text))
    }

    // MARK: Dates

    private static let isoFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    static func iso(_ date: Date) -> String { isoFormatter.string(from: date) }

    static func date(_ text: String) -> Date? {
        guard GenUIFormCheck.date(text) != nil else { return nil }
        return isoFormatter.date(from: text)
    }

    /// A `YYYY-MM-DD` as this phone writes a day; anything else as it is.
    static func display(_ text: String) -> String {
        guard let date = date(text) else { return text }
        return DateFormatter.localizedString(from: date, dateStyle: .medium, timeStyle: .none)
    }
}

/// A date field's calendar: the system's inline date picker in a popover
/// over the field, as a compact date picker opens it, on a phone too. A
/// tap away closes it; each day picked is the field's at once.
@MainActor
final class GenUIDateCalendar: UIViewController, UIPopoverPresentationControllerDelegate {
    let picker = UIDatePicker()

    init(date: Date?, picked: @escaping (Date) -> Void) {
        super.init(nibName: nil, bundle: nil)
        picker.datePickerMode = .date
        picker.preferredDatePickerStyle = .inline
        if let date { picker.date = date }
        picker.addAction(UIAction { [weak picker] _ in
            guard let picker else { return }
            picked(picker.date)
        }, for: .valueChanged)
        picker.accessibilityIdentifier = "genui-form-calendar"
        modalPresentationStyle = .popover
        popoverPresentationController?.delegate = self
        popoverPresentationController?.permittedArrowDirections = [.up, .down]
        preferredContentSize = picker.sizeThatFits(UIView.layoutFittingCompressedSize)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        view = picker
    }

    func adaptivePresentationStyle(for controller: UIPresentationController, traitCollection: UITraitCollection) -> UIModalPresentationStyle {
        .none
    }
}

private extension UIView {
    /// The view controller this view is in, which presents over it.
    var closestViewController: UIViewController? {
        var responder: UIResponder? = next
        while let current = responder {
            if let controller = current as? UIViewController { return controller }
            responder = current.next
        }
        return nil
    }
}
#endif
