import Foundation
import HappyWire

public struct HomeSnapshot: Equatable, Sendable {
    public var loaded = false
    public var live = false
    /// Home's read on (re)connecting hasn't landed: an open stream alone
    /// does not mean the phone has caught up.
    public var syncing = true
    public var rows: [Row] = []
    public var allRows: [Row] = []
    /// The projects' and worktrees' conversations, a card per project
    /// (`Drawer.sessions`): the phone drawer's Sessions.
    public var sessions: [Row] = []
    /// The active tasks the person isn't in, which search finds too.
    public var unjoinedTasks: [Row] = []
    public var settings: [String: JSONValue] = [:]
    /// The person signed in as a team user; nil outside a team.
    public var userId: String?
    /// The person's own picture's ThumbHash, for the faces that are theirs.
    public var profilePhoto: String?
    public var error: String?
    /// The stream is down and being opened again, however it failed: it is
    /// asked again with backoff for as long as the engine runs, so it is on
    /// its way back, "connecting…", as a Happy account's socket is, never
    /// an `error` home says. Android's `AgentSession.reconnecting`.
    public var reconnecting = false
    /// The daemon said it is draining to restart (its hello's `draining`,
    /// or `daemon.draining`): writes are refused until a new process says
    /// hello. Kept through the reconnect in between.
    public var draining = false
    /// An action the computer refused, said for a moment while it rolls back.
    public var notice: String?
    /// What is available to the person's account (cloud only): a feature
    /// whose plugin they uninstalled is listed nowhere, and its screens close.
    public var features = AccountFeatures()
    /// The bots carry a `kind`: a Happy Cloud server's, whose
    /// bots its admin bot makes, so none is made here.
    public var botKinds = false
    /// The person's pinned tasks as home shows them, the changes made here
    /// laid over; nil from a server without pins.
    public var taskPins: TaskPins?
    public init() {}

    /// What home shows unless the person highlights subtasks: a subtask's
    /// row read, so only a task's or a bot's own unread stands out.
    public func quietingSubtasks(_ quiet: Bool) -> HomeSnapshot {
        guard quiet else { return self }
        var snapshot = self
        func quieted(_ rows: [Row]) -> [Row] { rows.map { row in var row = row; if row.isSubtask { row.unread = false }; return row } }
        snapshot.rows = quieted(rows)
        snapshot.allRows = quieted(allRows)
        snapshot.sessions = quieted(sessions)
        return snapshot
    }
}

