#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What the New Tab page's cards do (`NewTabView`), for new work's screen:
/// the Start remembered on this device, the channels, DMs and people the
/// finders offer (the account's own, as home lists them), and where a
/// channel's or a DM's message goes. Each place it leads replaces the New
/// Tab page in the stack (`ComposeNavigation.replace`), so Back from there
/// goes where the page was opened from.
@MainActor
final class NewTabController {
    let view = NewTabView()
    private let session: Session
    private weak var host: UIViewController?
    private(set) var start: NewTab.Start
    private var messaging = MessagingLibrary.State()
    private var people: [(id: String, name: String)] = []
    private var peopleRead = false
    private var query = ""
    /// What a channel's message and a DM's go to, each kept while the
    /// other is picked.
    private var targets: [NewTab.Start: NewTab.Target] = [:]
    private var following: Task<Void, Never>?
    private var homeWatch: Watch?
    private var snapshotWatch: Watch?
    private(set) var sending = false

    /// Where the composer's words go: a channel or a DM and its pick, nil
    /// for a thread, whose words go to an agent.
    struct Destination: Equatable {
        let start: NewTab.Start
        let target: NewTab.Target?
    }
    var destination: Destination? { view.start == .thread ? nil : Destination(start: view.start, target: targets[view.start]) }

    /// The Start changed: the screen's header follows it.
    var onStart: ((NewTab.Start) -> Void)?
    /// The words in the composer.
    var text: () -> String = { "" }
    /// Pictures picked in the composer: a channel or DM message here is words alone.
    var hasPictures: () -> Bool = { false }
    /// The composer emptied once its words are sent.
    var clearComposer: () -> Void = {}

    /// `startsThread`: the page opens on words already there for a task, a
    /// thread's whatever Start is remembered, which stays as it was.
    init(session: Session, host: UIViewController, startsThread: Bool = false) {
        self.session = session
        self.host = host
        start = startsThread ? .thread : NewTab.savedStart()
        view.start = start
        view.onStart = { [weak self] start in self?.pick(start) }
        view.onPlace = { [weak self] place in self?.go(place) }
        view.onQuery = { [weak self] query in
            self?.query = query
            self?.showItems()
        }
        view.onPick = { [weak self] item in self?.picked(item) }
        view.onSend = { [weak self] in _ = self?.send() }
        homeWatch = session.watchHome { [weak self] _ in self?.showAvailable() }
        snapshotWatch = session.watch { [weak self] _ in self?.showAvailable() }
        let library = session.engine.messaging
        following = Task { [weak self] in
            for await state in await library.states() {
                guard let self else { return }
                messaging = state
                showAvailable()
                showItems()
            }
        }
        showAvailable()
        showItems()
    }

    deinit { following?.cancel() }

    /// Whether this server has Happy Messaging: Channel and DM need it.
    private var messages: Bool { messaging.loaded && messaging.available }

    private func showAvailable() {
        view.startsAvailable = messages ? Set(NewTab.Start.allCases) : [.thread]
        var places: Set<NewTabView.Place> = []
        if session.snapshot.references.servesSpaces { places.insert(.spaces) }
        let kinds = Set(session.home.allRows.compactMap(\.targetKind))
        if kinds.contains("plugins") { places.insert(.plugins) }
        if kinds.contains("automations") { places.insert(.automations) }
        if kinds.contains(WidgetRows.placeKind) { places.insert(.widgets) }
        if kinds.contains("artifacts") { places.insert(.artifacts) }
        if kinds.contains("feed") { places.insert(.activity) }
        if kinds.contains("handbook") { places.insert(.handbook) }
        if kinds.contains("memory") { places.insert(.memory) }
        if kinds.contains("files") { places.insert(.files) }
        view.placesAvailable = places
        // A Start remembered on a server without messaging is a thread here;
        // what is remembered stays as it was.
        let shown = view.startsAvailable.contains(start) ? start : .thread
        if view.start != shown {
            view.start = shown
            onStart?(shown)
        }
    }

    /// The Start shown: a remembered one this server lacks is Thread.
    var shownStart: NewTab.Start { view.start }

    private func pick(_ start: NewTab.Start) {
        self.start = start
        NewTab.saveStart(start)
        query = ""
        view.clearQuery()
        view.start = start
        if start == .dm { readPeople() }
        showItems()
        textChanged()
        onStart?(start)
    }

    private func showItems() {
        switch view.start {
        case .thread:
            view.items = []
        case .channel:
            view.items = NewTab.channelItems(query: query, channels: messaging.channels)
        case .dm:
            if !peopleRead { readPeople() }
            view.items = NewTab.dmItems(query: query, channels: messaging.channels, me: me, names: names, people: people)
        }
        view.target = targets[view.start]
    }

    private var me: String? { session.home.userId }

    private var names: [String: String] {
        var names = messaging.names
        for person in people where names[person.id] == nil { names[person.id] = person.name }
        return names
    }

