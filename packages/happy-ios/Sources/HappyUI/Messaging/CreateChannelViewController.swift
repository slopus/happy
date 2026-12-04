#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Create a channel, as desktop's dialog does: its name (written as the
/// server takes it, `[a-z0-9_-]`, while it is typed), an optional topic,
/// public or private, and the people it starts with. Made, it opens in
/// place of this page.
final class CreateChannelViewController: SettingsPageViewController, UITextFieldDelegate {
    private let session: Session
    private let nameField = UITextField()
    private let topicField = UITextField()
    private var isPrivate = false
    private var people: [String] = []
    private var names: [String: String] = [:]
    private var working = false
    private let mutationId = ClientID.make()

    init(session: Session) {
        self.session = session
        super.init(title: Strings.Messaging.createChannel)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "create-channel"
        scroll.keyboardDismissMode = .interactive
        for (field, placeholder, id) in [(nameField, Strings.Messaging.namePlaceholder, "channel-name"), (topicField, Strings.Messaging.topicPlaceholder, "channel-topic")] {
            field.font = SettingsCardView.RowView.titleFont
            field.textColor = UIColor(Palette.settingsText)
            field.tintColor = UIColor(Palette.settingsPrimary)
            field.placeholder = placeholder
            field.clearButtonMode = .whileEditing
            field.delegate = self
            field.accessibilityIdentifier = id
            field.addTarget(self, action: #selector(edited(_:)), for: .editingChanged)
            scroll.addSubview(field)
        }
        nameField.autocapitalizationType = .none
        nameField.autocorrectionType = .no
        nameField.spellCheckingType = .no
        nameField.returnKeyType = .next
        topicField.autocapitalizationType = .sentences
        topicField.returnKeyType = .done
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: Strings.Messaging.create, style: .done, target: self, action: #selector(create))
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "create-channel-create"
        updateCreate()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !nameField.isFirstResponder, nameField.text?.isEmpty != false { nameField.becomeFirstResponder() }
    }

    override func makeRows() -> [[SettingsRow]] {
        var name = SettingsRow(id: "field-name", title: "", icon: ("hash", .gray), accessory: .none, action: { [weak self] in self?.nameField.becomeFirstResponder() })
        name.header = Strings.Messaging.name
        name.footer = Strings.Messaging.nameHelp
        var topic = SettingsRow(id: "field-topic", title: "", accessory: .none, action: { [weak self] in self?.topicField.becomeFirstResponder() })
        topic.header = Strings.Messaging.topic
        var privacy = SettingsRow(id: "private", title: Strings.Messaging.privateChannel, icon: ("lock-closed-outline", .orange), accessory: .toggle, isOn: isPrivate,
                                  toggled: { [weak self] on in self?.isPrivate = on })
        privacy.footer = Strings.Messaging.privateHelp
        let shown = people.map { names[$0] ?? Strings.Messaging.someone }.joined(separator: ", ")
        let invite = SettingsRow(id: "people", title: Strings.Messaging.addPeople, icon: ("person-add-outline", .blue), value: shown.isEmpty ? nil : shown,
                                 action: { [weak self] in self?.pickPeople() })
        return [[name], [topic], [privacy], [invite]]
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        nameField.frame = titleFrame("field-name") ?? .zero
        topicField.frame = titleFrame("field-topic") ?? .zero
    }

    /// The name as the server takes it, while it is typed.
    @objc private func edited(_ field: UITextField) {
        if field === nameField {
            let normalized = MessagingRules.normalizedName(field.text ?? "")
            if normalized != field.text { field.text = normalized }
        }
        updateCreate()
    }

    private var name: String { MessagingRules.finishedName(nameField.text ?? "") }

    private func updateCreate() {
        navigationItem.rightBarButtonItem?.isEnabled = !name.isEmpty && !working
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if textField === nameField { topicField.becomeFirstResponder() } else { textField.resignFirstResponder() }
        return false
    }

    func textField(_ textField: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String) -> Bool {
        let limit = textField === nameField ? MessagingRules.nameLimit : MessagingRules.topicLimit
        let next = ((textField.text ?? "") as NSString).replacingCharacters(in: range, with: string)
        return next.count <= limit
    }

    private func pickPeople() {
        let picker = PeoplePickerViewController(session: session, title: Strings.Messaging.addPeople, action: Strings.Messaging.done, selected: people) { [weak self] ids in
            guard let self else { return }
            people = ids
            let known = await session.engine.teammates()
            let picked = session.engine.messaging
            let state = await picked.current
            for id in ids { names[id] = state.people[id]?.name ?? known[id]?.name }
            reload()
        }
        navigationController?.pushViewController(picker, animated: true)
    }

    @objc private func create() {
        let name = name
        guard !name.isEmpty, !working else { return }
        working = true
        updateCreate()
        view.endEditing(true)
        let topic = (topicField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let (library, people, visibility, mutationId) = (session.engine.messaging, people, isPrivate ? MessagingWire.Channel.Visibility.private : .public, mutationId)
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let joined = try await library.create(name: name, topic: topic, visibility: visibility, userIds: people, mutationId: mutationId)
                Haptics.play(.newWork)
                MessagingScreens.replace(self, with: ChannelViewController(session: session, channelId: joined.id))
            } catch {
                working = false
                updateCreate()
                Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self)
            }
        }
    }
}
#endif