/// One direct account, one tailcat client, one durable checkpoint and one
/// event stream. UIKit only observes projections. Relay SyncEngine is not
/// involved in this account's identity, persistence, settings or transport.
public actor SyncEngine {
    public nonisolated let client: AgentClient
    public nonisolated let spaces: Store
    public nonisolated let offline: OfflineFile?
    public nonisolated let attachmentDirectory: URL
    /// The account's media library's files (`MediaLibrary.agent`), where
    /// what it attached is kept as sent.
    nonisolated let media: MediaStore?
    /// The person's actions on their way: chats read, tasks archived, names
    /// given (docs/offline-first.md). Shown at once over what the computer
    /// last said, kept in `direct.sqlite`, sent once the account is live.
    public nonisolated let intents: IntentOutbox
    /// The documents open on this account and those with changes still to
    /// send; the stream's live document frames go to them.
    public nonisolated let documents: DocumentLibrary
    /// Who else looks at the conversations and Surfaces on screen.
    public nonisolated let viewers: ViewersStore
    /// The todo lists open on this account or with changes on their way.
    public nonisolated let todos: TodoLibrary
    /// The vaults' folders, Trash and settings open on this account, and
    /// the uploads into them.
    public nonisolated let vaults: VaultLibrary
    /// The person's Feed on this computer (`FeedLibrary`), followed for as
    /// long as the account is.
    public nonisolated let feed: FeedLibrary
    /// The artifact catalog, tombstones included, kept on the phone and
    /// followed for as long as the account is: the Artifacts list shows
    /// it, and the Feed names its artifacts from it.
    public nonisolated let artifacts: ArtifactCatalogFeed
    /// What only the Feed names, read by ID and kept (`FeedLookups`).
    public nonisolated let lookups: FeedLookups
    /// Happy Messaging: the channels and DMs the person is in (cloud only),
    /// followed for as long as the account is; home lists them.
    public nonisolated let messaging: MessagingLibrary
    /// The messaging list as last heard, and who it was told the person is.
    private var messagingState = MessagingLibrary.State()
    private var messagingFollowing: Task<Void, Never>?
    private var messagingTold: (me: String?, users: [String: TeamUser])?
    /// The Feed's row as home lists it: nil while there is no feed.
    private var feedRow: SidebarRows.FeedRow?
    private let cloud: Bool
    /// The server serves plugins (`capabilities.plugins`, cloud only): home
    /// lists them under Artifacts. Kept with the bootstrap, so the row is
    /// there, or not, from the first frame.
    private var plugins = false
    /// The server runs pipelines (`capabilities.pipelines`, cloud only):
    /// home lists them under Plugins. Kept beside `plugins`.
    private var pipelines = false
    /// What is available to the person's whole account, by its feature
    /// plugins (cloud only): read on every connect and on coming back to
    /// the foreground, replaced by each `features.updated`, kept for the
    /// next launch. A route that answers `403 feature_not_installed` makes
    /// its feature unavailable here too.
    private var features = AccountFeatures()
    /// One read of them at a time; news meanwhile reads them once more after.
    private var featuresRead = (reading: false, again: false)
    private var feedFollowing: Task<Void, Never>?
    /// Everything a Feed row can name (`FeedDirectory`), as last made, and
    /// what it is made from beside the bootstrap.
    private var directory = FeedDirectory()
    private var directoryListeners: [UUID: AsyncStream<FeedDirectory>.Continuation] = [:]
    private var directoryFollowing: [Task<Void, Never>] = []
    private var artifactItems: [ArtifactSummary] = []
    private var found = FeedLookups.Found()
    /// What the Feed names now: its entries, a place peeked at, Following's places.
    private var feedItems: [FeedItem] = []
    private var feedLoaded = false
    private var feedPeeked: [FeedItem] = []
    private var feedClusters: [FeedCluster] = []
    private var overlay = IntentOverlay()
    /// What waits in `intents`, as last published.
    private var waiting: [Intent] = []
    /// Taken by the computer but laid over what it last said until a read
    /// of it that began after it took them, so nothing flickers back in
    /// between: each with the number of the read last begun then.
    private var settling: [(intent: Intent, read: Int)] = []
    /// Refused before the list said they were gone: not settling.
    private var refusedIds: Set<String> = []
    /// Reads of the computer begun (`reconcile`).
    private var reads = 0
    /// The newest read home has taken: one begun before it is older in
    /// every part and is dropped.
    private var adopted = 0
    /// News home couldn't apply (`scheduleReconcile`), counted, and how
    /// much of it the newest read taken began after: home is stale while
    /// they differ, a read cancelled on its way included.
    private var signalled = 0
    /// The newest event among the news since a read last began; nil while
    /// some of it named none.
    private var newsThrough: String?
    private var covered = 0
    /// The newest journal event taken in, and the daemon process a read
    /// verified: back on that process with nothing stale, the stream picks
    /// up from there and nothing is read again.
    private var streamCursor: String?
    private var verifiedDaemon: String?
    /// When the stream last brought a frame, or was paused while live.
    private var streamHeard: ContinuousClock.Instant?
    /// How long the stream may be away and still pick up where it left off.
    private let resumeWindow: Duration
    /// How soon after a read news may read home again: news comes with
    /// agents' work, and each read is the whole bootstrap (~0.5 MB).
    private let rereadInterval: Duration
    private var lastRead: ContinuousClock.Instant?
    /// The process the open stream comes from, and where it began when it
    /// began from now: until a read that began after it lands
    /// (`coverStream`), what came before it may be missing from home.
    private var streamDaemon: String?
    private var streamStart: String?
    private var intentsFollowing: Task<Void, Never>?
    private var noticeClearing: Task<Void, Never>?
    private let url: URL?
    private var storage: SyncStorage?
    private var desktop: DesktopSnapshot?
    /// Task events laid over `desktop` (`HomeEvent`), by event: laid again
    /// over a read that began before them, which has none of them.
    private var appliedNews: [(id: String, event: JSONValue)] = []
    /// What `spaces` was last given of the bootstrap's bots, tasks and
    /// Surfaces, in order.
    private var shared: (owners: [DesktopSnapshot.Owner], surfaces: [DesktopSnapshot.Surface])?
    private var sharing: Task<Void, Never>?
    /// Where each agent of `desktop` stands (`AgentIndex`), made on the
    /// first update after each read; nil until then.
    private var agentIndex: AgentIndex?
    /// Each agent's row among `snapshot.allRows`, and each row's place
    /// among `snapshot.rows`, as `derive` last drew them: an update redraws
    /// only its agent's row.
    private var agentRows: [String: Int] = [:]
    private var shownRows: [String: Int] = [:]
    private var snapshot = HomeSnapshot()
    private var listeners: [UUID: AsyncStream<HomeSnapshot>.Continuation] = [:]
    private var runner: Task<Void, Never>?
    private var eventStream: EventStreamRace?
    /// UIKit supplies a short execution lease; nil means no safe hold.
    public typealias StreamHold = @Sendable (@escaping @Sendable () -> Void) async -> (@Sendable () async -> Void)?
    private let streamHold: StreamHold
    private let streamHoldDuration: Duration
    private var backgrounded = false
    private var holdID: UUID?
    private var holdDeadline: ContinuousClock.Instant?
    private var holdTimer: Task<Void, Never>?
    private var releaseHold: (@Sendable () async -> Void)?
    private var heldVerification = false
    /// The newest hello, until home is verified on it (`connected`).
    private var connection: (hello: JSONValue, gap: Bool, continued: Bool)?
    /// Verified, with what waits for home held until the chat on screen is read.
    private var waitingForChat = false
    private var eventIDs: Set<String> = []
    private var eventOrder: [String] = []
    private var refresh: Task<Void, Never>?
    private var delivery: Task<Void, Never>?
    private var messageDelivery: Task<Void, Never>?
    /// The wait before the next try of a send that failed, cut short once
    /// the computer is verified again (`allowDelivery`).
    private var messageBackoff: Task<Void, Never>?
    private var messageListeners: [UUID: (agentID: String, continuation: AsyncStream<DeliveryEvent>.Continuation)] = [:]
    private var profileListeners: [UUID: AsyncStream<Void>.Continuation] = [:]
    private var verified = false
    private var settingsDeliveryDirty = false
    private var messageDeliveryDirty = false
    /// The queued message being delivered now, and those being changed,
    /// which delivery leaves until they are written again.
    private var deliveringMessage: String?
    private var holding: Set<String> = []
    /// The list archive's one pass sending and settling its changes
    /// (`ListArchive`), and who follows it.
    private var listArchiveDelivery: Task<Void, Never>?
    private var listArchiveDirty = false
    private var listArchiveListeners: [UUID: AsyncStream<ListArchive.State>.Continuation] = [:]
    private var listArchiveSettled: [UUID: AsyncStream<ListArchive.Settled>.Continuation] = [:]
    private var listArchivePublished: ListArchive.State?
    /// A change waits for a read of the computer that can say whether it
    /// still lists its conversation (`ListArchive.Presence.unknown`).
    private var listArchiveDeferred = false
    /// A hello comes before replay. A bootstrap begun after it covers the
    /// journal then, including positions with no visible SSE event.
    private enum ListArchiveCatalog {
        case ready, awaitingHello, awaitingRead(after: Int)
    }
    private var listArchiveCatalog = ListArchiveCatalog.ready
    /// Marks still on their way to SQLite. Across a pause, the next run
    /// leaves these to their original task until it starts or cancels the PUT.
    private var listArchivePreparing: Set<String> = []
    /// The list archive as last written here, which home is drawn with,
    /// and its revision (`SyncStorage.changeListArchive`).
    private var listArchiveKept = ListArchive.Kept()
    private var listArchiveRevision = -1
    /// What of the computer's copy the list archive was last told.
    private var listArchiveSeen: (agents: Set<String>, synced: Bool)?
    private var generation = 0
    private var stopped = false
    private var cursor: String?
    private var dirty = false
    /// The team's members, as the newest bootstrap's `teammates` named
    /// them (`TeamUser`), kept beside it; none outside a team.
    private var users: [String: TeamUser] = [:]
    private var gitWatcher: Task<Void, Never>?
    /// Rows drawn again soon, after agents' updates (`deriveSoon`).
    private var deriving: Task<Void, Never>?
    private var gitInterest: Set<String> = []
    private var gitSnapshots: [String: WorkspaceLineChanges] = [:]
    /// A workspaceless server's line counts, by task and agent (`readTaskLines`).
    private var taskLines = TaskLineChanges()
    private var taskLinesRead: Task<Void, Never>?
    private var taskLinesAgain = false
    private var taskLinesID: UUID?
    /// Tasks this phone sent back to Recent (unpinned, or their group
    /// deleted), with when: on top until the server's memberships say it.
    private var returned: [String: Double] = [:]
    /// Each Recent task's agent and the time the task above it is ordered
    /// by, as last drawn (`SidebarRows.recentAgents`).
    private var recentAgents: [String: Double?] = [:]

    /// What the newest bootstrap says of the computer itself: its
    /// `health` and `config.node`, nil where it carries none, and whose
    /// this connection is there (`profile.userId`): a team user's ID,
    /// null outside a team.
    public struct Computer: Equatable, Sendable {
        public var health: JSONValue?
        public var node: JSONValue?
        public var owner: JSONValue?
    }

    /// What the engine hears of its computer that its connection shows
    /// (`AgentConnections`): who it is, each time home is verified, and
    /// that this device was unpaired.
    public enum Heard: Sendable {
        case verified(Computer)
        case revoked
    }
    private let heard: (@Sendable (Heard) async -> Void)?
    private var computer: Computer?

    /// `cloud`: a Happy Cloud server, which lists its plugins under
    /// Artifacts once its health says it serves them.
    public init(client: AgentClient, directory: URL?, cloud: Bool = false, streamHold: @escaping StreamHold = { _ in nil }, streamHoldDuration: Duration = .seconds(25),
                resumeWindow: Duration = .seconds(30), rereadInterval: Duration = .seconds(10), heard: (@Sendable (Heard) async -> Void)? = nil) {
        self.client = client
        self.heard = heard
        self.cloud = cloud
        self.streamHold = streamHold
        // Held only while a resume from the cursor is still taken (`resumeWindow`).
        self.streamHoldDuration = min(.seconds(25), streamHoldDuration, resumeWindow)
        self.resumeWindow = resumeWindow
        self.rereadInterval = rereadInterval
        url = directory?.appendingPathComponent("direct.sqlite")
        offline = directory.map(OfflineFile.init(directory:))
        attachmentDirectory = (directory ?? FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
            .appendingPathComponent("outbox-files", isDirectory: true)
        media = directory.map { MediaStore(directory: $0.appendingPathComponent("media", isDirectory: true)) }
        let forward = EngineIntentStorage()
        let pinDelivery = PinDelivery()
        let todoDelivery = TodoDelivery()
        let feedDelivery = FeedDelivery()
        let intents = IntentOutbox(storage: forward, deliver: { intent in
            if intent.kind.isTodo { try await todoDelivery.deliver(intent) }
            else if intent.kind.isFeed { try await feedDelivery.deliver(intent) }
            else if intent.kind.isPin { try await pinDelivery.deliver(intent) }
            else { try await SyncEngine.deliver(intent, client: client) }
        })
        self.intents = intents
        documents = DocumentLibrary(client: client, directory: directory)
        viewers = ViewersStore { streamId, targets in try await client.putViewers(streamId: streamId, targets: targets) }
        let spaces = Store(client: client, offline: offline, intents: intents)
        self.spaces = spaces
        let keep = EngineResources()
        todos = TodoLibrary(routes: client, outbox: intents, keep: keep, events: { await spaces.events(matching: ["todo."]) })
        todoDelivery.library = todos
        vaults = VaultLibrary(routes: client, keep: keep, events: { await spaces.events(matching: ["vault."]) })
        feed = FeedLibrary(routes: client, outbox: intents, keep: keep)
        feedDelivery.library = feed
        artifacts = ArtifactCatalogFeed(
            fetch: { cursor in try await client.artifacts(pageCursor: cursor, limit: 100) },
            fetchOne: { id in try await client.artifact(id) },
            keep: { value in await keep.write(ArtifactCatalogFeed.resource, value) },
            kept: { await keep.read(ArtifactCatalogFeed.resource) },
            events: { await spaces.events(matching: ["artifact."]) }
        )
        lookups = FeedLookups(routes: client, keep: keep)
        messaging = MessagingLibrary(routes: client, keep: keep, attachmentDirectory: directory?.appendingPathComponent("messaging-uploads", isDirectory: true))
        forward.engine = self
        pinDelivery.engine = self
        keep.engine = self
        client.featureRefusals.listen { [weak self] feature in Task { await self?.refused(feature) } }
    }

    public func snapshots() -> AsyncStream<HomeSnapshot> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: HomeSnapshot.self, bufferingPolicy: .bufferingNewest(1))
        listeners[id] = continuation
        continuation.yield(snapshot)
        continuation.onTermination = { [weak self] _ in Task { await self?.removeListener(id) } }
        return stream
    }

    /// A beat whenever the person's profile may have changed elsewhere: a
    /// `profile.updated`, or the stream coming back after missing some.
    /// Whoever shows the profile reads it again.
    public func profileUpdates() -> AsyncStream<Void> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
        profileListeners[id] = continuation
        continuation.onTermination = { [weak self] _ in Task { await self?.removeProfileListener(id) } }
        return stream
    }

    private func removeProfileListener(_ id: UUID) { profileListeners.removeValue(forKey: id) }

    private func profileChanged() {
        for listener in profileListeners.values { listener.yield() }
    }

    public var deliveryAllowed: Bool { !stopped && !backgrounded && runner != nil && verified }

    /// Started and not paused since: its tunnels are up, or on their way.
    var running: Bool { !stopped && runner != nil }

    private func removeListener(_ id: UUID) { listeners.removeValue(forKey: id) }

    public func start() {
        guard !stopped, runner == nil else { return }
        spaces.chatsFirst.close()
        client.servedHealth.follow()
        backgrounded = false
        generation += 1
        verified = false
        let generation = generation
        runner = Task {
            await self.run(generation)
            if self.generation == generation { runner = nil }
        }
    }

    /// Keep only a short app switch warm. The lease's expiration closes
    /// before iOS freezes us; a sleeping Swift timer alone is not a bound.
    public func background() async {
        guard !backgrounded else { return }
        backgrounded = true
        if cloud { await messaging.setOnline(false) }
        // Only a verified stream is held: a held winner brings no hello to verify.
        // Unheld, its close ends what it looked at on the server.
        guard !stopped, runner != nil, snapshot.live, verified, eventStream != nil else { await viewers.setForeground(false); await pause(); return }
        let id = UUID()
        holdID = id
        let deadline = ContinuousClock.now + streamHoldDuration
        holdDeadline = deadline
        let release = await streamHold { [weak self] in Task { await self?.expireHold(id) } }
        guard holdID == id else { await release?(); return }
        releaseHold = release
        guard release != nil else { await viewers.setForeground(false); await expireHold(id); return }
        holdTimer = Task {
            do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
            await self.expireHold(id)
        }
        // Held, the stream stays: the store says `[]` on it within the hold.
        await viewers.setForeground(false)
        await intents.setOnline(false)
    }

    private func expireHold(_ id: UUID) async {
        guard holdID == id, backgrounded else { return }
        await pause()
    }

    public func foreground() async {
        guard !stopped else { return }
        let wasBackgrounded = backgrounded
        // Past its deadline, or ended while away, the held run is over.
        if backgrounded, holdDeadline.map({ ContinuousClock.now >= $0 }) == true || (runner != nil && eventStream == nil) {
            guard await pause() else { return }
        }
        backgrounded = false
        await viewers.setForeground(true)
        holdID = nil; holdDeadline = nil
        holdTimer?.cancel(); holdTimer = nil
        let release = releaseHold; releaseHold = nil
        if wasBackgrounded, let eventStream, runner != nil {
            heldVerification = true
            verified = false
            snapshot.live = false; snapshot.reconnecting = true
            publish()
            await eventStream.race(after: streamCursor)
        } else { start() }
        await release?()
        readFeatures()
    }

    /// Whether this pause still owns the engine when done: no other pause
    /// or start came while it wound down.
    @discardableResult
    public func pause() async -> Bool {
        generation += 1
        verified = false
        heldVerification = false
        connection = nil
        waitingForChat = false
        client.servedHealth.letGo()
        let pausedGeneration = generation
        holdID = nil; holdDeadline = nil
        holdTimer?.cancel(); holdTimer = nil
        let release = releaseHold; releaseHold = nil
        let events = eventStream; eventStream = nil
        let tasks = [runner, refresh, delivery, messageDelivery, listArchiveDelivery, gitWatcher, taskLinesRead].compactMap { $0 }
        gitWatcher = nil; gitInterest = []
        taskLinesRead = nil; taskLinesAgain = false
        runner = nil; refresh = nil; delivery = nil; messageDelivery = nil; listArchiveDelivery = nil
        listArchiveDirty = false
        listArchiveDeferred = false
        deriving?.cancel(); deriving = nil
        tasks.forEach { $0.cancel() }
        await events?.close()
        await release?()
        guard generation == pausedGeneration else { return false }
        await feed.disconnected()
        guard generation == pausedGeneration else { return false }
        await lookups.disconnected()
        for task in tasks { await task.value }
        // A start while the tasks wound down owns the outbox now: taking it
        // offline here held every intent back while home said live.
        guard generation == pausedGeneration else { return false }
        await intents.setOnline(false)
        if cloud { await messaging.setOnline(false) }
        guard generation == pausedGeneration else { return false }
        await documents.closed()
        await viewers.closed()
        await spaces.pause()
        guard generation == pausedGeneration else { return false }
        if snapshot.live { streamHeard = .now }
        snapshot.live = false
        publish()
        return true
    }

    /// The phone has a way out again: try now, not when the backoff says.
    /// Does nothing while the engine is paused or already live.
    public func reconnect() async {
        guard !stopped, runner != nil, !snapshot.live else { return }
        // What failed while there was no network says nothing of the
        // computer: the header says "connecting…" until this try answers.
        // Cleared in the same turn as the pause, which publishes it.
        snapshot.error = nil
        // Started again only if nothing paused it meanwhile (the app went to
        // the background, another account opened) or restarted it first.
        if await pause() { start() }
    }

    /// The phone's way out moved (Wi-Fi to cellular): the stream went out
    /// the old way, where it can hang with nothing said until its
    /// 40-second silence while home says online. It is opened again at
    /// once on a new tunnel, which queries share, every other tunnel woken
    /// (`resumed`), and the header says "connecting…" until the stream
    /// answers. Does nothing while the engine is paused, or once it was
    /// paused meanwhile.
    public func moved() async {
        guard !stopped, runner != nil else { return }
        await resetCarrier()
        guard !stopped, runner != nil else { return }
        snapshot.error = nil
        snapshot.reconnecting = true
        let client = client
        Task { await client.resumed() }
        if await pause(), !backgrounded { start() }
    }

    /// Lets go of the client the stream and queries share; the chats' reads
    /// on their way across it die with it (`Store.carrierResets`).
    private func resetCarrier() async {
        await spaces.carrierReset()
        await client.transport.reset(.realtime)
    }

    public func stop() async {
        stopped = true
        // Before the pause, which would let them ask the computer.
        client.servedHealth.close()
        spaces.chatsFirst.end()
        await pause()
        await spaces.stop()
        await documents.stop()
        await viewers.stop()
        await todos.stop()
        await vaults.stop()
        await feed.stop()
        await artifacts.stop()
        await messaging.finish()
        messagingFollowing?.cancel()
        await lookups.stop()
        feedFollowing?.cancel()
        directoryFollowing.forEach { $0.cancel() }
        directoryFollowing = []
        for listener in directoryListeners.values { listener.finish() }
        directoryListeners.removeAll()
        intentsFollowing?.cancel()
        await intents.close()
        try? await storage?.close()
        for listener in listeners.values { listener.finish() }
        listeners.removeAll()
        for listener in messageListeners.values { listener.continuation.finish() }
        messageListeners.removeAll()
        for listener in profileListeners.values { listener.finish() }
        profileListeners.removeAll()
        for listener in listArchiveListeners.values { listener.finish() }
        listArchiveListeners.removeAll()
        for listener in listArchiveSettled.values { listener.finish() }
        listArchiveSettled.removeAll()
    }

    private func database() throws -> SyncStorage {
        if let storage { return storage }
        let opened = try SyncStorage(url: url)
        storage = opened
        return opened
    }

    private func run(_ generation: Int) async {
        // However this run ends, no chat waits for its stream.
        defer { spaces.chatsFirst.open() }
        // Flows for the screen's first reads, and the tunnel under them,
        // coming up while what this phone keeps is read; a later connect
        // of this run warms beside its stream.
        warm()
        // Nothing goes out before this run has read the computer, even when
        // the pause before it was overtaken and left the outbox as it was.
        await intents.setOnline(false)
        do {
            let database = try database()
            if desktop == nil, let cached = try await database.checkpoint("desktop") {
                desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: JSONEncoder().encode(cached.value))
                agentIndex = nil
                cursor = cached.cursor
            }
            if let kept = try await database.checkpoint("capabilities") {
                plugins = kept.value["plugins"]?.boolValue == true
                pipelines = kept.value["pipelines"]?.boolValue == true
            }
            if cloud, let kept = try await database.checkpoint("features") {
                features = AccountFeatures(AccountFeatures.read(kept.value))
            }
            if users.isEmpty, let kept = try await database.checkpoint("users"),
               let list = try? JSONDecoder().decode([Lossy<TeamUser>].self, from: JSONEncoder().encode(kept.value)) {
                users = Dictionary(list.compactMap(\.value).map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
            }
            snapshot.settings = try await database.settings()
            let kept = try await database.keptListArchive()
            takeListArchive(kept.kept, revision: kept.revision)
            // What the person did last time, over what was kept, from the
            // first frame: nothing flickers back while it waits.
            waiting = await intents.pending()
            overlay = IntentOverlay(settling.map(\.intent) + waiting)
            followIntents()
            derive()
            deriveDirectory()
            await followFeed()
            await followDirectory()
            guard current(generation) else { return }
            await spaces.startExternal()
            await artifacts.start()
            if cloud { await followMessaging() }
        } catch {
            // What this phone keeps could not be read: nothing to do with the link.
            // No bootstrap will come: whoever waits for health asks.
            client.servedHealth.letGo()
            snapshot.error = "Could not open this connection on this device."
            publish()
            return
        }
        var attempt = 0
        var reconnecting = false
        while current(generation) {
            var resetStream = false
            do {
                snapshot.syncing = true
                publish()
                // Back soon on the process a read verified: the stream picks
                // up after the last event taken in, and nothing is read again
                // but home for news it couldn't apply (Proofs/:
                // `Refresh.resume_is_current`).
                // Away longer, its replay (mostly other chats' words: ~0.5 MB
                // after 30 s, ~3 MB after 200 s on a busy computer) outweighs
                // reading again, so the stream opens from now, with home and
                // the chats on screen read beside it.
                var resuming = desktop != nil && verifiedDaemon != nil && streamCursor != nil
                    && streamHeard.map { ContinuousClock.now - $0 <= resumeWindow } == true
                if resuming { listArchiveCatalog = .awaitingHello }
                let client = client
                let events = EventStreamRace { cursor in
                    try await EventStreamPolicy.$resetsTunnel.withValue(false) {
                        try await client.events(after: cursor, resetOnSilence: false)
                    }
                }
                eventStream = events
                // Asked for first, so the reads beside it usually begin after
                // it and cover what came before it (`coverStream`).
                await events.start(after: resuming ? streamCursor : nil)
                if reconnecting { warm() }
                reconnecting = true
                // The chat on screen next, then home.
                spaces.chatsFirst.open()
                await spaces.chatsFirst.chatsAsked()
                // The chat on screen is read beside a replay, however long
                // the replay takes to come through.
                if resuming { await spaces.externalOpening(replays: true) } else { await readAgain(generation) }
                for try await frame in events.stream {
                    guard current(generation) else { return }
                    streamHeard = .now
                    // A held connection proves itself by bringing a frame;
                    // a fresh one must first verify its hello's daemon.
                    if frame.event != "hello", heldVerification, !backgrounded {
                        heldVerification = false
                        verified = true
                        listArchiveCatalog = .awaitingRead(after: reads)
                        listArchiveDeferred = false
                        snapshot.live = true; snapshot.reconnecting = false
                        publish()
                        await allowDelivery(generation)
                    }
                    if frame.event == "hello" {
                        heldVerification = false
                        let hello = try JSONValue.decode(Data(frame.data.utf8))
                        let gap = hello["gap"] == .bool(true)
                        let daemon = hello["daemonId"]?.stringValue
                        let fresh = !resuming || gap || hello["resumed"] != .bool(true)
                        // Everything since the cursor follows, from the same process.
                        let continued = resuming && !fresh && daemon != nil && daemon == verifiedDaemon
                        if case .awaitingHello = listArchiveCatalog {
                            listArchiveCatalog = .awaitingRead(after: reads)
                            listArchiveDeferred = false
                        } else if continued {
                            listArchiveCatalog = .awaitingRead(after: reads)
                            listArchiveDeferred = false
                        }
                        if !continued { eventIDs = []; eventOrder = [] }
                        // Something was missed, or another process answered:
                        // read beside the stream, and its owner checked before
                        // anything is delivered.
                        if resuming && !continued { await readAgain(generation) }
                        snapshot.live = true; snapshot.error = nil; snapshot.reconnecting = false; attempt = 0
                        snapshot.draining = hello["draining"] == .bool(true)
                        snapshot.syncing = !verified
                        streamDaemon = daemon
                        // The process a read verified answering again is the
                        // same owner: a pause before this stream's read lands
                        // still lets the next wake pick up where it left off,
                        // and what home lacks stays stale (`signalled`).
                        let same = daemon != nil && daemon == verifiedDaemon
                        verifiedDaemon = verified || continued || same ? daemon : nil
                        if fresh {
                            // Taken whatever its order: cursors grow only within one journal (`HelloCursors`).
                            let held = HelloCursors(resume: streamCursor, covered: cursor)
                            let next = held.taking(hello["cursor"]?.stringValue)
                            if held.wentBack(to: hello["cursor"]?.stringValue) {
                                // Nothing of the old journal says what the new one holds.
                                appliedNews = []
                                newsThrough = nil
                            }
                            streamCursor = next.resume
                            cursor = next.covered
                            await feed.streamFresh(at: next.resume)
                        }
                        connection = (hello, gap, continued)
                        if continued {
                            verified = true
                            snapshot.syncing = false
                            await allowDelivery(generation)
                            if covered != signalled { scheduleReconcile(generation) }
                        } else {
                            // The stream carries what came after this; a read
                            // that began before it is read again (`reconcile`).
                            streamStart = hello["cursor"]?.stringValue ?? ""
                            if refresh == nil { coverStream(generation) }
                            beginListArchive(generation)
                        }
                        publish()
                        profileChanged()
                        readFeatures()
                        await feed.opened()
                        await lookups.opened()
                        // The documents on screen, as the chat on screen.
                        await documents.opened(hello)
                        await viewers.opened(hello)
                        // Conversations and lists read again only for what they missed.
                        await spaces.externalOpened(missedBefore: continued ? nil : streamStart)
                        if cloud { await messaging.resync() }
                        // Home verified before this hello came.
                        await connected(generation)
                        // A later hello is a race candidate's, opened from the cursor.
                        resuming = true
                        continue
                    }
                    if DocumentStreams.isDocumentFrame(frame.event) {
                        await documents.frame(frame.event, data: frame.data)
                        continue
                    }
                    if ViewersStore.isViewersFrame(frame.event) {
                        await viewers.frame(frame.data)
                        continue
                    }
                    guard let event = try? JSONValue.decode(Data(frame.data.utf8)) else { continue }
                    if let id = frame.id {
                        guard !eventIDs.contains(id) else { continue }
                    }
                    // Close the first-write gate before forwarding the
                    // frame to another actor. Home may still show its old
                    // catalog while that actor or the next read is busy.
                    let invalidatesListArchive = ListArchive.invalidatesCatalog(event)
                        && (frame.id.map { id in cursor.map { id > $0 } ?? true } ?? true)
                    if invalidatesListArchive {
                        listArchiveCatalog = .awaitingRead(after: reads)
                    }
                    await spaces.externalEvent(event)
                    guard current(generation) else { return }
                    if cloud, event["type"]?.stringValue?.hasPrefix(MessagingRules.eventPrefix) == true {
                        await messaging.receive(event, cursor: frame.id)
                    }
                    if event["type"]?.stringValue?.hasPrefix("feed.") == true { await feed.receive(event) }
                    if FeedLookups.reads(event) { await lookups.receive(event) }
                    if event["type"] == .string("git.updated"),
                       let id = event["payload"]?["workspaceId"]?.stringValue,
                       gitInterest.contains(id), let value = event["payload"]?["git"],
                       let state = try? JSONDecoder().decode(WorkspaceLineChanges.self, from: JSONEncoder().encode(value)) {
                        receiveGit([id: state])
                    }
                    if let type = event["type"]?.stringValue, TaskLineChanges.events.contains(type) { readTaskLines() }
                    // Only this process's: a journal kept across a restart
                    // replays the one before's.
                    if event["type"] == .string("daemon.draining"), event["payload"]?["draining"] != .bool(false),
                       streamDaemon == nil || event["payload"]?["daemonId"]?.stringValue.map({ $0 == streamDaemon }) != false {
                        snapshot.draining = true
                        publish()
                    }
                    if cloud, event["type"] == .string(AccountFeatures.updated), let list = AccountFeatures.read(event["payload"]) {
                        if featuresRead.reading { featuresRead.again = true }
                        await adopt(AccountFeatures(list))
                    }
                    if event["type"] == .string("profile.updated") {
                        profileChanged()
                        memberChanged(event["payload"]?["userId"]?.stringValue, generation)
                    }
                    if event["type"] == .string("user_settings.updated"), let value = event["payload"]?["setting"],
                       let setting = try? JSONDecoder().decode(UserSetting.self, from: JSONEncoder().encode(value)) {
                        try await database().receiveSetting(setting.key, value: setting.value, version: setting.version)
                        snapshot.settings = try await database().settings()
                        derive()
                        await heardListArchive(setting, mutationId: event["payload"]?["mutationId"]?.stringValue)
                    }
                    // Events are delivery hints, never a durable checkpoint.
                    // Coalesce catalog invalidations; message token events go
                    // straight to the open conversation without rereading Home.
                    // A working agent's `agent.updated` comes with every word:
                    // laid over the held bootstrap, it is read again only when a
                    // version was missed (`AgentUpdate`).
                    if event["type"] == .string("agent.updated"), desktop != nil {
                        if agentIndex == nil, let desktop { agentIndex = AgentIndex(desktop) }
                        // Changed where it is held: nothing else of it is copied.
                        if let index = agentIndex {
                            switch AgentUpdate.apply(event["payload"] ?? .null, to: &desktop!, index: index) {
                            case .applied(let patches): agentsMoved(patches)
                            case .unchanged: break
                            case .reread: scheduleReconcile(generation, news: frame.id)
                            }
                        }
                    } else if let type = event["type"]?.stringValue, HomeEvent.types.contains(type), desktop != nil {
                        // A read home holds that began after it has it.
                        if let id = frame.id, let cursor, id <= cursor {} else {
                            switch HomeEvent.apply(event, to: &desktop!) {
                            case .applied:
                                if let id = frame.id { appliedNews.append((id, event)) }
                                agentIndex = nil
                                deriveSoon()
                            case .unchanged: break
                            case .reread: scheduleReconcile(generation, news: frame.id)
                            }
                        }
                    } else if let type = event["type"]?.stringValue,
                              ["agent.created", "agent.removed"].contains(type) || ["project.", "workspace.", "bot.", "task.", "surface."].contains(where: type.hasPrefix) {
                        // Agents' context, commands and drafts aren't home's;
                        // settings were taken in above.
                        scheduleReconcile(generation, news: frame.id)
                    }
                    // Home can apply a task's removal or archive in place.
                    // An outstanding first write still needs a fresh catalog.
                    // With none, a later write starts the read at the gate.
                    if invalidatesListArchive, refresh == nil, listArchiveKept.changes.contains(where: { !$0.sent }) {
                        scheduleReconcile(generation, news: frame.id)
                    }
                    // Taken in: applied, or home marked stale for it.
                    if let id = frame.id {
                        streamCursor = id
                        eventIDs.insert(id); eventOrder.append(id)
                        if eventOrder.count > 512 { eventIDs.remove(eventOrder.removeFirst()) }
                    }
                }
            } catch AgentClientError.revoked {
                guard current(generation) else { return }
                let revokedStream = eventStream; eventStream = nil
                await revokedStream?.close()
                snapshot.live = false; snapshot.reconnecting = false
                snapshot.error = client.signsIn ? "Your sign-in to this server has ended. Sign in again." : "This device was disconnected. Pair it again."
                publish()
                // A sign-in's ending is its authorization's to say.
                if !client.signsIn { await heard?(.revoked) }
                return
            } catch {
                guard current(generation) else { return }
                resetStream = !(error is AgentClientError) && TailcatHTTPTransport.lostTunnel(error)
                snapshot.live = false
                snapshot.reconnecting = true
                publish()
            }
            guard current(generation) else { return }
            listArchiveCatalog = .awaitingHello
            let endedStream = eventStream; eventStream = nil
            await endedStream?.close()
            // A race candidate's watchdog must never reset the winner's
            // tunnel. Only after all readers end may the tunnel be replaced.
            guard current(generation) else { return }
            if backgrounded {
                Task {
                    guard self.generation == generation, self.backgrounded else { return }
                    await self.pause()
                }
                return
            }
            if resetStream { await resetCarrier() }
            await documents.closed()
            await viewers.closed()
            guard current(generation) else { return }
            snapshot.live = false
            snapshot.reconnecting = true
            publish()
            // A signed-in server's edge closes idle connections; come back
            // quickly (edge SSO contract §5: 0.1 s doubling to 10 s).
            let delay: Duration = client.signsIn ? .milliseconds(min(10_000, 100 << min(attempt, 7))) : .seconds(min(30, 1 << min(attempt, 5)))
            do { try await Task.sleep(for: delay) } catch { return }
            attempt += 1
        }
    }

    private func current(_ generation: Int) -> Bool { !stopped && !Task.isCancelled && self.generation == generation }

    /// The stream opens from now: home and the conversations on screen are
    /// read beside it, and nothing is delivered until a read has checked
    /// the computer's owner.
    private func readAgain(_ generation: Int) async {
        verified = false
        streamStart = nil
        await intents.setOnline(false)
        if refresh == nil { scheduleReconcile(generation, soon: false) }
        await spaces.externalOpening()
    }

    /// Home read again when the read it holds began before the stream that
    /// carries what came after it, once (`streamStart`).
    private func coverStream(_ generation: Int) {
        guard let start = streamStart else { return }
        streamStart = nil
        if (cursor ?? "") < start { scheduleReconcile(generation) }
    }

    private func allowDelivery(_ generation: Int) async {
        // A send refused or unanswered before (a daemon draining for an
        // update answers every write 503) goes again now, not when the
        // backoff those failures built up, up to 30 seconds, comes round.
        messageBackoff?.cancel()
        beginDelivery(generation)
        beginMessageDelivery(generation)
        beginListArchive(generation)
        await intents.setOnline(deliveryAllowed)
        if cloud { await messaging.setOnline(deliveryAllowed) }
        // Conversations send what waited for this.
        for listener in messageListeners.values { listener.continuation.yield(.allowed) }
        // On its own task: the picture it may read waits behind what home needs.
        if let computer { Task { [heard] in await heard?(.verified(computer)) } }
        await connected(generation)
    }

    /// What waits for home to be verified (P2 of the sync order), once per
    /// connection, after its hello and the delivery `allowDelivery` began:
    /// the Feed's newest page, the artifact catalog, the workspaces' line
    /// counts, open documents, then what the Feed names and its authors.
    /// One stage at a time, each once the chat on screen has no read on
    /// its way (sync order rule 9).
    private func connected(_ generation: Int) async {
        guard verified, let connection else { return }
        self.connection = nil
        waitingForChat = true
        Task { await self.release(generation, connection) }
    }

    /// Two query flows kept open for the next requests (`IdleFlows.warm`).
    private func warm() {
        let client = client
        Task { await client.warm(2) }
    }

    private func release(_ generation: Int, _ connection: (hello: JSONValue, gap: Bool, continued: Bool)) async {
        let (_, gap, continued) = connection
        let chatReads = client.chatReads
        func stage() async -> Bool {
            await chatReads.landed()
            return current(generation) && verified
        }
        // Reads the newest page each time, so a gap loses nothing.
        guard await stage() else { return }
        await feed.connected()
        // Its replay covers what a pick-up missed.
        if !continued {
            guard await stage() else { return }
            await artifacts.refresh()
        }
        guard await stage() else { return }
        waitingForChat = false
        await watchGit()?.value
        await readTaskLines()?.value
        guard await stage() else { return }
        await documents.resume()
        guard await stage() else { return }
        await lookups.connected(gap: gap)
        await wantReferences()
    }

    /// Home read again: at once on connecting, else for news, at most one
    /// read on its way and `rereadInterval` after the last, so news coming
    /// together is read once; and again with backoff until a read lands.
    /// `news`: the event that asked, which a read whose cursor is at or past
    /// it already has, as a replay's news has once a read beside it lands.
    private func scheduleReconcile(_ generation: Int, soon: Bool = true, news id: String? = nil) {
        guard current(generation) else { return }
        if let id, let cursor, id <= cursor { return }
        newsThrough = dirty ? newsThrough.flatMap { through in id.map { max(through, $0) } } : id
        dirty = true
        signalled += 1
        guard refresh == nil else { return }
        refresh = Task {
            var failures = 0
            var now = !soon
            while dirty && current(generation) {
                do {
                    if !now {
                        let due = max(.now + .milliseconds(200), lastRead.map { $0 + rereadInterval } ?? .now)
                        try await Task.sleep(until: due, clock: .continuous)
                    }
                    guard current(generation) else { break }
                    now = false
                    dirty = false
                    lastRead = .now
                    try await reconcile(generation)
                    guard current(generation) else { break }
                    failures = 0
                    // News that came during the read, all of which it has.
                    if dirty, let through = newsThrough, let cursor, through <= cursor { dirty = false; covered = signalled }
                } catch {
                    guard current(generation) else { break }
                    client.servedHealth.missed()
                    // Signed out: the stream says so.
                    guard (error as? AgentClientError) != .revoked else { break }
                    dirty = true
                    do { try await Task.sleep(for: .seconds(min(30, 1 << min(failures, 5)))) } catch { break }
                    failures += 1
                    now = true
                }
            }
            if self.generation == generation { refresh = nil }
        }
    }

    private func reconcile(_ generation: Int) async throws {
        let asOf = signalled
        reads += 1
        let read = reads
        let database = try database()
        let settingRevision = await database.confirmedSettingsRevision()
        let value = try await client.decode(JSONValue.self, "GET", "/v0/bootstrap/desktop")
        guard current(generation) else { return }
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: JSONEncoder().encode(value))
        // What the server serves is the bootstrap's `health`, exactly
        // `GET /v0/health`: no read of its own beside it. The store hears
        // it at once: what Gen UI's actions may run.
        client.servedHealth.take(value["health"])
        computer = Computer(health: value["health"], node: value["config"]?["node"], owner: value["profile"]?["userId"])
        try await takeTeammates(value["teammates"])
        let served = try await client.health()
        await spaces.externalCapabilities(served.capabilities)
        if cloud {
            let plugins = served.capabilities?.plugins == true
            let pipelines = served.capabilities?.pipelines == true
            if plugins != self.plugins || pipelines != self.pipelines {
                self.plugins = plugins
                self.pipelines = pipelines
                try? await database.commit(.init(value: .object(["plugins": .bool(plugins), "pipelines": .bool(pipelines)]), cursor: nil), named: "capabilities")
            }
        }
        guard current(generation) else { throw CancellationError() }
        // A device token is paired to one owner. A replacement daemon must
        // never receive the previous owner's pending writes or cached state.
        if let owner = value["profile"]?["userId"], owner == .null || owner.stringValue != nil {
            let bound = try await database.checkpoint("owner")?.value
            guard current(generation) else { return }
            if let bound, bound != owner {
                let message = "This connection belongs to a different person. Pair it again."
                stopped = true; verified = false; self.generation += 1
                [runner, refresh, delivery, messageDelivery, listArchiveDelivery].forEach { $0?.cancel() }
                snapshot.live = false; snapshot.error = message; publish()
                await client.close()
                throw AgentClientError.status(409, code: "account_identity_changed", message: message)
            }
            if bound == nil { try await database.commit(.init(value: owner, cursor: nil), named: "owner") }
        } else if desktop.userSettings != nil {
            throw AgentClientError.invalidResponse
        }
        // A read is taken even when news came while it was on its way: what
        // of home is newer here (an agent laid over it by `AgentUpdate`)
        // stays, and that news already marked home stale, so the next read
        // follows. Dropping it instead, as this did, kept home at what it
        // held before agents began working for as long as they worked:
        // news came with every word. Only a read begun before the one
        // last taken is older in every part (Proofs/: `Refresh`).
        guard read > adopted else { return }
        try await database.commit(.init(value: value, cursor: desktop.cursor), named: "desktop", settings: desktop.userSettings ?? [], expectedSettingsRevision: settingRevision)
        guard current(generation), read > adopted else { return }
        adopted = read
        covered = max(covered, asOf)
        let heldPins = self.desktop?.taskPins
        self.desktop = self.desktop.map { AgentUpdate.keepingNewer(desktop, than: $0) } ?? desktop
        appliedNews.removeAll { $0.id <= desktop.cursor }
        for news in appliedNews { _ = HomeEvent.apply(news.event, to: &self.desktop!) }
        // A change's own answer may be newer than the read: the highest revision stays.
        if desktop.taskPins != nil { self.desktop?.taskPins = TaskPins.newest(desktop.taskPins, heldPins) }
        agentIndex = nil
        cursor = desktop.cursor
        await feed.bootstrap(unread: desktop.feedUnread, cursor: desktop.cursor, capabilities: FeedCapabilities(health: value["health"] ?? .object([:])))
        guard current(generation) else { return }
        if !verified {
            verified = true
            if snapshot.live { verifiedDaemon = streamDaemon; snapshot.syncing = false }
            await allowDelivery(generation)
            guard current(generation) else { return }
        }
        coverStream(generation)
        let settings = try await database.settings()
        guard current(generation) else { return }
        snapshot.settings = settings
        // This read began after these were taken, so it has them.
        if settling.contains(where: { $0.read < read }) {
            settling.removeAll { $0.read < read }
            await layIntents()
            guard current(generation) else { return }
        }
        derive()
        deriveDirectory()
        // The Feed's names wait for a bootstrap to know the rest by.
        await wantReferences()
        guard current(generation) else { return }
        if case .awaitingRead(let after) = listArchiveCatalog, read > after {
            listArchiveCatalog = .ready
        }
        if listArchiveDeferred {
            listArchiveDeferred = false
            beginListArchive(generation)
        }
    }

    // MARK: Account features

    /// Reads what is available again, as after the person installs or
    /// uninstalls a feature plugin, beside the event that says so.
    public func refreshFeatures() { readFeatures() }

    /// Reads what is available to the account again; a read that fails
    /// keeps what was read, and a server without feature plugins has every
    /// feature available.
    private func readFeatures() {
        guard cloud, !stopped else { return }
        guard !featuresRead.reading else { featuresRead.again = true; return }
        featuresRead = (true, false)
        let client = client
        Task {
            let read: AccountFeatures?
            do { read = AccountFeatures(try await client.accountFeatures()) } catch { read = nil }
            await self.landFeatures(read)
        }
    }

    private func landFeatures(_ read: AccountFeatures?) async {
        let again = featuresRead.again
        featuresRead = (false, false)
        // News came while it was on its way: what it read may be older.
        if again { readFeatures(); return }
        if let read, !stopped { await adopt(read) }
    }

    private func adopt(_ next: AccountFeatures) async {
        guard next != features else { return }
        features = next
        let kept: JSONValue = next.list.map { list in
            .object(["features": .array(list.map { .object(["id": .string($0.id), "available": .bool($0.available)]) })])
        } ?? .object([:])
        try? await database().commit(.init(value: kept, cursor: nil), named: "features")
        derive()
    }

    /// A route answered that `feature` is unavailable to the account: it
    /// is here at once, and the list is read again.
    private func refused(_ feature: String) async {
        guard cloud, !stopped, features.available(feature) else { return }
        await adopt(features.unavailable(feature))
        readFeatures()
    }

    // MARK: People

    /// Someone's name or picture changed (`profile.updated`): the signed-in
    /// person's own, or a teammate's, comes with the next bootstrap.
    private func memberChanged(_ id: String?, _ generation: Int) {
        guard let id, let desktop else { return }
        if id == desktop.profile?.userId || users[id] != nil { scheduleReconcile(generation) }
    }

    /// The team's members as the newest bootstrap named them, by ID.
    public func teammates() -> [String: TeamUser] { users }

    /// The bootstrap's `teammates`, kept for the next launch: names and
    /// pictures for the tasks' authors. Standalone, it sends none.
    private func takeTeammates(_ teammates: JSONValue?) async throws {
        let list = (teammates.flatMap { try? JSONDecoder().decode([Lossy<TeamUser>].self, from: JSONEncoder().encode($0)) } ?? []).compactMap(\.value)
        let next = Dictionary(list.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        guard next != users else { return }
        users = next
        let kept = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(next.values.sorted { $0.id < $1.id }))
        try await database().commit(.init(value: kept, cursor: nil), named: "users")
    }

    public func setProjectsHidden(_ hidden: Bool) async throws {
        try await setSetting(DesktopSettingKeys.projectsVisibility, value: .object(["projectsHidden": .bool(hidden)]))
    }

    /// The person's settings on this computer: edits on their way over the
    /// computer's copy.
    public func userSettings() -> [String: JSONValue] { snapshot.settings }

    /// Changes what new sessions start on, writing only the keys it changed.
    public func updateModelPreferences(_ change: @Sendable (inout ModelPreferences) -> Void) async throws {
        let settings = snapshot.settings
        var preferences = ModelPreferences(settings)
        change(&preferences)
        for write in preferences.writes(over: settings) { try await setSetting(write.key, value: write.value) }
    }

    /// The person started a session on `mode` (`ModelPreferences.started`).
    public func sessionStarted(_ mode: AgentWire.Mode) async throws {
        try await updateModelPreferences { $0 = $0.started(mode) }
    }

    public func cachedResource(_ key: String) async throws -> JSONValue? { try await database().checkpoint(key)?.value }

    public func keepResource(_ key: String, value: JSONValue) async throws {
        guard !stopped else { throw CancellationError() }
        try await database().commit(.init(value: value, cursor: nil), named: key)
    }

    func claimConversation(_ key: String, owner: SyncStorage.ConversationOwner) async throws {
        guard !stopped else { throw CancellationError() }
        try await database().claimConversation(key, owner: owner)
    }

    func keepConversation(_ key: String, value: Data, owner: SyncStorage.ConversationOwner) async throws -> Bool {
        guard !stopped else { throw CancellationError() }
        return try await database().commitConversation(value, named: key, owner: owner)
    }

    func keptConversation(_ key: String) async throws -> Data? { try await database().checkpointData(key) }

    public func setSetting(_ key: String, value: JSONValue) async throws {
        guard !stopped else { throw CancellationError() }
        // Archived from the list goes its own way, written once (`ListArchive`):
        // this queue sends a change again until it is answered.
        guard !ListArchive.owns(key) else { throw ListArchive.KeyRefused(key: key) }
        let database = try database()
        try await database.enqueueSetting(key, value: value)
        snapshot.settings = try await database.settings()
        derive()
        if deliveryAllowed { beginDelivery(generation) }
    }

    private func beginDelivery(_ generation: Int) {
        settingsDeliveryDirty = true
        guard deliveryAllowed, delivery == nil else { return }
        delivery = Task {
            repeat {
                settingsDeliveryDirty = false
                await deliver(generation)
            } while current(generation) && settingsDeliveryDirty
            if self.generation == generation { delivery = nil }
        }
    }

    private func deliver(_ generation: Int) async {
        guard let database = try? database() else { return }
        var attempt = 0
        while let change = try? await database.pendingSettings().first {
            guard current(generation), deliveryAllowed else { return }
            do {
                struct Response: Decodable { var setting: UserSetting }
                let response = try await client.decode(Response.self, "PUT", "/v0/user-settings/\(AgentClient.escape(change.key))", json: .object([
                    "mutationId": .string(change.mutationID), "value": change.value, "updatedAt": .number(change.updatedAt)
                ]))
                guard current(generation), deliveryAllowed else { return }
                // Invalidate a bootstrap that began before this response.
                // Its full settings snapshot must not erase this newer winner.
                scheduleReconcile(generation)
                try await database.acknowledge(change, authoritative: response.setting)
                attempt = 0
                snapshot.settings = try await database.settings()
                derive()
            } catch {
                // Retain the original timestamp and ID, including across
                // suspension and relaunch. Reconnect retries the same intent.
                // A refusal is said; one that only didn't reach the computer
                // is the link's, which the title says.
                if let error = error as? AgentClientError, error == .revoked || (error.status.map { (400..<500).contains($0) } ?? false) {
                    snapshot.error = Store.describe(error)
                    publish()
                    return
                }
                do { try await Task.sleep(for: .seconds(min(30, 1 << min(attempt, 5)))) } catch { return }
                attempt += 1
            }
        }
    }

    // MARK: List archive

    /// Archives each of `agentIds` from the person's list (`ListArchive`),
    /// conversations the list shows now: each its own change, archived at
    /// once in `listArchiveState` and written alone, once, when the computer
    /// is reachable. What became of each comes on `listArchiveSettlements`;
    /// there is no all-or-nothing. Nothing here ends a conversation's run.
    @discardableResult
    public func archiveFromList(_ agentIds: [String]) async -> [ListArchive.Asked] {
        var asked: [ListArchive.Asked] = []
        for agentId in agentIds { asked.append(await askListArchive(agentId, archived: true)) }
        beginListArchive(generation)
        return asked
    }

    /// Brings `agentId` back to the person's list, as `archiveFromList` archives.
    @discardableResult
    public func restoreToList(_ agentId: String) async -> ListArchive.Asked {
        let asked = await askListArchive(agentId, archived: false)
        beginListArchive(generation)
        return asked
    }

    /// The list archive now: the computer's copy of the person's settings,
    /// with the changes on their way over it. Read from this phone alone.
    public func listArchiveState() async -> ListArchive.State {
        listArchiveState(listArchiveKept)
    }

    /// The list archive as written here, for home: taken only when newer
    /// than the one held. `deriving`: home is drawn again with it.
    private func takeListArchive(_ kept: ListArchive.Kept, revision: Int, deriving: Bool = false) {
        guard revision > listArchiveRevision else { return }
        listArchiveKept = kept
        listArchiveRevision = revision
        if deriving { derive() }
    }

    /// The list archive now and after every change to it: the person's,
    /// what became of them, and the computer's copy moving. Home doesn't
    /// follow it yet.
    public func listArchiveStates() async -> AsyncStream<ListArchive.State> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: ListArchive.State.self, bufferingPolicy: .bufferingNewest(1))
        listArchiveListeners[id] = continuation
        continuation.onTermination = { [weak self] _ in Task { await self?.removeListArchiveListener(id) } }
        let state = await listArchiveState()
        listArchivePublished = state
        continuation.yield(state)
        return stream
    }

    /// What became of each change, as it becomes known.
    public func listArchiveSettlements() -> AsyncStream<ListArchive.Settled> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: ListArchive.Settled.self)
        listArchiveSettled[id] = continuation
        continuation.onTermination = { [weak self] _ in Task { await self?.removeListArchiveSettled(id) } }
        return stream
    }

    private func removeListArchiveListener(_ id: UUID) { listArchiveListeners.removeValue(forKey: id) }
    private func removeListArchiveSettled(_ id: UUID) { listArchiveSettled.removeValue(forKey: id) }

    private func listArchiveState(_ kept: ListArchive.Kept) -> ListArchive.State {
        let synced = desktop?.userSettings != nil
        return ListArchive.State(archived: ListArchive.archived(settings: snapshot.settings, kept: kept, synced: synced), pending: kept.changes, synced: synced)
    }

    private func publishListArchive() async {
        guard !listArchiveListeners.isEmpty else { return }
        let state = await listArchiveState()
        guard state != listArchivePublished else { return }
        listArchivePublished = state
        for listener in listArchiveListeners.values { listener.yield(state) }
    }

    /// The person's change, kept: only on a conversation the computer lists
    /// for them (before their own filters, so one out of the list can come
    /// back), since it takes any key and never asks whether its agent
    /// exists; and only when it changes what the list would show.
    private func askListArchive(_ agentId: String, archived: Bool) async -> ListArchive.Asked {
        guard !stopped, let desktop, let database = try? database() else { return .unavailable }
        guard ListArchive.presence(agentId, in: desktop, restoring: !archived) == .listed else { return .notListed }
        let synced = desktop.userSettings != nil
        do {
            let kept = try await database.listArchive()
            guard ListArchive.archived(settings: snapshot.settings, kept: kept, synced: synced).contains(agentId) != archived else { return .unchanged }
            guard synced else {
                let written = try await database.changeListArchive { $0.choose(agentId, archived: archived) }
                takeListArchive(written.kept, revision: written.revision, deriving: true)
                await publishListArchive()
                return .device
            }
            // Bound by the first read that served settings, which has an owner.
            guard let owner = try await database.checkpoint("owner")?.value else { return .unavailable }
            let base = try await database.confirmedSetting(ListArchive.prefix + agentId)?.version
            let now = (Date().timeIntervalSince1970 * 1000).rounded(.down)
            let written = try await database.changeListArchive { $0.ask(agentId, archived: archived, at: now, base: base, owner: owner) }
            takeListArchive(written.kept, revision: written.revision, deriving: true)
            await publishListArchive()
            return .kept(written.result)
        } catch {
            return .unavailable
        }
    }

    private func beginListArchive(_ generation: Int) {
        // A cancelled pass can finish undoing its unsent mark and wake the
        // new generation. Only that generation may claim or clear the slot.
        guard self.generation == generation else { return }
        listArchiveDirty = true
        guard deliveryAllowed, listArchiveDelivery == nil else { return }
        listArchiveDelivery = Task {
            defer { if self.generation == generation { listArchiveDelivery = nil } }
            while current(generation) && listArchiveDirty {
                listArchiveDirty = false
                await deliverListArchive(generation)
            }
        }
    }

    /// Waits for the pass already running, without waiting for a future pass
    /// that may need the catalog. Used by the transport fixtures.
    func waitForListArchivePass() async { await listArchiveDelivery?.value }

    /// Only first writes need catalog revalidation. Sent changes still
    /// settle through their echo or a key read while home catches up.
    private func listArchiveCatalogReady(_ generation: Int) -> Bool {
        switch listArchiveCatalog {
        case .ready: return true
        case .awaitingHello: return false
        case .awaitingRead:
            if !listArchiveDeferred {
                listArchiveDeferred = true
                scheduleReconcile(generation, soon: false)
            }
            return false
        }
    }

    /// One change at a time. A sent one whose answer never came is read,
    /// never written again. One not sent yet goes only while the computer,
    /// as last read on a verified connection, still lists its conversation
    /// for the person; then it is checked against a read of its key a moment
    /// before (the same owner, the version the person saw), kept as sent,
    /// and written once. What the computer answers is the person's copy of
    /// the key from then on.
    private func deliverListArchive(_ generation: Int) async {
        guard let database = try? database() else { return }
        var failures = 0
        var waiting = Set<String>()
        while current(generation), deliveryAllowed {
            guard let desktop else { return }
            guard desktop.userSettings != nil else {
                // The computer keeps no settings (an older daemon): nothing to send them to.
                await keepListArchiveOnDevice()
                return
            }
            guard let kept = try? await database.listArchive(), let change = kept.next(skipping: waiting) else { return }
            guard current(generation), deliveryAllowed, !listArchivePreparing.contains(change.id) else { return }
            do {
                // An answer that comes once this run is over (paused, the
                // account closed, or its owner found changed) is left: the
                // change stays as it was, and only a later run's read settles it.
                if change.sent {
                    let held = try await readListArchive(change.key)
                    guard current(generation) else { return }
                    try await settleListArchive(change, holding: held)
                } else {
                    guard listArchiveCatalogReady(generation) else { return }
                    switch ListArchive.presence(change.agentId, in: desktop, restoring: !change.archived) {
                    case .listed: break
                    // Gone from what the computer lists: dropped for good, unread and unwritten.
                    case .gone: try await finishListArchive(change, .superseded); continue
                    // Not known yet: the next read of the computer decides.
                    case .unknown: waiting.insert(change.id); listArchiveDeferred = true; continue
                    }
                    let held = try await readListArchive(change.key)
                    guard current(generation), deliveryAllowed else { return }
                    await adoptListArchive(held)
                    let owner = try await database.checkpoint("owner")?.value
                    guard current(generation), deliveryAllowed else { return }
                    switch ListArchive.step(change, held: held, owner: owner) {
                    case .wait: return
                    case .stale: try await finishListArchive(change, .superseded)
                    case .already(let version): try await finishListArchive(change, .applied, version: version)
                    case .send:
                        guard current(generation), deliveryAllowed, listArchiveCatalogReady(generation) else { return }
                        guard let desktop = self.desktop,
                              ListArchive.presence(change.agentId, in: desktop, restoring: !change.archived) == .listed else { continue }
                        listArchivePreparing.insert(change.id)
                        defer {
                            if listArchivePreparing.remove(change.id) != nil, self.generation != generation {
                                beginListArchive(self.generation)
                            }
                        }
                        // From here it is only read: an answer that doesn't
                        // come leaves it written or not, and only the key says
                        // which. Replaced meanwhile, it isn't written at all.
                        let marked = try await database.changeListArchive { $0.send(change.id) }
                        takeListArchive(marked.kept, revision: marked.revision)
                        guard marked.result else { continue }
                        guard current(generation), deliveryAllowed, listArchiveCatalogReady(generation), let desktop = self.desktop,
                              ListArchive.presence(change.agentId, in: desktop, restoring: !change.archived) == .listed else {
                            // The actor yielded to persist the mark. If the
                            // catalog changed, no request has started yet.
                            let undone = try await database.changeListArchive { $0.cancelBeforeSending(change.id) }
                            takeListArchive(undone.kept, revision: undone.revision, deriving: current(generation))
                            await publishListArchive()
                            if let replaced = undone.result {
                                for listener in listArchiveSettled.values { listener.yield(.init(change: replaced, outcome: .superseded)) }
                            }
                            continue
                        }
                        listArchivePreparing.remove(change.id)
                        let answer = try await writeListArchive(change)
                        guard current(generation) else { return }
                        try await settleListArchive(change, holding: answer)
                    }
                }
                failures = 0
            } catch {
                guard current(generation) else { return }
                let failure = Self.listArchiveFailure(error)
                if case .revoked = failure { return }
                if case .noSettings = failure { await keepListArchiveOnDevice(); return }
                if case .refused(let reason) = failure, (try? await finishListArchive(change, .refused(reason))) != nil {
                    failures = 0
                    continue
                }
                // Its next look is a read, at once and then with backoff.
                if failures > 0 {
                    do { try await Task.sleep(for: .seconds(min(30, 1 << min(failures - 1, 5)))) } catch { return }
                }
                failures += 1
            }
        }
    }

    private struct ListArchiveAnswer: Decodable { var setting: UserSetting }

    private func readListArchive(_ key: String) async throws -> UserSetting {
        try await client.decode(ListArchiveAnswer.self, "GET", "/v0/user-settings/\(AgentClient.escape(key))").setting
    }

    private func writeListArchive(_ change: ListArchive.Change) async throws -> UserSetting {
        try await client.decode(ListArchiveAnswer.self, "PUT", "/v0/user-settings/\(AgentClient.escape(change.key))", json: .object([
            "mutationId": .string(change.id), "value": change.value, "updatedAt": .number(change.updatedAt),
        ])).setting
    }

    /// What the computer said a key holds, taken as the person's copy when
    /// newer than it, and home drawn with it. Taking it makes a read of home
    /// begun before it read again rather than land over it
    /// (`SyncStorage.receiveSetting`).
    private func adoptListArchive(_ setting: UserSetting) async {
        guard let version = setting.version, let database = try? database(),
              version > ((try? await database.confirmedSetting(setting.key))?.version ?? "") else { return }
        try? await database.receiveSetting(setting.key, value: setting.value, version: version)
        if let settings = try? await database.settings() {
            snapshot.settings = settings
            derive()
        }
    }

    private func settleListArchive(_ change: ListArchive.Change, holding setting: UserSetting) async throws {
        await adoptListArchive(setting)
        try await finishListArchive(change, ListArchive.outcome(change, holding: setting), version: setting.version)
    }

    /// A write's echo names its change: written, whatever became of its answer.
    private func heardListArchive(_ setting: UserSetting, mutationId: String?) async {
        guard let mutationId, ListArchive.owns(setting.key), let database = try? database(),
              let change = try? await database.listArchive().changes.first(where: { $0.id == mutationId && $0.sent }) else { return }
        try? await finishListArchive(change, ListArchive.outcome(change, holding: setting), version: setting.version)
    }

    /// `change` leaves, with what became of it; once, however many answers
    /// say so. Throws when it couldn't be kept so.
    private func finishListArchive(_ change: ListArchive.Change, _ outcome: ListArchive.Outcome, version: String? = nil) async throws {
        let written = try await database().changeListArchive { $0.settle(change.id, applied: outcome == .applied, version: version) }
        guard written.result != nil else { return }
        takeListArchive(written.kept, revision: written.revision, deriving: true)
        await publishListArchive()
        for listener in listArchiveSettled.values { listener.yield(ListArchive.Settled(change: change, outcome: outcome)) }
    }

    /// The computer keeps no settings: every change on its way stays on this
    /// phone alone, the newest of each conversation deciding.
    private func keepListArchiveOnDevice() async {
        guard let database = try? database(), let kept = try? await database.listArchive(), !kept.changes.isEmpty,
              let written = try? await database.changeListArchive({ (kept: inout ListArchive.Kept) -> [ListArchive.Change] in
                  let changes = kept.changes
                  for change in changes { kept.choose(change.agentId, archived: change.archived) }
                  kept.changes = []
                  return changes
              }) else { return }
        takeListArchive(written.kept, revision: written.revision, deriving: true)
        await publishListArchive()
        for change in written.result {
            for listener in listArchiveSettled.values { listener.yield(ListArchive.Settled(change: change, outcome: .device)) }
        }
    }

    private enum ListArchiveFailure { case revoked, noSettings, refused(String), unknown }

    /// A 404 is a computer without settings; any other 4xx but 408 and 429
    /// a refusal; the rest (no answer, a 5xx, an answer not read) leaves
    /// whether a write landed unknown.
    private static func listArchiveFailure(_ error: Error) -> ListArchiveFailure {
        guard let error = error as? AgentClientError else { return .unknown }
        if error == .revoked { return .revoked }
        guard let status = error.status else { return .unknown }
        if status == 404 { return .noSettings }
        if (400..<500).contains(status), status != 408, status != 429 { return .refused(Store.describe(error)) }
        return .unknown
    }

    /// Home drawn whole a moment on, for an agent's update that takes its
    /// row away or brings it back (`agentsMoved`); several drawn together,
    /// and nothing reaches home when the rows came out the same.
    private func deriveSoon() {
        guard deriving == nil else { return }
        deriving = Task {
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            deriving = nil
            let before = snapshot
            derive(publishing: false)
            deriveDirectory()
            if snapshot != before { publish() }
        }
    }

    private func derive(publishing: Bool = true) {
        snapshot.loaded = desktop != nil
        snapshot.features = features
        if var desktop {
            tellMessaging(me: desktop.profile?.userId)
            // What the person changed here, over what the server last said.
            var returned = self.returned
            desktop.taskPins = overlay.pins(desktop.taskPins, returned: &returned)
            snapshot.taskPins = desktop.taskPins
            let shown = overlay.apply(SidebarRows.make(desktop, settings: snapshot.settings, users: users, feed: feedRow, plugins: plugins,
                                                       pipelines: pipelines && features.available(AccountFeatures.pipelines), returned: returned,
                                                       messaging: messagingRows(me: desktop.profile?.userId)))
            // The conversations archived from the list leave it for its
            // Archived section (`ListArchive.home`), which is made before the
            // person's own filters.
            let archived = ListArchive.archived(settings: snapshot.settings, kept: listArchiveKept, synced: desktop.userSettings != nil)
            snapshot.allRows = archived.isEmpty ? shown
                : ListArchive.home(shown: shown, unfiltered: overlay.apply(SidebarRows.make(desktop, settings: [:], users: users, returned: returned)),
                                   archived: archived)
            recentAgents = SidebarRows.recentAgents(desktop, returned: returned)
            agentRows = [:]
            for index in snapshot.allRows.indices {
                snapshot.allRows[index].lineChanges = snapshot.allRows[index].workspaceId.flatMap { gitSnapshots[$0]?.visible } ?? taskLines.changes(for: snapshot.allRows[index])
                if SidebarRows.drawsAgent(snapshot.allRows[index]), let agentId = snapshot.allRows[index].agentId { agentRows[agentId] = index }
            }
            snapshot.rows = Rows.visible(snapshot.allRows)
            snapshot.unjoinedTasks = SidebarRows.unjoinedTasks(desktop)
            snapshot.botKinds = desktop.bots?.contains { $0.kind != nil } == true
            shownRows = Dictionary(snapshot.rows.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { first, _ in first })
            snapshot.userId = desktop.profile?.userId
            snapshot.profilePhoto = desktop.profile?.photo?.thumbhash
        }
        shareDirectory()
        if publishing { publish() }
        // The computer's copy moved under the list archive: told only to
        // those following it, and only when what it archives moved.
        if !listArchiveListeners.isEmpty {
            let seen = (agents: ListArchive.agents(snapshot.settings), synced: desktop?.userSettings != nil)
            if listArchiveSeen.map({ $0.agents != seen.agents || $0.synced != seen.synced }) ?? true {
                listArchiveSeen = seen
                Task { await self.publishListArchive() }
            }
        }
    }

    /// The bots, tasks and Surfaces to `spaces`, which names and opens
    /// what messages refer to: on a daemon without the sidebar document
    /// it reads none of them itself.
    private func shareDirectory() {
        guard let desktop else { return }
        let owners = (desktop.bots ?? []) + (desktop.tasks ?? [])
        let surfaces = desktop.surfaces ?? []
        guard shared?.owners != owners || shared?.surfaces != surfaces else { return }
        shared = (owners, surfaces)
        let encoder = JSONEncoder()
        let json = owners.compactMap { owner in (try? encoder.encode(owner)).flatMap { try? JSONValue.decode($0) } }
        let listed = surfaces.map { AgentWire.Surface(id: $0.id, type: $0.type, name: $0.name, access: $0.access, policyVault: $0.policyVault) }
        let previous = sharing
        let spaces = spaces
        sharing = Task {
            await previous?.value
            await spaces.externalDirectory(owners: json, surfaces: listed)
        }
    }

    /// Agents' updates laid over the bootstrap (`AgentUpdate.Patch`): only
    /// what their rows draw moving redraws anything, and then only their
    /// rows and the rows above them, at once. A working agent's come with
    /// every word, and drew home whole a few times a second for a time
    /// that moves once a minute. A row coming or going draws it whole.
    private func agentsMoved(_ patches: [AgentUpdate.Patch]) {
        var titled = false
        var moved: [AgentWire.Agent] = []
        for patch in patches {
            for (before, after) in zip(patch.before, patch.after) {
                let was = SidebarRows.Drawn(before), now = SidebarRows.Drawn(after)
                guard was != now else { continue }
                if was.archived != now.archived { return deriveSoon() }
                // Recent goes by activity: one that did something after the
                // task above it moves up.
                if let above = recentAgents[after.id], let at = above, (after.lastActivityAt ?? 0) > at, before.lastActivityAt != after.lastActivityAt { deriveSoon() }
                if was.title != now.title { titled = true }
                moved.append(after)
            }
        }
        // Titles are what the Feed's directory reads of agents, and what references name.
        if titled { deriveDirectory(); shareDirectory() }
        guard !moved.isEmpty else { return }
        var redrawn = false
        for agent in moved {
            guard let index = agentRows[agent.id], snapshot.allRows.indices.contains(index), snapshot.allRows[index].agentId == agent.id else { continue }
            var row = snapshot.allRows[index]
            SidebarRows.redraw(&row, for: agent)
            // What the person did that the computer hasn't heard yet stays over it.
            if overlay.read.contains(agent.id) { row.unread = false; row.isNew = false }
            guard row != snapshot.allRows[index] else { continue }
            snapshot.allRows[index] = row
            if let shown = shownRows[row.id], snapshot.rows.indices.contains(shown), snapshot.rows[shown].id == row.id { snapshot.rows[shown] = row }
            redrawn = true
        }
        if redrawn { publish(rowsMoved: false) }
    }

    /// `rowsMoved`: rows may have come or gone, so the workspaces whose
    /// line counts are followed are looked at again.
    private func publish(rowsMoved: Bool = true) {
        snapshot.sessions = Drawer.sessions(snapshot.rows)
        if !snapshot.live { gitWatcher?.cancel(); gitWatcher = nil; gitInterest = [] }
        for listener in listeners.values { listener.yield(snapshot) }
        if rowsMoved { watchGit() }
    }

    /// One subscription set per open account, never one request per row.
    /// Renewing keeps the daemon's bounded watcher interest alive; changes
    /// themselves arrive on the existing event stream.
    /// Returns what ends with the first watch's answer, when one is asked.
    @discardableResult
    private func watchGit() -> Task<Void, Never>? {
        // A workspaceless server has no workspaces to watch.
        guard snapshot.live, verified, !waitingForChat, !stopped, !client.workspaceless else { return nil }
        let ids = Set(snapshot.rows.compactMap(\.workspaceId))
        // Nothing to watch yet: home's first rows on a fresh install come with its bootstrap.
        guard gitWatcher == nil ? !ids.isEmpty : ids != gitInterest else { return nil }
        gitWatcher?.cancel()
        gitInterest = ids
        gitSnapshots = gitSnapshots.filter { ids.contains($0.key) }
        let generation = generation
        let (answered, answer) = AsyncStream.makeStream(of: Void.self)
        gitWatcher = Task {
            defer { answer.finish() }
            while current(generation), snapshot.live {
                do {
                    struct Response: Decodable { var snapshots: [String: WorkspaceLineChanges] }
                    let response = try await client.decode(Response.self, "POST", "/v0/git/watch", json: .object([
                        "workspaceIds": .array(ids.sorted().map(JSONValue.string)),
                    ]))
                    guard current(generation), gitInterest == ids else { return }
                    receiveGit(response.snapshots)
                } catch { if Task.isCancelled { return } }
                answer.finish()
                // Renewed within 30 seconds as before, but from 20 on with the
                // computer's heartbeat, while the radio is up for it anyway.
                do { try await RadioWake.shared.next(after: .seconds(20), by: .seconds(30)) } catch { return }
            }
        }
        return Task { for await _ in answered {} }
    }

    /// A workspaceless server has no workspaces to watch: its tasks'
    /// checkouts are read whole instead, once per connection and again on
    /// their events, one read on its way and at most one after it.
    /// Returns the read on its way.
    @discardableResult
    private func readTaskLines() -> Task<Void, Never>? {
        guard verified, !waitingForChat, !stopped, client.workspaceless else { return nil }
        guard taskLinesRead == nil else { taskLinesAgain = true; return taskLinesRead }
        let generation = generation, id = UUID()
        taskLinesID = id
        let read = Task {
            repeat {
                taskLinesAgain = false
                guard let read = try? await client.decode(TaskLineChanges.self, "GET", "/v0/tasks/repositories"), current(generation) else { break }
                if read != taskLines { taskLines = read; derive() }
            } while taskLinesAgain && current(generation)
            if taskLinesID == id { taskLinesRead = nil }
        }
        taskLinesRead = read
        return read
    }

    private func receiveGit(_ states: [String: WorkspaceLineChanges]) {
        var changed = false
        for (id, state) in states where gitInterest.contains(id) {
            guard state.scannedAt >= (gitSnapshots[id]?.scannedAt ?? 0), state != gitSnapshots[id] else { continue }
            gitSnapshots[id] = state
            changed = true
        }
        if changed { derive() }
    }

    // MARK: Messaging

    /// Home's Channels and Direct messages follow the messaging list: a
    /// state that changes no row draws nothing.
    private func followMessaging() async {
        guard messagingFollowing == nil else { return }
        await messaging.start()
        let states = await messaging.states()
        messagingFollowing = Task { [weak self] in
            for await state in states {
                guard let self else { return }
                await self.messagingChanged(state)
            }
        }
    }

    private func messagingChanged(_ state: MessagingLibrary.State) {
        let me = desktop?.profile?.userId
        let before = messagingRows(me: me)
        messagingState = state
        guard desktop != nil, messagingRows(me: me) != before else { return }
        derive()
    }

    private func messagingRows(me: String?) -> [Row] {
        guard messagingState.available else { return [] }
        let people = messagingState.people.merging(users) { _, known in known }
        return MessagingRows.make(messagingState.channels, me: me, names: people.mapValues(\.name), photos: people.mapValues { $0.photo?.thumbhash })
    }

    /// Who the person is and the team as the bootstrap named them, told
    /// once each time either changes.
    private func tellMessaging(me: String?) {
        guard cloud, messagingTold?.me != me || messagingTold?.users != users else { return }
        messagingTold = (me, users)
        let (messaging, users) = (messaging, users)
        Task { await messaging.identify(me, people: users) }
    }

    // MARK: Feed

    /// The Feed's row follows its library: shown while there is a feed,
    /// with its count; a state that changes neither redraws nothing.
    private func followFeed() async {
        guard feedFollowing == nil else { return }
        await feed.start()
        let states = await feed.states()
        feedFollowing = Task { [weak self] in
            for await state in states {
                guard let self else { return }
                await self.feedChanged(state.available == true ? SidebarRows.FeedRow(unread: state.unread) : nil, items: state.items, loaded: state.loaded)
            }
        }
    }

    private func feedChanged(_ row: SidebarRows.FeedRow?, items: [FeedItem], loaded: Bool) async {
        if items != feedItems || loaded != feedLoaded {
            feedItems = items
            feedLoaded = loaded
            await wantReferences()
        }
        guard row != feedRow else { return }
        feedRow = row
        if desktop != nil { derive() }
    }

    // MARK: Feed directory

    /// Everything a Feed row can name, now and after every change that
    /// changes it: one per account, made here, off the main thread, and
    /// shared by every screen that joins rows with it.
    public func feedDirectories() -> AsyncStream<FeedDirectory> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: FeedDirectory.self, bufferingPolicy: .bufferingNewest(1))
        directoryListeners[id] = continuation
        continuation.yield(directory)
        continuation.onTermination = { [weak self] _ in Task { await self?.removeDirectoryListener(id) } }
        return stream
    }

    private func removeDirectoryListener(_ id: UUID) { directoryListeners.removeValue(forKey: id) }

    /// A place's entries peeked at are on screen: what they name is
    /// looked up too, until another peek. Empty when it closes.
    public func feedPeeking(_ entries: [FeedItem]) async {
        guard entries != feedPeeked else { return }
        feedPeeked = entries
        await wantReferences()
    }

    /// Following's places are on screen: those it names are looked up too.
    public func feedPlacesShown(_ clusters: [FeedCluster]) async {
        guard clusters != feedClusters else { return }
        feedClusters = clusters
        await wantReferences()
    }

    private func followDirectory() async {
        guard directoryFollowing.isEmpty else { return }
        await lookups.start()
        let found = await lookups.states()
        let catalog = await artifacts.states()
        directoryFollowing = [
            Task { [weak self] in
                for await value in found { await self?.foundChanged(value) }
            },
            Task { [weak self] in
                for await state in catalog { await self?.artifactsChanged(state.items) }
            },
        ]
    }

    private func foundChanged(_ value: FeedLookups.Found) async {
        guard value != found else { return }
        found = value
        if deriveDirectory() { await wantReferences() }
    }

    private func artifactsChanged(_ items: [ArtifactSummary]) async {
        guard items != artifactItems else { return }
        artifactItems = items
        if deriveDirectory() { await wantReferences() }
    }

    /// Makes the directory again from what it is made of; whether it
    /// changed, which only then reaches anyone.
    @discardableResult
    private func deriveDirectory() -> Bool {
        let next = FeedDirectory.make(desktop: desktop, users: users, artifacts: artifactItems, found: found, titles: overlay.titles)
        guard next != directory else { return false }
        directory = next
        for listener in directoryListeners.values { listener.yield(next) }
        return true
    }

    /// Asks the lookups for what the Feed names and the directory lacks,
    /// once there is a bootstrap to know the rest by; and lets go of what
    /// nothing names any more, once the feed itself has been read.
    private func wantReferences() async {
        guard desktop != nil else { return }
        let named = feedItems + feedPeeked
        let wanted = directory.missing(named, clusters: feedClusters)
        let referenced = directory.references(named, clusters: feedClusters)
        await lookups.want(wanted, referenced: feedLoaded ? referenced : nil)
    }

    // MARK: Intents

    /// Opening a chat reads it: its dot goes at once, here and through any
    /// read of the computer that still calls it unread, until the computer
    /// has heard.
    public func markRead(_ agentId: String) async {
        guard !stopped, !waiting.contains(where: { $0.kind == .read && $0.target == agentId }) else { return }
        _ = try? await intents.enqueue(.read, target: agentId)
    }

    /// Archives a task, bot (`kind`) or subtask (`agent`): its row goes at
    /// once, with what nests under it, and comes back only if the computer
    /// refuses. Nil when it could not be kept.
    @discardableResult
    public func archive(kind: String, id: String) async -> Intent? {
        guard !stopped else { return nil }
        return try? await intents.enqueue(.archive, target: id, value: .object(["kind": .string(kind)]))
    }

    /// Moves a bot or task (`move.kind`) in home's list: it stands where it
    /// was put at once, and goes back only if the computer refuses.
    @discardableResult
    public func reorder(_ move: SidebarReorder.Move) async -> Intent? {
        guard !stopped else { return nil }
        // A pinned task or a group moves as the person's pins change.
        switch move.kind {
        case "pin":
            guard let groupId = move.groupId else { return nil }
            return await changePins(.pin(taskId: move.id, groupId: groupId, afterTaskId: move.afterId, newGroup: nil))
        case "pinGroup":
            return await changePins(.move(groupId: move.id, afterGroupId: move.afterId))
        default: break
        }
        return try? await intents.enqueue(.reorder, target: move.id, value: .object(["kind": .string(move.kind), "afterId": move.afterId.map(JSONValue.string) ?? .null]))
    }

    // MARK: Pinned tasks

    /// Changes the person's pins (`PinChange`): home shows it at once, and
    /// the server's answer, the whole state, replaces what was held.
    @discardableResult
    public func changePins(_ change: PinChange) async -> Intent? {
        guard !stopped, desktop?.taskPins != nil else { return nil }
        let (kind, target, value) = change.intent
        return try? await intents.enqueue(kind, target: target, value: value)
    }

    /// The person's pins as home shows them now; nil on a server without them.
    public func taskPins() -> TaskPins? { snapshot.taskPins }

    /// A group's picture: the bytes (PNG, JPEG, WebP or GIF, at most 8 MB)
    /// become its icon. Sent at once, not kept: the person waits on it.
    public func setPinGroupImage(_ groupId: String, data: Data, contentType: String) async throws {
        let response = try await client.send("PUT", "/v0/task-pin-groups/\(AgentClient.escape(groupId))/image", raw: data,
                                             headers: ["Content-Type": contentType], category: .file)
        adoptPins(try Self.pinsAnswer(response.body))
    }

    /// One pin change to its route; its answer, the whole state, is kept.
    /// Gone already counts as done; any other 4xx but 408 and 429 is a refusal.
    func deliverPin(_ intent: Intent) async throws {
        guard let change = PinChange(intent) else { return }
        let (method, path, body) = change.request(mutationId: intent.id)
        do {
            let response = try await client.send(method, path, json: body)
            // What it sent back to Recent stays on top until the server's
            // memberships say so themselves.
            switch change {
            case .unpin(let taskId): returned[taskId] = Double(intent.createdAt)
            case .delete(let groupId):
                for (offset, task) in (desktop?.taskPins?.group(groupId)?.tasks ?? []).enumerated() {
                    returned[task.taskId] = Double(intent.createdAt) - Double(offset)
                }
            default: break
            }
            if let pins = try? Self.pinsAnswer(response.body) { adoptPins(pins) }
        } catch AgentClientError.status(404, _, _) {
            // The task or group is gone: nothing left to do.
        } catch let error as AgentClientError {
            if let status = error.status, (400..<500).contains(status), status != 408, status != 429 {
                throw IntentRefusal(Store.describe(error))
            }
            throw error
        }
    }

    nonisolated static func pinsAnswer(_ body: Data) throws -> TaskPins {
        struct Answer: Decodable { var taskPins: TaskPins }
        do { return try JSONDecoder().decode(Answer.self, from: body).taskPins } catch { throw AgentClientError.invalidResponse }
    }

    /// Pins the server answered with, kept when newer than those held.
    private func adoptPins(_ pins: TaskPins) {
        guard desktop != nil, let next = TaskPins.newest(desktop?.taskPins, pins), next != desktop?.taskPins else { return }
        desktop?.taskPins = next
        derive()
    }

    /// Leaves a task or Surface (`kind`): out of this person's list at once.
    @discardableResult
    public func leave(kind: String, id: String) async -> Intent? {
        guard !stopped else { return nil }
        return try? await intents.enqueue(.leave, target: id, value: .object(["kind": .string(kind)]))
    }

    /// Joins a Surface the person opened without being in it (desktop
    /// de78af49's `happyAgentRouterSurfaceOpen`): its row comes once the
    /// computer has it, as the `surface.updated` that says so reads home
    /// again. One already in their list, or one home doesn't know, sends
    /// nothing.
    public func join(surfaceId: String) async {
        guard !stopped, let desktop, let surface = desktop.surfaces?.first(where: { $0.id == surfaceId }),
              !surface.members.contains(where: { $0.userId == desktop.profile?.userId }),
              !waiting.contains(where: { $0.kind == .join && $0.target == surfaceId }) else { return }
        _ = try? await intents.enqueue(.join, target: surfaceId, value: .object(["kind": .string("surface")]))
    }

    /// Names a task or bot (`kind`): the row wears it at once.
    @discardableResult
    public func rename(kind: String, id: String, title: String) async -> Intent? {
        guard !stopped else { return nil }
        return try? await intents.enqueue(.rename, target: id, value: .object(["kind": .string(kind), "title": .string(title)]))
    }

    /// An answer to `questionId`, asked by `agentId`, kept and sent as one;
    /// whether the computer took it.
    public func answer(_ questionId: String, agentId: String, answers: [String: [String]]) async -> Intent? {
        guard !stopped else { return nil }
        let value: JSONValue = .object(["agentId": .string(agentId), "answers": .object(answers.mapValues { .array($0.map(JSONValue.string)) })])
        return try? await intents.enqueue(.answer, target: questionId, value: value)
    }

    /// The answer this phone has on its way to `questionId`, if any.
    public func pendingAnswer(_ questionId: String) -> [String: [String]]? {
        overlay.answers[questionId].flatMap(Self.answers)
    }

    nonisolated static func answers(_ value: JSONValue) -> [String: [String]]? {
        value["answers"]?.objectValue?.mapValues { $0.arrayValue?.compactMap(\.stringValue) ?? [] }
    }

    private func followIntents() {
        guard intentsFollowing == nil else { return }
        let intents = intents
        intentsFollowing = Task { [weak self] in
            let rejections = await intents.rejections()
            Task { [weak self] in
                for await rejection in rejections { await self?.refused(rejection) }
            }
            for await list in await intents.changes() {
                guard let self else { return }
                await self.intentsChanged(list)
            }
        }
    }

    private func intentsChanged(_ list: [Intent]) async {
        let ids = Set(list.map(\.id)), slots = Set(list.map(\.slot))
        var taken = false
        // A pin change's answer, the whole state, is kept as it lands: nothing settles.
        for intent in waiting where !intent.kind.isTodo && !intent.kind.isFeed && !intent.kind.isPin && !ids.contains(intent.id) && !slots.contains(intent.slot) {
            if refusedIds.remove(intent.id) != nil { continue }
            settling.append((intent, reads))
            taken = true
        }
        settling.removeAll { slots.contains($0.intent.slot) }
        waiting = list
        // Read the computer again soon, so what it took stops leaning on
        // the overlay.
        if taken, deliveryAllowed { scheduleReconcile(generation) }
        await layIntents()
    }

    private func layIntents() async {
        let next = IntentOverlay((settling.map(\.intent) + waiting).filter { !refusedIds.contains($0.id) })
        guard next != overlay else { return }
        overlay = next
        await spaces.setOverlay(next)
        derive()
        deriveDirectory()
    }

    /// The computer said no: off the overlay, so what it holds shows
    /// again; the list says why for a moment.
    private func refused(_ rejection: IntentOutbox.Rejection) async {
        let id = rejection.intent.id
        if settling.contains(where: { $0.intent.id == id }) {
            settling.removeAll { $0.intent.id == id }
        } else if waiting.contains(where: { $0.id == id }) {
            refusedIds.insert(id)
        }
        await layIntents()
        // A refused read or seen entry is nothing to tell; a todo list tells its own.
        guard rejection.intent.kind != .read, !rejection.intent.kind.isTodo, !rejection.intent.kind.isFeed else { return }
        snapshot.notice = rejection.reason
        publish()
        noticeClearing?.cancel()
        noticeClearing = Task {
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled else { return }
            self.clearNotice()
        }
    }

    private func clearNotice() {
        guard snapshot.notice != nil else { return }
        snapshot.notice = nil
        publish()
    }

    /// One intent, to the route that does it. Gone already counts as done;
    /// any other 4xx but 408 and 429 is a refusal.
    static func deliver(_ intent: Intent, client: AgentClient) async throws {
        let kind = intent.value["kind"]?.stringValue
        do {
            switch intent.kind {
            case .read:
                try await client.markRead(intent.target)
            case .rename:
                guard let title = intent.value["title"]?.stringValue else { return }
                switch kind {
                case "task": try await client.renameTask(intent.target, name: title, mutationId: intent.id)
                case "bot": try await client.renameBot(intent.target, name: title, mutationId: intent.id)
                case "artifact": try await client.renameArtifact(intent.target, title: title, mutationId: intent.id)
                default: return
                }
            case .archive:
                switch kind {
                case "bot": try await client.archiveBot(intent.target)
                case "agent": try await client.archiveAgent(intent.target, mutationId: intent.id)
                default: try await client.archiveTask(intent.target)
                }
            case .reorder:
                let afterId = intent.value["afterId"]?.stringValue
                if kind == "bot" { try await client.reorderBot(intent.target, after: afterId, mutationId: intent.id) } else { try await client.reorderTask(intent.target, after: afterId, mutationId: intent.id) }
            case .leave:
                if kind == "surface" { try await client.leaveSurface(intent.target, mutationId: intent.id) } else { try await client.leaveTask(intent.target, mutationId: intent.id) }
            case .join:
                try await client.joinSurface(intent.target, mutationId: intent.id)
            case .answer:
                guard let agentId = intent.value["agentId"]?.stringValue, let answers = answers(intent.value) else { return }
                _ = try await client.answerQuestion(agentId, questionId: intent.target, answers: answers, mutationId: intent.id)
            case .unarchive, .delete:
                throw IntentRefusal("")
            case .todoCreate, .todoText, .todoStatus, .todoMove, .feedSeen, .feedReadAll, .pin, .unpin, .pinGroupEdit, .pinGroupMove, .pinGroupDelete:
                // `TodoLibrary.deliver` and `FeedLibrary.deliver` send these.
                throw IntentRefusal("")
            }
        } catch AgentClientError.status(let status, _, _) where status == 404 || (status == 409 && intent.kind == .answer) {
            // Gone, or answered or abandoned already: nothing left to do.
        } catch let error as AgentClientError {
            if let status = error.status, (400..<500).contains(status), status != 408, status != 429 {
                throw IntentRefusal(Store.describe(error))
            }
            throw error
        }
    }

    public func deliveryEvents(for agentID: String) -> AsyncStream<DeliveryEvent> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: DeliveryEvent.self)
        messageListeners[id] = (agentID, continuation)
        continuation.onTermination = { [weak self] _ in Task { await self?.removeMessageListener(id) } }
        return stream
    }

    private func removeMessageListener(_ id: UUID) { messageListeners.removeValue(forKey: id) }

    public func enqueueMessage(_ message: QueuedMessage) async throws {
        guard !stopped else { throw CancellationError() }
        try await database().enqueueMessage(message)
        beginMessageDelivery(generation)
    }

    /// A failed message goes again, with `mode` when one is given.
    public func retryMessage(_ id: String, mode: AgentWire.Mode? = nil) async throws {
        guard var message = try await database().queuedMessages().first(where: { $0.id == id }) else { return }
        message.failure = nil
        if let mode { message.mode = mode }
        try await database().updateMessage(message)
        beginMessageDelivery(generation)
    }

    /// Takes one picture or file out of a queued message the computer
    /// hasn't taken, stopping its delivery first so nothing writes the old
    /// one back; one left with nothing goes whole. The message as it is
    /// now (nil: gone), or nil, false when it was already sent.
    public func removeAttachment(_ id: String, _ piece: UploadProgressBoard.Piece) async throws -> (message: QueuedMessage?, removed: Bool) {
        holding.insert(id)
        defer {
            holding.remove(id)
            beginMessageDelivery(generation)
        }
        if deliveringMessage == id, let task = messageDelivery {
            task.cancel()
            await task.value
        }
        let database = try database()
        guard var message = try await database.queuedMessages().first(where: { $0.id == id }) else { return (nil, false) }
        switch piece {
        case .picture(let index):
            guard message.pictures.indices.contains(index) else { return (message, false) }
            message.pictures.remove(at: index)
        case .file(let index):
            guard let files = message.files, files.indices.contains(index) else { return (message, false) }
            message.files?.remove(at: index)
        }
        if message.text.isEmpty, message.pictures.isEmpty, (message.files ?? []).isEmpty {
            try await database.acknowledgeMessage(id)
            return (nil, true)
        }
        try await database.updateMessage(message)
        return (message, true)
    }

    public func queuedMessages(for agentID: String) async throws -> [QueuedMessage] {
        try await database().queuedMessages().filter { $0.agentID == agentID }
    }

    private func beginMessageDelivery(_ generation: Int) {
        messageDeliveryDirty = true
        guard deliveryAllowed, messageDelivery == nil else { return }
        messageDelivery = Task {
            repeat {
                messageDeliveryDirty = false
                await drainMessages(generation)
            } while current(generation) && messageDeliveryDirty
            if self.generation == generation { messageDelivery = nil }
        }
    }

    private func drainMessages(_ generation: Int) async {
        guard let database = try? database() else { return }
        var attempt = 0
        while current(generation) && deliveryAllowed {
            guard let queued = try? await database.queuedMessages() else { return }
            var blocked = Set<String>()
            var candidate: QueuedMessage?
            for message in queued {
                // One being changed holds its conversation's later ones, in order.
                if message.failure != nil || holding.contains(message.id) { blocked.insert(message.agentID) }
                else if !blocked.contains(message.agentID) { candidate = message; break }
            }
            guard var message = candidate else { return }
            deliveringMessage = message.id
            defer { deliveringMessage = nil }
            do {
                let migrated = try AttachmentRules.migratePictures(message, directory: attachmentDirectory)
                if migrated != message {
                    message = migrated
                    try await database.updateMessage(message)
                }
                if message.mode == nil {
                    message.mode = try await client.defaultMode(ModelPreferences(snapshot.settings))
                    guard current(generation) else { return }
                    try await database.updateMessage(message)
                }
                guard current(generation), message.mode != nil else { return }
                try await client.deliverMessage(message, media: media) { updated in try await database.updateMessage(updated) }
                guard current(generation) else { return }
                try await database.acknowledgeMessage(message.id)
                // A conversation checkpoint may still restore this send as
                // unaccepted. Its owned bytes live until an echoed-message
                // checkpoint durably removes the outgoing ID.
                for listener in messageListeners.values where listener.agentID == message.agentID { listener.continuation.yield(.accepted(message.id)) }
                attempt = 0
            } catch {
                guard current(generation) else { return }
                if let error = error as? AgentClientError, error == .revoked || (error.status.map { (400..<500).contains($0) } ?? false) {
                    // A later file may have failed after earlier progress was
                    // persisted. Mark that latest record, preserving its paths.
                    message = (try? await database.queuedMessages().first { $0.id == message.id }) ?? message
                    message.failure = Store.describe(error)
                    try? await database.updateMessage(message)
                    for listener in messageListeners.values where listener.agentID == message.agentID { listener.continuation.yield(.failed(message.id, message.failure ?? "")) }
                    continue
                }
                let delay = Duration.seconds(min(30, 1 << min(attempt, 5)))
                let backoff = Task { _ = try? await Task.sleep(for: delay) }
                messageBackoff = backoff
                await withTaskCancellationHandler { await backoff.value } onCancel: { backoff.cancel() }
                if messageBackoff == backoff { messageBackoff = nil }
                guard !Task.isCancelled else { return }
                attempt += 1
            }
        }
    }
}

