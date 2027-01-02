#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The endpoints one installation's setup may pick, shared by its form and
/// the list the form opens: read while someone watches, again on every
/// event that may change them and when the list opens. A failed read keeps
/// what was read.
@MainActor
final class PluginEndpointsModel {
    enum State: Equatable {
        case loading
        case failed
        /// A server without the list: the field is typed.
        case unsupported
        case loaded([PluginEndpoint])

        var options: [PluginEndpoint]? {
            if case .loaded(let options) = self { return options }
            return nil
        }
    }

    private(set) var state: State = .loading
    /// What the installation is set up with, by field key, once read.
    private(set) var current: [String: String] = [:]
    private let client: AgentClient
    private let store: Store
    private let installationId: String
    private let own: Bool
    private var currentRead = false
    private var watchers: [UUID: () -> Void] = [:]
    private var following: Task<Void, Never>?
    private var reading = false
    private var readAgain = false

    init(client: AgentClient, store: Store, installationId: String, own: Bool) {
        self.client = client
        self.store = store
        self.installationId = installationId
        self.own = own
    }

    /// Calls `changed` whenever the list does, and reads it now.
    func watch(_ changed: @escaping () -> Void) -> Watch {
        let id = UUID()
        watchers[id] = changed
        if watchers.count == 1 { follow() }
        load()
        return Watch { [weak self] in
            guard let self else { return }
            watchers.removeValue(forKey: id)
            if watchers.isEmpty { following?.cancel(); following = nil }
        }
    }

    private func follow() {
        let store = store
        following = Task { [weak self] in
            for await _ in await store.events(matching: PluginEndpoint.refreshEvents, onResume: true) {
                guard !Task.isCancelled else { return }
                self?.load()
            }
        }
    }

    /// Reads a list that failed again, saying so meanwhile.
    func retry() {
        if state == .failed { adopt(.loading) }
        load()
    }

    /// One read at a time; asked again meanwhile, it reads once more after.
    private func load() {
        guard !reading else { readAgain = true; return }
        reading = true
        let (client, id, own, readsCurrent) = (client, installationId, own, !currentRead)
        Task { [weak self] in
            // What it is set up with only preselects: one that can't be read is none.
            async let current = readsCurrent ? try? client.currentPluginEndpoints(id) : nil
            let next: State?
            do { next = try await client.pluginEndpoints(own: own).map(State.loaded) ?? .unsupported } catch { next = nil }
            let set = await current
            guard let self else { return }
            reading = false
            let before = self.current
            if let set {
                self.current = set
                currentRead = true
            }
            adopt(next ?? (state == .loading ? .failed : state), again: self.current != before)
            if readAgain { readAgain = false; load() }
        }
    }

    private func adopt(_ next: State, again: Bool = false) {
        guard next != state || again else { return }
        state = next
        for watcher in watchers.values { watcher() }
    }
}

/// The endpoints a setup's field may have, pushed from its form: each with
/// its address and how it is reached, those that can't be picked dimmed
/// with why, and a search once there are many. A tap picks one and goes
/// back. It follows the server while it is open.
final class EndpointPickerViewController: SettingsPageViewController, UISearchResultsUpdating {
    /// More than this many get a search field.
    static let searchFrom = 8

    private let endpoints: PluginEndpointsModel
    private let selected: String?
    private let pick: (String) -> Void
    private let search = UISearchController(searchResultsController: nil)
    private var watch: Watch?

    init(title: String, endpoints: PluginEndpointsModel, selected: String?, pick: @escaping (String) -> Void) {
        self.endpoints = endpoints
        self.selected = selected
        self.pick = pick
        super.init(title: title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "endpoint-picker"
        scroll.keyboardDismissMode = .onDrag
        search.searchResultsUpdater = self
        search.obscuresBackgroundDuringPresentation = false
        search.hidesNavigationBarDuringPresentation = false
        search.searchBar.placeholder = Strings.Plugins.Endpoints.search
        search.searchBar.autocapitalizationType = .none
        search.searchBar.autocorrectionType = .no
        search.searchBar.searchTextField.accessibilityIdentifier = "endpoint-search"
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .stacked
        definesPresentationContext = true
        watch = endpoints.watch { [weak self] in self?.changed() }
        changed()
    }

    private func changed() {
        // Once there, it stays: a list that shrinks never takes a search away mid-word.
        if navigationItem.searchController == nil, (endpoints.state.options?.count ?? 0) > Self.searchFrom { navigationItem.searchController = search }
        reload()
    }

    func updateSearchResults(for searchController: UISearchController) { reload() }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Plugins.Endpoints
        let options = endpoints.state.options ?? []
        guard !options.isEmpty else {
            var row = SettingsRow(id: "endpoints-none", title: Text.none, accessory: .none, dimmed: true)
            row.footer = [Text.about, Text.add].joined(separator: "\n\n")
            return [[row]]
        }
        let found = options.filter { $0.matches(search.searchBar.text ?? "") }
        guard !found.isEmpty else { return [[SettingsRow(id: "endpoints-nothing", title: Text.noResults, accessory: .none, dimmed: true)]] }
        var rows = found.map { option in
            var row = SettingsRow(id: "endpoint-\(option.id)", title: option.name, accessory: .none)
            row.subtitle = Text.detail(option)
            row.subtitleLines = 0
            row.dimmed = !option.usable
            if option.usable { row.action = { [weak self] in self?.choose(option.id) } }
            if option.id == selected {
                row.valueView = DirectoryPageViewController.checkmark()
                row.selected = true
            }
            return row
        }
        rows[rows.count - 1].footer = Text.add
        return [rows]
    }

    private func choose(_ id: String) {
        guard let navigation = navigationController, navigation.topViewController === self, navigation.transitionCoordinator == nil else { return }
        pick(id)
        search.searchBar.resignFirstResponder()
        navigation.popViewController(animated: true)
    }
}
#endif
