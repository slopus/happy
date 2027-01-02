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
    /// The new sidebar's rows for the shown space, where the server lays the
    /// sidebar out (`capabilities.sidebarLayout`, `SidebarArrangementRows`):
    /// home draws these instead of `rows`; nil where it doesn't.
    public var arranged: [Row]?
    /// The new sidebar's spaces and the one shown, with it.
    public var arrangement: SidebarArrangementStore.State?
    /// Every live widget, where the server keeps them (`capabilities.widgets`);
    /// nil where it doesn't.
    public var widgets: WidgetLibrary.State?
    /// The capability flags the server's health says are on
    /// (`reactions`, `messagePins`, `typing`…): a feature shows only when its flag does.
    public var capabilities: Set<String> = []
    /// The Happy Agent the server says it runs, sent with feedback.
    public var agentVersion: String?
    /// What was shared with the person (`Shares`), newest first, as home
    /// lists it in Recent; empty without `capabilities.shares`.
    public var shares: [Shares.Entry] = []
    /// The automata the person sees, by their conversation's agent ID: a
    /// conversation that is one offers Share… and names it to the viewers.
    public var automata: [String: Automaton] = [:]
    /// The same automata in the server's order, for the Automations screen;
    /// nil until a read of them succeeds, as on a server that has none.
    public var automataListed: [Automaton]?
    /// The archived ones by their conversation, which no list shows but
    /// which opens as an automaton's still.
    public var automataArchived: [String: Automaton] = [:]
    /// The automata are as the server last had them, or can't be read: a
    /// conversation none of them has is some other agent's
    /// (`ConversationKind`). False until the first read, and again while
    /// the first after coming back, or after one appeared, is on its way.
    public var automataSettled = false
    /// The last read of them failed (offline, or the server did), and it is asked again.
    public var automataMissed = false
    /// The name the server's Chief of Staff goes by (`ChiefOfStaffName`);
    /// nil until a bootstrap names it.
    public var chiefOfStaffName: String?
    /// A Happy Cloud server's `quests` flag: its Quests page is offered.
    public var questsOn = false
    /// Its quests (`Quest`), newest first, while the flag is on; nil while
    /// it is off, or unread.
    public var quests: [Quest]?
    /// None were read yet, and the last read of them failed.
    public var questsMissed = false
    /// What the server says of documents, todo lists, quests and artifacts
    /// (`ServerDocument`); nil while unread, where one is a plain task.
    public var documents: ServerDocument.Offer?
    /// The server's `links` flag: links it keeps are drawn and open (`PlaceLink`).
    public var links = false
    /// While it is on, the names of the computers the person can see, by ID; nil until read.
    public var computers: [String: String]?
    /// Those found out of the person's reach here, by their agents: the
    /// server has no such conversation for them any more.
    public var lostContent: Set<String> = []
    /// Those that hold something this app can't show (`contentUnknown`):
    /// each is the plain task it is.
    public var plainContent: Set<ServerDocument.Ref> = []
    /// Changes to them that will never be saved, until the person was told.
    public var unsavedEdits: [UnsavedEdits] = []

    public func serves(_ flag: String) -> Bool { capabilities.contains(flag) }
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
        func quieted(_ rows: [Row]) -> [Row] { rows.map { row in var row = row; if row.isSubtask { row.unread = false }; row.tiles = quieted(row.tiles); return row } }
        snapshot.rows = quieted(rows)
        snapshot.allRows = quieted(allRows)
        snapshot.arranged = arranged.map(quieted)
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
    /// Who is online, last seen when, and what they say they are at.
    public nonisolated let presence: PresenceStore
    /// What agents may do in this app over this server (`ClientTools`).
    public nonisolated let clientTools: ClientToolsStore
    private var servesClientTools = false
    private var saysActivity = false
    private var saysDeviceId = false
    /// When the person's own environment, or someone's profile, is worth reading again.
    public nonisolated let environmentNews = EnvironmentNews()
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
    /// The new sidebar's layout, where the server keeps one
    /// (`capabilities.sidebarLayout`): followed while it does.
    public nonisolated let arrangement: SidebarArrangementStore
    /// The server's widgets (`capabilities.widgets`): followed while it has them.
    public nonisolated let widgets: WidgetLibrary
    private var widgetsState: WidgetLibrary.State?
    private var widgetsFollowing: Task<Void, Never>?
    /// The stickers this member may send (`capabilities.stickers`): followed while the server has them.
    public nonisolated let stickers: StickerLibrary
    private var followsStickers = false
    private var arrangementState: SidebarArrangementStore.State?
    private var arrangementFollowing: Task<Void, Never>?
    /// The messaging list as last heard, and who it was told the person is.
    private var messagingState = MessagingLibrary.State()
    private var messagingFollowing: Task<Void, Never>?
    private var messagingTold: (me: String?, users: [String: TeamUser])?
    /// The Feed's row as home lists it: nil while there is no feed.
    private var feedRow: SidebarRows.FeedRow?
    public nonisolated let cloud: Bool
    private let openingAgent: String?
    nonisolated let cloudConnection: String?
    /// Only an original admission under consent can start a measurement.
    /// Keep refusals through manual retries, but never persist analytics.
    private struct DeliveryMeasurement {
        let interval: Happenings.Interval
        var reported = Set<Happening.CloudDelivery>()
    }
    private var deliveryMeasurements: [String: DeliveryMeasurement] = [:]
    private var recovery: Happenings.Interval?
    private var timings: CloudRecoveryTiming?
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
    /// What was shared with the person and the automata they see, as last
    /// read (`SyncEngine+Shares`); one read of each at a time, news
    /// meanwhile reading once more after.
    var sharesHeld: [Shares.Entry] = []
    var sharesRead = (reading: false, again: false)
    var automataHeld: [String: Automaton] = [:]
    var automataListed: [Automaton]?
    var automataArchived: [String: Automaton] = [:]
    var automataRead = (reading: false, again: false, done: false, settled: false)
    var automataRetry: (failures: Int, task: Task<Void, Never>?) = (0, nil)
    /// The canvases screens hold, by automaton, kept current from the events.
    private var canvases: [String: AutomatonCanvasFeed] = [:]
    /// Opened here and told to the server, kept seen over a read that may
    /// have begun before the server took it.
    var sharesSeenHere: Set<Shares.Item> = []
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
    /// The server's quests while its `quests` flag is on (cloud only),
    /// read on every connect, on coming back to the foreground and on
    /// `quests.changed`, and after the first home read until one lands;
    /// nil while the flag is off, or before a read.
    private var quests: [Quest]?
    private var questsOn = false
    private var questsMissed = false
    private var questsRead = (reading: false, again: false, done: false)
    /// The placed items read because home didn't know them (`SidebarPlacedItems`), and those asked for.
    private var placedRead: [String: SidebarPlacedItems.Thing] = [:]
    private var placedAsked: Set<String> = []
    /// Conversations visited before home was read, to say once it is.
    private var conversationsVisited: [String] = []
    /// Which kinds of `ServerDocument` the server has on, read as its list
    /// of quests is and kept for the next launch.
    private var documentsOffer: ServerDocument.Offer?
    private var documentsRead = (reading: false, again: false, done: false)
    private static let documentsOfferKey = "documentsOffer"
    /// The `links` flag, read and kept with it.
    private var links = false
    private static let linksKey = "links"
    private var computers: [String: String]?
    /// The content opened here, by `ServerDocument.Ref.key`, with what each
    /// was called: what the phone may hold, and lets go of as soon as the
    /// person may no longer read it.
    private var keptContent: [String: String] = [:]
    private static let keptContentKey = "keptContent"
    /// Asked for now; true: asked again meanwhile.
    private var contentAsking: [ServerDocument.Ref: Bool] = [:]
    /// Not in home's list, and the server says still the person's to read
    /// (an archived one): not asked again until something moves access.
    private var contentSettled: Set<ServerDocument.Ref> = []
    private var lostContent: Set<String> = []
    private var plainContent: Set<ServerDocument.Ref> = []
    private var unsavedEdits: [UnsavedEdits] = []
    private var feedFollowing: Task<Void, Never>?
    /// A cluster's vaults (`Vaults`): read on every connect, on coming back
    /// to the foreground and on each event that may change the list, kept
    /// for the next launch; nil on a cluster without them, and on a Happy
    /// Agent, whose bootstrap carries its own as Surfaces.
    private var vaultsHeld: [AgentWire.Vault]?
    private var vaultsRead = (reading: false, again: false, done: false)
    private var vaultsReadSoon: Task<Void, Never>?
    private var vaultFollowers: [UUID: AsyncStream<[AgentWire.Vault]?>.Continuation] = [:]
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
    /// An engine belongs to one sign-in. All Cloud pods for that account
    /// serve the same journal and intentionally omit daemonId. Other servers
    /// must prove they are the same daemon, even when they also use HTTPS.
    private enum Journal: Equatable { case cloud, daemon(String) }
    private var verifiedJournal: Journal?
    private func journal(_ daemon: String?) -> Journal? {
        if let daemon { return .daemon(daemon) }
        return cloud && client.signsIn ? .cloud : nil
    }
    /// When the stream last brought a frame, or was paused while live.
    private(set) var streamHeard: ContinuousClock.Instant?
    /// How long the stream may be away and still pick up where it left off.
    private let resumeWindow: Duration
    /// How soon after a read news may read home again: news comes with
    /// agents' work, and each read is the whole bootstrap (~0.5 MB).
    private let rereadInterval: Duration
    private var lastRead: ContinuousClock.Instant?
    /// The wait before home is read again, and whether that is urgent.
    private var rereadWait: Task<Void, Never>?
    private var rereadUrgent = false
    private static let urgentInterval: Duration = .seconds(1)
    /// The process the open stream comes from, and where it began when it
    /// began from now: until a read that began after it lands
    /// (`coverStream`), what came before it may be missing from home.
    private var streamDaemon: String?
    private var streamStart: String?
    /// A late first hello needs no second copy of lists read at exactly
    /// its cursor. A reconnect or a different journal always rechecks.
    private var firstListsAt: String?
    private var initialListsPending: Bool
    /// One handoff to the signed-in session, never read from disk. News
    /// about the account, a pause or a new stream invalidate the offer.
    public struct OpeningAccount: Sendable {
        public let userId: String
        public let cursor: String
        public let permissions: Permissions?
        public let onboarding: Onboarding?
    }
    private var openingAccount: OpeningAccount?
    private var accountInvalidated = false
    private var accountWaiter: AsyncStream<Void>.Continuation?

    public func takeOpeningAccount(for userId: String?) async -> OpeningAccount? {
        guard let userId, running, !accountInvalidated, accountWaiter == nil else { return nil }
        defer { invalidateOpeningAccount() }
        if initialListsPending || (openingAccount != nil && !verified) {
            // The session may subscribe before home lands. Don't hold up
            // the dedicated account routes behind a stalled bootstrap.
            let (signal, waiter) = AsyncStream<Void>.makeStream()
            accountWaiter = waiter
            let timeout = Task { try await Task.sleep(for: .seconds(1)); waiter.finish() }
            defer { timeout.cancel() }
            var iterator = signal.makeAsyncIterator()
            _ = await iterator.next()
        }
        guard verified, snapshot.live, !backgrounded, !stopped, !Task.isCancelled,
              let openingAccount, openingAccount.userId == userId else { return nil }
        return openingAccount
    }

    private func invalidateOpeningAccount() {
        openingAccount = nil
        accountInvalidated = true
        accountWaiter?.finish()
        accountWaiter = nil
    }
    private var intentsFollowing: Task<Void, Never>?
    private var noticeClearing: Task<Void, Never>?
    private let url: URL?
    private var storage: SyncStorage?
    private var desktop: DesktopSnapshot?
    private var linkedTasks: [String: Task<LinkedTask?, Error>] = [:]
    private var checkedLinks: Set<String> = []
    private var catalogListeners: [UUID: AsyncStream<[Row]?>.Continuation] = [:]
    private var catalogRead: Task<Void, Never>?
    private var catalogRows: [Row]?
    private var catalogNames: [String: String] = [:]
    private var catalogActivity: [String: Double] = [:]
    private var catalogBatch: Task<Void, Never>?
    /// Task events laid over `desktop` (`HomeEvent`), by event: laid again
    /// over a read that began before them, which has none of them.
    private var appliedNews: [(id: String, event: JSONValue)] = []
    /// What `spaces` was last given of the bootstrap's bots, tasks and
    /// vaults or Surfaces, in order.
    private var shared: (owners: [DesktopSnapshot.Owner], listed: [AgentWire.Surface])?
    private var sharing: Task<Void, Never>?
    /// Where each agent of `desktop` stands (`AgentIndex`), made on the
    /// first update after each read; nil until then.
    private var agentIndex: AgentIndex?
    /// Each agent's row among `snapshot.allRows`, and each row's place
    /// among `snapshot.rows`, as `derive` last drew them: an update redraws
    /// only its agent's rows.
    private var agentRows: [String: [Int]] = [:]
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
    private var stopping: Task<Void, Never>?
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
    public init(client: AgentClient, directory: URL?, cloud: Bool = false, connectionID: String? = nil, openingAgent: String? = nil, streamHold: @escaping StreamHold = { _ in nil }, streamHoldDuration: Duration = .seconds(25),
                resumeWindow: Duration = .seconds(30), rereadInterval: Duration = .seconds(10), heard: (@Sendable (Heard) async -> Void)? = nil) {
        self.client = client
        self.heard = heard
        self.cloud = cloud
        self.openingAgent = cloud ? openingAgent : nil
        initialListsPending = cloud && client.cluster
        timings = cloud ? CloudRecoveryTiming() : nil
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
        let todoDelivery = TodoDelivery()
        let feedDelivery = FeedDelivery()
        let intents = IntentOutbox(storage: forward, deliver: { intent in
            if intent.kind.isTodo { try await todoDelivery.deliver(intent) }
            else if intent.kind.isFeed { try await feedDelivery.deliver(intent) }
            else { try await SyncEngine.deliver(intent, client: client) }
        })
        self.intents = intents
        let unsaved = UnsavedDelivery()
        documents = DocumentLibrary(client: client, directory: directory, unsaved: { await unsaved.tell($0) })
        viewers = ViewersStore { streamId, targets, activity in try await client.putViewers(streamId: streamId, targets: targets, activity: activity) }
        presence = PresenceStore { ids in try await client.peoplePresence(ids) }
        clientTools = ClientToolsStore(routes: client, connection: connectionID ?? "")
        let spaces = Store(client: client, offline: offline, intents: intents)
        self.spaces = spaces
        let keep = EngineResources()
        todos = TodoLibrary(routes: client, outbox: intents, keep: keep, events: { await spaces.events(matching: ["todo.", "todoList.todo."]) },
                            unsaved: { await unsaved.tell($0) })
        todoDelivery.library = todos
        vaults = VaultLibrary(routes: client, keep: keep, events: { await spaces.events(matching: ["vault."]) })
        feed = FeedLibrary(routes: client, outbox: intents, keep: keep)
        feedDelivery.library = feed
        artifacts = ArtifactCatalogFeed(
            fetch: { cursor in try await client.artifacts(pageCursor: cursor, limit: 100) },
            fetchOne: { id in try await client.artifact(.catalog(id)) },
            keep: { value in await keep.write(ArtifactCatalogFeed.resource, value) },
            kept: { await keep.read(ArtifactCatalogFeed.resource) },
            events: { await spaces.events(matching: ["artifact."]) }
        )
        lookups = FeedLookups(routes: client, keep: keep)
        messaging = MessagingLibrary(routes: client, keep: keep, attachmentDirectory: directory?.appendingPathComponent("messaging-uploads", isDirectory: true))
        calls = HappyCallsStore(routes: client, mediaOpen: HappyCallMediaFactory.open)
        arrangement = SidebarArrangementStore(routes: client, keep: keep, pictures: offline, vaults: cloud, awaitingHome: cloud && client.cluster)
        widgets = WidgetLibrary(routes: client)
        stickers = StickerLibrary(routes: client, keep: keep)
        forward.engine = self
        keep.engine = self
        unsaved.engine = self
        client.featureRefusals.listen { [weak self] feature in Task { await self?.refused(feature) } }
        client.stickerRefusals.listen { [stickers] in Task { await stickers.refused() } }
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
            if cloud {
                let observer = HTTPTransportTiming.observe
                await HTTPTransportTiming.$observe.withValue({ timing in
                    CloudRecoveryTiming.http(timing)
                    observer?(timing)
                }) { await self.run(generation) }
            } else {
                await self.run(generation)
            }
            if self.generation == generation { runner = nil }
        }
    }

    /// Keep only a short app switch warm. The lease's expiration closes
    /// before iOS freezes us; a sleeping Swift timer alone is not a bound.
    public func background() async {
        guard !backgrounded else { return }
        invalidateOpeningAccount()
        backgrounded = true
        if cloud { await messaging.setOnline(false) }
        await arrangement.setOnline(false)
        // Only a verified stream is held: a held winner brings no hello to verify.
        // Unheld, its close ends what it looked at on the server.
        guard !stopped, runner != nil, snapshot.live, verified, eventStream != nil else { await viewers.setForeground(false); await clientTools.setForeground(false); await pause(); return }
        let id = UUID()
        holdID = id
        let deadline = ContinuousClock.now + streamHoldDuration
        holdDeadline = deadline
        let release = await streamHold { [weak self] in Task { await self?.expireHold(id) } }
        guard holdID == id else { await release?(); return }
        releaseHold = release
        guard release != nil else { await viewers.setForeground(false); await clientTools.setForeground(false); await expireHold(id); return }
        holdTimer = Task {
            do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
            await self.expireHold(id)
        }
        // Held, the stream stays: the store says `[]` on it within the hold.
        await viewers.setForeground(false)
        await clientTools.setForeground(false)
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
        await clientTools.setForeground(true)
        holdID = nil; holdDeadline = nil
        holdTimer?.cancel(); holdTimer = nil
        let release = releaseHold; releaseHold = nil
        if wasBackgrounded {
            // One may have been made meanwhile: `readAutomata` below says.
            automataRead.settled = false
            snapshot.automataSettled = false
        }
        if wasBackgrounded, let eventStream, runner != nil {
            timings?.begin()
            heldVerification = true
            verified = false
            snapshot.live = false; snapshot.reconnecting = true
            publish()
            await eventStream.race(after: streamCursor)
        } else { start() }
        await release?()
        readFeatures()
        readShares()
        readAutomata()
        // At launch the first hello and home already ask for these.
        // A real wake must still check even a connection we kept open.
        if initialListsPending, !wasBackgrounded { return }
        readQuests()
        readVaults()
        readDocumentsOffer()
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
        timings = cloud ? CloudRecoveryTiming() : nil
        generation += 1
        firstListsAt = nil
        invalidateOpeningAccount()
        clearLinks()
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
        await arrangement.setOnline(false)
        guard generation == pausedGeneration else { return false }
        await documents.closed()
        await viewers.closed()
        await clientTools.closed()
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

    /// Stops everything and closes the database. Its owner and an unpairing
    /// session may both ask, at once: each returns once the database is
    /// closed, and only the first does the work.
    public func stop() async {
        if let stopping { return await stopping.value }
        let task = Task { await stopNow() }
        stopping = task
        await task.value
    }

    private func stopNow() async {
        stopped = true
        for listener in catalogListeners.values { listener.finish() }
        catalogListeners.removeAll()
        clearCatalog()
        vaultsReadSoon?.cancel()
        for follower in vaultFollowers.values { follower.finish() }
        vaultFollowers = [:]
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
        await presence.stop()
        environmentNews.stop()
        await clientTools.stop()
        await todos.stop()
        await vaults.stop()
        await feed.stop()
        await artifacts.stop()
        await messaging.finish()
        await calls.finish()
        await arrangement.finish()
        arrangementFollowing?.cancel()
        widgetsFollowing?.cancel()
        await widgets.stop()
        await stickers.stop()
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
            if desktop == nil, let cached = try await database.checkpointWithCursor("desktop") {
                desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: cached.data)
                if cloud { desktop?.surfaces = nil }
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
            if cloud, vaultsHeld == nil { vaultsHeld = try await keptVaults(database) }
            if cloud, documentsOffer == nil, let kept = try await database.checkpoint(Self.documentsOfferKey) {
                documentsOffer = ServerDocument.Offer(config: kept.value)
            }
            if cloud, !documentsRead.done, let kept = try await database.checkpoint(Self.linksKey) { links = kept.value == .bool(true) }
            if cloud, let kept = try await database.checkpoint(Self.keptContentKey) {
                keptContent.merge((kept.value.objectValue ?? [:]).compactMapValues(\.stringValue)) { held, _ in held }
            }
            if users.isEmpty, let kept = try await database.checkpoint("users"),
               let list = try? JSONDecoder().decode([Lossy<TeamUser>].self, from: JSONEncoder().encode(kept.value)) {
                users = Dictionary(list.compactMap(\.value).map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
            }
            // The automata of last time: one opened from a closed app opens as one.
            if automataListed == nil, let kept = try await database.checkpoint(Self.automataKey), kept.value.objectValue != nil { holdAutomata(Automaton.read(kept.value)) }
            // A server that had none last time (404): its chats open at once, connected or not.
            else if automataListed == nil, !automataRead.done, let kept = try await database.checkpoint(Self.automataKey), kept.value == .null { automataRead.settled = true }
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
            snapshot.error = L.native_syncEngine_couldNotOpenThis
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
                var resuming = desktop != nil && verifiedJournal != nil && streamCursor != nil
                    && streamHeard.map { ContinuousClock.now - $0 <= resumeWindow } == true
                let client = client
                let reader = UUID()
                // An agent's act in this app never waits behind the events before it.
                let events = EventStreamRace(id: reader, direct: { [clientTools] frame in
                    if ClientToolWire.isFrame(frame.event) { await clientTools.frame(frame.event, data: frame.data) }
                }) { [weak self] cursor in
                    try await EventStreamPolicy.$resetsTunnel.withValue(false) { [weak self] in
                        try await client.events(after: cursor, resetOnSilence: false, onHeartbeat: { [weak self] in
                            await self?.heartbeat(reader)
                        }, onQuiet: { [weak self] in
                            await self?.probeSilentStream(reader)
                        })
                    }
                }
                eventStream = events
                // Asked for first, so the reads beside it usually begin after
                // it and cover what came before it (`coverStream`).
                // Includes authentication, TLS, the response head and the first
                // frame. Heartbeats cannot keep a never-opened stream alive.
                timings?.begin()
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
                        timings?.finishOpening(.held)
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
                        // A Cloud resume echoes the exact cursor. An incomplete
                        // or inconsistent reply must take the repair path.
                        let matches = !cloud || (hello["gap"] == .bool(false) && streamCursor != nil && hello["cursor"]?.stringValue == streamCursor)
                        let fresh = !resuming || !matches || gap || hello["resumed"] != .bool(true)
                        // The server must explicitly confirm the cursor. A gap,
                        // refusal or change of journal requires another owner check.
                        let source = journal(daemon)
                        let same = source != nil && source == verifiedJournal
                        let continued = !fresh && same
                        timings?.finishOpening(continued ? .resumed : gap ? .gap : resuming ? .repair : .fresh)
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
                        verifiedJournal = verified || continued || (same && !cloud) ? source : nil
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
                        let coveredLists = !gap && firstListsAt != nil && firstListsAt == hello["cursor"]?.stringValue
                        if gap || (!initialListsPending && !coveredLists) { invalidateOpeningAccount() }
                        firstListsAt = nil
                        if !initialListsPending, !coveredLists {
                            readQuests()
                            readDocumentsOffer()
                        }
                        readVaults()
                        await feed.opened()
                        await lookups.opened()
                        // The documents on screen, as the chat on screen.
                        await documents.opened(hello)
                        await viewers.opened(hello)
                        await presence.opened()
                        environmentNews.opened()
                        await clientTools.opened(hello)
                        // Conversations and lists read again only for what they missed.
                        // By the hello, not `streamStart`: home's own cover has
                        // cleared that when its read already landed.
                        await spaces.externalOpened(missedBefore: continued ? nil : hello["cursor"]?.stringValue ?? "")
                        recheckOpenedSpaces()
                        if cloud { await messaging.resync(listCovered: coveredLists) }
                        if arrangementFollowing != nil { await arrangement.resync(layoutCovered: coveredLists) }
                        if widgetsFollowing != nil { await widgets.resync() }
                        if followsStickers { let stickers = stickers; Task { await stickers.resync() } }
                        if cloud { await calls.resync() }
                        for canvas in canvases.values { await canvas.resync() }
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
                    // Taken as it arrived (`EventStreamRace.direct`).
                    if ClientToolWire.isFrame(frame.event) { continue }
                    guard let event = try? JSONValue.decode(Data(frame.data.utf8)) else { continue }
                    if !accountInvalidated, let type = event["type"]?.stringValue,
                       Onboarding.refreshEvents.contains(type) || Permissions.refreshEvents.contains(where: { type == $0 || ($0.hasSuffix(".") && type.hasPrefix($0)) }) {
                        invalidateOpeningAccount()
                    }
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
                    await spaces.externalEvent(event, sidebarOnly: desktop?.sidebarOnly == true)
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
                    if arrangementFollowing != nil, ["sidebar.updated", "bot.created"].contains(event["type"]?.stringValue ?? "") { await arrangement.receive(event) }
                    if widgetsFollowing != nil, event["type"]?.stringValue == Widget.event { await widgets.receive(event) }
                    // Off the stream: the whole shelf is read again.
                    if followsStickers, let type = event["type"]?.stringValue, StickerLibrary.events.contains(type) { let stickers = stickers; Task { await stickers.receive(event) } }
                    if let type = event["type"]?.stringValue { await automataNews(type, payload: event["payload"]) }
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
                    if cloud, let type = event["type"]?.stringValue, type == Quest.event || type == AccountFeatures.updated { readQuests() }
                    if cloud, let type = event["type"]?.stringValue {
                        if type.hasPrefix("task.") || type == "agent.updated" || ServerDocument.movesAccess(type) {
                            catalogNews(type, event["payload"] ?? .null)
                        }
                        if type == AccountFeatures.updated { readDocumentsOffer() }
                        if type == "compute.nodes.updated" { readComputers() }
                        contentNews(type, event["payload"] ?? .null, generation: generation, cursor: frame.id)
                    }
                    if cloud, event["type"] == .string(AccountFeatures.updated), let list = AccountFeatures.read(event["payload"]) {
                        if featuresRead.reading { featuresRead.again = true }
                        await adopt(AccountFeatures(list))
                    }
                    if cloud, let type = event["type"]?.stringValue, Vaults.moved(type) { readVaultsSoon() }
                    // The person wrote in a chat, here or elsewhere: its notifications go.
                    if event["type"] == .string("push.notification.cleared") { client.pushClears.heard(event["payload"]) }
                    if let type = event["type"]?.stringValue, PresenceStore.events.contains(type) { await presence.receive(event) }
                    environmentNews.heard(event)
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
                    if event["type"] == .string("conversation.read.updated"),
                       (frame.id.flatMap { id in cursor.map { id <= $0 } } ?? false) == false {
                        if let id = frame.id { appliedNews.append((id, event)) }
                        readNews(event["payload"] ?? .null)
                    }
                    // The Chief of Staff renamed: said everywhere at once,
                    // ahead of the bootstrap read again for the rest of it.
                    if event["type"] == .string("bot.updated"), (frame.id.flatMap { id in cursor.map { id <= $0 } } ?? false) == false,
                       desktop?.renameChiefOfStaff(event["payload"] ?? .null) == true {
                        if let id = frame.id { appliedNews.append((id, event)) }
                        deriveSoon()
                    }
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
                              ["agent.created", "agent.removed"].contains(type) || homeEvents.contains(where: type.hasPrefix) {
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
                timings?.finishOpening(.openingFailed)
                let revokedStream = eventStream; eventStream = nil
                await revokedStream?.close()
                snapshot.live = false; snapshot.reconnecting = false
                snapshot.error = client.signsIn ? L.native_syncEngine_yourSignInTo : L.native_syncEngine_thisDeviceWasDisconnected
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
            timings?.disconnected()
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
            await clientTools.closed()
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

    /// A quiet Cloud journal can send only comments for hours. They tell
    /// us how recently the stream worked without advancing its cursor.
    private func heartbeat(_ reader: UUID) {
        if cloud, eventStream?.id == reader, snapshot.live, verified { streamHeard = .now }
    }

    /// Probe from the last safe cursor. The first valid frame wins, so
    /// a slow heartbeat never tears down an otherwise useful connection.
    private func probeSilentStream(_ reader: UUID) async {
        guard cloud, !backgrounded, verified, snapshot.live, let events = eventStream,
              events.id == reader, let probe = client.eventLiveness.probeAfter else { return }
        await events.race(after: streamCursor, within: client.eventLiveness.silence - probe)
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
        catalogChanged()
        // A send refused or unanswered before (a daemon draining for an
        // update answers every write 503) goes again now, not when the
        // backoff those failures built up, up to 30 seconds, comes round.
        messageBackoff?.cancel()
        messageRetries.removeAll()
        beginDelivery(generation)
        beginMessageDelivery(generation)
        await intents.setOnline(deliveryAllowed)
        if cloud { await messaging.setOnline(deliveryAllowed) }
        await arrangement.setOnline(deliveryAllowed)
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
    /// `urgent`: who may read what moved, so an open page may have to close:
    /// it waits for `urgentInterval` after the last read alone.
    private func scheduleReconcile(_ generation: Int, soon: Bool = true, news id: String? = nil, urgent: Bool = false) {
        if let id, let cursor, id <= cursor { return }
        if urgent, !rereadUrgent { rereadUrgent = true; rereadWait?.cancel() }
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
                        // Cut short, it is urgent since: the wait is worked out again.
                        while await waitToReread() {}
                        try Task.checkCancellation()
                    }
                    now = false
                    rereadUrgent = false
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
                    await takeInitialLists(nil)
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

    /// Whether the wait was cut short by urgent news.
    private func waitToReread() async -> Bool {
        let interval = rereadUrgent ? min(rereadInterval, Self.urgentInterval) : rereadInterval, wasUrgent = rereadUrgent
        let due = max(.now + .milliseconds(200), lastRead.map { $0 + interval } ?? .now)
        let wait = Task { _ = try? await Task.sleep(until: due, clock: .continuous) }
        rereadWait = wait
        await withTaskCancellationHandler { await wait.value } onCancel: { wait.cancel() }
        return !Task.isCancelled && rereadUrgent && !wasUrgent
    }

    /// Only the first, verified Cloud snapshot supplies these reads.
    /// Absent, malformed, or behind the live stream: use the normal GETs.
    private func takeInitialLists(_ home: DesktopBootstrap?) async {
        guard initialListsPending else { return }
        initialListsPending = false
        let cursor = home?.snapshot.cursor ?? ""
        let covers = !cursor.isEmpty && cursor >= (streamStart ?? "")
        let channels = covers ? home?.channels : nil
        let layout = covers ? home?.sidebar : nil
        if channels != nil, layout != nil, connection == nil { firstListsAt = cursor }
        if covers, !accountInvalidated, let home, home.snapshot.sidebarOnly, let user = home.owner?.stringValue {
            openingAccount = OpeningAccount(userId: user, cursor: cursor, permissions: home.permissions, onboarding: home.onboarding)
        } else {
            invalidateOpeningAccount()
        }
        // Keep the separate model picker read: its ordering comes from
        // the original bytes. These two switches use the decoded config.
        let config = covers && home?.snapshot.sidebarOnly == true ? home?.config : nil
        if !questsRead.done, !questsRead.reading {
            readQuests(offered: config.map { Quest.flagOn(config: $0) })
        }
        if !documentsRead.done, !documentsRead.reading {
            if let config { landDocumentsOffer(config) }
            else { readDocumentsOffer() }
        }
        await messaging.initialList(channels.map { .init(channels: $0, cursor: cursor) })
        await arrangement.initialLayout(layout)
    }

    private func reconcile(_ generation: Int) async throws {
        let asOf = signalled
        reads += 1
        let read = reads
        let database = try database()
        let settingRevision = await database.confirmedSettingsRevision()
        let agent = read == 1 ? openingAgent : nil
        let opening = await spaces.expectOpening(agent)
        defer { opening?.finish() }
        let (bootstrap, data) = try await client.desktopBootstrap(opening: agent)
        var desktop = bootstrap.snapshot
        // On Cloud, vaults are read on their own, rather than as Surfaces.
        if cloud { desktop.surfaces = nil }
        // What the server serves is the bootstrap's `health`, exactly
        // `GET /v0/health`: no read of its own beside it. The store hears
        // it at once: what Gen UI's actions may run.
        client.servedHealth.take(bootstrap.health, chatBootstrap: bootstrap.chatBootstrap)
        computer = Computer(health: bootstrap.health, node: bootstrap.node, owner: bootstrap.owner)
        try await takeTeammates(bootstrap.teammates)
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
        if let owner = bootstrap.owner, owner == .null || owner.stringValue != nil {
            let bound = try await database.checkpoint("owner")?.value
            if let bound, bound != owner {
                let message = L.native_syncEngine_thisConnectionBelongsTo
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
        try await database.commitData(data, cursor: desktop.cursor, named: "desktop", settings: desktop.userSettings ?? [], expectedSettingsRevision: settingRevision)
        // Before the list they came with, which may be drawn before this
        // read is through: what the person hid must not show meanwhile.
        snapshot.settings = try await database.settings()
        guard current(generation), read > adopted else { return }
        adopted = read
        if let chat = bootstrap.chat, chat.bootstrap.agent.id == agent, !desktop.cursor.isEmpty,
           chat.bootstrap.cursor == desktop.cursor, chat.history.cursor == desktop.cursor {
            opening?.yield(chat)
        }
        opening?.finish()
        clearLinks()
        covered = max(covered, asOf)
        self.desktop = self.desktop.map { AgentUpdate.keepingNewer(desktop, than: $0) } ?? desktop
        appliedNews.removeAll { $0.id <= desktop.cursor }
        for news in appliedNews {
            switch news.event["type"] {
            case .string("bot.updated"): _ = self.desktop!.renameChiefOfStaff(news.event["payload"] ?? .null)
            case .string("conversation.read.updated"): readNews(news.event["payload"] ?? .null)
            default: _ = HomeEvent.apply(news.event, to: &self.desktop!)
            }
        }
        agentIndex = nil
        cursor = desktop.cursor
        await takeInitialLists(bootstrap)
        guard current(generation), read == adopted else { return }
        await feed.bootstrap(unread: desktop.feedUnread, highlights: desktop.feedHighlightsUnread, cursor: desktop.cursor, capabilities: FeedCapabilities(health: bootstrap.health ?? .object([:])))
        if !verified {
            verified = true
            if snapshot.live {
                verifiedJournal = journal(streamDaemon)
                if !cloud { snapshot.syncing = false }
            }
            accountWaiter?.finish()
            await allowDelivery(generation)
        }
        coverStream(generation)
        // This read began after these were taken, so it has them.
        if settling.contains(where: { $0.read < read }) {
            settling.removeAll { $0.read < read }
            await layIntents()
        }
        derive()
        deriveDirectory()
        readShares()
        if !automataRead.done { readAutomata() }
        if !questsRead.done, !questsRead.reading { readQuests() }
        if !vaultsRead.reading, !vaultsRead.done || client.servesVaults != (vaultsHeld != nil) { readVaults() }
        if documentsRead.done { readComputers() } else if !documentsRead.reading { readDocumentsOffer() }
        checkKeptContent()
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

    // MARK: Quests

    /// Reads whether the server has quests on (`GET /v0/config`) and, if
    /// it does, every quest (`GET /v0/quests`). A read that fails keeps
    /// what was read; a flag found off takes them all away.
    private func readQuests(offered: Bool? = nil) {
        guard cloud, !stopped else { return }
        guard !questsRead.reading else { questsRead.again = true; return }
        questsRead.reading = true
        questsRead.again = false
        let client = client
        Task {
            var read: [Quest]?
            do {
                let on: Bool
                if let offered { on = offered } else { on = try await client.questsOffered() }
                // The page is there while its list is on its way.
                self.landQuestsOffer(on)
                if on { read = try await client.quests() }
            } catch {}
            self.landQuests(read)
        }
    }

    private func landQuestsOffer(_ on: Bool) {
        guard !stopped else { return }
        if !on { questsRead.done = true }
        guard on != questsOn else { return }
        questsOn = on
        if !on {
            quests = nil
            questsMissed = false
        }
        derive()
    }

    private func landQuests(_ read: [Quest]?) {
        let again = questsRead.again
        questsRead.reading = false
        questsRead.again = false
        // News came while it was on its way: what it read may be older.
        if again { readQuests(); return }
        guard questsOn, !stopped else { return }
        if read != nil { questsRead.done = true }
        let next = read ?? quests, missed = next == nil
        guard next != quests || missed != questsMissed else { return }
        let left = Set((quests ?? []).map(\.id)).subtracting((next ?? []).map(\.id))
        quests = next
        questsMissed = missed
        derive()
        // One no longer listed is archived, or out of the person's reach:
        // where it is open or kept here, the server says which.
        for ref in keptContent.keys.compactMap(ServerDocument.Ref.init) where ref.kind == .quest && left.contains(ref.id) {
            contentSettled.remove(ref)
            checkContent(ref)
        }
    }

    /// The person asked for the quests again, none having been read.
    public func retryQuests() {
        if questsMissed {
            questsMissed = false
            derive()
        }
        readQuests()
    }

    // MARK: Vaults

    /// What starts an event home is read again for. A cluster's `surface.*`
    /// are for older apps.
    private nonisolated var homeEvents: [String] { ["project.", "workspace.", "bot.", "task."] + (cloud ? [] : ["surface."]) }

    /// The vaults of last time. A phone that kept them as Surfaces, before
    /// it read them on their own, still has them in its kept bootstrap:
    /// they are there offline until the first read.
    private func keptVaults(_ database: SyncStorage) async throws -> [AgentWire.Vault]? {
        if let kept = try await database.checkpoint(Vaults.resource) { return AgentWire.Vault.list(kept.value) }
        struct Kept: Decodable { let surfaces: [JSONValue]? }
        guard let data = try await database.checkpointData("desktop"),
              let surfaces = try JSONDecoder().decode(Kept.self, from: data).surfaces else { return nil }
        let vaults = JSONValue.array(surfaces.filter { $0["type"]?.stringValue == "vault" })
        try await database.commit(.init(value: vaults, cursor: nil), named: Vaults.resource)
        return AgentWire.Vault.list(vaults)
    }

    /// Reads the vaults again. A read that fails keeps what was read; one
    /// finding that the server has none takes them all away.
    private func readVaults() {
        guard cloud, !stopped else { return }
        guard !vaultsRead.reading else { vaultsRead.again = true; return }
        vaultsRead.reading = true
        vaultsRead.again = false
        let client = client
        Task {
            var read: [AgentWire.Vault]?? = nil
            do { read = .some(try await client.vaults()) } catch {}
            await self.landVaults(read)
        }
    }

    /// `readVaults` once a burst of news is over: a policy or a team changed
    /// for many says so many times.
    private func readVaultsSoon() {
        vaultsReadSoon?.cancel()
        vaultsReadSoon = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            await self?.readVaults()
        }
    }

    /// The vaults as the server last listed them, now and after each read
    /// (nil where it has none); read now where they weren't yet.
    public func vaultLists() -> AsyncStream<[AgentWire.Vault]?> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: [AgentWire.Vault]?.self, bufferingPolicy: .bufferingNewest(1))
        vaultFollowers[id] = continuation
        continuation.onTermination = { [weak self] _ in Task { await self?.unfollowVaults(id) } }
        if vaultsRead.done {
            continuation.yield(vaultsHeld)
        } else if !vaultsRead.reading, !(initialListsPending && running) {
            // The first hello asks as well. Until then a read would wait
            // for home's health and be invalidated before it even starts.
            readVaults()
        }
        return stream
    }

    private func unfollowVaults(_ id: UUID) { vaultFollowers[id] = nil }

    /// The vaults last listed; throws while none were read.
    func listedVaults() throws -> [AgentWire.Vault]? {
        guard vaultsRead.done else { throw URLError(.notConnectedToInternet) }
        return vaultsHeld
    }

    private func landVaults(_ read: [AgentWire.Vault]??) async {
        let again = vaultsRead.again
        vaultsRead.reading = false
        vaultsRead.again = false
        // News came while it was on its way: what it read may be older.
        if again { readVaults(); return }
        guard let read, !stopped else { return }
        vaultsRead.done = true
        let before = Set((vaultsHeld ?? []).map(\.id))
        await holdVaults(read)
        // A server without vaults for now took no one's access away.
        guard let read, !stopped else { return }
        let listed = Set(read.map(\.id))
        // A vault the person lost keeps nothing on the phone but what they
        // were sending it; the sidebar's place for it is the server's.
        await vaults.access(lost: before.subtracting(listed), gained: listed.subtracting(before))
        try? await database().forgetVaults(except: listed)
        // Its pictures, recordings and documents opened here too.
        guard let media else { return }
        for id in media.vaults().subtracting(listed) { await MediaLibrary.forget(.vault(id), in: media) }
    }

    private func holdVaults(_ vaults: [AgentWire.Vault]?) async {
        guard vaults != vaultsHeld else { return sayVaults() }
        vaultsHeld = vaults
        let kept = vaults.flatMap { try? JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode($0)) } ?? .null
        try? await database().commit(.init(value: kept, cursor: nil), named: Vaults.resource)
        derive()
        deriveDirectory()
        sayVaults()
    }

    private func sayVaults() {
        guard vaultsRead.done else { return }
        for follower in vaultFollowers.values { follower.yield(vaultsHeld) }
    }

    /// Renames a vault for everyone. A cluster's takes the name here at
    /// once; a Happy Agent's is a Surface.
    public func renameVault(_ id: String, name: String) async throws {
        guard cloud else { return try await renameSurface(id, name: name) }
        try await client.renameVault(id, name: name)
        guard !stopped, let index = vaultsHeld?.firstIndex(where: { $0.id == id }), var vaults = vaultsHeld else { return }
        vaults[index].name = name
        await holdVaults(vaults)
    }

    // MARK: Documents and todo lists

    /// Reads whether the server has them on, and which kinds it makes. A
    /// read that fails keeps what was read; a flag found off shows each as
    /// the plain task it is, and deletes nothing.
    private func readDocumentsOffer() {
        guard cloud, !stopped else { return }
        guard !documentsRead.reading else { documentsRead.again = true; return }
        documentsRead.reading = true
        documentsRead.again = false
        let client = client
        Task { await self.landDocumentsOffer(try? await client.serverConfig()) }
    }

    private func landDocumentsOffer(_ config: JSONValue?) {
        let again = documentsRead.again
        documentsRead.reading = false
        // News came while it was on its way: what it read may be older.
        if again { readDocumentsOffer(); return }
        guard let config, !stopped else { return }
        documentsRead.done = true
        landLinks(PlaceLink.flagOn(config: config))
        let read = ServerDocument.Offer(config: config)
        guard read != documentsOffer else { return }
        documentsOffer = read
        derive()
        Task { try? await keepResource(Self.documentsOfferKey, value: read.kept) }
    }

    private func landLinks(_ on: Bool) {
        if on != links {
            links = on
            computers = nil
            derive()
            Task { try? await keepResource(Self.linksKey, value: .bool(on)) }
        }
        readComputers()
    }

    /// Reads the computers the person can see, whose names their links say;
    /// a read that fails keeps what was read.
    private func readComputers() {
        guard links, !stopped else { return }
        let client = client
        Task {
            guard let read = try? await client.computers() else { return }
            self.landComputers(Dictionary(read.map { ($0.id, $0.displayName) }, uniquingKeysWith: { first, _ in first }))
        }
    }

    private func landComputers(_ read: [String: String]) {
        guard links, !stopped, read != computers else { return }
        computers = read
        derive()
    }

    /// The content of `ref` is shown here: from now on the phone may hold
    /// it, and its conversation, until the person may no longer read it.
    public func contentOpened(_ ref: ServerDocument.Ref) async {
        guard !stopped else { return }
        lostContent.remove(ref.id)
        contentSettled.remove(ref)
        guard keptContent[ref.key] == nil else { return }
        keptContent[ref.key] = snapshot.content(ref.id).map { $0.isPlaceholder ? "" : $0.label } ?? ""
        await saveKeptContent()
    }

    /// `ref` holds something of a type made after this app: its task is
    /// shown as a plain one, for as long as the app runs.
    public func contentUnknown(_ ref: ServerDocument.Ref) {
        guard !stopped, plainContent.insert(ref).inserted else { return }
        derive()
    }

    private func saveKeptContent() async {
        try? await keepResource(Self.keptContentKey, value: .object(keptContent.mapValues(JSONValue.string)))
    }

    /// What an event may have moved of who reads what is kept here: a task
    /// that left the person's reach is asked for at once; after a change of
    /// policies or teams home is read again, and what it no longer has is.
    private func contentNews(_ type: String, _ payload: JSONValue, generation: Int, cursor: String?) {
        guard !keptContent.isEmpty || documentsOffer?.shown.isEmpty == false else { return }
        if ServerDocument.movesAccess(type) {
            contentSettled.removeAll()
            return scheduleReconcile(generation, news: cursor, urgent: true)
        }
        let taskId: String? = switch type {
        case "task.removed", "task.deleted": payload["taskId"]?.stringValue
        case "task.left": payload["membership"]?["taskId"]?.stringValue
        case "task.updated" where payload["changes"]?["private"] == .bool(true): payload["taskId"]?.stringValue
        default: nil
        }
        guard let taskId else { return }
        guard let task = desktop?.tasks?.first(where: { $0.id == taskId }) else {
            // A task home doesn't hold: opened before home was read, or
            // archived. It may be any of those kept here that home doesn't.
            let listed = Set((desktop?.tasks ?? []).compactMap { $0.agent?.id })
            for ref in keptContent.keys.compactMap(ServerDocument.Ref.init) where !listed.contains(ref.id) {
                contentSettled.remove(ref)
                checkContent(ref)
            }
            return
        }
        guard let ref = task.document else { return }
        contentSettled.remove(ref)
        if keptContent[ref.key] != nil { checkContent(ref) }
    }

    /// What is kept and home no longer lists: the server is asked for each.
    private func checkKeptContent() {
        guard let desktop, !keptContent.isEmpty || !lostContent.isEmpty else { return }
        let listed = Set((desktop.tasks ?? []).compactMap { $0.agent?.id })
        // Shared with them again.
        if !lostContent.isDisjoint(with: listed) { lostContent.subtract(listed); derive() }
        for ref in keptContent.keys.compactMap(ServerDocument.Ref.init) where !listed.contains(ref.id) && !contentSettled.contains(ref) { checkContent(ref) }
    }

    /// Asks the server whether the person may still read `ref`'s task: its
    /// 404, or 403 `no_access`, is the end of it here. Asked by a screen on one that was refused
    /// or that home doesn't list too.
    public func checkContent(_ ref: ServerDocument.Ref) {
        guard !stopped else { return }
        guard contentAsking[ref] == nil else { contentAsking[ref] = true; return }
        contentAsking[ref] = false
        let client = client
        Task {
            var gone: Bool?
            do {
                _ = try await client.agent(ref.id)
                gone = false
            } catch AgentClientError.status(404, _, _) {
                gone = true
            } catch AgentClientError.status(403, code: "no_access", _) {
                // A task that is neither private nor a draft, which the
                // policies no longer let the person read: it exists, not for them.
                gone = true
            } catch {}
            await self.contentAnswered(ref, gone: gone)
        }
    }

    private func contentAnswered(_ ref: ServerDocument.Ref, gone: Bool?) async {
        // Asked again meanwhile: that answer may be older than why.
        if contentAsking.removeValue(forKey: ref) == true { return checkContent(ref) }
        switch gone {
        case true: await loseContent(ref)
        case false: contentSettled.insert(ref)
        case nil: break
        }
    }

    /// Out of the person's reach: nothing of its content or its
    /// conversation stays on the phone.
    private func loseContent(_ ref: ServerDocument.Ref) async {
        guard !stopped else { return }
        lostContent.insert(ref.id)
        // Home may still hold it: the event that took it away names only
        // the person's membership.
        desktop?.tasks?.removeAll { $0.agent?.id == ref.id }
        agentIndex = nil
        derive()
        scheduleReconcile(generation)
        switch ref.kind {
        case .document: await documents.lost(ref.key)
        case .todoList: await todos.lost(ref.key)
        // All of it is its task's, and its conversation goes below.
        case .quest: break
        case .artifact:
            let source = ArtifactSource.task(ref.id)
            client.pageModes.forget(source)
            await client.actionSubmissions.forget(source)
            if let media { await MediaLibrary.forget(.taskArtifact(ref.id), in: media) }
        }
        guard !stopped else { return }
        try? await database().forgetConversation("conversation:\(ref.id)")
        if let media { await MediaLibrary.forget(.conversation(ref.id), in: media) }
        // Last: until all of it went, the next launch tries again.
        guard lostContent.contains(ref.id), keptContent.removeValue(forKey: ref.key) != nil else { return }
        await saveKeptContent()
    }

    /// Changes that will never be saved, for whoever tells the person.
    func tellUnsaved(_ edits: UnsavedEdits) {
        guard !stopped else { return }
        var edits = edits
        if edits.title.isEmpty {
            let row = snapshot.content(edits.ref.id)
            edits.title = row.map { $0.isPlaceholder ? "" : $0.label } ?? keptContent[edits.ref.key] ?? ""
        }
        unsavedEdits = UnsavedEdits.adding(edits, to: unsavedEdits)
        derive()
        // What the person may do with it changed: home says what it is now,
        // and the page stops taking words that would be refused too.
        scheduleReconcile(generation, urgent: true)
    }

    /// The person was told of `edits`. What is still to be told.
    @discardableResult
    public func dismissUnsavedEdits(_ edits: UnsavedEdits) -> [UnsavedEdits] {
        let left = UnsavedEdits.dropping(edits, from: unsavedEdits)
        guard left != unsavedEdits else { return left }
        unsavedEdits = left
        derive()
        return left
    }

    /// The person visited `key` (`task:<id>`, `channel:<id>`, `project:<id>`,
    /// `nav:plugins`, `artifact:<id>` …), however it was opened: its row,
    /// search, a link, a notification. The server adds it to the sidebar
    /// where it stands nowhere (`SidebarArrangement.visit`). Every screen
    /// that shows such a thing says so as it appears (`SidebarVisits`).
    /// Made before the layout is followed (a notification at launch), it
    /// waits in the store until it can be sent.
    public func visited(_ key: String) {
        guard !stopped else { return }
        let arrangement = arrangement
        Task { await arrangement.visit(key) }
    }

    /// The person visited a conversation: the item of the bot, task or
    /// automaton home lists it as, else the agent itself.
    public func visitedConversation(_ agentId: String) {
        // Home isn't read yet (a notification at launch): told once it is.
        guard snapshot.loaded else {
            if !conversationsVisited.contains(agentId) { conversationsVisited.append(agentId) }
            return
        }
        // Its own row first: a Surface kept for a bot or task names its conversation too.
        let items = snapshot.allRows.filter { $0.depth == 0 && $0.agentId == agentId }.compactMap(SidebarArrangementRows.item)
        // Else the server makes the agent the item it is (a subtask's, or a root's own).
        visited(items.first { !$0.hasPrefix("surface:") } ?? items.first ?? "agent:\(agentId)")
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

    /// Keep the unjoined directory only while Search is open. A nil
    /// result drops the previous rows immediately on a change of access.
    public func taskCatalogUpdates() -> AsyncStream<[Row]?> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: [Row]?.self, bufferingPolicy: .bufferingNewest(1))
        guard cloud, !stopped else { continuation.finish(); return stream }
        catalogListeners[id] = continuation
        continuation.onTermination = { [weak self] _ in Task { await self?.removeCatalogListener(id) } }
        if let catalogRows { continuation.yield(catalogRows) }
        else if catalogRead == nil { readCatalog() }
        return stream
    }

    private func removeCatalogListener(_ id: UUID) {
        catalogListeners[id] = nil
        if catalogListeners.isEmpty { clearCatalog() }
    }

    private func clearCatalog() {
        catalogRead?.cancel()
        catalogRead = nil
        catalogRows = nil
        catalogNames.removeAll()
        catalogActivity.removeAll()
        catalogBatch?.cancel()
        catalogBatch = nil
    }

    private func catalogChanged() {
        guard !catalogListeners.isEmpty else { return }
        clearCatalog()
        for listener in catalogListeners.values { listener.yield(nil) }
        readCatalog(afterChanges: true)
    }

    private func readCatalog(afterChanges: Bool = false) {
        struct Catalog: Decodable, Sendable {
            let tasks: [DesktopSnapshot.Owner]
            let memberships: [DesktopSnapshot.Membership]
        }
        guard verified, !stopped, desktop?.sidebarOnly == true else { return }
        let generation = generation
        catalogRead = Task {
            if afterChanges {
                do { try await Task.sleep(for: .milliseconds(150)) } catch { return }
            }
            let catalog = try? await client.decode(Catalog.self, "GET", "/v0/tasks?scope=all&view=unjoined")
            guard !Task.isCancelled else { return }
            catalogRead = nil
            guard let catalog, current(generation), var browse = desktop, browse.sidebarOnly else { return }
            browse.tasks = catalog.tasks
            browse.taskMemberships = catalog.memberships
            catalogRows = SidebarRows.unjoinedTasks(browse, shown: documentsOffer?.shown ?? [])
            publishCatalog(initial: true)
        }
    }

    /// Apply the common edits even during a read. An event alone can
    /// never add a row. Membership or structural changes check access again.
    private func catalogNews(_ type: String, _ payload: JSONValue) {
        guard desktop?.sidebarOnly == true else { return }
        let changes = payload["changes"]?.objectValue
        if type == "agent.updated" {
            guard !catalogListeners.isEmpty, let changes else { return }
            if changes["archivedAt"] != nil || changes["archivingAt"] != nil || !AgentUpdate.structural.isDisjoint(with: changes.keys) {
                catalogChanged()
                return
            }
            guard let id = payload["agentId"]?.stringValue, let time = changes["lastActivityAt"]?.numberValue else { return }
            catalogActivity[id] = time
        } else if type == "task.updated", let changes, changes.keys.allSatisfy(HomeEvent.presentationFields.contains) {
            guard !catalogListeners.isEmpty else { return }
            if changes["avatar"] != nil || changes["about"] != nil {
                catalogChanged()
                return
            }
            guard let id = payload["taskId"]?.stringValue, let name = changes["name"]?.stringValue else { return }
            catalogNames[id] = name
        } else {
            guard type != "task.reordered" else { return }
            clearLinks()
            catalogChanged()
            return
        }
        guard catalogRows != nil, catalogBatch == nil else { return }
        catalogBatch = Task {
            do { try await Task.sleep(for: .milliseconds(150)) } catch { return }
            catalogBatch = nil
            publishCatalog(initial: false)
        }
    }

    private func publishCatalog(initial: Bool) {
        guard var rows = catalogRows else { return }
        var changed = initial
        for index in rows.indices {
            if let id = rows[index].targetId, let name = catalogNames[id], rows[index].label != name {
                rows[index].label = name
                changed = true
            }
            if let id = rows[index].agentId, let time = catalogActivity[id], time > (rows[index].activityTime ?? 0) {
                rows[index].activityTime = time
                changed = true
            }
        }
        catalogNames.removeAll()
        catalogActivity.removeAll()
        guard changed else { return }
        catalogRows = rows
        for listener in catalogListeners.values { listener.yield(rows) }
    }

    /// `teammates()`, or the ones kept from the last time where this engine
    /// hasn't run: nothing is asked or started.
    public func keptTeammates() async -> [String: TeamUser] {
        if !users.isEmpty { return users }
        guard let kept = try? await database().checkpoint("users"),
              let list = try? JSONDecoder().decode([Lossy<TeamUser>].self, from: JSONEncoder().encode(kept.value)) else { return [:] }
        return Dictionary(list.compactMap(\.value).map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    }

    /// The bootstrap's `teammates`, kept for the next launch: names and
    /// pictures for the tasks' authors. Standalone, it sends none.
    private func takeTeammates(_ list: [TeamUser]) async throws {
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
        let item = SpaceApp.Opened(id: edition.space.id, title: edition.space.title, preview: preview, icon: edition.space.icon, editable: edition.space.managed)
        if restoring {
            guard let viewer else { return }
            openedSpaces.restore(item, viewer: viewer)
            guard openedSpaces.items != old else { return }
        } else {
            openedSpaces.open(item, viewer: viewer)
            // Opened from elsewhere: it joins the shown space's recents.
            visited("space:\(item.id)")
        }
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
            snapshot.allRows = overlay.apply(SidebarRows.make(desktop, settings: snapshot.settings, users: users, feed: feedRow, openedSpaces: openedSpaces.items, plugins: plugins, pipelines: pipelines && features.available(AccountFeatures.pipelines), automations: automataListed != nil, widgets: widgetsState != nil,
                                                              handbook: desktop.health?.supports(Handbook.capability) == true,
                                                              memory: cloud && features.available(AccountFeatures.memory), files: desktop.health?.supports(cloud ? Vaults.capability : Files.capability) == true,
                                                              messaging: messagingRows(me: desktop.profile?.userId), brought: overlay.brought, shares: sharesShown,
                                                              quests: questsOn, shown: documentsOffer?.shown ?? []))
            recentAgents = SidebarRows.recentAgents(desktop, brought: overlay.brought)
            unreadTasks = Set((desktop.taskMemberships ?? []).filter { $0.unread != nil }.map(\.taskId))
            agentRows = [:]
            let faces = Dictionary((automataListed ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            for index in snapshot.allRows.indices {
                // A shared automaton's row wears its face, where it has one of its own.
                if snapshot.allRows[index].targetKind == "automaton", let automaton = snapshot.allRows[index].targetId.flatMap({ faces[$0] }), automaton.avatarPath != nil {
                    snapshot.allRows[index].mark = automaton.mark
                    snapshot.allRows[index].avatarPick = automaton.pick
                    snapshot.allRows[index].ownIcon = true
                }
                if snapshot.allRows[index].targetKind == "automaton", let automaton = snapshot.allRows[index].targetId.flatMap({ faces[$0] }) {
                    snapshot.allRows[index].canEdit = automaton.canEdit
                    snapshot.allRows[index].canRename = automaton.canRename == true
                }
                snapshot.allRows[index].lineChanges = snapshot.allRows[index].workspaceId.flatMap { gitSnapshots[$0]?.visible } ?? taskLines.changes(for: snapshot.allRows[index])
                if SidebarRows.drawsAgent(snapshot.allRows[index]), let agentId = snapshot.allRows[index].agentId { agentRows[agentId, default: []].append(index) }
            }
            snapshot.rows = Rows.visible(snapshot.allRows)
            if !conversationsVisited.isEmpty {
                let visited = conversationsVisited
                conversationsVisited = []
                for agentId in visited { visitedConversation(agentId) }
            }
            followArrangement(desktop.health?.supports(SidebarArrangementStore.capability) == true)
            followWidgets(desktop.health?.supports(Widget.capability) == true)
            snapshot.widgets = widgetsState
            followStickers(desktop.health?.supports(StickerLibrary.capability) == true)
            arrange()
            snapshot.unjoinedTasks = SidebarRows.unjoinedTasks(desktop, shown: documentsOffer?.shown ?? [])
            snapshot.archivingTasks = Set((desktop.tasks ?? []).filter(\.isArchiving).map(\.id))
            snapshot.botKinds = desktop.bots?.contains { $0.kind != nil } == true
            snapshot.chiefOfStaffName = desktop.chiefOfStaffName
            snapshot.questsOn = questsOn
            snapshot.quests = quests
            snapshot.questsMissed = questsMissed
            for row in snapshot.allRows {
                // What it was called, for what is said of it once it is gone.
                if let ref = row.about, !row.isPlaceholder, keptContent[ref.key] != nil { keptContent[ref.key] = row.label }
            }
            snapshot.documents = documentsOffer
            snapshot.links = links
            snapshot.computers = computers
            snapshot.lostContent = lostContent
            snapshot.plainContent = plainContent
            snapshot.unsavedEdits = unsavedEdits
            snapshot.hidesSubtasksServed = desktop.hidesSubtasksServed
            sayActivity(desktop.health?.supports("viewersPresence") == true, deviceId: desktop.health?.supports(UserLocation.capability) == true)
            serveClientTools(desktop.health?.supports(ClientToolWire.capability) == true)
            snapshot.capabilities = Set((desktop.health?.capabilities ?? [:]).filter(\.value).map(\.key))
            snapshot.agentVersion = desktop.health?.agentVersion
            snapshot.shares = sharesShown
            snapshot.automata = automataHeld
            snapshot.automataListed = automataListed
            snapshot.automataArchived = automataArchived
            snapshot.automataSettled = automataRead.settled
            shownRows = Dictionary(snapshot.rows.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { first, _ in first })
            snapshot.userId = desktop.profile?.userId
            snapshot.profilePhoto = desktop.profile?.photo?.thumbhash
        }
        shareDirectory()
        if publishing { publish() }
    }

    /// Whether the server takes that the person is in the app
    /// (`ViewerActivity`), and on which device.
    private func sayActivity(_ served: Bool, deviceId: Bool) {
        guard served != saysActivity || deviceId != saysDeviceId else { return }
        saysActivity = served
        saysDeviceId = deviceId
        Task { await viewers.setTakesActivity(saysActivity, deviceId: saysDeviceId) }
    }

    private func serveClientTools(_ served: Bool) {
        guard served != servesClientTools else { return }
        servesClientTools = served
        Task { await clientTools.serve(servesClientTools) }
    }

    /// The bots, tasks and vaults (a Happy Agent's Surfaces) to `spaces`, which names and opens
    /// what messages refer to: on a daemon without the sidebar document
    /// it reads none of them itself.
    private func shareDirectory() {
        guard let desktop else { return }
        let owners = (desktop.bots ?? []) + (desktop.tasks ?? [])
        let listed = cloud ? (vaultsHeld ?? []).map(\.record)
            : (desktop.surfaces ?? []).map { AgentWire.Surface(id: $0.id, type: $0.type, name: $0.name, access: $0.access) }
        guard shared?.owners != owners || shared?.listed != listed else { return }
        shared = (owners, listed)
        let encoder = JSONEncoder()
        let json = owners.compactMap { owner in (try? encoder.encode(owner)).flatMap { try? JSONValue.decode($0) } }
        let bots = Set((desktop.bots ?? []).compactMap { $0.agent?.id })
        let previous = sharing
        let spaces = spaces
        sharing = Task {
            await previous?.value
            await spaces.externalDirectory(owners: json, surfaces: listed, bots: bots)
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
                if was.archived != now.archived || was.about != now.about { return deriveSoon() }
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
                snapshot.allRows[index] = row
                if let shown = shownRows[row.id], snapshot.rows.indices.contains(shown), snapshot.rows[shown].id == row.id { snapshot.rows[shown] = row }
                redrawn = true
            }
        }
        if redrawn {
            arrange()
            publish(rowsMoved: false)
        }
    }

    /// `rowsMoved`: rows may have come or gone, so the workspaces whose
    /// line counts are followed are looked at again.
    private func publish(rowsMoved: Bool = true) {
        if cloud, snapshot.live, snapshot.loaded, !snapshot.syncing, deliveryAllowed { timings?.ready() }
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

    // MARK: The new sidebar

    /// Follows the layout while the server keeps one, and stops when it no
    /// longer says it does: home draws its old list again.
    private func followArrangement(_ served: Bool) {
        if served, arrangementFollowing == nil, !stopped {
            let arrangement = arrangement
            let online = deliveryAllowed
            arrangementFollowing = Task { [weak self] in
                await arrangement.start()
                await arrangement.setOnline(online)
                for await state in await arrangement.states() {
                    guard let self else { return }
                    await self.arrangementChanged(state)
                }
            }
        } else if !served, let following = arrangementFollowing {
            following.cancel()
            arrangementFollowing = nil
            arrangementState = nil
            let arrangement = arrangement
            Task { await arrangement.stop() }
        }
    }

    private func arrangementChanged(_ state: SidebarArrangementStore.State) {
        guard arrangementFollowing != nil, state != arrangementState else { return }
        arrangementState = state
        // The server has them seen now: nothing more to hold.
        sharesSeenHere = sharesSeenHere.filter { item in state.shared[item.key]?.new == true || sharesHeld.contains { $0.item == item && $0.new } }
        arrange()
        publish()
    }

    /// The shown space's rows from home's, once the layout is known.
    private func arrange() {
        guard arrangementFollowing != nil, let state = arrangementState, state.loaded else {
            snapshot.arranged = nil
            snapshot.arrangement = nil
            return
        }
        snapshot.arrangement = state
        // Shared items are marked from the layout's own entries (`shared`).
        let placeable = WidgetRows.inserting(widgetsState?.widgets ?? [], into: snapshot.allRows)
        let shared = SidebarArrangementRows.sharing(placeable, shared: state.shared, users: users, automata: automataHeld, seen: Set(sharesSeenHere.map(\.key)))
        // What the layout places that home lists nowhere else: drawn once known.
        let things = placedThings(state.space, folders: state.spaceFolders)
        lookUpPlaced(SidebarPlacedItems.missing(shared, space: state.space, things: things, folders: state.spaceFolders))
        let rows = SidebarPlacedItems.adding(shared, space: state.space, things: things, servesSpaces: servesSpaces, folders: state.spaceFolders)
        let made = SidebarArrangementRows.make(rows, space: state.space, heading: state.spaces.count > 1 ? state.space.name : nil,
                                               folders: state.folders, collapsed: state.collapsed, madeAs: state.madeAs)
        // A folder's row is drawn by `make`: shared, it is marked as any is.
        snapshot.arranged = Rows.visible(SidebarArrangementRows.marking(made, shared: state.shared, users: users, automata: automataHeld,
                                                                        seen: Set(sharesSeenHere.map(\.key))))
    }

    /// The placed artifacts, vaults and Surfaces home already knows, over what was read for the rest.
    private func placedThings(_ space: SidebarArrangement.Space, folders: [SidebarArrangement.Folder]) -> [String: SidebarPlacedItems.Thing] {
        var things = placedRead
        let placed = SidebarPlacedItems.placed(space, folders: folders)
        let artifacts = Dictionary(artifactItems.filter { !$0.deleted }.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let vaults = Dictionary((vaultsHeld ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let surfaces = Dictionary((desktop?.surfaces ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        for item in placed {
            let id = SidebarPlacedItems.id(item)
            if item.hasPrefix("artifact:"), let artifact = artifacts[id] {
                things[item] = .artifact(title: artifact.title, type: artifact.type)
            } else if item.hasPrefix(Vaults.itemPrefix), let vault = vaults[id] {
                things[item] = .vault(vault)
            } else if item.hasPrefix("surface:"), let surface = surfaces[id], let desktop {
                // As home draws one the person is in: its chat, or what it was kept for.
                let row = SidebarRows.surfaceRow(surface, desktop: desktop)
                things[item] = .surface(AgentWire.Surface(id: surface.id, type: surface.type, name: surface.name, access: surface.access),
                                        agentId: row.agentId, artifactId: row.artifactId)
            }
        }
        if links { for link in arrangementState?.links ?? [] { things["link:\(link.id)"] = SidebarPlacedItems.link(link, computers: computers) } }
        return things
    }

    /// Reads, once each, the placed items home doesn't know: one that
    /// can't be read is not drawn.
    private func lookUpPlaced(_ items: [String]) {
        let wanted = items.filter { !placedAsked.contains($0) }
        guard !wanted.isEmpty, !stopped else { return }
        placedAsked.formUnion(wanted)
        let client = client
        for item in wanted {
            Task { [weak self] in
                let thing = await Self.lookUp(item, client: client)
                await self?.landPlaced(item, thing)
            }
        }
    }

    private static func lookUp(_ item: String, client: AgentClient) async -> SidebarPlacedItems.Thing? {
        let id = SidebarPlacedItems.id(item)
        if item.hasPrefix("artifact:") {
            guard let object = try? await client.artifact(.catalog(id)), case .active(let title, let type, _) = References.artifact(object) else { return nil }
            return .artifact(title: title, type: type)
        }
        if item.hasPrefix("surface:") {
            guard let surface = try? await client.surface(id) else { return nil }
            return .surface(surface)
        }
        if item.hasPrefix("agent:") {
            guard let agent = try? await client.agent(id) else { return nil }
            return .agent(title: agent.title ?? "")
        }
        return nil
    }

    private func landPlaced(_ item: String, _ thing: SidebarPlacedItems.Thing?) {
        guard let thing, !stopped, placedRead[item] != thing else { return }
        placedRead[item] = thing
        arrange()
        publish()
    }

    /// Renames a Surface for everyone. One the person is in is read again
    /// by its event; one only placed in the sidebar was read once, so its
    /// row takes the name here.
    private func renameSurface(_ id: String, name: String) async throws {
        try await client.renameSurface(id, name: name)
        let item = "surface:\(id)"
        guard !stopped, case .surface(var surface, let agentId, let artifactId)? = placedRead[item] else { return }
        surface.name = name
        landPlaced(item, .surface(surface, agentId: agentId, artifactId: artifactId))
    }

    // MARK: Widgets

    /// Follows the widgets while the server keeps them, and forgets them
    /// when it no longer says it does.
    private func followWidgets(_ served: Bool) {
        if served, widgetsFollowing == nil, !stopped {
            let widgets = widgets
            widgetsFollowing = Task { [weak self] in
                let states = await widgets.states()
                await widgets.start()
                for await state in states {
                    guard let self else { return }
                    await self.widgetsChanged(state)
                }
            }
        } else if !served, let following = widgetsFollowing {
            following.cancel()
            widgetsFollowing = nil
            widgetsState = nil
            let widgets = widgets
            Task { await widgets.stop() }
        }
    }

    private func widgetsChanged(_ state: WidgetLibrary.State) {
        guard widgetsFollowing != nil, state != widgetsState else { return }
        widgetsState = state
        derive()
    }

    // MARK: Stickers

    /// Home draws none of them, so nothing here is derived again: the
    /// picker follows the library itself.
    private func followStickers(_ served: Bool) {
        guard served != followsStickers, !(served && stopped) else { return }
        followsStickers = served
        let stickers = stickers
        Task { if served { await stickers.start() } else { await stickers.stop() } }
    }

    // MARK: Messaging

    /// Home's Channels and Direct messages follow the messaging list: a
    /// state that changes no row draws nothing.
    private func followMessaging() async {
        guard messagingFollowing == nil else { return }
        await messaging.start(awaitingHome: initialListsPending)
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
        // The public channels too, once messaging is there: links to them read as "#name".
        if state.available, !messagingState.available { Task { [messaging] in await messaging.readPublic() } }
        let names = MessagingRules.channelNames(state)
        if names != MessagingRules.channelNames(messagingState) { Task { [spaces] in await spaces.setChannels(names) } }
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
        // A placed artifact is named from the catalog.
        if arrangementState?.spaces.contains(where: { SidebarPlacedItems.placed($0).contains { $0.hasPrefix("artifact:") } }) == true {
            arrange()
            publish()
        }
        if deriveDirectory() { await wantReferences() }
    }

    /// Makes the directory again from what it is made of; whether it
    /// changed, which only then reaches anyone.
    @discardableResult
    private func deriveDirectory() -> Bool {
        let next = FeedDirectory.make(desktop: desktop, vaults: vaultsHeld, users: users, artifacts: artifactItems, found: found, titles: overlay.titles)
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
        return try? await intents.enqueue(.reorder, target: move.id, value: .object(["kind": .string(move.kind), "afterId": move.afterId.map(JSONValue.string) ?? .null]))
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

    /// `conversation.read.updated`: how far the person read one agent
    /// conversation, and its mentions of them still unread (§3.3).
    private func readNews(_ payload: JSONValue) {
        guard let value = payload["read"], let data = try? JSONEncoder().encode(value),
              let read = try? JSONDecoder().decode(ConversationRead.self, from: data) else { return }
        var reads = desktop?.conversationReads ?? []
        reads.removeAll { $0.agentId == read.agentId }
        if read.mentions > 0 || desktop?.sidebarOnly != true { reads.append(read) }
        desktop?.conversationReads = reads
        deriveSoon()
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
    public func taskAccess(agentId: String) async -> TaskAccess? {
        if desktop?.sidebarOnly == true, verified, !stopped, !checkedLinks.contains(agentId) {
            if agentIndex == nil, let desktop { agentIndex = AgentIndex(desktop) }
            if agentIndex?[agentId].isEmpty == true { await resolveLink(agentId) }
        }
        guard let desktop, var access = TaskAccess.of(agentId: agentId, in: desktop, bringing: Set(overlay.brought.keys)) else { return nil }
        if overlay.brought[access.taskId] != nil {
            let taskID = access.taskId
            access.pendingID = waiting.last { $0.target == taskID && ($0.kind == .join || $0.kind == .unarchive) }?.id
                ?? settling.last { $0.intent.target == taskID && ($0.intent.kind == .join || $0.intent.kind == .unarchive) }?.intent.id
        }
        return access
    }

    private func clearLinks() {
        for read in linkedTasks.values { read.cancel() }
        linkedTasks.removeAll()
        checkedLinks.removeAll()
    }

    /// A screen follows home changes as it opens. Share the read across
    /// those updates. A later bootstrap or access change wins the race.
    private func resolveLink(_ agentId: String) async {
        let read = linkedTasks[agentId] ?? Task { [client] in try await LinkedTask.read(agentId, client: client) }
        linkedTasks[agentId] = read
        let result = await read.result
        guard linkedTasks[agentId] == read, !stopped else { return }
        linkedTasks[agentId] = nil
        guard case .success(let linked) = result else { return }
        checkedLinks.insert(agentId)
        guard let linked, desktop?.tasks?.contains(where: { $0.id == linked.task.id }) == false else { return }
        desktop?.tasks?.append(linked.task)
        if let member = linked.membership, desktop?.taskMemberships?.contains(where: { $0.taskId == member.taskId }) == false {
            desktop?.taskMemberships?.append(member)
        }
        agentIndex = nil
        derive()
        deriveDirectory()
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
        for intent in waiting where !intent.kind.isTodo && !intent.kind.isFeed && !ids.contains(intent.id) && !slots.contains(intent.slot) {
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
                if kind != "surface" { try await client.leaveTask(intent.target, mutationId: intent.id) }
                else if client.cluster { try await client.takeOutOfSidebar(Vaults.item(intent.target), mutationId: intent.id) }
                else { try await client.leaveSurface(intent.target, mutationId: intent.id) }
            case .join:
                if kind == "task" { try await client.joinTask(intent.target, mutationId: intent.id) }
                else if client.cluster { _ = try await client.changeSidebarArrangement(SidebarArrangement.visit(Vaults.item(intent.target))) }
                else { try await client.joinSurface(intent.target, mutationId: intent.id) }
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
            case .todoCreate, .todoText, .todoStatus, .todoMove, .feedSeen, .feedReadAll:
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
        if message.replyRefused == true {
            message.replyTo = nil
            message.replyRefused = nil
        }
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
        if message.isEmpty {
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
            // An automaton's own agent runs on the automaton's model, so none is needed here.
            if message.mode == nil, automataHeld[message.agentID] != nil || automataArchived[message.agentID] != nil { message.modeless = true }
            if message.mode == nil, message.modeless != true { message.mode = try await client.defaultMode(ModelPreferences(snapshot.settings)) }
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
                if latest.forward != nil, MessageForward.isRefused(error) {
                    // What it forwards is gone for good: said once, and the
                    // person's own words stay to be sent on their own.
                    let reason = MessageForward.refusal(error)
                    latest.forward = nil
                    latest.failure = reason
                    do {
                        if latest.isEmpty { try await database.acknowledgeMessage(latest.id) } else { try await database.updateMessage(latest) }
                        guard current(generation) else { return }
                        messageRetries[latest.id] = nil
                        deliveryChanged(latest.id, .failed)
                        for listener in messageListeners.values where listener.agentID == latest.agentID {
                            listener.continuation.yield(.forwardRefused(latest.id, reason))
                        }
                        return
                    } catch { /* Back off on a local write failure too. */ }
                } else if error == .revoked || ((400..<500).contains(status) && status != 408 && status != 429) {
                    if latest.replyTo != nil, AgentReply.permanentlyRefused(error) { latest.replyRefused = true }
                    latest.failure = latest.replyTo.flatMap { _ in AgentReply.refusal(error) } ?? Store.describe(error)
                    do {
                        try await database.updateMessage(latest)
                        guard current(generation), try await database.hasQueuedMessage(latest.id) else { return }
                        messageRetries[latest.id] = nil
                        deliveryChanged(latest.id, .failed)
                        for listener in messageListeners.values where listener.agentID == latest.agentID {
                            let reason = latest.failure ?? ""
                            listener.continuation.yield(latest.replyRefused == true ? .replyRefused(latest.id, reason) : .failed(latest.id, reason))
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

/// The content engines' way to the account, which is made after them.
final class UnsavedDelivery: @unchecked Sendable {
    /// Set once, as the engine finishes its init.
    weak var engine: SyncEngine?

    func tell(_ edits: UnsavedEdits) async { await engine?.tellUnsaved(edits) }
}

// MARK: Shares

extension SyncEngine {
    /// What home lists of what was shared with the person: nothing
    /// without `capabilities.shares`, nor where the new sidebar draws home,
    /// whose entries say it themselves (`SidebarArrangement.shared`).
    var sharesShown: [Shares.Entry] {
        sharesListed ? sharesHeld : []
    }

    /// The old list draws home and the server shares: `GET /v0/shares` is
    /// what says what was shared.
    private var sharesListed: Bool {
        desktop?.health?.capabilities[Shares.capability] == true && desktop?.health?.supports(SidebarArrangementStore.capability) != true
    }

    /// An event that may change what was shared, the automata or a canvas.
    private func automataNews(_ type: String, payload: JSONValue?) async {
        if type == Shares.refreshEvent { readShares() }
        // A canvas changes as its agent works, and nothing of the list with it.
        if type == "automaton.canvas" {
            guard let id = payload?["automatonId"]?.stringValue, let canvas = canvases[id] else { return }
            if let change = AutomataWire.CanvasChange.decode(payload) { await canvas.receive(change) }
        } else if type.hasPrefix("automaton.") {
            // One the list may lack: a conversation nobody knows may be its.
            if ["automaton.created", "automaton.shown"].contains(type), automataRead.settled {
                automataRead.settled = false
                snapshot.automataSettled = false
                publish()
            }
            readAutomata()
        } else if type.hasPrefix("activity."), let activity = payload?["activity"] {
            for canvas in canvases.values { await canvas.receiveActivity(activity) }
        }
    }

    /// An automaton's canvas, one for every screen of it, read while one holds it.
    public func canvas(of automatonId: String) -> AutomatonCanvasFeed {
        if let canvas = canvases[automatonId] { return canvas }
        let canvas = AutomatonCanvasFeed(automatonId: automatonId, routes: client)
        canvases[automatonId] = canvas
        return canvas
    }

    /// Reads what was shared with the person again (`GET /v0/shares`):
    /// after each home read, on `sidebar.updated` and on coming back to
    /// the foreground. A read that fails keeps what was read.
    func readShares() {
        guard !stopped, sharesListed else { return }
        guard !sharesRead.reading else { sharesRead.again = true; return }
        sharesRead = (true, false)
        let client = client
        Task {
            let read = try? await client.shares()
            await self.landShares(read)
        }
    }

    private func landShares(_ read: [Shares.Entry]?) {
        let again = sharesRead.again
        sharesRead = (false, false)
        if again { readShares(); return }
        guard let read, !stopped else { return }
        var next = read
        for item in sharesSeenHere { next = Shares.seen(item, in: next) }
        // The server has them seen now: nothing more to hold.
        sharesSeenHere = sharesSeenHere.filter { item in read.contains { $0.item == item && $0.new } }
        guard next != sharesHeld else { return }
        sharesHeld = next
        derive()
    }

    /// `item` was opened here: no longer new on home at once, and said to
    /// the server (`POST /v0/shares/seen`) beside the viewers stream, which
    /// names it too. Nothing is said for one that wasn't new.
    public func markShareSeen(_ item: Shares.Item) {
        let listedNew = sharesHeld.contains { $0.item == item && $0.new }
        let arrangedNew = arrangementState?.shared[item.key]?.new == true
        guard !stopped, listedNew || arrangedNew, !sharesSeenHere.contains(item) else { return }
        sharesSeenHere.insert(item)
        sharesHeld = Shares.seen(item, in: sharesHeld)
        derive()
        let client = client
        Task { try? await client.sharesSeen(item) }
    }

    /// Reads the automata again: a conversation opened that home doesn't
    /// know may be one.
    public func refreshAutomata() { readAutomata() }

    /// Reads the automata the person sees (`GET /v0/automata`): after the
    /// first home read, on coming back to the foreground and on an
    /// `automaton.` event. A server without them has none.
    func readAutomata() {
        guard !stopped, desktop != nil else { return }
        guard !automataRead.reading else { automataRead.again = true; return }
        automataRead.reading = true
        automataRead.again = false
        let client = client
        Task {
            do { await self.landAutomata(.success(try await client.automata())) }
            catch { await self.landAutomata(.failure(error)) }
        }
    }

    /// What this phone keeps the last list under, as the server answered it.
    private static let automataKey = "automata"

    private func landAutomata(_ read: Result<JSONValue, Error>) async {
        let again = automataRead.again
        automataRead.reading = false
        automataRead.again = false
        guard !stopped else { return }
        // Asked for again meanwhile: the next read's word is newer. The first
        // one counts all the same, or a slow connection, asked again before
        // every answer, would never know them.
        if again {
            readAutomata()
            if automataRead.settled { return }
        }
        let (listed, archived, settled) = (automataListed, automataArchived, automataRead.settled)
        let missed = snapshot.automataMissed
        switch read {
        case .success(let answer):
            automataRead.done = true
            automataRead.settled = true
            snapshot.automataMissed = false
            let all = Automaton.read(answer)
            holdAutomata(all)
            if listed != automataListed || archived != automataArchived { try? await keepResource(Self.automataKey, value: answer) }
        case .failure(let error as AgentClientError) where [404, 405, 501].contains(error.status ?? 0):
            // A server without automata.
            automataRead.done = true
            automataRead.settled = true
            snapshot.automataMissed = false
            automataListed = nil
            automataHeld = [:]
            automataArchived = [:]
            if !settled { try? await keepResource(Self.automataKey, value: .null) }
        case .failure:
            // What was read stays; it is asked again by itself, and by the next home read.
            if !automataRead.settled { snapshot.automataMissed = true }
            if !again { retryAutomata() }
        }
        if automataRead.settled { automataRetry.failures = 0 }
        guard listed != automataListed || archived != automataArchived || settled != automataRead.settled || missed != snapshot.automataMissed else { return }
        derive()
    }

    /// A read that failed goes again, later each time: a conversation that
    /// may be an automaton's waits on it.
    private func retryAutomata() {
        guard !automataRead.settled else { return }
        automataRetry.failures += 1
        automataRetry.task?.cancel()
        let delay = Duration.seconds(min(30, 1 << min(automataRetry.failures, 5)))
        automataRetry.task = Task { [weak self] in
            do { try await Task.sleep(for: delay) } catch { return }
            await self?.readAutomata()
        }
    }

    private func holdAutomata(_ all: [Automaton]) {
        let live = all.filter { $0.archivedAt == nil }
        automataListed = live
        automataHeld = Automaton.byAgent(live)
        automataArchived = Automaton.byAgent(all.filter { $0.archivedAt != nil })
    }
}
