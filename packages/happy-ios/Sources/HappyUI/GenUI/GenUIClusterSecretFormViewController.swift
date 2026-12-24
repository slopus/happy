#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The Happy Cloud secret form a Gen UI `cluster_secret` element opens
/// (SPEC.md, "Secret actions"; the cluster's API.md, "Gen UI actions"), in
/// a sheet of its own: the fields of the action's type, prefilled, every
/// one changeable but the type, and the values the type asks for. When the
/// action names a stored secret the form changes it, and an endpoint's or
/// environment secret's value left empty keeps the stored one.
///
/// Saving sends the form once, under a retry key kept until the form
/// changes; the cluster stores it, grants it to the agent and tells it.
/// What the cluster refused is said in its words, which name fields and
/// never values. Typed values live in this page's fields and that request.
final class GenUIClusterSecretFormViewController: SettingsPageViewController, UITextFieldDelegate {
    typealias Text = Strings.GenUIClusterSecret

    private let client: AgentClient
    /// The card the element sits in: an artifact version, or an inline card a tool call showed.
    private let card: GenUICard
    /// Whether the card asks only to move the secret, where it says so itself
    /// (an inline card's call); nil reads an artifact version's terms.
    private let ownerOnly: Bool?
    private let element: String
    private let prefill: GenUIClusterSecretPrefill
    /// The secret this element saved before, which it opens on.
    private let savedId: String?
    private let onSaved: (GenUIClusterSecretSaved) -> Void
    private var draft: GenUIClusterSecretDraft
    private var fields: [String: UITextField] = [:]
    private var loading: Task<Void, Never>?
    private var isLoading = false
    private var saving = false
    private var tried = false
    private var retry: String?
    /// The optimistic message's ID, kept with `retry`, on a server that keeps results.
    private var retryMessage: String?
    private let tracker: GenUIActionTracker?
    private var saved: GenUIClusterSecretSaved?
    /// Why the form couldn't open, in the server's words where it gave some.
    private var unopened: String?

