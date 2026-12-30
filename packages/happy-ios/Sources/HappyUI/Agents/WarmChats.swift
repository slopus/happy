#if canImport(UIKit)
import HappyCore
import Network
import UIKit

/// The conversations a paired computer's phone reads ahead and keeps, so
/// one opened from the sidebar shows its transcript, laid out, on the
/// push's first frame (`Warmth` holds desktop's rules).
///
/// Each kept conversation follows the store's stream like an open one, so
/// it is current when opened. Rows are laid out off the main thread for
/// the few likeliest. Reads stop in the background and under memory
/// pressure. On Cloud, only a settled screen starts automatic reads, and
/// a constrained phone or an expensive connection stops them entirely.
@MainActor
final class WarmChats {
    /// One conversation read and kept, and the screens showing it.
    final class Chat {
        let agentId: String
        let conversation: Conversation
        fileprivate(set) var planner: ChatPlanner
        /// Its newest state, as the conversation last said.
        fileprivate(set) var snapshot = ChatSnapshot()
        /// Rows laid out ahead, for these items at this key.
        fileprivate(set) var plans: (items: [ChatItem], key: ChatPlanner.Key, plans: [ChatRowPlan])?
        fileprivate var watchers: [UUID: (ChatSnapshot) -> Void] = [:]
        fileprivate var starting: Task<Void, Never>?
        fileprivate var following: Task<Void, Never>?
        fileprivate var planning: Task<Void, Never>?
        fileprivate var left: Int?
        fileprivate var intent: Int?
        fileprivate var automatic = false
        /// The agents its items link, and what that was read from.
        fileprivate var linked: (items: [ChatItem], agents: [String: References.Entity], linked: Set<String>)?
        /// Show thinking as its conversation was last told it.
        fileprivate var thinking = false

        fileprivate init(agentId: String, conversation: Conversation, planner: ChatPlanner) {
            self.agentId = agentId
            self.conversation = conversation
            self.planner = planner
        }

        /// Rows laid out ahead for exactly these items at this key.
        func plans(for items: [ChatItem], key: ChatPlanner.Key) -> [ChatRowPlan]? {
            guard let plans, plans.items == items, plans.key == key else { return nil }
            return plans.plans
        }

        /// Rows its screen laid out, as they stand untouched (nothing
        /// copied, opened or proposed): kept for the next open.
        func keep(_ plans: [ChatRowPlan], items: [ChatItem], key: ChatPlanner.Key) {
            self.plans = (items, key, plans)
        }
    }

    /// Off for a measured "before": every open reads cold, as it used to.
    static let enabled = ProcessInfo.processInfo.environment["HAPPY_WARM"] != "0"

    private let client: AgentClient
    private let store: Store
    private let persistence: SyncEngine?
    private let syntax: CodeSyntaxService
    private var chats: [String: Chat] = [:]
    private var candidates: [Warmth.Candidate] = []
    /// The places among the sidebar's rows on screen.
    private var visible: ClosedRange<Int>?
    private var clock = 0
    private var ranked: [String] = []
    /// What rows are laid out at: the sidebar's width and text, which a
    /// pushed conversation has too.
    private var layout: (width: CGFloat, environment: TextEnvironment?)?
    /// Settings › Appearance › Group tool calls, as a screen opening now reads it.
    var groupsToolCalls: @Sendable () -> Bool = { true }
    /// Settings › Appearance › Show thinking, as a conversation kept or begun now reads it.
    var showsThinking: @Sendable () -> Bool = { false }
    /// Settings › Appearance › Always use bubbles, as a screen opening now reads it.
    var bubbles: @Sendable () -> Bool = { false }
    /// The picture a conversation's agent has beside its bubbles (`Session.agentFace`).
    var agentFace: @MainActor (String) -> Row.Mark? = { _ in nil }
    /// The automaton whose conversation this is, as home has it: read ahead
    /// and laid out as its chat shows it, its replies alone and signed.
    var automaton: @MainActor (String) -> Automaton? = { _ in nil }
    private var references = References()
    /// The server and installation the conversations are on, which their
    /// screens plan with too (`ChatPlanner.Key`), so what is planned here is taken.
    var server: String?
    var instanceId: String?
    private var pump: Task<Void, Never>?
    private var started = false
    /// Home is verified (sync order I5): read-ahead is P3, after P2 began.
    private var verified = false
    /// Set by `stop`, so a second call has nothing to do.
    private(set) var stopped = false
    private var background = false
    /// A memory warning came: only the top few from then on.
    private var pressed = false
    private var constrainedNetwork = false
    private var inexpensivePath = false
    private var active = UIApplication.shared.applicationState == .active
    private var displayed = false
    private var hasSidebar = false
    private var recent: [String] = []
    private var failed = Set<String>()
    private let path = NWPathMonitor()
    private var observers: [NSObjectProtocol] = []
    private let budget = Warmth.laidOut(physicalMemory: ProcessInfo.processInfo.physicalMemory)

