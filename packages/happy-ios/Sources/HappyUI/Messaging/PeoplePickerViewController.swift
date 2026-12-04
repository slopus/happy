#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// The people on the server, to pick from with a switch each: who a new
/// DM is with, who a new channel starts with, who is added to one. The
/// person themselves and `excluding` aren't offered. The bar's button
/// hands the picks over and, once that is done, goes back (or wherever
/// `pick` went).
final class PeoplePickerViewController: SettingsPageViewController {
    typealias Pick = @MainActor ([String]) async throws -> Void

    private let session: Session
    private let excluding: Set<String>
    private let action: String
    private let pick: Pick
    private let popsAfter: Bool
    private let maximum: Int
    private var everyone: [(id: String, name: String)]?
    private var failed = false
    private(set) var chosen: [String] = []
    private var working = false

    var openChannel: (@MainActor ([String]) async throws -> ChannelViewController)?

    init(session: Session, title: String, action: String, excluding: Set<String> = [], selected: [String] = [], maximum: Int = .max, popsAfter: Bool = true, pick: @escaping Pick) {
        self.session = session
        self.excluding = excluding
        self.action = action
        self.pick = pick
        self.popsAfter = popsAfter
        self.maximum = maximum
        chosen = selected
        super.init(title: title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "people-picker"
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: action, style: .done, target: self, action: #selector(done))
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "people-picker-done"
        updateDone()
        read()
    }

    private func read() {
        let (client, me, excluding) = (session.client, session.home.userId, excluding)
        let engine = session.engine
        Task { @MainActor [weak self] in
            do {
                let members = try await client.members()
                let known = await engine.teammates()
                var found: [(String, String)] = []
                for member in members {
                    guard let id = member.userId, id != me, !excluding.contains(id) else { continue }
                    found.append((id, member.name ?? known[id]?.name ?? Strings.Messaging.someone))
                }
                self?.everyone = found.sorted { $0.1.localizedStandardCompare($1.1) == .orderedAscending }.map { (id: $0.0, name: $0.1) }
            } catch {
                // Not readable here: the team the account knows.
                let known = await engine.teammates()
                let list = known.values.filter { $0.id != me && !excluding.contains($0.id) }
                    .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
                self?.everyone = list.map { (id: $0.id, name: $0.name) }
                self?.failed = list.isEmpty
            }
            self?.reload()
        }
    }

    override func makeRows() -> [[SettingsRow]] {
        guard let everyone else { return [[SettingsRow(id: "loading", title: Strings.Messaging.loadingPeople, accessory: .none, dimmed: true)]] }
        guard !everyone.isEmpty else { return [[SettingsRow(id: "empty", title: Strings.Messaging.peopleEmpty, accessory: .none, dimmed: true)]] }
        var rows = everyone.map { person in
            let selected = chosen.contains(person.id)
            return SettingsRow(id: "person-\(person.id)", title: person.name, icon: ("person-outline", .gray), accessory: .toggle, isOn: selected,
                               toggled: { [weak self] on in self?.set(person.id, on) }, dimmed: !selected && chosen.count >= maximum)
        }
        rows[0].header = Strings.Messaging.people
        return [rows]
    }

    private func set(_ id: String, _ on: Bool) {
        if on, !chosen.contains(id), chosen.count < maximum { chosen.append(id) }
        if !on { chosen.removeAll { $0 == id } }
        updateDone()
        if maximum != .max { reload() }
    }

    private func updateDone() {
        navigationItem.rightBarButtonItem?.isEnabled = !chosen.isEmpty && !working
    }

    @objc private func done() {
        guard !chosen.isEmpty, !working else { return }
        working = true
        updateDone()
        let chosen = chosen
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                if let openChannel {
                    let channel = try await openChannel(chosen)
                    MessagingScreens.replace(self, with: channel)
                    working = false
                    updateDone()
                    return
                }
                try await pick(chosen)
                if popsAfter, navigationController?.topViewController === self { navigationController?.popViewController(animated: true) }
            } catch {
                Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self)
            }
            working = false
            updateDone()
        }
    }
}
#endif