    init(client: AgentClient, card: GenUICard, ownerOnly: Bool? = nil, element: String, prefill: GenUIClusterSecretPrefill, savedId: String?,
         tracker: GenUIActionTracker? = nil, onSaved: @escaping (GenUIClusterSecretSaved) -> Void) {
        self.tracker = tracker
        self.client = client
        self.card = card
        self.ownerOnly = ownerOnly
        self.element = element
        self.prefill = prefill
        self.savedId = savedId
        self.onSaved = onSaved
        draft = GenUIClusterSecretDraft(prefill)
        super.init(title: Text.newTitle)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "genui-cluster-secret-form"
        scroll.keyboardDismissMode = .interactive
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.close() })
        navigationItem.leftBarButtonItem?.accessibilityIdentifier = "genui-secret-cancel"
        showSave()
        isLoading = true
        loading = Task { [weak self, client, prefill, savedId, card, ownerOnly] in
            // A new one needs whose it may be; the stored secret the action
            // names, or the one this element made, is read to change it.
            guard let id = prefill.id ?? savedId else {
                let owners = (try? await client.permissions())?.secretOwners
                guard !Task.isCancelled, let self else { return }
                if let owners { self.draft.allow(owners) }
                self.loaded()
                return
            }
            do {
                let stored = try await client.clusterSecret(id)
                // A card that asks only for a new owner says so in its call, or its version's terms; unread, it is the ordinary change.
                var moving = false
                if prefill.id != nil, prefill.owner != nil {
                    if let ownerOnly {
                        moving = ownerOnly
                    } else if case .version(let artifactId, let version) = card {
                        moving = (try? await client.clusterSecretOwnerOnly(artifactId: artifactId, version: version)) ?? false
                    }
                }
                guard !Task.isCancelled, let self else { return }
                if let stored, stored.type == prefill.kind.rawValue {
                    if moving { self.draft.move(stored) }
                    else if prefill.id != nil { self.draft.adopt(stored, suggested: prefill) }
                    else { self.draft.reopen(stored) }
                } else if prefill.id != nil {
                    self.unopened = Text.missing
                }
            } catch {
                guard !Task.isCancelled, let self else { return }
                // The secret this element made, unread, leaves a new form as before; one the action names can't be changed unseen.
                if prefill.id != nil { self.unopened = Self.loadWords(error) }
            }
            self?.loaded()
        }
    }

    private func loaded() {
        isLoading = false
        reload()
        showSave()
    }

    /// Why the form didn't open: the server's words, or ours where it gave none.
    static func loadWords(_ error: any Error) -> String {
        if case .status(_, _, let message?) = error as? AgentClientError, !message.isEmpty { return message }
        return Text.loadFailed
    }

    deinit { loading?.cancel() }

    // MARK: Rows

    private func field(_ id: String, header: String? = nil, footer: String? = nil, missing: Bool = false) -> SettingsRow {
        var row = SettingsRow(id: id, title: "", accessory: .none, action: { [weak self] in self?.fields[id]?.becomeFirstResponder() })
        row.header = header
        row.footer = footer
        if missing { row.subtitle = Text.valueMissing; row.destructive = true }
        return row
    }

    private func removeRow(_ id: String, _ remove: @escaping (inout GenUIClusterSecretDraft) -> Void) -> SettingsRow {
        var row = SettingsRow(id: id, title: Text.remove, icon: ("trash", .action), accessory: .none, action: { [weak self] in self?.edit(remove) })
        row.destructive = true
        return row
    }

    private func addRow(_ id: String, _ title: String, footer: String? = nil, _ add: @escaping (inout GenUIClusterSecretDraft) -> Void) -> SettingsRow {
        var row = SettingsRow(id: id, title: title, icon: ("add", .action), accessory: .none, action: { [weak self] in self?.edit(add) })
        row.footer = footer
        return row
    }

    override func makeRows() -> [[SettingsRow]] {
        if let saved { return completion(saved) }
        if isLoading { return [[SettingsRow(id: "loading", title: Text.loading, accessory: .none)]] }
        if let unopened {
            var row = SettingsRow(id: "unopened", title: unopened, accessory: .none)
            row.destructive = true
            return [[row]]
        }
        if draft.ownerOnly { return moveRows() }
        let problems = tried ? draft.problems : []
        let keeps = draft.keepsEmptyValues
        var cards: [[SettingsRow]] = []
        cards.append([field("name", header: Text.name, footer: problems.contains(.name) ? Text.nameProblem : nil)])
        cards.append([field("description", header: Text.description, footer: problems.contains(.description) ? Text.descriptionProblem : nil)])
        if !draft.changing {
            // One switch, always shown when making one: an owner the role can't add is greyed out, and the footer says why.
            let switchView = UISegmentedControl(items: [Text.team, Text.me])
            switchView.selectedSegmentIndex = draft.owner == .team ? 0 : 1
            let owners = draft.owners
            switchView.setEnabled(owners?.contains(.team) ?? true, forSegmentAt: 0)
            switchView.setEnabled(owners?.contains(.me) ?? true, forSegmentAt: 1)
            switchView.accessibilityIdentifier = "genui-secret-owner"
            switchView.addAction(UIAction { [weak self, weak switchView] _ in
                guard let index = switchView?.selectedSegmentIndex else { return }
                self?.edit { $0.owner = index == 0 ? .team : .me }
            }, for: .valueChanged)
            switchView.sizeToFit()
            var owner = SettingsRow(id: "owner", title: Text.owner, accessory: .none)
            owner.valueView = switchView
            var notes = [Text.ownerNote]
            if let owners, !owners.isEmpty {
                if !owners.contains(.team) { notes.insert(Text.ownerNoServer, at: 0) }
                else if !owners.contains(.me) { notes.insert(Text.ownerNoMine, at: 0) }
            }
            if draft.problems.contains(.owner) { notes.insert(Text.ownerProblem, at: 0) }
            owner.footer = notes.joined(separator: "\n\n")
            cards.append([owner])
        }
        var uses = draft.kind.uses.sorted().map { use in
            SettingsRow(id: "use-\(use)", title: Text.use(use), accessory: .toggle, isOn: draft.uses.contains(use), toggled: { [weak self] on in
                self?.edit { if on { $0.uses.insert(use) } else { $0.uses.remove(use) } }
            })
        }
        uses[0].header = Text.uses
        uses[uses.count - 1].footer = problems.contains(.uses) ? Text.usesProblem : nil
        cards.append(uses)

        switch draft.kind {
        case .endpoint:
            for (index, target) in draft.targets.enumerated() {
                var card = [field("target-\(target.id)-host", header: index == 0 ? Text.targets : nil), field("target-\(target.id)-ports"),
                            field("target-\(target.id)-paths"), field("target-\(target.id)-methods")]
                if draft.targets.count > 1 { card.append(removeRow("target-\(target.id)-remove") { $0.removeTarget(target.id) }) }
                cards.append(card)
            }
            cards.append([addRow("target-add", Text.addTarget, footer: problems.contains(.targets) ? Text.targetsProblem : Text.targetsNote) { $0.addTarget() }])
            for (index, header) in draft.headers.enumerated() {
                var card = [field("header-\(header.id)-name", header: index == 0 ? Text.headers : nil), field("header-\(header.id)-prefix"),
                            field("header-\(header.id)-value", missing: tried && header.value.isEmpty && !keeps)]
                if draft.headers.count > 1 { card.append(removeRow("header-\(header.id)-remove") { $0.removeHeader(header.id) }) }
                cards.append(card)
            }
            cards.append([addRow("header-add", Text.addHeader, footer: problems.contains(.headers) ? Text.headersProblem : Text.headersNote) { $0.addHeader() }])
        case .sshKey:
            cards.append([field("hosts", header: Text.sshHosts, footer: problems.contains(.hosts) ? Text.hostsProblem : nil),
                          field("ssh-ports", footer: problems.contains(.port) ? Text.portProblem : nil)])
            cards.append(knownHostsCard())
            cards.append(keyCard(problems))
        case .gitCredential:
            cards.append([field("server", header: Text.server, footer: problems.contains(.server) ? Text.serverProblem : nil),
                          field("port", footer: problems.contains(.port) ? Text.portProblem : nil)])
            var method = SettingsRow(id: "method", title: Text.method, value: Text.method(draft.method), accessory: .chevron)
            method.pullDown = { [weak self] in self?.methodMenu() }
            var methodCard = [method]
            switch draft.method {
            case .sshKey: break
            case .password, .token: methodCard.append(field("username"))
            }
            methodCard[methodCard.count - 1].footer = Text.methodNote(draft.method)
            cards.append(methodCard)
            var access = [field("repos", header: Text.access)]
            for operation in ["read", "write", "sign"] where operation != "sign" || draft.method == .sshKey {
                access.append(SettingsRow(id: "op-\(operation)", title: Text.operation(operation), accessory: .toggle, isOn: draft.operations.contains(operation),
                                          toggled: { [weak self] on in self?.edit { if on { $0.operations.insert(operation) } else { $0.operations.remove(operation) } } }))
            }
            cards.append(access)
            if draft.method == .sshKey { cards.append(knownHostsCard()) }
            switch draft.method {
            case .sshKey: cards.append(keyCard(problems))
            case .password: cards.append([field("password", header: Text.values, footer: Text.valuesNote, missing: tried && draft.password.isEmpty)])
            case .token: cards.append([field("token", header: Text.values, footer: Text.valuesNote, missing: tried && draft.token.isEmpty)])
            }
        case .environment:
            for (index, variable) in draft.variables.enumerated() {
                var card = [field("variable-\(variable.id)-name", header: index == 0 ? Text.variables : nil),
                            field("variable-\(variable.id)-value", missing: tried && variable.value.isEmpty && !(variable.stored && keeps))]
                if draft.variables.count > 1 { card.append(removeRow("variable-\(variable.id)-remove") { $0.removeVariable(variable.id) }) }
                cards.append(card)
            }
            cards.append([addRow("variable-add", Text.addVariable, footer: problems.contains(.variables) ? Text.variablesProblem : nil) { $0.addVariable() }])
        }
        var about = [Text.about]
        if draft.changing { about.insert(draft.movesValues ? Text.moves : Text.changes, at: 0) }
        if draft.resaving { about.insert(Text.resaving, at: 0) }
        cards[cards.count - 1][cards[cards.count - 1].count - 1].footer = ([cards.last?.last?.footer].compactMap { $0 } + about).joined(separator: "\n\n")
        return cards
    }

    private func knownHostsCard() -> [SettingsRow] {
        var card = draft.knownHosts.indices.map { index in field("known-\(index)", header: index == 0 ? Text.knownHosts : nil) }
        var add = SettingsRow(id: "known-add", title: Text.addKnownHost, icon: ("add", .action), accessory: .none, action: { [weak self] in
            self?.edit { $0.knownHosts.append("") }
            if let last = self?.draft.knownHosts.indices.last { self?.fields["known-\(last)"]?.becomeFirstResponder() }
        })
        if card.isEmpty { add.header = Text.knownHosts }
        add.footer = Text.knownHostsNote
        card.append(add)
        return card
    }

    private func keyCard(_ problems: Set<GenUIClusterSecretDraft.Problem>) -> [SettingsRow] {
        [field("private-key", header: Text.values, missing: tried && problems.contains(.value) && draft.privateKey.isEmpty),
         field("passphrase", footer: Text.keyNote)]
    }

    /// An owner-only card: which secret moves, from whose to whose, and
    /// that its values stay.
    private func moveRows() -> [[SettingsRow]] {
        var name = SettingsRow(id: "move-name", title: draft.name, icon: ("key-outline", .indigo), accessory: .none)
        let words = { (owner: GenUIClusterSecretPrefill.Owner) in owner == .team ? Text.team : Text.me }
        name.value = draft.storedOwner.map { "\(words($0)) → \(words(draft.owner))" }
        name.footer = draft.problems.contains(.alreadyOwned) ? Text.alreadyOwned : Text.moveAbout(draft.owner)
        return [[name]]
    }

    private func methodMenu() -> UIMenu {
        UIMenu(children: GenUIClusterSecretDraft.Method.allCases.map { method in
            UIAction(title: Text.method(method), state: draft.method == method ? .on : .off) { [weak self] _ in
                self?.edit {
                    $0.method = method
                    if method != .sshKey { $0.operations.remove("sign") }
                }
            }
        })
    }

    private func completion(_ saved: GenUIClusterSecretSaved) -> [[SettingsRow]] {
        let name = saved.secret?.name ?? draft.name
        if draft.ownerOnly {
            var row = SettingsRow(id: "saved", title: Text.moved(name), icon: ("checkmark-circle", .green), accessory: .none)
            row.footer = Text.movedTold
            return [[row]]
        }
        var row = SettingsRow(id: "saved", title: changed ? Text.updated(name) : Text.added(name), icon: ("checkmark-circle", .green), accessory: .none)
        row.footer = saved.granted ? Text.told : Text.toldUngranted
        return [[row]]
    }

    /// Whether the save changed a secret rather than made one.
    private var changed: Bool { draft.changing || draft.resaving }

    override func reload() {
        super.reload()
        guard isViewLoaded else { return }
        if let saved { title = draft.ownerOnly ? Text.move(draft.owner) : changed ? Text.updatedTitle : Text.addedTitle; _ = saved }
        else if draft.ownerOnly { title = Text.move(draft.owner) }
        else { title = draft.changing || draft.resaving ? Text.changeTitle : Text.newTitle }
        syncFields()
    }

    // MARK: Fields

    private struct Spec {
        var text: String
        var placeholder: String
        /// What a field of several in a card holds, before it.
        var label: String?
        var mono = false
        var secret = false
        var caps: UITextAutocapitalizationType = .none
        var keyboard: UIKeyboardType = .default
    }

    private func specs() -> [String: Spec] {
        guard saved == nil, !isLoading, unopened == nil, !draft.ownerOnly else { return [:] }
        let keeps = draft.keepsEmptyValues
        var specs: [String: Spec] = [
            "name": Spec(text: draft.name, placeholder: Text.namePlaceholder, caps: .words),
            "description": Spec(text: draft.description, placeholder: Text.descriptionPlaceholder, caps: .sentences),
        ]
        switch draft.kind {
        case .endpoint:
            for target in draft.targets {
                specs["target-\(target.id)-host"] = Spec(text: target.host, placeholder: Text.hostPlaceholder, mono: true, keyboard: .URL)
                specs["target-\(target.id)-ports"] = Spec(text: target.ports, placeholder: Text.portsPlaceholder, label: Text.portsLabel, mono: true, keyboard: .numbersAndPunctuation)
                specs["target-\(target.id)-paths"] = Spec(text: target.paths, placeholder: Text.pathsPlaceholder, label: Text.pathsLabel, mono: true, keyboard: .URL)
                specs["target-\(target.id)-methods"] = Spec(text: target.methods, placeholder: Text.methodsPlaceholder, label: Text.methodsLabel, mono: true, caps: .allCharacters)
            }
            for header in draft.headers {
                specs["header-\(header.id)-name"] = Spec(text: header.name, placeholder: Text.headerPlaceholder, mono: true)
                specs["header-\(header.id)-prefix"] = Spec(text: header.prefix, placeholder: Text.prefixPlaceholder, label: Text.prefixLabel, mono: true)
                specs["header-\(header.id)-value"] = Spec(text: header.value, placeholder: keeps ? Text.keepPlaceholder : Text.valueOf(header.name), secret: true)
            }
        case .sshKey:
            specs["hosts"] = Spec(text: draft.hosts, placeholder: Text.hostsPlaceholder, mono: true, keyboard: .URL)
            specs["ssh-ports"] = Spec(text: draft.sshPorts, placeholder: Text.sshPortsPlaceholder, label: Text.portsLabel, mono: true, keyboard: .numbersAndPunctuation)
        case .gitCredential:
            specs["server"] = Spec(text: draft.server, placeholder: Text.serverPlaceholder, mono: true, keyboard: .URL)
            specs["port"] = Spec(text: draft.port, placeholder: Text.portPlaceholder, label: Text.portLabel, mono: true, keyboard: .numberPad)
            specs["username"] = Spec(text: draft.username, placeholder: Text.usernamePlaceholder(draft.method), label: Text.usernameLabel, mono: true)
            specs["repos"] = Spec(text: draft.repos, placeholder: Text.reposPlaceholder, label: Text.reposLabel, mono: true)
            specs["password"] = Spec(text: draft.password, placeholder: Text.passwordPlaceholder, secret: true)
            specs["token"] = Spec(text: draft.token, placeholder: Text.tokenPlaceholder, secret: true)
        case .environment:
            for variable in draft.variables {
                specs["variable-\(variable.id)-name"] = Spec(text: variable.name, placeholder: Text.variablePlaceholder, mono: true, caps: .allCharacters, keyboard: .asciiCapable)
                specs["variable-\(variable.id)-value"] = Spec(text: variable.value, placeholder: variable.stored && keeps ? Text.keepPlaceholder : Text.valueOf(variable.name), secret: true)
            }
        }
        if draft.asksKey {
            for (index, line) in draft.knownHosts.enumerated() { specs["known-\(index)"] = Spec(text: line, placeholder: Text.knownHostPlaceholder, mono: true) }
            specs["private-key"] = Spec(text: draft.privateKey, placeholder: Text.keyPlaceholder, secret: true)
            specs["passphrase"] = Spec(text: draft.passphrase, placeholder: Text.passphrasePlaceholder, label: Text.passphraseLabel, secret: true)
        }
        return specs
    }

    private func syncFields() {
        let wanted = specs()
        let shown = Set(rows.joined().map(\.id))
        for (id, field) in fields where wanted[id] == nil || !shown.contains(id) {
            field.text = nil
            field.removeFromSuperview()
            fields[id] = nil
        }
        // The labels line up: each as wide as the widest.
        let font = SettingsCardView.RowView.titleFont
        let labelWidth = wanted.values.compactMap(\.label).map { ($0 as NSString).size(withAttributes: [.font: font]).width.rounded(.up) }.max().map { $0 + 12 } ?? 0
        for (id, spec) in wanted where shown.contains(id) {
            let field = fields[id] ?? makeField(id, spec)
            if !field.isFirstResponder, field.text != spec.text { field.text = spec.text }
            field.placeholder = spec.placeholder
            field.accessibilityLabel = spec.label ?? spec.placeholder
            field.isEnabled = !saving
            if let label = spec.label {
                let view = field.leftView as? FieldLabel ?? FieldLabel()
                view.text = label
                view.font = font
                view.textColor = UIColor(Palette.settingsSecondary)
                view.width = labelWidth
                view.invalidateIntrinsicContentSize()
                field.leftView = view
                field.leftViewMode = .always
            }
        }
        view.setNeedsLayout()
    }

    /// A field's label, as wide as the card's widest: a text field sizes
    /// its left view by its intrinsic size.
    private final class FieldLabel: UILabel {
        var width: CGFloat = 0
        override var intrinsicContentSize: CGSize { CGSize(width: width, height: super.intrinsicContentSize.height) }
        override func sizeThatFits(_ size: CGSize) -> CGSize { CGSize(width: width, height: super.sizeThatFits(size).height) }
    }

    private func makeField(_ id: String, _ spec: Spec) -> UITextField {
        let field = UITextField()
        field.font = spec.mono ? Fonts.mono(bold: false, size: 16) : SettingsCardView.RowView.titleFont
        field.textColor = UIColor(Palette.settingsText)
        field.tintColor = UIColor(Palette.settingsPrimary)
        field.autocapitalizationType = spec.caps
        field.autocorrectionType = .no
        field.spellCheckingType = .no
        field.smartQuotesType = .no
        field.smartDashesType = .no
        field.keyboardType = spec.keyboard
        // A value is typed and sent once: hidden, never suggested or remembered.
        field.isSecureTextEntry = spec.secret
        field.textContentType = spec.secret ? .oneTimeCode : nil
        field.clearButtonMode = .whileEditing
        field.returnKeyType = .next
        field.accessibilityIdentifier = "genui-secret-\(id)"
        field.delegate = self
        field.addTarget(self, action: #selector(edited(_:)), for: .editingChanged)
        scroll.addSubview(field)
        fields[id] = field
        return field
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        for (id, field) in fields { field.frame = titleFrame(id) ?? .zero }
    }

    // MARK: Editing

    private func edit(_ change: (inout GenUIClusterSecretDraft) -> Void) {
        change(&draft)
        retry = nil
        retryMessage = nil
        reload()
        showSave()
    }

    /// A typed change: the page again only where it changes what shows.
    @objc private func edited(_ field: UITextField) {
        guard let id = fields.first(where: { $0.value === field })?.key else { return }
        let text = field.text ?? ""
        let before = (draft.changing, draft.movesValues, draft.keepsEmptyValues)
        set(id, text)
        retry = nil
        retryMessage = nil
        if tried || before != (draft.changing, draft.movesValues, draft.keepsEmptyValues) { reload() }
        showSave()
    }

    private func set(_ id: String, _ text: String) {
        let parts = id.split(separator: "-").map(String.init)
        switch parts.first {
        case "name": draft.name = text
        case "description": draft.description = text
        case "hosts": draft.hosts = text
        case "ssh": draft.sshPorts = text
        case "server": draft.server = text
        case "port": draft.port = text
        case "username": draft.username = text
        case "repos": draft.repos = text
        case "password": draft.password = text
        case "token": draft.token = text
        case "private": draft.privateKey = text
        case "passphrase": draft.passphrase = text
        case "known":
            if let index = Int(parts[1]), draft.knownHosts.indices.contains(index) { draft.knownHosts[index] = text }
        case "target":
            guard let row = Int(parts[1]), let index = draft.targets.firstIndex(where: { $0.id == row }) else { return }
            switch parts[2] {
            case "host": draft.targets[index].host = text
            case "ports": draft.targets[index].ports = text
            case "paths": draft.targets[index].paths = text
            default: draft.targets[index].methods = text
            }
        case "header":
            guard let row = Int(parts[1]), let index = draft.headers.firstIndex(where: { $0.id == row }) else { return }
            switch parts[2] {
            case "name": draft.headers[index].name = text
            case "prefix": draft.headers[index].prefix = text
            default: draft.headers[index].value = text
            }
        case "variable":
            guard let row = Int(parts[1]), let index = draft.variables.firstIndex(where: { $0.id == row }) else { return }
            if parts[2] == "name" { draft.variables[index].name = text.trimmingCharacters(in: .whitespaces) } else { draft.variables[index].value = text }
        default: break
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        let order = rows.joined().map(\.id).filter { fields[$0] != nil }
        guard let id = fields.first(where: { $0.value === textField })?.key, let index = order.firstIndex(of: id) else { return false }
        if index + 1 < order.count { fields[order[index + 1]]?.becomeFirstResponder() } else { save() }
        return false
    }

    // MARK: Saving

    private func showSave() {
        if saved != nil {
            navigationItem.leftBarButtonItem = nil
            navigationItem.rightBarButtonItem = UIBarButtonItem(title: Text.done, style: .done, target: self, action: #selector(finished))
            navigationItem.rightBarButtonItem?.accessibilityIdentifier = "genui-secret-done"
            return
        }
        if saving {
            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.startAnimating()
            navigationItem.rightBarButtonItem = UIBarButtonItem(customView: spinner)
            return
        }
        let button = UIBarButtonItem(title: draft.ownerOnly ? Text.move(draft.owner) : Strings.Common.save, primaryAction: UIAction { [weak self] _ in self?.save() })
        button.style = .done
        button.accessibilityIdentifier = "genui-secret-save"
        button.isEnabled = !isLoading && unopened == nil && !(draft.ownerOnly && !draft.problems.isEmpty)
        navigationItem.rightBarButtonItem = button
    }

    @objc private func finished() { dismiss(animated: true) }

    private func save() {
        tried = true
        guard draft.problems.isEmpty, !isLoading, unopened == nil, !saving else {
            reload()
            return
        }
        saving = true
        reload()
        showSave()
        let id = retry ?? ClientID.make()
        retry = id
        let messageId = tracker == nil ? nil : retryMessage ?? ClientID.make()
        retryMessage = messageId
        let body = draft.body()
        let tracker = tracker
        let optimistic = messageId.map {
            GenUIActionResult(card: card, element: element, kind: "cluster_secret", title: draft.name, userId: tracker?.me,
                              at: Date().timeIntervalSince1970 * 1000, messageId: $0,
                              outcome: .success(plugin: nil, secret: (prefill.id ?? savedId).map(GenUIActionResult.Outcome.Secret.init)))
        }
        Task { @MainActor [weak self, client, card, element] in
            if let optimistic { await tracker?.begin(optimistic) }
            do {
                let done = try await client.saveClusterSecretAction(card: card, element: element, id: id, secret: body, messageId: messageId)
                tracker?.end(.stored(done.action))
                self?.finish(done)
            } catch {
                tracker?.end(.of(error))
                guard let self else { return }
                self.saving = false
                self.reload()
                self.showSave()
                Alerts.show(Text.failedTitle, Self.words(error), on: self)
            }
        }
    }

    /// The cluster's words, which name fields and never values; this app's
    /// where it gave none.
    static func words(_ error: any Error) -> String {
        guard case .status(let status, let code, let message) = error as? AgentClientError else { return Text.failed }
        if status == 409, code == "no_origin" { return Text.noOrigin }
        if status == 403 { return message ?? Text.forbidden }
        if let message, !message.isEmpty { return message }
        return status == 404 ? Text.unavailable : Text.failed
    }

    private func finish(_ done: GenUIClusterSecretSaved) {
        view.endEditing(true)
        draft.forget()
        for field in fields.values { field.text = nil }
        saving = false
        retry = nil
        retryMessage = nil
        saved = done
        onSaved(done)
        reload()
        showSave()
        UIAccessibility.post(notification: .screenChanged, argument: nil)
    }

    private func close() {
        loading?.cancel()
        tracker?.abandon()
        draft.forget()
        for field in fields.values { field.text = nil }
        dismiss(animated: true)
    }
}
#endif
