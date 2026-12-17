import Foundation
import HappyWire

public struct HomeSnapshot: Equatable, Sendable {
    public var loaded = false
    public var live = false
    /// Pending new work may not have a server row yet, even after relaunch.
    public struct PendingSend: Equatable, Sendable {
        public let id: String
        public let agentID: String
        public let failed: Bool
        public let creating: Bool
    }
    public var pendingSend: PendingSend?
    /// Home's read on (re)connecting hasn't landed: an open stream alone
    /// does not mean the phone has caught up.
    public var syncing = true
    public var rows: [Row] = []
    public var allRows: [Row] = []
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
    /// The server keeps "Hide subtasks" (`DesktopSettingKeys.hideSubtasks`).
    public var hidesSubtasksServed = false
    /// The capability flags the server's health says are on
    /// (`reactions`, `messagePins`, `typing`…): a feature shows only when its flag does.
    public var capabilities: Set<String> = []

    public func serves(_ flag: String) -> Bool { capabilities.contains(flag) }
    /// The person's pinned tasks as home shows them, the changes made here
    /// laid over; nil from a server without pins.
    public var taskPins: TaskPins?
    /// The person's folders as home shows them, the changes made here laid
    /// over; nil from a server without folders (`DesktopSnapshot.foldersOn`).
    public var folders: [Folder]?
    /// The pages tree; nil from a server without pages (`DesktopSnapshot.pagesOn`).
    public var pages: PagesTree?
    /// The tasks whose agents are cleaning up before their archive: a chat
    /// open on one hears when that ends, though home's rows don't change
    /// (`TaskAccess.archiving`).
    public var archivingTasks: Set<String> = []
    public init() {}

