#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What a server refused about some of a form's fields, by key.
protocol FieldsRefusal: Error {
    var fields: [String: String] { get }
}

/// A form of a few values sent once: a plugin's fields method, a team's
/// own provider. A field for each, its help under it, and what the server
/// refused about it in its place. Secret values are typed into secure
/// fields, sent once and kept nowhere here. An endpoint's field is a row
/// that opens the list of them, or is typed too on a server without the
/// list. Connect, in the bar, takes them
/// once every required one is filled; saved, the page goes back.
final class FieldsFormViewController: SettingsPageViewController, UITextFieldDelegate {
    /// What the fields have already, by key: a plain one's text, an endpoint's secret ID.
    typealias Current = @Sendable () async throws -> [String: String]
    typealias Save = @MainActor ([String: String]) async throws -> Void

    struct Field {
        var key: String
        var label: String
        var help: String = ""
        var required = true
        var secret = false
        var keyboard: UIKeyboardType = .default
        var placeholder: String?
        /// Picked from these instead of typed, while the server lists them.
        var endpoints: PluginEndpointsModel?
    }

    /// Names a field may be filled from, read from the server once the
    /// fields they need are filled: a team endpoint's models. Picked ones
    /// are sent with what was typed into `key`, which then may stay empty.
    struct Choices {
        enum Read {
            /// Each choice, and a quieter line under it (its window).
            case choices([(id: String, detail: String?)])
            /// Why they couldn't be read, in the server's words: typing
            /// stays the way in.
            case refused(String)
        }

        var key: String
        var header: String
        var load: String
        var loading: String
        var footer: String
        /// The fields a read needs filled, and those whose editing ending
        /// reads them on its own (never each keystroke).
        var needs: [String]
        var readsOnEnd: [String]
        var read: @MainActor ([String: String]) async -> Read
    }

    private enum ChoicesState {
        case idle
        case loading
        case loaded([(id: String, detail: String?)])
        case refused(String)
    }

    private let fields: [Field]
    private let footer: String?
    private let action: String
    /// The title an error the server gave is said under, and its words.
    private let failure: String
    private let words: (any Error) -> String
    private let save: Save
    private enum CurrentState: Equatable { case loading, failed, loaded([String: String]) }
    private let readCurrent: Current?
    /// Until it is known nothing is sent: a blank field would clear what it has.
    private var current: CurrentState
    private var edited: Set<String> = []
    private var inputs: [String: UITextField] = [:]
    private var refused: [String: String] = [:]
    private var saving = false
    private let choices: Choices?
    private var choicesState = ChoicesState.idle
    private(set) var picked: [String] = []
    /// What the last read was asked with: ending an edit that changed
    /// nothing doesn't read again.
    private var choicesAsked: [String: String]?
    private var choicesTask: Task<Void, Never>?
    /// The endpoint picked here for a field, by key: its secret's ID.
    private var endpointPicks: [String: String] = [:]
    private var endpointWatches: [Watch] = []
    private var focused = false