/// The engine's database as the intent outbox's storage: the outbox is
/// made with the engine, before its database opens off the main thread.
/// Pin changes to the engine, which keeps each answer.
final class PinDelivery: @unchecked Sendable {
    weak var engine: SyncEngine?

    func deliver(_ intent: Intent) async throws {
        guard let engine else { throw CancellationError() }
        try await engine.deliverPin(intent)
    }
}

final class EngineIntentStorage: IntentStorage, @unchecked Sendable {
    /// Set once, as the engine finishes its init.
    weak var engine: SyncEngine?

    private func storage() async throws -> SyncStorage {
        guard let engine else { throw CancellationError() }
        return try await engine.intentStorage()
    }

    func intents() async throws -> [Intent] { try await storage().intents() }
    func saveIntent(_ intent: Intent) async throws { try await storage().saveIntent(intent) }
    func updateIntent(_ intent: Intent) async throws { try await storage().updateIntent(intent) }
    func removeIntent(id: String) async throws { try await storage().removeIntent(id: id) }
}

extension SyncEngine {
    func intentStorage() throws -> SyncStorage {
        try database()
    }
}

/// The engine's checkpoints as the todo lists' keep, made with the engine
/// like `EngineIntentStorage`.
final class EngineResources: TodoKeep, FeedKeep, MessagingKeep, @unchecked Sendable {
    /// Set once, as the engine finishes its init.
    weak var engine: SyncEngine?

    func read(_ key: String) async -> JSONValue? { try? await engine?.cachedResource(key) }
    func write(_ key: String, _ value: JSONValue) async { try? await engine?.keepResource(key, value: value) }
}