    /// What home shows unless the person highlights subtasks: a subtask's
    /// row read, so only a task's or a bot's own unread stands out.
    public func quietingSubtasks(_ quiet: Bool) -> HomeSnapshot {
        guard quiet else { return self }
        var snapshot = self
        func quieted(_ rows: [Row]) -> [Row] { rows.map { row in var row = row; if row.isSubtask { row.unread = false }; return row } }
        snapshot.rows = quieted(rows)
        snapshot.allRows = quieted(allRows)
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
    /// Happy Calls in the account's channels and DMs (`HappyCallsStore`).
    public nonisolated let calls: HappyCallsStore
    /// The messaging list as last heard, and who it was told the person is.
    private var messagingState = MessagingLibrary.State()
    private var messagingFollowing: Task<Void, Never>?
    private var messagingTold: (me: String?, users: [String: TeamUser])?
    /// The Feed's row as home lists it: nil while there is no feed.
    private var feedRow: SidebarRows.FeedRow?
    public nonisolated let cloud: Bool
    nonisolated let cloudConnection: String?
    /// Only an original admission under consent can start a measurement.
    /// Keep refusals through manual retries, but never persist analytics.
    private struct DeliveryMeasurement {
        let interval: Happenings.Interval
        var reported = Set<Happening.CloudDelivery>()
    }
    private var deliveryMeasurements: [String: DeliveryMeasurement] = [:]
    private var recovery: Happenings.Interval?
    private var wasCurrent = false
    private var staleHome = false
    /// The server serves plugins (`capabilities.plugins`, cloud only): home
    /// lists them under Artifacts. Kept with the bootstrap, so the row is
    /// there, or not, from the first frame.
    private var plugins = false
    /// The server runs pipelines (`capabilities.pipelines`, cloud only):
    /// home lists them under Plugins. Kept beside `plugins`.
    private var pipelines = false
    private var servesSpaces = false
    private var openedSpaces = OpenedSpaces()
    private var refreshingSpaces: Task<Void, Never>?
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
    /// Frames after a missing update are safe to resume past only once a
    /// successful home read has covered the outstanding repair.
    private var uncommittedCursor: String?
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
    /// only its agent's rows (one in each folder it is in, and its own).
    private var agentRows: [String: [Int]] = [:]
    /// What folders hold that home lists nowhere else (`FolderExtras`),
    /// and what of it is being read.
    private var folderExtras = FolderExtras()
    /// The pages tree's artifacts, read as its nodes name them (§2).
    private var pageArtifacts: [String: PageArtifact] = [:]
    private var readingPages = false
    private var readPagesAgain = false
    private var readingExtras: Set<String> = []
    /// The tasks the person's membership says are unread, as last derived.
    private var unreadTasks: Set<String> = []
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
    private struct MessageWorker {
        let id: String
        let task: Task<Void, Never>
    }
    private var messageWorkers: [String: MessageWorker] = [:]
    private var messageBackoff: Task<Void, Never>?
    private var messageRetries: [String: (attempt: Int, next: ContinuousClock.Instant)] = [:]
    private var making: [String: NewTask] = [:]
    private var messageListeners: [UUID: (agentID: String, continuation: AsyncStream<DeliveryEvent>.Continuation)] = [:]
    private var profileListeners: [UUID: AsyncStream<Void>.Continuation] = [:]
    private var verified = false
    private var settingsDeliveryDirty = false
    private var messageDeliveryDirty = false
    private var holding: Set<String> = []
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
    /// Bumped as what the person may see of folders changes (one hidden or
    /// shown, a task left, a policy): what an answer begun before may say
    /// (`admitted`).
    private var folderSight = 0
    /// The `folderSight` each folder was last hidden or shown at.
    private var folderSeen: [String: Int] = [:]
    /// Bumped as every folder is read again: an older read's answer is dropped.
    private var foldersEpoch = 0
    /// Bumped as the person's places (order, folds) change: a read begun
    /// before keeps the ones held.
    private var folderPlaces = 0
    /// Versions this phone's own checked writes (`If-Match`) moved each
    /// folder from and to: a change kept over the older one names the newer.
    private var ownVersions: [String: [String: String]] = [:]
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
    public init(client: AgentClient, directory: URL?, cloud: Bool = false, connectionID: String? = nil, streamHold: @escaping StreamHold = { _ in nil }, streamHoldDuration: Duration = .seconds(25),
                resumeWindow: Duration = .seconds(30), rereadInterval: Duration = .seconds(10), heard: (@Sendable (Heard) async -> Void)? = nil) {
        self.client = client
        self.heard = heard
        self.cloud = cloud
        cloudConnection = cloud ? connectionID : nil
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
        let folderDelivery = FolderDelivery()
        let todoDelivery = TodoDelivery()
        let feedDelivery = FeedDelivery()
        let intents = IntentOutbox(storage: forward, deliver: { intent in
            if intent.kind.isTodo { try await todoDelivery.deliver(intent) }
            else if intent.kind.isFeed { try await feedDelivery.deliver(intent) }
            else if intent.kind.isPin { try await pinDelivery.deliver(intent) }
            else if intent.kind.isFolder { try await folderDelivery.deliver(intent) }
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
        calls = HappyCallsStore(routes: client, mediaOpen: HappyCallMediaFactory.open)
        forward.engine = self
        pinDelivery.engine = self
        folderDelivery.engine = self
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
        // It winds down behind the new run, which never waits on it.
        if backgrounded, holdDeadline.map({ ContinuousClock.now >= $0 }) == true || (runner != nil && eventStream == nil) {
            pauseSoon()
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
        await windDown(halt())
    }

    /// Pauses without waiting for the run to wind down: it is cancelled
    /// now, before this returns, and winds down in the background. A
    /// switch to another server never waits on this one, and a start
    /// meanwhile owns the engine, as with `pause`.
    public func pauseSoon() {
        let halted = halt()
        Task { await windDown(halted) }
    }

    private struct Halted: Sendable {
        let generation: Int
        let release: (@Sendable () async -> Void)?
        let events: EventStreamRace?
        let tasks: [Task<Void, Never>]
    }

    /// `pause`'s part that waits on nothing.
    private func halt() -> Halted {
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
        let tasks = [runner, refresh, delivery, messageDelivery, messageBackoff, gitWatcher, taskLinesRead].compactMap { $0 } + messageWorkers.values.map(\.task)
        messageWorkers.removeAll()
        messageBackoff = nil
        gitWatcher = nil; gitInterest = []
        taskLinesRead = nil; taskLinesAgain = false
        runner = nil; refresh = nil; delivery = nil; messageDelivery = nil
        refreshingSpaces?.cancel(); refreshingSpaces = nil
        deriving?.cancel(); deriving = nil
        tasks.forEach { $0.cancel() }
        return Halted(generation: pausedGeneration, release: release, events: events, tasks: tasks)
    }

    private func windDown(_ halted: Halted) async -> Bool {
        let pausedGeneration = halted.generation, tasks = halted.tasks
        await halted.events?.close()
        await halted.release?()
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
        deliveryMeasurements.removeAll()
        refreshingSpaces?.cancel()
        openedSpaces = OpenedSpaces()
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
        await calls.finish()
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
    }

    private func database() throws -> SyncStorage {
        guard !stopped else { throw CancellationError() }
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
                servesSpaces = kept.value["spaces"]?.boolValue == true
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
            if cloud { beginMessageDelivery(generation) }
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
                let client = client
                let events = EventStreamRace { cursor in
                    try await EventStreamPolicy.$resetsTunnel.withValue(false) {
                        try await client.events(after: cursor, resetOnSilence: false)
                    }
                }
                eventStream = events
                // Asked for first, so the reads beside it usually begin after
                // it and cover what came before it (`coverStream`).
                // Includes authentication, TLS, the response head and the first
                // frame. Heartbeats cannot keep a never-opened stream alive.
                await events.start(after: resuming ? streamCursor : nil, openingLimit: cloud ? .seconds(20) : nil)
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
                        if !continued { eventIDs = []; eventOrder = [] }
                        // Something was missed, or another process answered:
                        // read beside the stream, and its owner checked before
                        // anything is delivered.
                        if resuming && !continued { await readAgain(generation) }
                        snapshot.live = true; snapshot.error = nil; snapshot.reconnecting = false; attempt = 0
                        snapshot.draining = hello["draining"] == .bool(true)
                        snapshot.syncing = !verified || (cloud && covered != signalled)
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
                            if cloud {
                                if held.wentBack(to: hello["cursor"]?.stringValue) { streamCursor = nil }
                                uncommittedCursor = next.resume
                            } else { streamCursor = next.resume }
                            cursor = next.covered
                            await feed.streamFresh(at: next.resume)
                        }
                        connection = (hello, gap, continued)
                        if continued {
                            verified = true
                            snapshot.syncing = cloud && covered != signalled
                            await allowDelivery(generation)
                            if covered != signalled { scheduleReconcile(generation) }
                        } else {
                            // The stream carries what came after this; a read
                            // that began before it is read again (`reconcile`).
                            streamStart = hello["cursor"]?.stringValue ?? ""
                            if refresh == nil { coverStream(generation) }
                            if cloud { finishRepair() }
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
                        recheckOpenedSpaces()
                        if cloud { await messaging.resync() }
                        if cloud { await calls.resync() }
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
                    // The stream can outlive the POST during an app switch. Its
                    // copy confirms delivery even when no conversation is open.
                    if event["type"] == .string("message.created"), let payload = event["payload"],
                       payload["message"]?["role"] == .string("user"), let id = payload["message"]?["id"]?.stringValue,
                       let agentID = payload["agentId"]?.stringValue {
                        await confirmMessage(id, for: agentID)
                        guard current(generation) else { return }
                    }
                    await spaces.externalEvent(event)
                    guard current(generation) else { return }
                    if let type = event["type"]?.stringValue, SpaceApp.refreshEvents.contains(where: type.hasPrefix) {
                        recheckOpenedSpaces()
                    }
                    if cloud, event["type"]?.stringValue?.hasPrefix(MessagingRules.eventPrefix) == true {
                        await messaging.receive(event, cursor: frame.id)
                    }
                    if cloud, event["type"]?.stringValue?.hasPrefix(HappyCallWire.eventPrefix) == true {
                        await calls.receive(event)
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
                    // The person wrote in a chat, here or elsewhere: its notifications go.
                    if event["type"] == .string("push.notification.cleared") { client.pushClears.heard(event["payload"]) }
                    if event["type"] == .string("profile.updated") {
                        profileChanged()
                        memberChanged(event["payload"]?["userId"]?.stringValue, generation)
                    }
                    if event["type"] == .string("user_settings.updated"), let value = event["payload"]?["setting"],
                       let setting = try? JSONDecoder().decode(UserSetting.self, from: JSONEncoder().encode(value)) {
                        try await database().receiveSetting(setting.key, value: setting.value, version: setting.version)
                        snapshot.settings = try await database().settings()
                        derive()
                    }
                    // Events are delivery hints, never a durable checkpoint.
                    // Coalesce catalog invalidations; message token events go
                    // straight to the open conversation without rereading Home.
                    // A working agent's `agent.updated` comes with every word:
                    // laid over the held bootstrap, it is read again only when a
                    // version was missed (`AgentUpdate`).
                    if let type = event["type"]?.stringValue, desktop?.foldersOn == true { folderNews(type, event["payload"] ?? .null) }
                    if let type = event["type"]?.stringValue, desktop?.pagesOn == true { pageNews(type, event["payload"] ?? .null) }
                    if let type = event["type"]?.stringValue, desktop?.inboxOn == true { inboxNews(type, event["payload"] ?? .null) }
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
                    // Taken in: applied, or home marked stale for it.
                    if let id = frame.id {
                        if cloud && (!verified || covered != signalled || uncommittedCursor != nil) {
                            uncommittedCursor = id
                        } else { streamCursor = id }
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
            if cloud { verified = false }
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
        if (cursor ?? "") < start {
            if cloud { snapshot.syncing = true }
            scheduleReconcile(generation, soon: !cloud)
        }
    }

    private func finishRepair() {
        guard verified, covered == signalled, streamStart == nil else { return }
        if let uncommittedCursor { streamCursor = uncommittedCursor; self.uncommittedCursor = nil }
        if snapshot.live { snapshot.syncing = false }
    }

    private func allowDelivery(_ generation: Int) async {
        // A send refused or unanswered before (a daemon draining for an
        // update answers every write 503) goes again now, not when the
        // backoff those failures built up, up to 30 seconds, comes round.
        messageBackoff?.cancel()
        messageRetries.removeAll()
        beginDelivery(generation)
        beginMessageDelivery(generation)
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
                    now = false
                    dirty = false
                    lastRead = .now
                    try await reconcile(generation)
                    failures = 0
                    // News that came during the read, all of which it has.
                    if dirty, let through = newsThrough, let cursor, through <= cursor { dirty = false; covered = signalled }
                    if cloud, !dirty {
                        finishRepair()
                        publish(rowsMoved: false)
                    }
                } catch {
                    client.servedHealth.missed()
                    // Signed out: the stream says so.
                    guard current(generation), (error as? AgentClientError) != .revoked else { break }
                    if cloud {
                        if let cloudConnection, !staleHome { Happenings.post(.cloudSyncFailed(cloudConnection, .home)) }
                        staleHome = true
                        snapshot.syncing = true
                        publish(rowsMoved: false)
                    }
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
        let sight = folderSight, placed = folderPlaces
        reads += 1
        let read = reads
        let database = try database()
        let settingRevision = await database.confirmedSettingsRevision()
        let value = try await client.decode(JSONValue.self, "GET", "/v0/bootstrap/desktop")
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: JSONEncoder().encode(value))
        // What the server serves is the bootstrap's `health`, exactly
        // `GET /v0/health`: no read of its own beside it. The store hears
        // it at once: what Gen UI's actions may run.
        client.servedHealth.take(value["health"])
        computer = Computer(health: value["health"], node: value["config"]?["node"], owner: value["profile"]?["userId"])
        try await takeTeammates(value["teammates"])
        let served = try await client.health()
        await spaces.externalCapabilities(served.capabilities)
        let servesSpaces = served.capabilities?.spaces == true
        let plugins = cloud && served.capabilities?.plugins == true
        let pipelines = cloud && served.capabilities?.pipelines == true
        if plugins != self.plugins || pipelines != self.pipelines || servesSpaces != self.servesSpaces {
            self.plugins = plugins
            self.pipelines = pipelines
            self.servesSpaces = servesSpaces
            if !servesSpaces {
                refreshingSpaces?.cancel()
                refreshingSpaces = nil
                openedSpaces.lostCapability()
            }
            let value: JSONValue = .object(["plugins": .bool(plugins), "pipelines": .bool(pipelines), "spaces": .bool(servesSpaces)])
            try? await database.commit(.init(value: value, cursor: nil), named: "capabilities")
        }
        guard current(generation) else { throw CancellationError() }
        // A device token is paired to one owner. A replacement daemon must
        // never receive the previous owner's pending writes or cached state.
        if let owner = value["profile"]?["userId"], owner == .null || owner.stringValue != nil {
            let bound = try await database.checkpoint("owner")?.value
            if let bound, bound != owner {
                let message = "This connection belongs to a different person. Pair it again."
                stopped = true; verified = false; self.generation += 1
                [runner, refresh, delivery, messageDelivery, messageBackoff].forEach { $0?.cancel() }
                for worker in messageWorkers.values { worker.task.cancel() }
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
        let heldFolders = self.desktop?.folders
        self.desktop = self.desktop.map { AgentUpdate.keepingNewer(desktop, than: $0) } ?? desktop
        appliedNews.removeAll { $0.id <= desktop.cursor }
        for news in appliedNews { _ = HomeEvent.apply(news.event, to: &self.desktop!) }
        // A change's own answer may be newer than the read: the highest revision stays.
        if desktop.taskPins != nil { self.desktop?.taskPins = TaskPins.newest(desktop.taskPins, heldPins) }
        if let folders = desktop.folders {
            self.desktop?.folders = Self.listed(folders, over: heldFolders, fresh: sight == folderSight, placed: placed == folderPlaces) { self.admitted($0, over: $1, sight: sight) }
        }
        // A folder cut short in the bootstrap is read whole.
        for folder in self.desktop?.folders ?? [] where folder.truncated { readFolder(folder.id) }
        agentIndex = nil
        cursor = desktop.cursor
        await feed.bootstrap(unread: desktop.feedUnread, cursor: desktop.cursor, capabilities: FeedCapabilities(health: value["health"] ?? .object([:])))
        if !verified {
            verified = true
            if snapshot.live {
                verifiedDaemon = streamDaemon
                if !cloud { snapshot.syncing = false }
            }
            await allowDelivery(generation)
        }
        coverStream(generation)
        snapshot.settings = try await database.settings()
        // This read began after these were taken, so it has them.
        if settling.contains(where: { $0.read < read }) {
            settling.removeAll { $0.read < read }
            await layIntents()
        }
        derive()
        deriveDirectory()
        // The Feed's names wait for a bootstrap to know the rest by.
        await wantReferences()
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

    public func setSubtasksHidden(_ hidden: Bool) async throws {
        try await setSetting(DesktopSettingKeys.hideSubtasks, value: .bool(hidden))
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

    /// An open Space belongs to this connection, separate from joining or
    /// leaving the shared app. Only an authorized edition creates a row.
    public func openedSpace(_ edition: SpaceApp.Edition, preview: Bool, viewer: UUID? = nil, restoring: Bool = false) {
        guard servesSpaces, !stopped, edition.version.number == (preview ? edition.space.draftVersion : edition.space.publishedVersion) else { return }
        let old = openedSpaces.items
        let item = SpaceApp.Opened(id: edition.space.id, title: edition.version.title, preview: preview)
        if restoring {
            guard let viewer else { return }
            openedSpaces.restore(item, viewer: viewer)
            guard openedSpaces.items != old else { return }
        } else { openedSpaces.open(item, viewer: viewer) }
        // An in-flight answer may predate this new authorization, even if
        // the label and scope of the shortcut are unchanged.
        if refreshingSpaces != nil { recheckOpenedSpaces() }
        if openedSpaces.items != old { derive() }
    }

    public func endedSpaceViewing(_ viewer: UUID) {
        openedSpaces.endViewing(viewer)
    }

    public func closeSpace(_ id: String) {
        guard !stopped else { return }
        let old = openedSpaces.items
        openedSpaces.close(id)
        guard openedSpaces.items != old else { return }
        if refreshingSpaces != nil { recheckOpenedSpaces() }
        derive()
    }

    /// A viewer lost its edition, or a mutation changed the available
    /// editions. Don't depend on receiving our own change over the stream.
    public func recheckOpenedSpace(_ id: String) {
        guard openedSpaces.items.contains(where: { $0.id == id }) else { return }
        recheckOpenedSpaces()
    }

    /// Also retire inaccessible shortcuts while the viewer is closed. A
    /// transient network failure leaves the shortcut available to retry.
    private func recheckOpenedSpaces() {
        refreshingSpaces?.cancel()
        guard !stopped, servesSpaces, !openedSpaces.items.isEmpty else { refreshingSpaces = nil; return }
        refreshingSpaces = Task { [weak self, client, items = openedSpaces.items] in
            try? await Task.sleep(for: .milliseconds(220))
            var pending = items, attempt = 0
            while !Task.isCancelled {
                var checked: [(SpaceApp.Opened, SpaceApp?)] = [], retry: [SpaceApp.Opened] = []
                for item in pending {
                    guard !Task.isCancelled else { return }
                    do { checked.append((item, try await client.spaceApp(item.id))) }
                    catch {
                        if SpaceApp.lostAccess(error) { checked.append((item, nil)) }
                        else if SpaceApp.shouldRetry(error) { retry.append(item) }
                    }
                }
                guard !Task.isCancelled else { return }
                pending = await self?.applyCheckedSpaces(checked, retry: retry) ?? []
                guard !pending.isEmpty else { return }
                try? await Task.sleep(for: SpaceApp.retryDelay(attempt))
                attempt += 1
            }
        }
    }

    private func applyCheckedSpaces(_ checked: [(SpaceApp.Opened, SpaceApp?)], retry: [SpaceApp.Opened]) -> [SpaceApp.Opened] {
        guard !Task.isCancelled, !stopped, servesSpaces else { return [] }
        let old = openedSpaces
        for (item, space) in checked { openedSpaces.reconcile(item, with: space) }
        if old != openedSpaces { derive() }
        let pending = retry.filter { openedSpaces.items.contains($0) }
        if pending.isEmpty { refreshingSpaces = nil }
        return pending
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
            desktop.folders = desktop.foldersOn ? overlay.folders(desktop.folders, me: desktop.profile?.userId) : nil
            snapshot.folders = desktop.folders
            snapshot.pages = desktop.pagesOn ? desktop.pages : nil
            snapshot.allRows = overlay.apply(SidebarRows.make(desktop, settings: snapshot.settings, users: users, feed: feedRow, openedSpaces: openedSpaces.items, plugins: plugins, pipelines: pipelines && features.available(AccountFeatures.pipelines), returned: returned,
                                                              messaging: messagingRows(me: desktop.profile?.userId), brought: overlay.brought, extras: folderExtras,
                                                              pageArtifacts: pageArtifacts))
            if let folders = desktop.folders { readFolderExtras(folders) }
            if desktop.pagesOn { readPageArtifacts(Pages.missing(desktop.pages, artifacts: pageArtifacts)) }
            recentAgents = SidebarRows.recentAgents(desktop, returned: returned)
            unreadTasks = Set((desktop.taskMemberships ?? []).filter { $0.unread != nil }.map(\.taskId))
            agentRows = [:]
            for index in snapshot.allRows.indices {
                snapshot.allRows[index].lineChanges = snapshot.allRows[index].workspaceId.flatMap { gitSnapshots[$0]?.visible } ?? taskLines.changes(for: snapshot.allRows[index])
                if SidebarRows.drawsAgent(snapshot.allRows[index]), let agentId = snapshot.allRows[index].agentId { agentRows[agentId, default: []].append(index) }
            }
            snapshot.rows = Rows.visible(snapshot.allRows)
            snapshot.unjoinedTasks = SidebarRows.unjoinedTasks(desktop)
            snapshot.archivingTasks = Set((desktop.tasks ?? []).filter(\.isArchiving).map(\.id))
            snapshot.botKinds = desktop.bots?.contains { $0.kind != nil } == true
            snapshot.hidesSubtasksServed = desktop.hidesSubtasksServed
            snapshot.capabilities = Set((desktop.health?.capabilities ?? [:]).filter(\.value).map(\.key))
            shownRows = Dictionary(snapshot.rows.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { first, _ in first })
            snapshot.userId = desktop.profile?.userId
            snapshot.profilePhoto = desktop.profile?.photo?.thumbhash
        }
        shareDirectory()
        if publishing { publish() }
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
            for index in agentRows[agent.id] ?? [] {
                guard snapshot.allRows.indices.contains(index), snapshot.allRows[index].agentId == agent.id else { continue }
                var row = snapshot.allRows[index]
                SidebarRows.redraw(&row, for: agent, unreadTask: row.targetKind == "task" && row.targetId.map(unreadTasks.contains) == true)
                // What the person did that the computer hasn't heard yet stays over it.
                if overlay.read.contains(agent.id) { row.unread = false; row.isNew = false }
                guard row != snapshot.allRows[index] else { continue }
                // A folded folder counts what is unread in it: drawn again whole.
                if row.folderId != nil, row.unread != snapshot.allRows[index].unread { return deriveSoon() }
                snapshot.allRows[index] = row
                if let shown = shownRows[row.id], snapshot.rows.indices.contains(shown), snapshot.rows[shown].id == row.id { snapshot.rows[shown] = row }
                redrawn = true
            }
        }
        if redrawn { publish(rowsMoved: false) }
    }

    /// `rowsMoved`: rows may have come or gone, so the workspaces whose
    /// line counts are followed are looked at again.
    private func publish(rowsMoved: Bool = true) {
        if let cloudConnection, !stopped {
            if snapshot.live && snapshot.loaded && !snapshot.syncing {
                recovery?.finish { .cloudRecovery(cloudConnection, $0) }
                recovery = nil
                wasCurrent = true
                staleHome = false
            } else if !snapshot.live && wasCurrent {
                wasCurrent = false
                if !backgrounded { recovery = Happenings.Interval() }
            }
        }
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
        if state.channels.map(\.id) != messagingState.channels.map(\.id) || me != messagingTold?.me {
            let (calls, dms) = (calls, Set(state.channels.filter { $0.channel.kind == .dm }.map(\.id)))
            Task { await calls.identify(me, dms: dms) }
        }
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
        let (calls, dms) = (calls, Set(messagingState.channels.filter { $0.channel.kind == .dm }.map(\.id)))
        Task { await calls.identify(me, dms: dms) }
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
        case "folder":
            return await changeFolders(.place(folderId: move.id, collapsed: nil, after: .some(move.afterId)))
        case "folderItem":
            func ref(_ text: String?) -> FolderItemRef? {
                guard let parts = text?.split(separator: ":", maxSplits: 1), parts.count == 2 else { return nil }
                return FolderItemRef(kind: String(parts[0]), id: String(parts[1]))
            }
            guard let folderId = move.groupId, let item = ref(move.id) else { return nil }
            return await changeFolders(.put(folderId: folderId, item: item, afterItem: ref(move.afterId),
                                            fromFolderId: move.fromGroupId == folderId ? nil : move.fromGroupId))
        default: break
        }
        return try? await intents.enqueue(.reorder, target: move.id, value: .object(["kind": .string(move.kind), "afterId": move.afterId.map(JSONValue.string) ?? .null]))
    }

    // MARK: Folders

    /// Changes the person's folders (`FolderChange`): home shows it at
    /// once, and the server's answer replaces what was held. A change to a
    /// shared folder's own (its name, audience or deletion) names the
    /// version it was made over (`If-Match`): one changed by someone else
    /// since refuses it.
    @discardableResult
    public func changeFolders(_ change: FolderChange) async -> Intent? {
        guard !stopped, desktop?.foldersOn == true else { return nil }
        var value = change.value
        switch change {
        case .edit, .delete:
            if let folder = desktop?.folders?.first(where: { $0.id == change.folderId }), folder.audience.isShared, case .object(var object) = value {
                let version = folder.version
                object["ifMatch"] = .string(version)
                value = .object(object)
            }
        default: break
        }
        return try? await intents.enqueue(.folder, target: change.folderId, value: value)
    }

    /// A folder's picture: the bytes (PNG, JPEG, WebP or GIF, at most 8 MB)
    /// become its icon. Sent at once, not kept: the person waits on it.
    public func setFolderImage(_ folderId: String, data: Data, contentType: String) async throws {
        let sight = folderSight
        var headers = ["Content-Type": contentType]
        if let folder = desktop?.folders?.first(where: { $0.id == folderId }), folder.audience.isShared { headers["If-Match"] = folder.version }
        let response = try await client.send("PUT", "/v0/folders/\(AgentClient.escape(folderId))/image", raw: data,
                                             headers: headers, category: .file)
        if let folder = Self.folderAnswer(response.body) { adoptFolder(folder, sight: sight, own: true) }
    }

    /// One folder change to its route; its answer is kept. A move between
    /// folders answers the one it went to: the one it left is read again.
    /// A folder or item gone is done for a removal and refused for what
    /// adds to it, the list read again either way; a conflict reads the
    /// folder again and is refused, so its overlay goes; any other 4xx but
    /// 408 and 429 is a refusal.
    func deliverFolder(_ intent: Intent) async throws {
        guard let change = FolderChange(intent) else { return }
        let (method, path, body) = change.request(mutationId: intent.id)
        let sight = folderSight
        var headers: [String: String] = [:]
        if let version = intent.value["ifMatch"]?.stringValue {
            // Over this phone's own changes since: the version they made.
            var current = version
            while let next = ownVersions[change.folderId]?[current] { current = next }
            headers["If-Match"] = current
        }
        do {
            let response = try await client.send(method, path, json: body, headers: headers)
            switch change {
            case .delete(let id):
                hideFolder(id)
            case .place:
                // The person's places as this change left them: newer than any read begun before.
                folderPlaces += 1
                if let folders = Self.foldersAnswer(response.body) { adoptFolders(folders, sight: sight, placed: folderPlaces) }
            case .put(_, _, _, let from):
                if let folder = Self.folderAnswer(response.body) { adoptFolder(folder, sight: sight, own: true) }
                if let from { readFolder(from) }
            default:
                // Only a write the server checked against `If-Match` says
                // nobody else changed the folder in between.
                if let folder = Self.folderAnswer(response.body) {
                    adoptOwn(folder, over: headers["If-Match"], sight: sight)
                }
            }
        } catch AgentClientError.status(404, let code, let message) {
            // The folder or item is gone, or no longer the person's to see.
            readFolders()
            switch change {
            case .remove, .delete, .place: break
            default: throw IntentRefusal(Store.describe(AgentClientError.status(404, code: code, message: message)))
            }
        } catch let error as AgentClientError {
            if let status = error.status, (400..<500).contains(status), status != 408, status != 429 {
                readFolder(change.folderId)
                throw IntentRefusal(Store.describe(error))
            }
            throw error
        }
    }

    /// The answer to this phone's own write, and the version it moved the
    /// folder from: what a later `If-Match` made over the older names.
    private func adoptOwn(_ folder: Folder, over before: String?, sight: Int) {
        if let before, before != folder.version { ownVersions[folder.id, default: [:]][before] = folder.version }
        adoptFolder(folder, sight: sight, own: true)
    }

    nonisolated static func folderAnswer(_ body: Data) -> Folder? {
        struct Answer: Decodable { var folder: Folder }
        return try? JSONDecoder().decode(Answer.self, from: body).folder
    }

    nonisolated static func foldersAnswer(_ body: Data) -> [Folder]? {
        struct Answer: Decodable { var folders: [Lossy<Folder>] }
        return (try? JSONDecoder().decode(Answer.self, from: body).folders)?.compactMap(\.value)
    }

    /// `folder` as an answer begun at `sight` (`folderSight`) leaves it, or
    /// nil where it says nothing new. Begun before what the person may see
    /// changed, it adds no folder (but a write of their own) and replaces
    /// one only with a newer version: at the same version, what it shows
    /// of the items may be what they saw before. A folder hidden or shown
    /// since it began is the later news's.
    private func admitted(_ folder: Folder, over held: Folder?, sight: Int, own: Bool = false) -> Folder? {
        guard folderSeen[folder.id, default: 0] <= sight else { return nil }
        let fresh = sight == folderSight
        guard let held else { return fresh || own ? folder : nil }
        guard fresh ? Folders.newer(folder, than: held) : folder.versionNumber > held.versionNumber, folder != held else { return nil }
        var next = folder
        // Its fold is the person's own, said by `folders.place.updated`.
        next.collapsed = held.collapsed
        return next
    }

    /// A folder the server answered or was read with (`admitted`).
    private func adoptFolder(_ folder: Folder, sight: Int, own: Bool = false) {
        guard desktop?.foldersOn == true, var folders = desktop?.folders else { return }
        let index = folders.firstIndex { $0.id == folder.id }
        guard let next = admitted(folder, over: index.map { folders[$0] }, sight: sight, own: own) else { return }
        if let index { folders[index] = next } else { folders.append(next) }
        desktop?.folders = folders
        derive()
    }

    /// The whole list, as the server answered or was read with: begun
    /// before what the person sees changed, it only brings newer versions
    /// of the folders held; else it is the list.
    private func adoptFolders(_ folders: [Folder], sight: Int, placed: Int, epoch: Int? = nil) {
        guard desktop?.foldersOn == true else { return }
        if let epoch, epoch != foldersEpoch { return }
        let held = desktop?.folders
        let next = Self.listed(folders, over: held, fresh: sight == folderSight, placed: placed == folderPlaces) { self.admitted($0, over: $1, sight: sight) }
        guard next != held else { return }
        desktop?.folders = next
        derive()
    }

    /// `listed` over `held`, as `adoptFolders` and a read take it. Begun
    /// before the person's places last changed (`placed` false), the
    /// order and folds held stay.
    static func listed(_ listed: [Folder], over held: [Folder]?, fresh: Bool, placed: Bool, admit: (Folder, Folder) -> Folder?) -> [Folder] {
        var result: [Folder]
        if fresh {
            result = Folders.merged(listed, over: held)
        } else {
            guard var kept = held else { return listed }
            let byId = Dictionary(listed.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            for index in kept.indices {
                if let folder = byId[kept[index].id], let next = admit(folder, kept[index]) { kept[index] = next }
            }
            result = kept
        }
        guard !placed, let held else { return result }
        let places = Dictionary(held.enumerated().map { ($0.element.id, ($0.offset, $0.element.collapsed)) }, uniquingKeysWith: { first, _ in first })
        for index in result.indices { if let place = places[result[index].id] { result[index].collapsed = place.1 } }
        let known = result.filter { places[$0.id] != nil }.sorted { places[$0.id]!.0 < places[$1.id]!.0 }
        return known + result.filter { places[$0.id] == nil }
    }

    /// Reads one folder again; one no longer listed goes, unless what the
    /// person sees changed since the read began.
    func readFolder(_ id: String) {
        let sight = folderSight
        Task { [client] in
            do {
                let response = try await client.send("GET", "/v0/folders/\(AgentClient.escape(id))")
                if let folder = Self.folderAnswer(response.body) { self.adoptFolder(folder, sight: sight) }
            } catch AgentClientError.status(404, _, _) {
                if sight == self.folderSight { self.hideFolder(id) }
            } catch {}
        }
    }

    /// Reads every folder again: what the person may see changed.
    func readFolders() {
        foldersEpoch += 1
        let epoch = foldersEpoch
        let sight = folderSight, placed = folderPlaces
        Task { [client] in
            guard let response = try? await client.send("GET", "/v0/folders"), let folders = Self.foldersAnswer(response.body) else { return }
            self.adoptFolders(folders, sight: sight, placed: placed, epoch: epoch)
        }
    }

    /// Reads what `folders` hold that home has no row for yet: the
    /// automata, Spaces' titles, and public channels the person isn't in.
    private func readFolderExtras(_ folders: [Folder]) {
        let joined = Set(messagingState.channels.map(\.id))
        let missing = folderExtras.missing(in: folders, joined: joined)
        if missing.automata, folderExtras.automata == nil { readAutomata() }
        for id in missing.spaces where readingExtras.insert("space:\(id)").inserted {
            Task { [client] in
                let title = try? await client.spaceApp(id).title
                self.readingExtras.remove("space:\(id)")
                // One unreadable stays out, untitled, until home is read again.
                self.folderExtras.spaces[id] = title ?? ""
                if title != nil { self.deriveSoon() }
            }
        }
        for id in missing.channels where readingExtras.insert("channel:\(id)").inserted {
            Task { [client] in
                let detail = try? await client.channel(id)
                self.readingExtras.remove("channel:\(id)")
                guard let channel = detail?.channel, channel.kind == .channel, channel.visibility == .public else { return }
                self.folderExtras.channels[id] = channel
                self.deriveSoon()
            }
        }
    }

    /// The stream's news of the pages tree and its artifacts: a revision
    /// other than the one held reads the tree again (revisions may commit
    /// out of order, so "older" isn't enough), an artifact in it changed
    /// reads that artifact again.
    private func pageNews(_ type: String, _ payload: JSONValue) {
        if type == "pages.updated" {
            let revision = payload["revision"]?.numberValue.flatMap { Int(exactly: $0) }
            if revision == nil || revision != desktop?.pages?.revision { readPages() }
            return
        }
        guard type.hasPrefix("artifact."), let id = payload["artifactId"]?.stringValue ?? payload["artifact"]?["id"]?.stringValue,
              desktop?.pages?.nodes.contains(where: { $0.artifactId == id }) == true else { return }
        pageArtifacts[id] = nil
        readPageArtifacts([id])
    }

    /// The inbox's unread count, as its events move it: one more for an
    /// unread entry written, the server's count after a read (§12).
    private func inboxNews(_ type: String, _ payload: JSONValue) {
        let held = desktop?.inboxUnread ?? 0
        var unread = held
        if type == InboxList.created, payload["entry"]?["readAt"] == .null || payload["entry"]?["readAt"] == nil {
            unread = min(InboxList.unreadCap, held + 1)
        } else if type == InboxList.updated, let count = payload["unread"]?.numberValue.flatMap({ Int(exactly: $0) }) {
            unread = min(InboxList.unreadCap, count)
        }
        guard unread != held else { return }
        desktop?.inboxUnread = unread
        deriveSoon()
    }

    /// The tree read again: one read at a time, one asked for meanwhile after it.
    private func readPages() {
        guard !readingPages else { readPagesAgain = true; return }
        readingPages = true
        Task { [client] in
            let answer = try? await client.decode(PagesTree.Answer.self, "GET", "/v0/pages")
            self.readingPages = false
            if let tree = answer?.pages, self.desktop != nil, self.desktop?.pages != tree {
                self.desktop?.pages = tree
                self.deriveSoon()
            }
            if self.readPagesAgain {
                self.readPagesAgain = false
                self.readPages()
            }
        }
    }

    private func readPageArtifacts(_ ids: [String]) {
        for id in ids where readingExtras.insert("page:\(id)").inserted {
            Task { [client] in
                let read = try? await client.artifact(id)
                self.readingExtras.remove("page:\(id)")
                // One unreadable is left out, as a deleted one is, until home is read again.
                self.pageArtifacts[id] = read.flatMap(PageArtifact.init) ?? PageArtifact(title: "", type: nil, deleted: true)
                self.deriveSoon()
            }
        }
    }

    /// Every automaton the person sees, read again.
    private func readAutomata() {
        guard readingExtras.insert("automata").inserted else { return }
        Task { [client] in
            struct Answer: Decodable { var automata: [Lossy<FolderExtras.Automaton>] }
            let answer = try? await client.decode(Answer.self, "GET", "/v0/automata")
            self.readingExtras.remove("automata")
            guard let answer else { return }
            let automata = Dictionary(answer.automata.compactMap(\.value).map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
            guard automata != self.folderExtras.automata else { return }
            self.folderExtras.automata = automata
            self.deriveSoon()
        }
    }

    /// What the person may see of folders changed: `id`'s alone, or any.
    private func folderSightChanged(_ id: String? = nil) {
        folderSight += 1
        if let id { folderSeen[id] = folderSight }
    }

    private func hideFolder(_ id: String) {
        folderSightChanged(id)
        guard desktop?.folders?.contains(where: { $0.id == id }) == true else { return }
        desktop?.folders?.removeAll { $0.id == id }
        derive()
    }

    /// The stream's news of folders, and of what changes which items the
    /// person sees in them (§1.6).
    private func folderNews(_ type: String, _ payload: JSONValue) {
        switch type {
        case "folder.updated":
            guard let id = payload["folderId"]?.stringValue else { return }
            // One new here takes a place in the person's order only the
            // whole list says.
            guard let held = desktop?.folders?.first(where: { $0.id == id }) else {
                folderSightChanged(id)
                return readFolders()
            }
            if held.version != payload["version"]?.stringValue || held.truncated { readFolder(id) }
        case "folder.hidden":
            if let id = payload["folderId"]?.stringValue { hideFolder(id) }
        case "folders.place.updated":
            let places = (payload["folders"]?.arrayValue ?? []).compactMap { place -> (id: String, collapsed: Bool, orderKey: String)? in
                guard let id = place["id"]?.stringValue else { return nil }
                return (id, place["collapsed"]?.boolValue ?? false, place["orderKey"]?.stringValue ?? "")
            }
            folderPlaces += 1
            guard let folders = desktop?.folders else { return }
            let next = Folders.placed(folders, places)
            if next != folders {
                desktop?.folders = next
                derive()
            }
        case "task.left", "automaton.shown", "automaton.hidden", "bot.access.changed", "messaging.member.updated":
            folderSightChanged()
            readFolders()
            if type.hasPrefix("automaton.") { readAutomata() }
        case "conversation.read.updated":
            guard let value = payload["read"], let data = try? JSONEncoder().encode(value),
                  let read = try? JSONDecoder().decode(ConversationRead.self, from: data) else { return }
            var reads = desktop?.conversationReads ?? []
            reads.removeAll { $0.agentId == read.agentId }
            reads.append(read)
            desktop?.conversationReads = reads
            deriveSoon()
        case "automaton.updated", "automaton.created", "automaton.archived", "automaton.unarchived":
            readAutomata()
        default:
            if type.hasPrefix("policies.") {
                folderSightChanged()
                readFolders()
            }
        }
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

    /// What opening `agentId`'s conversation means for its task, as home
    /// holds it now with what this phone is bringing in (`TaskAccess`);
    /// nil for no task's, or before home is read.
    public func taskAccess(agentId: String) -> TaskAccess? {
        guard let desktop, var access = TaskAccess.of(agentId: agentId, in: desktop, bringing: Set(overlay.brought.keys)) else { return nil }
        if overlay.brought[access.taskId] != nil {
            let taskID = access.taskId
            access.pendingID = waiting.last { $0.target == taskID && ($0.kind == .join || $0.kind == .unarchive) }?.id
                ?? settling.last { $0.intent.target == taskID && ($0.intent.kind == .join || $0.intent.kind == .unarchive) }?.intent.id
        }
        return access
    }

    /// Brings the person into a task they opened: joins one they left, and
    /// restores one archived (or still being archived) that is theirs to
    /// restore, then joins it. It is in their list at once, kept and sent
    /// as any intent. Nil when there is nothing to do or it wasn't kept.
    @discardableResult
    public func bringIn(_ access: TaskAccess) async -> Intent? {
        guard !stopped else { return nil }
        let value: JSONValue = .object(["kind": .string("task")])
        switch access.state {
        case .join: return try? await intents.enqueue(.join, target: access.taskId, value: value)
        case .restore: return try? await intents.enqueue(.unarchive, target: access.taskId, value: value)
        case .archiving where access.mayRestore: return try? await intents.enqueue(.unarchive, target: access.taskId, value: value)
        case .member, .archiving, .locked: return nil
        }
    }

    /// Whether `id` reached the server, waiting `limit` at most; false when
    /// it was refused.
    public func settled(_ id: String, within limit: Duration) async -> Bool {
        switch await intents.verdict(id, within: limit) {
        case .taken: true
        default: false
        }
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
        for intent in waiting where !intent.kind.isTodo && !intent.kind.isFeed && !intent.kind.isPin && !intent.kind.isFolder && !ids.contains(intent.id) && !slots.contains(intent.slot) {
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
                if kind == "task" { try await client.joinTask(intent.target, mutationId: intent.id) } else { try await client.joinSurface(intent.target, mutationId: intent.id) }
            case .unarchive where kind == "task":
                // Back, then in their list: a server that already joins on
                // unarchive takes the join as nothing new. Its mutation is
                // its own, as joining twice changes nothing.
                try await client.unarchiveTask(intent.target, mutationId: intent.id)
                try await client.joinTask(intent.target)
            case .answer:
                guard let agentId = intent.value["agentId"]?.stringValue, let answers = answers(intent.value) else { return }
                _ = try await client.answerQuestion(agentId, questionId: intent.target, answers: answers, mutationId: intent.id)
            case .unarchive, .delete:
                throw IntentRefusal("")
            case .todoCreate, .todoText, .todoStatus, .todoMove, .feedSeen, .feedReadAll, .pin, .unpin, .pinGroupEdit, .pinGroupMove, .pinGroupDelete, .folder:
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

    public func enqueueMessage(_ message: QueuedMessage, making task: NewTask? = nil) async throws {
        var message = message
        if let task {
            let request = try await task.creation(on: client)
            guard cloud, message.agentID == request.identity.agentId else { throw CancellationError() }
            if let id = await task.madeAgentId { message.agentID = id }
            else { message.creation = request }
        }
        let interval = cloudConnection != nil ? Happenings.Interval() : nil
        let inserted = try await database().enqueueMessage(message)
        if inserted, !stopped, let interval, deliveryMeasurements.count < 512 {
            deliveryMeasurements[message.id] = DeliveryMeasurement(interval: interval)
        }
        if !deliveryAllowed { deliveryChanged(message.id, .pending) }
        if let request = message.creation { making[request.mutationId] = task }
        beginMessageDelivery(generation)
    }

    /// A failed message goes again, with `mode` when one is given.
    public func retryMessage(_ id: String, mode: AgentWire.Mode? = nil) async throws {
        guard var message = try await database().queuedMessage(id) else { return }
        guard message.failure != nil else { return }
        messageRetries[id] = nil
        message.failure = nil
        if let mode { message.mode = mode }
        try await database().updateMessage(message)
        for listener in messageListeners.values where listener.agentID == message.agentID {
            listener.continuation.yield(.retrying(id))
        }
        if !deliveryAllowed { deliveryChanged(id, .pending) }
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
        if let worker = messageWorkers.values.first(where: { $0.id == id }) {
            worker.task.cancel()
            await worker.task.value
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
            deliveryMeasurements[id] = nil
            messageRetries[id] = nil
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
        guard !stopped, runner != nil, messageDelivery == nil else { return }
        messageDelivery = Task {
            repeat {
                messageDeliveryDirty = false
                await drainMessages(generation)
            } while current(generation) && messageDeliveryDirty
            if self.generation == generation { messageDelivery = nil }
        }
    }

    private func deliveryChanged(_ id: String, _ outcome: Happening.CloudDelivery) {
        guard let cloudConnection, var measurement = deliveryMeasurements[id],
              measurement.reported.insert(outcome).inserted else { return }
        deliveryMeasurements[id] = outcome == .confirmed ? nil : measurement
        measurement.interval.finish { .cloudDelivery(cloudConnection, outcome, $0) }
    }

    private func acceptedMessage(_ id: String, for agentID: String) {
        deliveryChanged(id, .confirmed)
        for listener in messageListeners.values where listener.agentID == agentID { listener.continuation.yield(.accepted(id)) }
    }

    /// The first matching confirmation wins, whether a POST, an event or a
    /// history page. A hanging POST must release its chat after the echo.
    func confirmMessage(_ id: String, for agentID: String) async {
        guard (try? await database().acknowledgeMessage(id, for: agentID)) == true, !stopped else { return }
        messageRetries[id] = nil
        if let worker = messageWorkers.values.first(where: { $0.id == id }) { worker.task.cancel() }
        acceptedMessage(id, for: agentID)
        beginMessageDelivery(generation)
    }

    /// One head per chat, a bounded number of chats, and no worker sleeping
    /// between retries. A refusal holds only the later sends in that chat.
    private func drainMessages(_ generation: Int) async {
        guard let database = try? database(), let heads = try? await database.messageHeads(), current(generation) else { return }
        if cloud {
            let item = heads.first { $0.failure != nil } ?? heads.first { head in
                !deliveryAllowed || messageRetries[head.id] != nil || (head.retryAfter ?? .distantPast) > Date()
            }
            let pending = item.map { HomeSnapshot.PendingSend(id: $0.id, agentID: $0.agentID, failed: $0.failure != nil, creating: $0.creation != nil) }
            if pending != snapshot.pendingSend { snapshot.pendingSend = pending; publish(rowsMoved: false) }
        }
        guard deliveryAllowed else { return }
        messageBackoff?.cancel()
        messageBackoff = nil
        var wake: ContinuousClock.Instant?
        for head in heads {
            guard messageWorkers.count < (cloud ? 4 : 1) else { break }
            guard messageWorkers[head.agentID] == nil, !holding.contains(head.id), head.failure == nil else { continue }
            let now = ContinuousClock.now
            var next = messageRetries[head.id]?.next ?? now
            if let deadline = head.retryAfter {
                next = max(next, now.advanced(by: .seconds(min(86_400, deadline.timeIntervalSinceNow))))
            }
            if next > now { wake = min(wake ?? next, next); continue }
            let task = Task {
                await self.deliver(head, database: database, generation: generation)
                if self.generation == generation {
                    messageWorkers[head.agentID] = nil
                    beginMessageDelivery(generation)
                }
            }
            messageWorkers[head.agentID] = MessageWorker(id: head.id, task: task)
        }
        if let wake {
            messageBackoff = Task {
                try? await Task.sleep(until: wake, clock: .continuous)
                if current(generation) { beginMessageDelivery(generation) }
            }
        }
    }

    private func deliver(_ head: SyncStorage.Head, database: SyncStorage, generation: Int) async {
        do {
            guard var message = try await database.queuedMessage(head.id), message.failure == nil,
                  message.agentID == head.agentID, current(generation), deliveryAllowed else { return }
            let original = message
            if let request = message.creation {
                guard cloud, request.identity.agentId == message.agentID else { throw AgentClientError.revoked }
                let agentID: String
                if let task = making[request.mutationId] { agentID = try await task.make(retrying: false) }
                else { agentID = try await request.make(on: client) }
                guard current(generation) else { return }
                try await database.created(request, agentID: agentID)
                making[request.mutationId] = nil
                // The next pass owns delivery under the returned ID. This
                // also handles an older server choosing its own agent ID.
                if message.agentID != agentID { return }
                message.creation = nil
            }
            if let skill = message.checkSkill {
                if let commands = try await client.bootstrap(message.agentID).slashCommands,
                   !commands.contains(where: { $0.name == skill && $0.isSkill }) { message.toolRequest = nil }
                message.checkSkill = nil
            }
            message = try AttachmentRules.migratePictures(message, directory: attachmentDirectory)
            if message.mode == nil { message.mode = try await client.defaultMode(ModelPreferences(snapshot.settings)) }
            guard current(generation) else { return }
            if message != original { try await database.updateMessage(message) }
            if original.creation != nil, let mode = message.mode { try? await sessionStarted(mode) }
            guard current(generation), deliveryAllowed else { return }
            try await client.deliverMessage(message, media: media) { updated in try await database.updateMessage(updated) }
            guard current(generation) else { return }
            await confirmMessage(message.id, for: message.agentID)
        } catch {
            guard current(generation), var latest = try? await database.queuedMessage(head.id), current(generation) else { return }
            if let error = error as? AgentClientError {
                let status = error.status ?? 0
                if error == .revoked || ((400..<500).contains(status) && status != 408 && status != 429) {
                    latest.failure = Store.describe(error)
                    do {
                        try await database.updateMessage(latest)
                        guard current(generation), try await database.hasQueuedMessage(latest.id) else { return }
                        messageRetries[latest.id] = nil
                        deliveryChanged(latest.id, .failed)
                        for listener in messageListeners.values where listener.agentID == latest.agentID {
                            listener.continuation.yield(.failed(latest.id, latest.failure ?? ""))
                        }
                        return
                    } catch { /* Back off on a local write failure too. */ }
                } else if case .retryAfter(_, let deadline) = error {
                    latest.retryAfter = deadline
                    try? await database.updateMessage(latest)
                }
            }
            deliveryChanged(head.id, .pending)
            let attempt = messageRetries[head.id]?.attempt ?? 0
            let delay = Duration.seconds(min(30, 1 << min(attempt, 5)))
            messageRetries[head.id] = (attempt + 1, .now.advanced(by: delay))
        }
    }
}

/// The engine's database as the intent outbox's storage: the outbox is
/// made with the engine, before its database opens off the main thread.
/// Folder changes to the engine, which keeps each answer.
final class FolderDelivery: @unchecked Sendable {
    weak var engine: SyncEngine?

    func deliver(_ intent: Intent) async throws {
        guard let engine else { throw CancellationError() }
        try await engine.deliverFolder(intent)
    }
}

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