    init(title: String, fields: [Field], current: Current? = nil, footer: String? = nil, choices: Choices? = nil, action: String, failure: String, words: @escaping (any Error) -> String, save: @escaping Save) {
        self.fields = fields
        self.choices = choices
        self.footer = footer
        self.action = action
        self.failure = failure
        self.words = words
        self.save = save
        readCurrent = current
        self.current = current == nil ? .loaded([:]) : .loading
        super.init(title: title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "fields-form"
        scroll.keyboardDismissMode = .interactive
        for field in fields {
            let input = UITextField()
            input.font = SettingsCardView.RowView.titleFont
            input.textColor = UIColor(Palette.settingsText)
            input.tintColor = UIColor(Palette.settingsPrimary)
            input.placeholder = field.placeholder ?? field.label
            input.keyboardType = field.keyboard
            input.isSecureTextEntry = field.secret
            input.textContentType = field.secret ? .password : nil
            input.autocapitalizationType = .none
            input.autocorrectionType = .no
            input.spellCheckingType = .no
            input.clearButtonMode = .whileEditing
            input.accessibilityIdentifier = "form-field-\(field.key)"
            input.accessibilityLabel = field.label
            input.delegate = self
            input.addTarget(self, action: #selector(edited(_:)), for: .editingChanged)
            scroll.addSubview(input)
            inputs[field.key] = input
        }
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: action, style: .done, target: self, action: #selector(connect))
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "form-connect"
        endpointWatches = fields.compactMap { field in field.endpoints?.watch { [weak self] in self?.endpointsChanged() } }
        endpointsChanged()
        loadCurrent()
    }

    /// Fills the plain fields nobody has typed into yet with what they have.
    private func loadCurrent() {
        guard let readCurrent else { return }
        current = .loading
        endpointsChanged()
        Task { @MainActor [weak self] in
            let read = try? await readCurrent()
            guard let self else { return }
            current = read.map(CurrentState.loaded) ?? .failed
            for field in fields where !field.secret && field.endpoints == nil && !edited.contains(field.key) {
                if let text = read?[field.key] { inputs[field.key]?.text = text }
            }
            endpointsChanged()
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Once: back from picking an endpoint, the keyboard stays down.
        guard !focused else { return }
        focused = true
        if let first = fields.first, let input = typed(first.key), !input.isFirstResponder { input.becomeFirstResponder() }
    }

    deinit { choicesTask?.cancel() }

    override func makeRows() -> [[SettingsRow]] {
        var cards: [[SettingsRow]] = fields.enumerated().map { index, field in
            var card = [SettingsRow(id: "field-\(field.key)", title: "", accessory: .none, action: { [weak self] in self?.inputs[field.key]?.becomeFirstResponder() })]
            if let endpoints = field.endpoints, endpoints.state != .unsupported {
                card = [endpointRow(field, endpoints)]
                if let refusal = refused[field.key] {
                    card.append(SettingsRow(id: "refused-\(field.key)", title: refusal, accessory: .none, destructive: true, wrapsText: true))
                }
            } else if let refusal = refused[field.key] {
                // What the server refused about it, in red under the field.
                card[0].subtitle = refusal
                card[0].subtitleLines = 0
                card[0].destructive = true
            }
            card[0].header = field.label
            let help = field.help.isEmpty ? nil : field.help
            card[card.count - 1].footer = index == fields.count - 1 && choices == nil ? [help, footer].compactMap { $0 }.joined(separator: "\n\n") : help
            return card
        }
        if let choices { cards.append(choiceRows(choices)) }
        if current == .failed {
            cards.insert([SettingsRow(id: "current-failed", title: Strings.Plugins.currentFailed, accessory: .none, subtitle: Strings.Plugins.tryAgain, action: { [weak self] in self?.loadCurrent() })], at: 0)
        }
        return cards
    }

    // MARK: Endpoints

    /// The field's text input, unless it is picked rather than typed.
    private func typed(_ key: String) -> UITextField? {
        guard let field = fields.first(where: { $0.key == key }) else { return nil }
        if let endpoints = field.endpoints, endpoints.state != .unsupported { return nil }
        return inputs[key]
    }

    /// What `field` has: picked here, else what it is set up with; nil once it isn't listed.
    private func endpoint(_ field: Field) -> PluginEndpoint? {
        var set: [String: String] = [:]
        if case .loaded(let read) = current { set = read }
        guard let endpoints = field.endpoints, let id = endpointPicks[field.key] ?? set[field.key] else { return nil }
        return endpoints.state.options?.first { $0.id == id }
    }

    private func endpointsChanged() {
        let inputs = fields.compactMap { typed($0.key) }
        for input in self.inputs.values { input.isHidden = !inputs.contains(input) }
        for input in inputs { input.returnKeyType = input === inputs.last ? .done : .next }
        reload()
        updateConnect()
    }

    /// The endpoint picked, or what to do; a tap opens the list, or reads it again once that failed.
    private func endpointRow(_ field: Field, _ endpoints: PluginEndpointsModel) -> SettingsRow {
        typealias Text = Strings.Plugins.Endpoints
        var row = SettingsRow(id: "field-\(field.key)", title: Text.choose)
        switch current == .loading ? .loading : endpoints.state {
        case .loading, .unsupported:
            row.title = Text.loading
            row.accessory = .none
            row.dimmed = true
            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.startAnimating()
            row.valueView = spinner
        case .failed:
            row.title = Text.loadFailed
            row.subtitle = Strings.Plugins.tryAgain
            row.accessory = .none
            row.action = { endpoints.retry() }
        case .loaded:
            if let picked = endpoint(field) {
                row.title = picked.name
                row.subtitle = Text.detail(picked)
                row.subtitleLines = 0
            }
            row.action = { [weak self] in self?.openEndpoints(field, endpoints) }
        }
        if saving { row.action = nil }
        return row
    }

    private func openEndpoints(_ field: Field, _ endpoints: PluginEndpointsModel) {
        view.endEditing(true)
        let picker = EndpointPickerViewController(title: field.label, endpoints: endpoints, selected: endpoint(field)?.id) { [weak self] id in
            guard let self else { return }
            endpointPicks[field.key] = id
            refused[field.key] = nil
            reload()
            updateConnect()
        }
        navigationController?.pushViewController(picker, animated: true)
    }

    /// Load models, or its spinner, then each choice with its check, or
    /// the server's words for why there are none.
    private func choiceRows(_ choices: Choices) -> [SettingsRow] {
        var load = SettingsRow(id: "choices-load", title: choices.load, icon: ("refresh-outline", .action), accessory: .none, action: { [weak self] in self?.readChoices() })
        load.header = choices.header
        load.dimmed = !choicesReady
        var card = [load]
        switch choicesState {
        case .idle:
            break
        case .loading:
            card[0].title = choices.loading
            card[0].action = nil
            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.startAnimating()
            card[0].valueView = spinner
        case .refused(let message):
            var row = SettingsRow(id: "choices-refused", title: "", accessory: .none)
            row.subtitle = message
            row.subtitleLines = 0
            row.destructive = true
            card.append(row)
        case .loaded(let listed):
            for choice in listed {
                var row = SettingsRow(id: "choice-\(choice.id)", title: choice.id, accessory: .none, action: { [weak self] in self?.toggle(choice.id) })
                row.subtitle = choice.detail
                if picked.contains(choice.id) { row.valueView = DirectoryPageViewController.checkmark() }
                card.append(row)
            }
        }
        card[card.count - 1].footer = [choices.footer, footer].compactMap { $0 }.joined(separator: "\n\n")
        return card
    }

    private var choicesReady: Bool { choices?.needs.allSatisfy { values[$0]?.isEmpty == false } ?? false }

    /// Reads the choices with the fields as they are now.
    func readChoices() {
        guard let choices, choicesReady, !saving else { return }
        let asked = values
        choicesAsked = choicesReadWith(asked)
        choicesState = .loading
        reload()
        choicesTask?.cancel()
        choicesTask = Task { @MainActor [weak self] in
            let read = await choices.read(asked)
            guard !Task.isCancelled, let self else { return }
            switch read {
            case .choices(let listed):
                choicesState = .loaded(listed)
                // A pick the endpoint no longer lists goes.
                picked = picked.filter { id in listed.contains { $0.id == id } }
            case .refused(let message):
                choicesState = .refused(message)
            }
            reload()
            updateConnect()
        }
    }

    private func toggle(_ id: String) {
        if let index = picked.firstIndex(of: id) { picked.remove(at: index) } else { picked.append(id) }
        reload()
        updateConnect()
    }

    /// An edit to a field the choices are read with ended: they are read
    /// again when it changed what they were read with.
    func textFieldDidEndEditing(_ textField: UITextField) {
        guard let key = fields.first(where: { inputs[$0.key] === textField })?.key, choices?.readsOnEnd.contains(key) == true, choicesReady else { return }
        if choicesAsked != choicesReadWith(values) { readChoices() }
    }

    /// The fields the choices are read with, as `values` has them.
    private func choicesReadWith(_ values: [String: String]) -> [String: String] {
        guard let choices else { return [:] }
        return Dictionary(Set(choices.needs + choices.readsOnEnd).map { ($0, values[$0] ?? "") }, uniquingKeysWith: { first, _ in first })
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        for field in fields {
            inputs[field.key]?.frame = titleFrame("field-\(field.key)") ?? .zero
        }
    }

    private var values: [String: String] {
        var values = inputs.mapValues { ($0.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        for field in fields where typed(field.key) == nil {
            values[field.key] = endpoint(field).flatMap { $0.usable ? $0.id : nil } ?? ""
        }
        return values
    }

    private var complete: Bool {
        guard case .loaded = current else { return false }
        return fields.allSatisfy { !$0.required || values[$0.key]?.isEmpty == false || ($0.key == choices?.key && !picked.isEmpty) }
    }

    /// Typed into again, a refused field's refusal goes.
    @objc private func edited(_ input: UITextField) {
        if let key = fields.first(where: { inputs[$0.key] === input })?.key {
            edited.insert(key)
            if refused.removeValue(forKey: key) != nil { reload() }
        }
        updateConnect()
    }

    private func updateConnect() {
        navigationItem.rightBarButtonItem?.isEnabled = complete && !saving
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        guard let index = fields.firstIndex(where: { inputs[$0.key] === textField }) else { return false }
        if let next = fields[(index + 1)...].lazy.compactMap({ self.typed($0.key) }).first { next.becomeFirstResponder() }
        else if complete { connect() }
        return false
    }

    @objc func connect() {
        guard complete, !saving else { return }
        saving = true
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.startAnimating()
        let button = navigationItem.rightBarButtonItem
        navigationItem.rightBarButtonItem = UIBarButtonItem(customView: spinner)
        for input in inputs.values { input.isEnabled = false }
        reload()
        var values = values.filter { !$0.value.isEmpty }
        // Picked choices go with what was typed, one a line.
        if let key = choices?.key, !picked.isEmpty {
            values[key] = ([values[key]].compactMap { $0 } + picked).joined(separator: "\n")
        }
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                try await save(values)
                navigationController?.popViewController(animated: true)
            } catch {
                saving = false
                navigationItem.rightBarButtonItem = button
                for input in inputs.values { input.isEnabled = true }
                reload()
                if let refusal = error as? FieldsRefusal, !refusal.fields.isEmpty {
                    refused = refusal.fields
                    reload()
                    // A refused secret is typed again, not edited.
                    for (key, _) in refusal.fields where fields.first(where: { $0.key == key })?.secret == true { inputs[key]?.text = "" }
                    if let key = fields.first(where: { refused[$0.key] != nil })?.key {
                        if let input = typed(key) { input.becomeFirstResponder() }
                        else { UIAccessibility.post(notification: .announcement, argument: refused[key]) }
                    }
                } else {
                    Alerts.show(failure, words(error), on: self)
                }
                updateConnect()
            }
        }
    }
}
#endif