    /// When a row was tapped, for its screen to time how soon it showed.
    private var tapped: (agentId: String, at: CFTimeInterval)?

    init(client: AgentClient, store: Store, syntax: CodeSyntaxService, persistence: SyncEngine? = nil) {
        self.client = client
        self.store = store
        self.persistence = persistence
        self.syntax = syntax
        let center = NotificationCenter.default
        if client.cluster {
            for (name, active) in [(UIApplication.didBecomeActiveNotification, true), (UIApplication.willResignActiveNotification, false)] {
                observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated {
                        self?.active = active
                        self?.rerank()
                    }
                })
            }
        }
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.enterBackground() }
        })
        observers.append(center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.enterForeground() }
        })
        observers.append(center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.memoryWarning() }
        })
        for name in [Notification.Name.NSProcessInfoPowerStateDidChange, ProcessInfo.thermalStateDidChangeNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.rerank() }
            })
        }
        path.pathUpdateHandler = { [weak self] path in
            let constrained = path.isConstrained
            let inexpensive = path.status == .satisfied && !path.isExpensive
            Task { @MainActor in
                guard let self, self.constrainedNetwork != constrained || (self.client.cluster && self.inexpensivePath != inexpensive) else { return }
                self.constrainedNetwork = constrained
                self.inexpensivePath = inexpensive
                self.rerank()
            }
        }
        path.start(queue: DispatchQueue(label: "V2WarmChats.path", qos: .utility))
    }

    /// Everything held outside this object, let go of by hand: the chats
    /// read ahead, the path monitor, and the notifications watched for.
    /// `Session` calls it when a computer is forgotten and when a session
    /// is replaced; twice does nothing the second time.
    ///
    /// There is deliberately no deinit. An `isolated deinit` aborts on the
    /// iOS 26.3 runtime when it is let go of on the main thread, the same
    /// way `Watch`'s did, and a nonisolated one can't stand in, since
    /// Swift 6 won't read `observers` or `chats` from one. Neither is the
    /// real reason, though: a deinit here only runs when the last screen
    /// happens to let the session go, which is not when a computer stops
    /// being watched. Saying it explicitly is what makes it certain.
    func stop() {
        guard !stopped else { return }
        stopped = true
        stopAll()
        path.cancel()
        // Cancelling asks the monitor to stop; dropping the handler is what
        // makes certain nothing of ours is called again, and it is the part
        // of a cancelled monitor that can be read back.
        path.pathUpdateHandler = nil
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
    }

    /// What `stop` is meant to have let go of, readable so a test can say
    /// so rather than trust the flag: the notifications watched for, the
    /// conversations held, and whether the path monitor can still call in.
    var watchedCount: Int { observers.count }
    var warmedCount: Int { chats.count }

    /// `agentId`'s conversation, when it is read and kept here: where a Gen
    /// UI action's optimistic message is drawn.
    func loaded(_ agentId: String) -> Conversation? {
        chats[agentId].flatMap { $0.snapshot.loaded ? $0.conversation : nil }
    }
    var listensToPath: Bool { path.pathUpdateHandler != nil }

    /// Low Data Mode, Low Power Mode, a hot phone or a memory warning.
    private var constrained: Bool {
        let thermal = ProcessInfo.processInfo.thermalState
        return constrainedNetwork || pressed || ProcessInfo.processInfo.isLowPowerModeEnabled || thermal == .serious || thermal == .critical
    }

    /// Cloud keeps fewer histories and leaves layout for intent or open.
    private var limit: Int {
        if client.cluster { return constrained ? 0 : Warmth.Limits.constrained }
        return constrained ? Warmth.Limits.constrained : Warmth.Limits.preloaded
    }

    // MARK: What the sidebar says

    /// A restored chat may be the first screen, before a sidebar exists.
    func didDisplay() {
        guard client.cluster, !displayed else { return }
        displayed = true
        rerank()
    }

    func home(_ home: HomeSnapshot) {
        guard client.cluster, !stopped else { return }
        let shown = home.arranged ?? home.rows
        if home.live, !home.syncing, !recent.isEmpty {
            // A permission or membership change can remove a task without
            // a deletion event. Drop its speculative copy on this snapshot.
            var missing = Set(recent)
            for row in shown {
                if let id = row.agentId { missing.remove(id) }
                if missing.isEmpty { break }
            }
            for id in missing { forget(id) }
        }
        guard !hasSidebar || shown.isEmpty else { return }
        update(rows: shown, visible: nil, references: references, verified: home.live && !home.syncing)
    }

    /// The rows the sidebar shows, folds applied, and the places among
    /// them on screen (nil before it is measured), and whether home is
    /// verified: read-ahead starts each time it is, never before.
    func update(rows: [Row], visible shown: ClosedRange<Int>?, references: References, verified: Bool) {
        if shown != nil { hasSidebar = true }
        let next = client.cluster ? Warmth.nearby(rows, visible: shown) : Warmth.candidates(rows)
        var references = references
        references.busy.formUnion(References.busy(in: rows))
        let referencesChanged = references != self.references
        self.references = references
        guard next != candidates || shown != self.visible || referencesChanged || verified != self.verified else { return }
        candidates = next
        self.visible = shown
        let arrived = verified && !self.verified
        self.verified = verified
        if arrived {
            failed.removeAll()
            started = true
            if !client.cluster { schedule(after: .zero) }
        }
        rerank()
    }

    /// What rows are laid out at, from the sidebar's own size and text.
    func layOut(width: CGFloat, environment: TextEnvironment?) {
        guard width > 0, layout?.width != width || layout?.environment != environment else { return }
        layout = (width, environment)
        replanAll()
    }

    /// A finger came down on a row: read it now, as desktop does on a hover.
    func intent(_ agentId: String) {
        guard Self.enabled, !background, !constrained || ranked.contains(agentId) else { return }
        clock += 1
        let chat = reach(agentId)
        chat.intent = clock
        prune()
        replanAll()
    }

    /// A row was tapped: when, for its screen's timing.
    func tap(_ agentId: String) {
        tapped = (agentId, CACurrentMediaTime())
    }

    /// When the row of the screen opening now was tapped, once.
    func takeTap(_ agentId: String) -> CFTimeInterval? {
        defer { tapped = nil }
        return tapped?.agentId == agentId ? tapped?.at : nil
    }

    // MARK: Screens

    private func reach(_ agentId: String) -> Chat {
        let chat = chats[agentId] ?? begin(agentId)
        if chat.automatic {
            chat.automatic = false
            recent.removeAll { $0 == agentId }
            let conversation = chat.conversation
            Task(priority: .userInitiated) { await conversation.prioritize() }
        }
        if client.cluster {
            pump?.cancel(); pump = nil
            if chat.snapshot.synced { scheduleCloud() }
        }
        return chat
    }

    /// The conversation for a screen about to show it, read ahead or
    /// started now, kept while the screen holds it. Hand it back with
    /// `release`. Rows being laid out ahead go on: the screen takes them
    /// from the same planner.
    func hold(_ agentId: String) -> (chat: Chat, token: UUID) {
        let chat = reach(agentId)
        let token = UUID()
        chat.watchers[token] = { _ in }
        return (chat, token)
    }

    /// `watch` hears every snapshot of a held conversation from now on.
    func watch(_ chat: Chat, token: UUID, _ watch: @escaping (ChatSnapshot) -> Void) {
        guard chat.watchers[token] != nil else { return }
        chat.watchers[token] = watch
    }

    /// A screen is done with it: kept as left, if it was opened, else as
    /// it was (a preview); gone, if it was put away.
    func release(_ chat: Chat, token: UUID, opened: Bool, putAway: Bool = false) {
        chat.watchers.removeValue(forKey: token)
        guard chats[chat.agentId] === chat else { return }
        if putAway { candidates.removeAll { $0.agentId == chat.agentId } }
        if !Self.enabled || putAway, chat.watchers.isEmpty {
            stop(chat)
            Self.letGo(chats.removeValue(forKey: chat.agentId))
            if client.cluster { rerank() }
            return
        }
        if opened {
            clock += 1
            chat.left = clock
        }
        rerank()
    }

    /// Lets go of `agentId`'s conversation, on screen or not: the person may
    /// no longer read it.
    func forget(_ agentId: String) {
        candidates.removeAll { $0.agentId == agentId }
        ranked.removeAll { $0 == agentId }
        recent.removeAll { $0 == agentId }
        guard let chat = chats.removeValue(forKey: agentId) else { return }
        stop(chat)
        Self.letGo(chat)
        if client.cluster { scheduleCloud() }
    }

    // MARK: Ranking and reading

    private func rerank() {
        guard !stopped else { return }
        let allowed = Self.enabled && !background && (!client.cluster || (active && displayed && inexpensivePath && !constrained))
        let next: [String]
        if !allowed { next = [] }
        else if client.cluster { next = candidates.prefix(limit).map(\.agentId) }
        else { next = Warmth.ranked(candidates, visible: visible, limit: limit) }
        if client.cluster {
            if !allowed || !verified || next != ranked { pump?.cancel(); pump = nil }
            if !allowed { recent.removeAll() }
            failed.formIntersection(next)
        }
        ranked = next
        prune()
        replanAll()
        if client.cluster { scheduleCloud() }
        else if started, verified, pump == nil, !background { schedule(after: .zero) }
    }

    /// Drops what desktop's limits don't keep.
    private func prune() {
        let kept = chats.values.map { Warmth.Kept(agentId: $0.agentId, held: !$0.watchers.isEmpty, left: $0.left, intent: $0.intent) }
        let stays = Warmth.retained(kept, wanted: ranked + recent, prefetched: constrained ? 0 : Warmth.Limits.prefetched)
        for (id, chat) in chats where !stays.contains(id) {
            stop(chat)
            Self.letGo(chats.removeValue(forKey: id))
        }
    }

    /// The next read is armed by a settled viewport, a completed history
    /// or a release. Neither an idle phone nor a stalled request needs a poll.
    private func scheduleCloud() {
        guard pump == nil, nextCloudChat != nil else { return }
        pump = Task(priority: .background) { [weak self] in
            try? await Task.sleep(for: .milliseconds(600))
            guard let self, !Task.isCancelled else { return }
            self.pump = nil
            guard let next = self.nextCloudChat else { return }
            _ = self.begin(next, automatic: true)
            self.recent.insert(next, at: 0)
            self.recent = Array(self.recent.prefix(Warmth.Limits.prefetched))
            self.prune()
        }
    }

    private var nextCloudChat: String? {
        guard !stopped, !background, verified, active, inexpensivePath, !constrained, client.supportsCompactHistory,
              let next = ranked.first(where: { chats[$0] == nil && !failed.contains($0) }) else { return nil }
        // A saved snapshot can be loaded while the network is catching up.
        for chat in chats.values where chat.automatic || !chat.watchers.isEmpty || chat.intent != nil {
            if !chat.snapshot.synced, chat.snapshot.error == nil { return nil }
        }
        return next
    }

    /// Reads the ranking's conversations one at a time, each once nothing
    /// a person opened is still loading (`preloadRecentSessions`).
    private func schedule(after delay: Duration) {
        guard Self.enabled else { return }
        pump?.cancel()
        pump = Task { [weak self] in
            if delay > .zero { try? await Task.sleep(for: delay) }
            while !Task.isCancelled {
                guard let self, !self.background else { return }
                if self.chats.values.contains(where: { !$0.watchers.isEmpty && !$0.snapshot.loaded }) {
                    try? await Task.sleep(for: Warmth.Limits.busyWait)
                    continue
                }
                guard let next = self.ranked.first(where: { self.chats[$0] == nil }) else {
                    self.pump = nil
                    return
                }
                let chat = self.begin(next)
                self.replanAll()
                // One read at a time; one that never answers is left to finish alone.
                let deadline = ContinuousClock.now + .seconds(10)
                while !Task.isCancelled, self.chats[next] === chat, !chat.snapshot.loaded, ContinuousClock.now < deadline {
                    try? await Task.sleep(for: Warmth.Limits.busyWait)
                }
            }
        }
    }

    private func begin(_ agentId: String, automatic: Bool = false) -> Chat {
        let conversation = Conversation(client: client, store: store, agentId: agentId, persistence: persistence, readingAhead: automatic)
        let chat = Chat(agentId: agentId, conversation: conversation, planner: ChatPlanner(syntax: syntax))
        chat.automatic = automatic
        chats[agentId] = chat
        let updates = conversation.updates
        chat.following = Task(priority: automatic ? .background : nil) { [weak self, weak chat] in
            for await snapshot in updates {
                guard let self, let chat, !Task.isCancelled, self.chats[agentId] === chat else { return }
                if chat.automatic, snapshot.error != nil {
                    self.failed.insert(agentId)
                    self.forget(agentId)
                    return
                }
                // Its cards' elements, wherever they show, joined from its messages.
                if snapshot.actionResults != chat.snapshot.actionResults {
                    GenUIAnswers.join(self.client, agentId: chat.agentId, snapshot.actionResults)
                }
                let finished = !chat.snapshot.synced && (snapshot.synced || snapshot.error != nil)
                chat.snapshot = snapshot
                for watcher in chat.watchers.values { watcher(snapshot) }
                if self.client.cluster, finished { self.scheduleCloud() }
                if chat.watchers.isEmpty { self.replan(chat) }
            }
        }
        chat.thinking = showsThinking()
        let display: TranscriptDisplay = automaton(agentId) == nil ? .full : .automatonReplies
        chat.starting = Self.start(conversation, thinking: chat.thinking, display: display, automatic: automatic)
        return chat
    }

    /// Let the conversation open beside the first layout. A task created
    /// on the main actor waits for UIKit between each of these calls.
    private nonisolated static func start(_ conversation: Conversation, thinking: Bool, display: TranscriptDisplay, automatic: Bool) -> Task<Void, Never> {
        Task(priority: automatic ? .background : nil) {
            await conversation.showThinking(thinking)
            await conversation.setDisplay(display)
            guard !Task.isCancelled else { return }
            await conversation.start()
        }
    }

    /// Home's automata changed: a conversation read ahead before it was
    /// known to be one shows its replies alone from now on.
    func automataChanged() {
        for chat in chats.values where automaton(chat.agentId) != nil && chat.snapshot.display != .automatonReplies {
            let conversation = chat.conversation
            Task { await conversation.setDisplay(.automatonReplies) }
        }
        replanAll()
    }

    private func stop(_ chat: Chat) {
        if !chat.snapshot.actionResults.isEmpty { GenUIAnswers.join(client, agentId: chat.agentId, []) }
        chat.following?.cancel()
        chat.planning?.cancel()
        let starting = chat.starting
        starting?.cancel()
        let conversation = chat.conversation
        Task {
            await starting?.value
            await conversation.stop()
        }
    }

    // MARK: Laying out ahead

    private var planned = Set<String>()

    private func replanAll() {
        let kept = chats.values.map { Warmth.Kept(agentId: $0.agentId, held: !$0.watchers.isEmpty, left: $0.left, intent: $0.intent) }
        let budget = min(budget, limit)
        planned = Set(Warmth.planned(kept, ranked: ranked, budget: background ? 0 : budget))
        for chat in chats.values where chat.watchers.isEmpty { replan(chat) }
    }

    /// Lays out a kept conversation's rows off the main thread, as its
    /// screen would on opening; one outside the budget lets its rows go.
    private func replan(_ chat: Chat) {
        guard !chat.automatic, planned.contains(chat.agentId) else {
            if chat.plans != nil {
                chat.planning?.cancel()
                Self.letGo((chat.planner, chat.plans))
                chat.plans = nil
                chat.planner = ChatPlanner(syntax: syntax)
            }
            return
        }
        guard let layout, chat.snapshot.loaded, chat.watchers.isEmpty else { return }
        let automaton = automaton(chat.agentId)
        guard automaton == nil || chat.snapshot.display == .automatonReplies else { return }
        // Show thinking flipped since: its rows come again, planned again then.
        let thinking = showsThinking()
        if chat.thinking != thinking {
            chat.thinking = thinking
            let conversation = chat.conversation
            Task { await conversation.showThinking(thinking) }
        }
        var references = references
        references.subagents = chat.snapshot.subagentTitles
        references.instanceId = instanceId
        references.server = HappyCloud.serverName(server)
        // As its screen opens it: runs of calls grouped, every finished turn folded.
        var memory = ToolSections.Memory()
        let items = TurnFold.shown(chat.snapshot.items, working: chat.snapshot.working, queued: chat.snapshot.queued, grouped: groupsToolCalls(), expanded: [], memory: &memory, spaces: references.servesSpaces, links: references.servesLinks)
        // Only the work of what its messages link, as its screen narrows it.
        if chat.linked?.items != items || chat.linked?.agents != references.agents {
            chat.linked = (items, references.agents, items.reduce(into: Set<String>()) { $0.formUnion(references.agents(in: $1.text)) })
        }
        references.busy = references.busy.intersection(chat.linked?.linked ?? [])
        var key = ChatPlanner.Key(width: layout.width, maxContentWidth: ContentWidth.maxWidth, environment: layout.environment, references: references, subagentTitles: chat.snapshot.subagentTitles)
        key.server = server
        key.agentId = chat.agentId
        key.bubbles = bubbles()
        if key.bubbles { key.agentFace = agentFace(chat.agentId) }
        key.author = automaton?.author
        if chat.plans?.items == items, chat.plans?.key == key { return }
        chat.planning?.cancel()
        let planner = chat.planner
        chat.planning = Task { [weak chat] in
            let plans = await planner.plans(items, key: key, copied: nil)
            guard !Task.isCancelled, let chat else { return }
            chat.plans = (items, key, plans)
        }
    }

    // MARK: The phone's state

    /// Nothing is read or kept in the background but what is on screen:
    /// coming back, the store reads every conversation still following it
    /// again at once, and the rest are read one at a time once home is
    /// verified again.
    private func enterBackground() {
        background = true
        verified = false
        pump?.cancel(); pump = nil
        dropUnheld()
    }

    private func enterForeground() {
        background = false
        pressed = false
        rerank()
    }

    /// Everything not on screen goes, and only the top few are read again
    /// for a while.
    private func memoryWarning() {
        pressed = true
        pump?.cancel(); pump = nil
        dropUnheld()
        rerank()
        easing?.cancel()
        easing = Task { [weak self] in
            try? await Task.sleep(for: .seconds(120))
            guard !Task.isCancelled, let self else { return }
            self.pressed = false
            self.rerank()
        }
    }

    private var easing: Task<Void, Never>?

    private func dropUnheld() {
        recent.removeAll()
        for (id, chat) in chats where chat.watchers.isEmpty {
            stop(chat)
            Self.letGo(chats.removeValue(forKey: id))
        }
    }

    /// Nothing more is read ahead. `stop` is the way in from outside.
    private func stopAll() {
        pump?.cancel(); pump = nil
        easing?.cancel(); easing = nil
        started = false
        for chat in chats.values { stop(chat) }
        chats.removeAll()
    }

    /// Frees what a conversation let go of kept off the main thread. Its
    /// rows and its planner's layouts are thousands of objects; freed here,
    /// they held the main thread up to 17 ms on the finger's touch-down that
    /// warms a row (an older chat leaving the budget) and 70 ms as a glide
    /// came to rest, so the next drag's first frames came late. The queue
    /// takes the last reference a moment later, once every one on the main
    /// thread has gone.
    private static func letGo(_ value: Any?) {
        guard let value else { return }
        let retired = Retired(value)
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + .milliseconds(250)) {
            withExtendedLifetime(retired) {}
        }
    }

    /// What `letGo` hands to its queue. Nothing reads it there: it is only
    /// freed, which any thread may do.
    private final class Retired: @unchecked Sendable {
        let value: Any
        init(_ value: Any) { self.value = value }
    }
}
#endif