    /// The server's people, as the DM picker reads them; the team the
    /// account knows where they can't be read.
    private func readPeople() {
        guard !peopleRead else { return }
        peopleRead = true
        let (client, engine) = (session.client, session.engine)
        Task { [weak self] in
            var found: [(id: String, name: String)] = []
            let known = await engine.teammates()
            if let members = try? await client.members() {
                for member in members {
                    guard let id = member.userId else { continue }
                    found.append((id, member.name ?? known[id]?.name ?? Strings.Messaging.someone))
                }
            } else {
                found = known.values.map { (id: $0.id, name: $0.name) }
            }
            guard let self else { return }
            people = found.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            showItems()
        }
    }

    // MARK: Picking

    private func picked(_ item: NewTab.Item) {
        switch item {
        case .section:
            return
        case .new where view.start == .channel:
            // A name typed is the channel made on send; else the field takes it.
            let name = MessagingRules.finishedName(query)
            guard !name.isEmpty else { return focusField() }
            set(.newChannel(name: name))
        case .new:
            pickGroup()
        case .create(let name):
            set(.newChannel(name: name))
        case .target(let target):
            set(target)
        }
    }

    private func set(_ target: NewTab.Target) {
        Haptics.play(.pick)
        targets[view.start] = target
        view.target = target
        query = ""
        view.clearQuery()
        view.field.resignFirstResponder()
        showItems()
        textChanged()
    }

    private func focusField() {
        view.field.becomeFirstResponder()
    }

    /// "+ New group DM": the people picker, its picks the "To:".
    private func pickGroup() {
        guard let navigation = host?.navigationController else { return }
        let picker = PeoplePickerViewController(session: session, title: Strings.Messaging.pickPeople, action: Strings.Messaging.done, maximum: 8) { [weak self] ids in
            guard let self else { return }
            let names = names
            let title = ids.map { MessagingRules.name(of: $0, in: names) }.joined(separator: ", ")
            targets[.dm] = .people(ids: ids, title: title)
            showItems()
            textChanged()
        }
        navigation.pushViewController(picker, animated: true)
    }

    /// The composer's words changed: the row's Send follows them.
    func textChanged() {
        view.canSend = !sending && targets[view.start] != nil && !text().trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    // MARK: Going

    private func go(_ place: NewTabView.Place) {
        guard let host, view.placesAvailable.contains(place) else { return }
        let screen: UIViewController = switch place {
        case .spaces: ArtifactsViewController(session: session, opensOnSpaces: true)
        case .plugins: PluginsViewController(session: session)
        case .automations: AutomationsViewController(session: session)
        case .widgets: WidgetsViewController(session: session)
        case .artifacts: ArtifactsViewController(session: session)
        case .activity: FeedViewController(session: session)
        case .handbook: HandbookViewController(session: session)
        case .memory: MemoryViewController(session: session)
        case .files: FilesViewController(session: session)
        }
        host.view.endEditing(true)
        ComposeNavigation.replace(host, with: screen)
    }

    /// The composer's send while a channel or a DM is picked: false for a
    /// thread, whose send is new work's own. The words go to what the row
    /// says, made first where it is new, and its screen replaces this one.
    func send() -> Bool {
        guard view.start != .thread else { return false }
        let words = text().trimmingCharacters(in: .whitespacesAndNewlines)
        guard let host, !sending, !words.isEmpty else { return true }
        guard let target = targets[view.start] else {
            focusField()
            return true
        }
        guard !hasPictures() else {
            Alerts.show(Strings.NewTab.sendFailed, Strings.NewTab.picturesInThreads, on: host)
            return true
        }
        open(target, on: host) { feed in await feed.send(text: words, mentions: []) } sent: { [weak self] in self?.clearComposer() }
        return true
    }

    /// A sticker, to the channel or people picked; false for a new thread,
    /// which the chat sends itself. The draft stays with this page.
    func send(_ sticker: Sticker) -> Bool {
        guard view.start != .thread else { return false }
        guard let host, !sending else { return true }
        guard let target = targets[view.start] else {
            focusField()
            return true
        }
        open(target, on: host) { feed in await feed.send(text: "", mentions: [], sticker: sticker) } sent: {}
        return true
    }

    /// Finds or makes `target`'s channel, sends there and goes there.
    private func open(_ target: NewTab.Target, on host: UIViewController, send: @escaping (ChannelFeed) async -> Void, sent: @escaping () -> Void) {
        sending = true
        textChanged()
        let library = session.engine.messaging
        let session = session
        Task { @MainActor [weak self] in
            do {
                let channelId: String
                switch target {
                case .channel(let id, _), .dm(let id, _):
                    channelId = id
                case .newChannel(let name):
                    channelId = try await library.create(name: name, topic: "", visibility: .public, userIds: [], mutationId: ClientID.make()).id
                case .people(let ids, _):
                    channelId = try await library.openDM(userIds: ids).id
                }
                // Shown at once in the channel, and sent as any message there is.
                await send(library.feed(for: channelId))
                Haptics.play(.send)
                guard let self else { return }
                sending = false
                sent()
                host.view.endEditing(true)
                ComposeNavigation.replace(host, with: ChannelViewController(session: session, channelId: channelId))
            } catch {
                guard let self else { return }
                sending = false
                textChanged()
                Alerts.show(Strings.NewTab.sendFailed, Store.describe(error), on: host)
            }
        }
    }
}
#endif
