package com.slopus.happy.agent

import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingApi
import com.slopus.happy.onboarding.OnboardingDriver
import com.slopus.happy.onboarding.withComputerStep
import com.slopus.happy.onboarding.withNotificationsDecided
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentIdentity
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.agentTransport
import com.slopus.happy.connection.Transport
import com.slopus.happy.conversation.AccountUsage
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsAccounts
import com.slopus.happy.analytics.CloudMetrics
import com.slopus.happy.conversation.CloudOutbox
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.conversation.Mode
import com.slopus.happy.conversation.ModelPreferences
import com.slopus.happy.conversation.NewSessionStart
import com.slopus.happy.conversation.ScrollPlace
import com.slopus.happy.conversation.UnsentWork
import com.slopus.happy.data.DiskThread
import com.slopus.happy.diagnostics.Timing
import com.slopus.happy.diagnostics.traced
import com.slopus.happy.documents.DocumentLibrary
import com.slopus.happy.documents.DocumentStreams
import com.slopus.happy.viewers.AgentViewersBackend
import com.slopus.happy.viewers.Viewers
import com.slopus.happy.feed.AgentFeedRoutes
import com.slopus.happy.feed.FeedLibrary
import com.slopus.happy.feed.FeedCovers
import com.slopus.happy.feed.FeedLookups
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.scan
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.random.Random

/** How an agent connection's live link stands, as its home and chats show it. */
enum class AgentLinkStatus {
    Connecting, Connected, Revoked, UpdateRequired,
    /** A team server's sign-in expired (edge SSO): the person signs in again, then the link resumes. */
    SignInRequired,
}

enum class SyncPhase { Offline, P0Connecting, P0Live, Verified }

/**
 * One agent connection while the phone talks to it (iOS's DirectSyncEngine):
 * its [client]; the catalog home draws, from `GET /v0/bootstrap/desktop` and
 * then the journal; the journal itself as [events] for the open chat; and
 * [status]. The live link runs while [active] is true (the connection is
 * open and the app in the foreground): `/v0/events/stream`, then the snapshot
 * unless resuming a recent cursor, reconnecting with backoff (1 to 5 s, jitter 0.5)
 * and resuming from the last cursor within 30 seconds of stream bytes.
 * A resumed `hello` with `gap` reads the snapshot again. The catalog is kept in [cacheFile] and read off the main
 * thread as the session starts, so home shows from disk, offline too, and
 * a cold process reads a fresh bootstrap before verifying the new stream.
 */
class AgentSession internal constructor(
    val connectionId: String,
    private val connections: AgentConnections,
    private val cacheFile: File?,
    active: Flow<Boolean>,
    parent: CoroutineScope,
    makeTransport: (com.slopus.happy.connection.AgentConnectionCredentials) -> Transport = { agentTransport(it.address, it.port, it.publicUrl, it.tailcatAvailable != false) },
    private val random: Random = Random.Default,
    /** Plays desktop's completion chime ([CompletionWatch] decides when). */
    private val chime: () -> Unit = {},
    /** Plays the sound of a person's message in a channel or DM ([com.slopus.happy.messaging.HumanSoundWatch] decides when). */
    private val humanSound: () -> Unit = {},
    private val openChat: () -> String? = { null },
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    initiallyActive: Boolean = false,
    /** Appearance's Group tool calls, which this connection's chats follow ([com.slopus.happy.conversation.ToolSections]). */
    val toolCallsGrouped: StateFlow<Boolean> = MutableStateFlow(false),
    /** Appearance's Show thinking, which this connection's chats follow: off, they hold no thinking rows. */
    val thinkingShown: StateFlow<Boolean> = MutableStateFlow(false),
    /** Each Happy Cloud server's last onboarding: [onboarding] starts from it, and keeps what it reads. */
    private val onboardingCache: com.slopus.happy.onboarding.CloudOnboardingMarks? = null,
    /** Onboarding completed here: the agent the server landed the person in, null for home. */
    private val onboardingCompleted: (landing: String?) -> Unit = {},
    /** Whether the phone's notification permission is decided: onboarding's Turn on notifications has nothing to ask. */
    private val notificationsDecided: () -> Boolean = { false },
    /** A new message queued by the person on this device, once per send. */
    internal val onUserMessage: () -> Unit = {},
    /**
     * Takes away the push alerts shown for a chat (the agent's id), and any
     * named by their notification ids: the person wrote there, from this
     * phone or another device (`push.notification.cleared`).
     */
    internal val clearPushes: (agentId: String, notificationIds: List<String>) -> Unit = { _, _ -> },
    /** The phone's microphone, encoder and speaker for Happy Calls; without it the session has no [calls]. */
    private val callAudio: (() -> com.slopus.happy.calls.CallAudio)? = null,
) {
    private val scope = CoroutineScope(parent.coroutineContext + SupervisorJob(parent.coroutineContext[Job]) + Dispatchers.IO)
    private val linkLock = Mutex()
    private val snapshotQueued = AtomicBoolean(false)
    // Asks for the settings changed here to be sent; one ask covers every change made meanwhile.
    private val settingsQueued = Channel<Unit>(Channel.CONFLATED)
    private var route: Pair<com.slopus.happy.connection.AgentConnectionCredentials, Transport>? = null

    /**
     * The transport is made once; the bearer is asked for on every request,
     * so a team server's access token is refreshed as it nears expiry.
     */
    val client: AgentClient = AgentClient.lazy(cloud = com.slopus.happy.connection.HappyCloud.isServer(connections.accounts.value.firstOrNull { it.id == connectionId }?.server), beforeHealth = ::usesBootstrapHealth) {
        val (credentials, transport) = linkLock.withLock {
            route ?: run {
                val credentials = connections.linkCredentials(connectionId) ?: throw AgentConnectionException(AgentConnectionException.Reason.Revoked)
                (credentials to connections.transport(connectionId, credentials, makeTransport)).also { route = it }
            }
        }
        val renew: (suspend (String) -> String)? = if (credentials.oauth != null) { stale -> connections.renew(connectionId, stale) } else null
        // The sign-in this request is made under: only its refusal signs out, never a newer one's.
        val grant = connections.grant(connectionId)
        AgentClient.Link(
            transport,
            connections.bearer(connectionId, credentials),
            renew,
            credentials.oauth?.let { { profile -> connections.signedOut(connectionId, profile, grant) } },
            credentials.oauth?.let { { access -> connections.update(connectionId) { it.copy(access = access) } } },
        )
    }

    // Empty until the kept catalog is read off the main thread (init), then live.
    private val catalogState = MutableStateFlow(AgentCatalog())
    private val catalogLock = Mutex()
    private val surfaceJoinLock = Mutex()

    /** Everything home is drawn from; current to [AgentCatalog.cursor]. */
    val catalog: StateFlow<AgentCatalog> = catalogState.asStateFlow()

    private val statusState = MutableStateFlow(AgentLinkStatus.Connecting)
    private val redials = MutableStateFlow(0)
    /** Whether the live link runs now (the connection open, the app in front, signed in). */
    @Volatile private var linking = false
    /** Kept through the last background, its tunnels not resumed since ([backgrounded]). */
    private val suspended = AtomicBoolean(false)
    val status: StateFlow<AgentLinkStatus> = statusState.asStateFlow()
    private val phaseState = MutableStateFlow(SyncPhase.Offline)
    private val healthLock = Any()
    private var healthReady: CompletableDeferred<Boolean>? = if (initiallyActive) CompletableDeferred() else null
    private var healthStopped = false
    private var healthClosed = false
    val phase: StateFlow<SyncPhase> = phaseState.asStateFlow()
    private val drainingState = MutableStateFlow(false)
    /**
     * The daemon said it is draining to restart (its hello's `draining`, or
     * `daemon.draining`): writes are refused until a new process says hello.
     * Kept through the reconnect in between (iOS's `HomeSnapshot.draining`).
     */
    val draining: StateFlow<Boolean> = drainingState.asStateFlow()
    /** The process the last hello came from: a `daemon.draining` replayed from the one before isn't this one's. */
    @Volatile private var helloDaemon: String? = null
    /** Home's P0 only; later resource refreshes never keep its title updating. */
    val homeUpdating: StateFlow<Boolean> = phase.map { it == SyncPhase.P0Connecting || it == SyncPhase.P0Live }
        .stateIn(scope, SharingStarted.Eagerly, false)
    private var avatarHash: String? = null
    @Volatile private var lastHeard: Long? = null
    @Volatile private var resumeAllowed = false
    private var bootstrapConfig: JsonObject? = null
    private val configLock = Mutex()
    private class ChatRead(val agentId: String, val result: Deferred<Result<Pair<com.slopus.happy.conversation.Bootstrap, com.slopus.happy.conversation.MessagesPage>>>, val asked: List<Deferred<Unit>>, var taken: Boolean = false) {
        var cursor: String? = null
        var helloSeen = false
    }
    private val chatLock = Any()
    private var chatRead: ChatRead? = null
    private var chatScope: CoroutineScope? = null
    // Ordering only. An inactive session must never hold a conversation's own reads.
    private val chatStarting = MutableStateFlow(initiallyActive)
    private var chatStartUsed = false

    /** A navigation hint received after stream startup starts immediately, without holding home. */
    fun hintOpenChat(agentId: String) = synchronized(chatLock) {
        chatScope?.let { prepareChat(agentId, it) }
        Unit
    }

    private fun prepareChat(agentId: String, owner: CoroutineScope): ChatRead {
        chatRead?.takeIf { it.agentId == agentId }?.let { return it }
        chatReads.update { it + 1 }
        val bootstrapAsked = CompletableDeferred<Unit>()
        val messagesAsked = CompletableDeferred<Unit>()
        val asked = listOf(bootstrapAsked, messagesAsked)
        val result = owner.async {
            try {
                val api = com.slopus.happy.conversation.ConversationApi { method, path, body, category ->
                    val signal = if (path.endsWith("/bootstrap")) bootstrapAsked else messagesAsked
                    try { client.send(method, path, body, category = category, onAsked = { signal.complete(Unit) }) }
                    finally { signal.complete(Unit) }
                }
                val span = Timing.begin("chat.read")
                Result.success(coroutineScope {
                    val bootstrap = async { api.bootstrap(agentId) }
                    val messages = async { api.messages(agentId) }
                    bootstrap.await() to messages.await()
                }).also { span.end() }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { Result.failure(e) }
        }
        result.invokeOnCompletion { bootstrapAsked.complete(Unit); messagesAsked.complete(Unit); chatReads.update { it - 1 } }
        return ChatRead(agentId, result, asked).also { chatRead = it }
    }

    /** Share startup while it can answer; otherwise the caller uses its ordinary request or kept value. */
    suspend fun awaitBootstrap() { usesBootstrapHealth() }

    private fun checkSessionAllowed() = synchronized(healthLock) {
        val account = connections.accounts.value.firstOrNull { it.id == connectionId }
        if (healthStopped || scope.coroutineContext[Job]?.isActive != true || account == null || account.signInRequired || account.revoked || account.sessionEnded) {
            throw CancellationException("Agent session stopped")
        }
    }

    private fun checkChatAllowed() {
        try { checkSessionAllowed() }
        catch (_: CancellationException) {
            throw AgentConnectionException(when {
                statusState.value == AgentLinkStatus.Revoked -> AgentConnectionException.Reason.Revoked
                statusState.value == AgentLinkStatus.UpdateRequired -> AgentConnectionException.Reason.UpdateRequired
                connections.accounts.value.any { it.id == connectionId && it.signInRequired } -> AgentConnectionException.Reason.SignInRequired
                else -> AgentConnectionException.Reason.Unavailable
            })
        }
    }

    /** A screen shares a running bootstrap, but can ask for itself when no bootstrap can answer. */
    private suspend fun usesBootstrapHealth(): Boolean {
        val waiting = synchronized(healthLock) { checkSessionAllowed(); healthReady }
        val shared = waiting?.await() ?: false
        checkSessionAllowed()
        return shared
    }

    private fun beginHealth() = synchronized(healthLock) {
        if (!healthClosed) {
            healthStopped = false
            if (healthReady?.isCompleted != false) healthReady = CompletableDeferred()
        }
    }

    private fun finishHealth(shared: Boolean) = synchronized(healthLock) {
        healthReady?.complete(shared)
        if (!shared) healthReady = null
    }

    private fun stopHealth(closing: Boolean = false, terminal: Boolean = false) = synchronized(healthLock) {
        if (closing) healthClosed = true
        if (closing || terminal) healthStopped = true
        healthReady?.completeExceptionally(CancellationException("Agent session stopped"))
        healthReady = null
    }

    suspend fun takeChatRead(agentId: String): Pair<com.slopus.happy.conversation.Bootstrap, com.slopus.happy.conversation.MessagesPage>? {
        checkChatAllowed()
        chatStarting.first { !it }
        checkChatAllowed()
        val read = synchronized(chatLock) { chatRead?.takeIf { it.agentId == agentId && !it.taken }?.also { it.taken = true } } ?: return null
        return try { read.result.await().getOrThrow().also { (bootstrap, messages) ->
            synchronized(chatLock) { read.cursor = if (bootstrap.cursor != null && messages.cursor != null) minOf(bootstrap.cursor, messages.cursor) else null }
        } }
        catch (error: CancellationException) {
            // The engine can pause while this independently held conversation still wants history.
            currentCoroutineContext().ensureActive()
            checkChatAllowed()
            null
        }
    }

    fun chatNeedsResync(agentId: String, streamStart: String?): Boolean = synchronized(chatLock) {
        val read = chatRead?.takeIf { it.agentId == agentId } ?: return@synchronized true
        val firstHello = !read.helloSeen
        read.helloSeen = true
        // Only this opening's successfully delivered read can suppress its hello, with proven coverage.
        !(firstHello && streamStart != null && read.cursor?.let { streamStart <= it } == true)
    }

    suspend fun configuration(): com.slopus.happy.connection.TransportResponse {
        if (!usesBootstrapHealth()) return client.send("GET", "/v0/config")
        return configLock.withLock {
            if (bootstrapConfig == null) {
                val response = client.send("GET", "/v0/config")
                bootstrapConfig = (AgentClient.json.parseToJsonElement(response.text) as? JsonObject)?.get("config") as? JsonObject ?: JsonObject(emptyMap())
            }
            com.slopus.happy.connection.TransportResponse(200, body = buildJsonObject { put("config", bootstrapConfig ?: JsonObject(emptyMap())) }.toString().toByteArray())
        }
    }

    private val reads = MutableStateFlow(0)
    /** Bootstrap or a resource whose event version chain broke is being caught up. */
    val isSyncing: StateFlow<Boolean> = reads.map { it > 0 }
        .stateIn(scope, SharingStarted.Eagerly, false)

    private val eventFlow = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 1024)

    /**
     * The journal as it arrives, after the catalog has taken it in. Every
     * connect starts with a `hello`: a reader catches up what it shows.
     */
    val events: SharedFlow<AgentEvent> = eventFlow.asSharedFlow()

    /** The server this connection is to, as it was when the session began; it never changes. */
    val server: String? = connections.accounts.value.firstOrNull { it.id == connectionId }?.server
    internal val onboardingKey: String? get() = connections.accounts.value.firstOrNull { it.id == connectionId }?.onboardingKey

    /**
     * What the person may do here: what a Happy Cloud server's teams grant
     * them, read on every connect and `team.*` and `member.updated` event;
     * any other server gates nothing.
     */
    private val permissionsSource: AgentPermissionsSource? =
        if (com.slopus.happy.connection.HappyCloud.isServer(server)) {
            AgentPermissionsSource({ client.decode<JsonObject>("GET", "/v0/permissions") }, events, scope)
        } else {
            null
        }
    val permissions: StateFlow<ServerPermissions> = permissionsSource?.permissions ?: MutableStateFlow(ServerPermissions.Ungated).asStateFlow()

    /** Reads the permissions now where they aren't known yet, without waiting for the next connect. */
    fun refreshPermissions() {
        permissionsSource?.refresh()
    }

    private val gitSnapshots = MutableStateFlow<Map<String, WorkspaceLineChanges>>(emptyMap())
    private val taskChanges = MutableStateFlow(TaskLineChanges())
    private val taskChangesQueued = AtomicBoolean(false)
    private val taskChangesLock = Mutex()
    private val chatReads = MutableStateFlow(0)

    /** Only bookkeeping: chat reads are never held behind secondary work. */
    suspend fun <T> readChat(agentId: String, read: suspend () -> T): T {
        if (agentId != openChat()) return read()
        chatReads.update { it + 1 }
        try { return read() } finally { chatReads.update { it - 1 } }
    }

    private suspend fun awaitChatReads() { chatReads.first { it == 0 } }

    /**
     * What the person did here that the computer has yet to hear: reads,
     * archives, leaves and renames (iOS's `IntentOutbox`), kept beside the
     * catalog through a kill and sent while the link is up. Another
     * library adds its own kinds with [IntentOutbox.handle].
     */
    val intents = IntentOutbox(
        scope,
        cacheFile?.let { FileIntentStorage(File(it.parentFile, it.nameWithoutExtension + ".intents.json")) } ?: MemoryIntentStorage(),
    )

    /**
     * The person's Feed on this computer (iOS `FeedLibrary`), followed for as
     * long as the connection: kept beside the catalog, current to the
     * `feed.*` events; none where the computer keeps none.
     */
    val feedLibrary = FeedLibrary(
        scope,
        AgentFeedRoutes(client),
        intents,
        kept = { withContext(Dispatchers.IO) { cachedResource(FeedLibrary.RESOURCE) } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(FeedLibrary.RESOURCE, value) } },
    )

    /** Only the explicit health flag enables Spaces. Never probe a server that did not offer them. */
    private val spacesAvailability = keptCapability("spaces-available")
    val spacesAvailable: StateFlow<Boolean> get() = spacesAvailability.available

    /** Whether home lists Plugins: bootstrap health's `capabilities.plugins`. */
    private val pluginsAvailability = keptCapability(com.slopus.happy.plugins.PluginsAvailability.RESOURCE)
    val pluginsAvailable: StateFlow<Boolean> get() = pluginsAvailability.available

    /** Whether the server runs pipelines: bootstrap health's `capabilities.pipelines`, never probed. */
    private val pipelinesAvailability = keptCapability(PIPELINES_AVAILABLE)

    /** Whether the server has feature plugins: bootstrap health's `capabilities.features`, never probed. */
    private val featuresAvailability = keptCapability(FEATURES_AVAILABLE)

    /**
     * Which of Happy's features are available to the person here
     * (happy-cluster API.md, "Feature plugins"): whether their account has
     * each feature plugin installed. Without health's flag, every one is.
     */
    val features = FeaturesSource(
        ClusterFeatures(client), events, served = featuresAvailability.available,
        kept = { withContext(Dispatchers.IO) { cachedResource(FeaturesSource.RESOURCE) } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(FeaturesSource.RESOURCE, value) } },
        scope = scope,
    )

    /** The person uninstalled the Pipelines plugin: every way to Pipelines hides, and a pipeline page open leaves. */
    val pipelinesTurnedOff: StateFlow<Boolean> = features.unavailable(Feature.PIPELINES)

    /** Whether home lists Pipelines: the server runs them and the person has the Pipelines plugin installed. */
    val pipelinesAvailable: StateFlow<Boolean> = combine(pipelinesAvailability.available, pipelinesTurnedOff) { served, off -> served && !off }
        .distinctUntilChanged()
        .stateIn(scope, SharingStarted.Eagerly, false)

    /** Whether Settings lists Inference (the agent's accounts): bootstrap health's `capabilities.providerSignIn`, never probed. */
    private val providerSignInAvailability = keptCapability(PROVIDER_SIGN_IN_AVAILABLE)
    val providerSignInAvailable: StateFlow<Boolean> get() = providerSignInAvailability.available

    /**
     * Whether Settings lists Billing: `GET /v0/payments` answered (happy-cluster
     * API.md, "Payments"; a 403 without `payments.manage` hides it, silently).
     * Kept, so the row doesn't come and go; asked again each time Settings
     * shows ([checkBilling]), never on connect, so startup asks nothing more.
     */
    private val billingAvailability = CapabilityAvailability(
        probe = { ClusterPayments.readable(client) },
        kept = { withContext(Dispatchers.IO) { (cachedResource(BILLING_AVAILABLE)?.get("available") as? kotlinx.serialization.json.JsonPrimitive)?.content?.toBooleanStrictOrNull() } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(BILLING_AVAILABLE, JsonObject(mapOf("available" to kotlinx.serialization.json.JsonPrimitive(value)))) } },
        scope = scope,
    )
    val billingAvailable: StateFlow<Boolean> get() = billingAvailability.available

    /** Asks `GET /v0/payments` again: no health flag advertises it, so the probe always runs. */
    fun checkBilling() = billingAvailability.noteHealth(false)

    /** Whether an artifact's page sets and removes its picture: bootstrap health's `capabilities.artifactImages`. */
    private val artifactImagesAvailability = keptCapability(ARTIFACT_IMAGES_AVAILABLE)
    val artifactImagesAvailable: StateFlow<Boolean> get() = artifactImagesAvailability.available

    /** Whether Settings lists System monitor: bootstrap health's `capabilities.systemMonitorSurfaces` or `hostSystemMonitor`. */
    private val systemMonitorAvailability = keptCapability(SYSTEM_MONITOR_AVAILABLE)
    val systemMonitorAvailable: StateFlow<Boolean> get() = systemMonitorAvailability.available

    /** Whether the machine's monitor is read with no Surface (`GET /v0/system-monitor`): bootstrap health's `capabilities.hostSystemMonitor`. */
    private val hostSystemMonitorAvailability = keptCapability(HOST_SYSTEM_MONITOR_AVAILABLE)
    val hostSystemMonitorAvailable: StateFlow<Boolean> get() = hostSystemMonitorAvailability.available

    /**
     * Whether new work is made as a draft task the moment compose opens it: bootstrap health's
     * `capabilities.taskDrafts`. Without it a new chat makes its task on its first send.
     */
    private val taskDraftsAvailability = keptCapability(TASK_DRAFTS_AVAILABLE)
    val taskDraftsAvailable: StateFlow<Boolean> get() = taskDraftsAvailability.available

    /** Whether home shows folders in place of pin groups: bootstrap health's `capabilities.folders`. */
    private val foldersAvailability = keptCapability(FOLDERS_AVAILABLE)
    val foldersAvailable: StateFlow<Boolean> get() = foldersAvailability.available

    /** The connection's artifacts, kept on the phone and read on every connect. */
    val artifacts = com.slopus.happy.artifacts.ArtifactCatalogFeed(
        scope, fetch = { cursor -> ArtifactClient(client).catalog(cursor) },
        fetchOne = { id -> ArtifactClient(client).artifact(id) },
        kept = { cachedResource(com.slopus.happy.artifacts.ArtifactCatalogFeed.RESOURCE) },
        keep = { keepResource(com.slopus.happy.artifacts.ArtifactCatalogFeed.RESOURCE, it) },
    )

    /** Whether the server keeps a tree of pages at the top of home (§2): bootstrap health's `capabilities.pages`. */
    private val pagesAvailability = keptCapability(PAGES_AVAILABLE)
    val pagesAvailable: StateFlow<Boolean> get() = pagesAvailability.available

    /** The server's pages (§2) on a Happy Cloud server, followed while it keeps them; null on any other. */
    val pages: com.slopus.happy.pages.PageStore? =
        if (client.cloud) com.slopus.happy.pages.PageStore({ method, path, body -> client.decode<JsonObject>(method, path, body) }, events, scope) else null

    /** The person's inbox (§12) on a Happy Cloud server, followed while health says `inbox`; null on any other. */
    val inbox: com.slopus.happy.inbox.InboxStore? =
        if (client.cloud) com.slopus.happy.inbox.InboxStore({ method, path, body -> client.decode<JsonObject>(method, path, body) }, events, scope, me = { catalogState.value.userId }) else null

    /** The inbox's unread for home's row; null where the server keeps no inbox. */
    private val inboxUnread: Flow<Int?> =
        if (inbox == null) flowOf(null) else combine(client.conversationFeatures, inbox.state) { features, state -> if (features.inbox) state.unread else null }.distinctUntilChanged()

    /**
     * A folder home is asked to bring into view, unfolded (search's or the inbox's), until it has:
     * home may not be on screen when it is asked.
     */
    val folderReveal = MutableStateFlow<String?>(null)

    /** Unfolds [folderId] where it is folded, and asks home to bring its title into view. */
    fun revealFolder(folderId: String) {
        val header = feed.value.rows.firstOrNull { it is AgentFeedRow.PinGroupHeader && it.folder && it.id == folderId } as? AgentFeedRow.PinGroupHeader
        if (header?.collapsed == true) changeFolder(FolderChange.Place(folderId, collapsed = false, mutationId = AgentClient.newId()))
        folderReveal.value = folderId
    }

    /** Pages whose pages are folded away on this phone. */
    private val pagesFolded = MutableStateFlow<Set<String>>(emptySet())

    /** Folds [artifactId]'s pages away, or unfolds them. */
    fun togglePage(artifactId: String) = pagesFolded.update { if (artifactId in it) it - artifactId else it + artifactId }

    /**
     * Home's pages, each joined with its artifact; null where the server keeps none, until the
     * tree is read, and where it is empty for someone who may not add one (they'd see a title over nothing).
     */
    private val pageLines: Flow<List<com.slopus.happy.pages.PageLine>?> =
        if (pages == null) flowOf(null) else combine(pagesAvailable, pages.state, artifacts.state, pagesFolded, permissions) { available, tree, listed, folded, may ->
            if (!available || !tree.loaded || tree.nodes.isEmpty() && !may.canWrite) null
            else com.slopus.happy.pages.Pages.lines(tree.nodes, listed.items.associateBy { it.id }, folded)
        }.distinctUntilChanged()

    /**
     * A new untitled document made a page under [parentId] (null: the top level), last among its
     * pages, read into the artifacts so it opens at once. Null, said on home, where no page fits
     * there (too deep) or the document couldn't be made; once made, its placing is the store's,
     * which says if the server refuses it, so the document stays, in Artifacts, without a page.
     */
    suspend fun newPage(parentId: String?, title: String): com.slopus.happy.artifacts.ArtifactSummary? {
        val store = pages ?: return null
        if (!com.slopus.happy.pages.Pages.roomUnder(store.state.value.nodes, parentId)) {
            store.report(com.slopus.happy.pages.PageStore.Failure.TooDeep)
            return null
        }
        val artifact = try {
            ArtifactClient(client).create(com.slopus.happy.artifacts.CollaborativeType.DOCUMENT, title)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            store.report(com.slopus.happy.pages.PageStore.Failure.NotMade)
            return null
        }
        artifacts.known(artifact)
        val summary = com.slopus.happy.artifacts.ArtifactSummary.parse(artifact) ?: return null
        val last = store.state.value.nodes.lastOrNull { it.parentId == parentId }?.artifactId
        store.put(summary.id, parentId, last)
        if (parentId != null) pagesFolded.update { it - parentId }
        return summary
    }

    /** Whether the server keeps Hide subtasks (§11): bootstrap health's `capabilities.hideSubtasksSetting`. */
    private val hideSubtasksAvailability = keptCapability(HIDE_SUBTASKS_AVAILABLE)
    val hideSubtasksAvailable: StateFlow<Boolean> get() = hideSubtasksAvailability.available

    /** Hide subtasks as the person set it, on any device: on unless set off (§11), and off where the server doesn't keep it. */
    val subtasksHidden: StateFlow<Boolean> = combine(catalogState.map { DesktopSettings.subtasksHidden(it.settingValues) }, hideSubtasksAvailable) { hidden, kept -> hidden && kept }
        .distinctUntilChanged()
        .stateIn(scope, SharingStarted.Eagerly, false)

    /** Where [agentId]'s row opens with a mention of the person waiting ([AgentCatalog.waitingMention]); null without the server's window around a message. */
    fun mentionIn(agentId: String): HappyLink.Message? =
        if (client.conversationFeatures.value.messageWindow) catalogState.value.waitingMention(agentId) else null

    /** Hides or shows subtasks on home, here and on every device. */
    fun setSubtasksHidden(hidden: Boolean) {
        scope.launch { setSetting(DesktopSettings.HIDE_SUBTASKS, JsonPrimitive(hidden)) }
    }

    /** The provider accounts' sign-ins (Settings › Inference), made when a page first asks. */
    val providerAccounts: ProviderAccounts by lazy { ProviderAccounts(AgentProviderSignIns(client), events, scope) }

    /** A capability kept in the connection's resources under [resource], so home's row doesn't come and go on each start. */
    private fun keptCapability(resource: String) = CapabilityAvailability(
        probe = null,
        kept = { withContext(Dispatchers.IO) { (cachedResource(resource)?.get("available") as? kotlinx.serialization.json.JsonPrimitive)?.content?.toBooleanStrictOrNull() } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(resource, JsonObject(mapOf("available" to kotlinx.serialization.json.JsonPrimitive(value)))) } },
        scope = scope,
    )

    private val setupState = MutableStateFlow<Boolean?>(null)

    /**
     * What a connection whose home waits on a computer
     * ([com.slopus.happy.connection.AgentConnection.awaitsSetup]) last
     * heard of the setup under way there: false while it is, null until
     * something says. A freshly paired computer says it of its own setup
     * (`completed`), which has nothing to do with a Happy Cloud server's
     * [onboarding]; a Happy Cloud server whose setup was handed to a
     * computer ([awaitComputerSetup]) says it of this person's
     * onboarding (`desktopHandoff`, or `finished` on older deployments).
     * The phone completes neither while it waits.
     */
    val setupCompleted: StateFlow<Boolean?> = setupState.asStateFlow()

    private fun awaitsSetup() = connections.accounts.value.any { it.id == connectionId && it.awaitsSetup }

    /**
     * The computer's word on its setup, [said] (`completed`): home waits
     * only on an explicit false. Anything else (done, or a computer that
     * doesn't say: an older one, or one set up long ago) ends the wait for
     * good.
     */
    private suspend fun setupSaid(said: Boolean?) {
        if (!awaitsSetup()) return
        if (said == false) {
            setupState.value = false
        } else {
            setupState.value = true
            connections.update(connectionId) { it.copy(awaitsSetup = false) }
        }
    }

    /** A handoff belongs to this grant. `finished` can turn true before the desktop commits completion. */
    private suspend fun cloudSetupSaid(answer: CloudOnboarding, grant: Long) {
        if (connections.grant(connectionId) != grant) return
        val handoff = answer.desktopHandoff
        if (handoff != null) {
            if (!handoff.waiting && !awaitsSetup()) return
            connections.update(connectionId) { account ->
                if (account.sessionEnded || connections.grant(connectionId) != grant) account else {
                    setupState.value = !handoff.waiting
                    account.copy(awaitsSetup = handoff.waiting)
                }
            }
            return
        }
        // Older Cloud servers can only tell us whether this member's gates have finished.
        if (!awaitsSetup()) return
        if (answer.finished && onboarding?.flow?.value?.plan?.blocked != true) onboarding?.send(com.slopus.happy.onboarding.Event.Exit)
        setupSaid(answer.finished)
    }

    /**
     * Asks a freshly paired computer whether its setup is done
     * (`GET /v0/onboarding`): nothing tells the phone when it is, so the
     * waiting home asks while it shows. A computer without the route has
     * nothing to wait for; one that couldn't be asked just now is asked again.
     */
    suspend fun checkSetup() {
        if (!awaitsSetup()) return
        val driver = onboarding
        if (driver != null) {
            // Happy Cloud: the onboarding's own read, which every screen of it then has too. One that couldn't be read is read again.
            try {
                driver.check()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                return
            }
            return
        }
        val answer = try {
            client.decode<JsonObject>("GET", "/v0/onboarding")
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            if (e.status != 404) return
            null
        } catch (_: Exception) {
            return
        }
        setupSaid(answer.setupCompleted())
    }

    /**
     * Open anyway on a local connection. For a Cloud handoff, Continue on this phone
     * explicitly reclaims setup and waits for the next authoritative answer.
     */
    suspend fun openWithoutSetup() {
        val grant = connections.grant(connectionId)
        val driver = onboarding
        if (driver != null) {
            // A restarted wait has no in-memory id. Reclaim only the exact grant the server names.
            if (driver.answered.value == null) runCatching { driver.check() }.getOrElse { return }
            val handoff = driver.answered.value?.desktopHandoff
            if (handoff != null) {
                if (handoff.waiting) handoff.handoffId?.let { cancelDesktop(grant, it) }
                return
            }
        }
        connections.update(connectionId) { if (grant == connections.grant(connectionId)) it.copy(awaitsSetup = false) else it }
    }

    internal suspend fun cancelDesktop(grant: Long, handoffId: String, authorized: () -> Boolean = { true }) {
        runCatching { onboarding?.cancel(grant, authorized) { OnboardingApi.cancelDesktop(onboardingClient(grant, authorized), handoffId) } }
    }

    /** Refresh within this login only. A 401 after signing in again must never replay a write with the new token. */
    internal fun onboardingClient(grant: Long, authorized: () -> Boolean = { true }): AgentClient = AgentClient.lazy(cloud = true) {
        fun checkGrant() = check(grant == connections.grant(connectionId) && authorized())
        checkGrant()
        val link = client.resolve()
        checkGrant()
        AgentClient.Link(link.transport, link.token, link.renew?.let { renew ->
            { stale -> checkGrant(); renew(stale).also { checkGrant() } }
        }, link.signedOut, link.accessRefused)
    }

    /**
     * The person handed the rest of this Happy Cloud server's onboarding to
     * a computer (a required Continue on your computer signed it in, or an
     * earlier build's Set up AI on your computer): the computer
     * walks them through what is left, so home here waits for that
     * ("Continue setup on your computer") rather than asking the same steps
     * on the phone, and opens by itself once the server says they are
     * finished. Nothing is completed or skipped meanwhile. Not at all where
     * it last said nothing is left, and never on a server that is not Happy
     * Cloud's.
     */
    suspend fun awaitComputerSetup() {
        val driver = onboarding ?: return
        val last = driver.answered.value ?: driver.flow.value.onboarding
        if (last?.desktopHandoff != null || last?.finished == true) return
        connections.update(connectionId) { it.copy(awaitsSetup = true) }
        // Start from the live answer only. A cached walk says nothing about the current wait.
        val heard = driver.answered.value
        if (heard != null) cloudSetupSaid(heard, connections.grant(connectionId)) else setupState.value = null
    }

    /**
     * A Happy Cloud server's onboarding for this person, the flow over its
     * home, from what it last answered on this phone until read; null on
     * any other server.
     */
    val onboarding: OnboardingDriver? =
        if (client.cloud) {
            OnboardingDriver(
                read = { grant ->
                    val key = onboardingKey
                    val answer = onboardingClient(grant).decode<JsonObject>("GET", "/v0/onboarding")
                    CloudOnboarding.parse(answer).also {
                        if (grant == connections.grant(connectionId) && key != null) onboardingCache?.keepOnboarding(key, answer)
                    }
                },
                // Never from a phone that waits for the computer's setup ([awaitComputerSetup]): the computer completes it.
                complete = { grant ->
                    if (awaitsSetup()) null else OnboardingApi.complete(onboardingClient(grant.generation), grant.binding).also {
                        if (grant.generation == connections.grant(connectionId)) onboardingCompleted(it.agent)
                    }
                },
                events = events, active = active, scope = scope,
                mark = { onboardingCache?.computerStep(onboardingKey) },
                notificationsDecided = notificationsDecided,
                paymentsEnabled = { ClusterPayments(onboardingClient(connections.grant(connectionId))).account().enabled },
                generation = { connections.grant(connectionId) },
                received = ::cloudSetupSaid,
                waiting = ::awaitsSetup,
                initial = onboardingKey?.let { onboardingCache?.onboarding(it)?.withNotificationsDecided(notificationsDecided())?.withComputerStep(onboardingCache.computerStep(it)) },
                // A walk is kept across launches, so the next one covers home before the gates are read.
                keepWalking = { walks -> onboardingKey?.let { onboardingCache?.keepWalking(it, walks) } },
            )
        } else {
            null
        }

    init {
        onboarding?.let { driver -> scope.launch { connections.grants(connectionId).collect { driver.grantChanged() } } }
    }

    /** What Feed entries name that the catalog doesn't hold: artifacts, and the todos they made. */
    val feedLookups: FeedLookups by lazy {
        FeedLookups.of(scope, client, beforeNetwork = { checkSessionAllowed() }) { ArtifactClient(client).artifact(it) }.also { lookups ->
            scope.launch { events.collect(lookups::receive) }
        }
    }

    /** The pictures covered artifacts show as Feed posts, kept with the connection's media. */
    val feedCovers: FeedCovers by lazy { FeedCovers.of(ArtifactClient(client), media) }

    private val noticeState = MutableStateFlow<String?>(null)

    /** A refusal the computer gave to something done here, for home's notice; it clears after [NOTICE_MILLIS]. */
    val notice: StateFlow<String?> = noticeState.asStateFlow()

    /**
     * The team members this phone shows (iOS's `users`): their tasks' authors
     * on home, the Feed's people, todos' and documents' authors. Kept beside
     * the catalog; none outside a team.
     */
    val team = TeamDirectory(
        scope,
        kept = { withContext(Dispatchers.IO) { cachedResource(TeamDirectory.RESOURCE) } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(TeamDirectory.RESOURCE, value) } },
    )

    /** A change to the pins made here, when it was made, and the tasks it put back in Recent then. */
    private class PendingPin(val change: PinChange, val at: Long, val returned: Map<String, Long>)

    /** Pin changes made here and not yet answered, in the order they were made: shown over the server's state. */
    private val pinChanges = MutableStateFlow<List<PendingPin>>(emptyList())

    /** What home's rows are drawn over besides the catalog: changes made here and not yet settled. */
    private data class HomeChanges<C>(val current: C, val pins: List<PendingPin>, val folders: List<FolderChange>, val foldersShown: Boolean, val subtasksHidden: Boolean)

    /** Sends pin changes one at a time, in order. */
    private val pinLock = Mutex()

    /** Folder changes made here and not yet settled, in the order they were made: shown over the server's folders. */
    private val folderChanges = MutableStateFlow<List<FolderChange>>(emptyList())

    /** Folder changes to send, one at a time in the order made, by one worker. */
    private val folderOutbox = kotlinx.coroutines.channels.Channel<FolderChange>(kotlinx.coroutines.channels.Channel.UNLIMITED)

    /** A read of the whole folder list is waiting: a burst of visibility events reads it once. */
    private val foldersQueued = java.util.concurrent.atomic.AtomicBoolean(false)

    /**
     * Happy Messaging on a Happy Cloud server (happy-cluster `/v0/messaging`):
     * the person's channels and DMs, kept beside the catalog and read on
     * every connect; null on any other server.
     */
    val messaging: com.slopus.happy.messaging.MessagingSource? =
        if (client.cloud) {
            com.slopus.happy.messaging.MessagingSource(
                com.slopus.happy.messaging.ClusterMessaging(client), events, scope, me = { catalogState.value.userId },
                kept = { withContext(Dispatchers.IO) { cachedResource(com.slopus.happy.messaging.MessagingSource.RESOURCE) } },
                keep = { value -> withContext(Dispatchers.IO) { keepResource(com.slopus.happy.messaging.MessagingSource.RESOURCE, value) } },
                fileClient = client,
                keptDrafts = { cachedResource(com.slopus.happy.messaging.MessagingTextDrafts.RESOURCE) },
                keepDrafts = { keepResource(com.slopus.happy.messaging.MessagingTextDrafts.RESOURCE, it) },
                humanSound = humanSound,
            )
        } else {
            null
        }

    /** Whether the server offers calls: bootstrap health's `capabilities.calls`, never probed. */
    private val callsAvailability = keptCapability(CALLS_AVAILABLE)

    /**
     * Happy Calls in a Happy Cloud server's channels and DMs (happy-cluster
     * API.md, "Calls"), over the shared MoQ core; null on any other server.
     * Offered only while health says `calls` and `GET /v0/config`'s
     * `featureFlags` hold `voice_calls`, read again on every connect and
     * `config.updated`: turned off, a call going on ends and every way in hides.
     */
    val calls: com.slopus.happy.calls.CallsStore? =
        if (client.cloud && callAudio != null) {
            com.slopus.happy.calls.CallsStore(
                com.slopus.happy.calls.ClusterCalls(client), events, scope, me = { catalogState.value.userId },
                mediaOpen = { session, handlers, scope ->
                    com.slopus.happy.calls.CallMedia(session, com.slopus.happy.calls.CoreCallTransport.factory, callAudio(), handlers, scope)
                },
                isDm = { id -> messaging?.list?.value?.channels?.firstOrNull { it.channel.id == id }?.channel?.isDm },
                offered = false,
            )
        } else {
            null
        }

    /** The names Happy Calls' notifications say, from the team and the channels as last read. */
    fun callWords(): com.slopus.happy.calls.CallWords = object : com.slopus.happy.calls.CallWords {
        private fun channel(id: String) = messaging?.list?.value?.channels?.firstOrNull { it.channel.id == id }?.channel
        override fun name(userId: String): String? = team.users.value[userId]?.name?.takeIf { it.isNotBlank() }
        override fun title(channelId: String): String? {
            val channel = channel(channelId) ?: return null
            if (!channel.isDm) return channel.name?.let { "# $it" }
            return channel.others(catalogState.value.userId).mapNotNull(::name).joinToString(", ").ifEmpty { null }
        }
        override fun othersBut(channelId: String, userId: String): List<String> =
            channel(channelId)?.takeIf { it.isDm }?.others(catalogState.value.userId)?.filter { it != userId }.orEmpty()
    }

    init {
        calls?.let { store ->
            val config = MutableStateFlow<JsonObject?>(null)
            scope.launch {
                events.collect { event ->
                    if (event.type != AgentEvent.HELLO && event.type != "config.updated") return@collect
                    try {
                        config.value = (AgentClient.json.parseToJsonElement(configuration().text) as? JsonObject)?.get("config") as? JsonObject ?: config.value
                    } catch (error: CancellationException) {
                        throw error
                    } catch (_: Exception) {
                        // A failed read keeps what was known.
                    }
                }
            }
            scope.launch {
                combine(callsAvailability.available, config) { served, flags -> com.slopus.happy.calls.callsOffered(served, flags) }
                    .distinctUntilChanged()
                    .collect { store.availableUpdate(it) }
            }
        }
    }

    /**
     * The catalog with the intents on their way, as one: a delivered intent
     * leaves the catalog before the outbox, so the outbox is read first and
     * never meets an older catalog. Combined as they come, a collector could
     * see the outbox without an archive while the catalog still had the
     * task, and home would show it again for a moment.
     */
    private val catalogWithIntents = combine(catalogState, intents.pending) { _, _ ->
        val pending = intents.pending.value
        catalogState.value to pending
    }

    /** Home's rows, derived off the main thread; equal rows keep their instances. */
    val feed: StateFlow<AgentFeed> = combine(
        combine(catalogWithIntents, pinChanges, folderChanges, foldersAvailable, subtasksHidden) { a, b, c, d, e -> HomeChanges(a, b, c, d, e) }, combine(gitSnapshots, taskChanges, ::Pair),
        feedLibrary.state.map { if (it.available == true) it.unread else null }.distinctUntilChanged(),
        combine(team.users, pluginsAvailable, pipelinesAvailable, combine(messaging?.list ?: MutableStateFlow(null), spacesAvailable, inboxUnread, ::Triple), pageLines) { users, plugins, pipelines, (channels, spaces, inbox), pages ->
            FeedExtras(users, plugins, pipelines, channels, spaces, pages, inbox)
        },
    ) { (current, changes, folding, folders, subtasksHidden), (git, tasks), feedUnread, extras ->
        val (catalog, pending) = current
        val (pins, returned) = shownPins(catalog, changes)
        AgentFeed.derive(
            catalog.withSurfaceIntents(pending).withTaskIntents(pending), git = git, taskChanges = tasks, intents = IntentOverlay.of(pending), feedUnread = feedUnread, users = extras.users,
            plugins = extras.plugins, pipelines = extras.pipelines, pins = pins, returned = returned, messaging = extras.channels, spaces = extras.spaces,
            folders = if (folders) shownFolders(catalog, folding) else null, reads = catalog.reads(), hideSubtasks = subtasksHidden, pages = extras.pages,
            inboxUnread = extras.inbox,
        )
    }
        .distinctUntilChanged()
        .scan(null as AgentFeed?) { previous, next -> AgentFeed.reuse(previous, next) }
        // The seed is no feed: never shown, so a cached home never blinks empty.
        .filterNotNull()
        .distinctUntilChanged { a, b -> a === b }
        .flowOn(Dispatchers.Default)
        .stateIn(scope, SharingStarted.Eagerly, AgentFeed.derive(catalogState.value))

    /** Spaces and channels a folder holds that were read and aren't there for the person (gone, or private): not read again. */
    private val folderItemsMissing: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()

    init {
        // What a folder holds that no other list here has (§1.1), read as the folders or the joined channels change.
        scope.launch {
            combine(
                catalogState.map { it.folderList()?.flatMap(Folder::items)?.toSet() }.distinctUntilChanged(),
                messaging?.list?.map { list -> list.channels.mapTo(HashSet()) { it.id }.takeIf { list.loaded } }?.distinctUntilChanged() ?: flowOf(emptySet()),
                ::Pair,
            ).collectLatest { (items, joined) -> if (items != null) readFolderItems(items, joined, automata = false) }
        }
    }

    /**
     * The automata (all of them, once, or again with [automata] after a
     * snapshot), the Spaces and the channels not joined that [items] name
     * and nothing here has read yet; [joined] the joined channels' IDs, null
     * until they are known.
     */
    private suspend fun readFolderItems(items: Set<FolderItemRef>, joined: Set<String>?, automata: Boolean) {
        try {
            if (items.any { it.kind == FolderItemKind.Automaton } && (automata || catalogState.value.automata == null)) {
                val read = (client.decode<JsonObject>("GET", "/v0/automata")["automata"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
                catalogLock.withLock { catalogState.update { it.withAutomata(read) } }
            }
            for (item in items) {
                val key = "${item.kind}:${item.id}"
                if (key in folderItemsMissing) continue
                when (item.kind) {
                    FolderItemKind.Space -> if (item.id !in catalogState.value.folderSpaces) {
                        val space = readOrMissing(key) { client.decode<JsonObject>("GET", "/v0/spaces/${AgentClient.escape(item.id)}")["space"] as? JsonObject }
                        catalogLock.withLock { catalogState.update { it.withFolderSpace(item.id, space) } }
                    }
                    // Only a channel the person isn't in: one they are in is the joined list's.
                    FolderItemKind.Channel -> if (joined != null && item.id !in joined && item.id !in catalogState.value.folderChannels) {
                        val answer = readOrMissing(key) { client.decode<JsonObject>("GET", "/v0/messaging/channels/${AgentClient.escape(item.id)}") }
                        val channel = (answer?.get("channel") as? JsonObject)?.takeIf { answer["membership"] == null || answer["membership"] is JsonNull }
                        catalogLock.withLock { catalogState.update { it.withFolderChannel(item.id, channel) } }
                    }
                    else -> Unit
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Read again with the next change, or the next snapshot.
        }
    }

    /** [read], or null (and not read again) where the server says it isn't there for the person. */
    private suspend fun readOrMissing(key: String, read: suspend () -> JsonObject?): JsonObject? = try {
        read()
    } catch (e: AgentApiException) {
        if (e.status != 403 && e.status != 404) throw e
        folderItemsMissing += key
        null
    }

    /**
     * Desktop's Hide projects for this person, live: an edit on the desktop
     * comes with `user_settings.updated`, one made here shows at once.
     */
    val projectsHidden: StateFlow<Boolean> = catalogState
        .map { it.projectsHidden }
        .distinctUntilChanged()
        .stateIn(scope, SharingStarted.Eagerly, catalogState.value.projectsHidden)

    /** Hides or shows the projects, on home here and on the desktop. */
    fun setProjectsHidden(hidden: Boolean) {
        scope.launch { setSetting(DesktopSettings.PROJECTS_VISIBILITY, DesktopSettings.projectsVisibility(hidden)) }
    }

    /** Desktop's Completion sound for this connection, which the chime follows ([CompletionWatch]). */
    val completionSound: StateFlow<CompletionSound> = catalogState
        .map { DesktopSettings.completionSound(it.settingValues) }
        .distinctUntilChanged()
        .stateIn(scope, SharingStarted.Eagerly, DesktopSettings.completionSound(catalogState.value.settingValues))

    /** Sets the Completion sound, here and on every device this connection is used from. */
    fun setCompletionSound(sound: CompletionSound) {
        scope.launch { setSetting(DesktopSettings.COMPLETION_SOUND, DesktopSettings.completionSoundValue(sound)) }
    }

    /**
     * The person's model preferences, desktop's keys: what a new chat opens
     * on, which each new chat's first message moves ([recordStart]).
     */
    val modelPreferences: StateFlow<ModelPreferences> = catalogState
        .map { ModelPreferences.parse(it.settingValues) }
        .distinctUntilChanged()
        .stateIn(scope, SharingStarted.Eagerly, ModelPreferences.parse(catalogState.value.settingValues))

    /** A new chat started on [mode] (desktop's `selectionStarted`): the keys that change go, each on its own. */
    fun recordStart(mode: Mode) = changeModelPreferences { it.started(mode) }

    /** Settings' New sessions start on. */
    fun setNewSessionStart(start: NewSessionStart) = changeModelPreferences { it.copy(start = start) }

    /** Settings' Default model: the model alone; its account stays the one picked last. */
    fun setDefaultModel(modelId: String) = changeModelPreferences { it.copy(defaultModelId = modelId) }

    /** Settings' Default effort, which every model runs where it can. */
    fun setDefaultEffort(effort: String) = changeModelPreferences { it.copy(defaultEffort = effort) }

    /** Settings' Default access mode. */
    fun setDefaultAccess(mode: String) = changeModelPreferences { it.copy(access = mode) }

    private fun changeModelPreferences(change: (ModelPreferences) -> ModelPreferences) {
        scope.launch {
            val current = ModelPreferences.parse(catalogState.value.settingValues)
            for ((key, value) in current.changes(change(current))) setSetting(key, value)
        }
    }

    /** Sharing preferences belong to this person on this connection, including pending offline edits. */
    val sharing: StateFlow<AgentSharingState> = combine(catalogState, connections.accounts) { catalog, accounts ->
        AgentSharingState.from(catalog, accounts.firstOrNull { it.id == connectionId }?.protocol)
    }.distinctUntilChanged().stateIn(scope, SharingStarted.Eagerly,
        AgentSharingState.from(catalogState.value, connections.accounts.value.firstOrNull { it.id == connectionId }?.protocol))

    fun setAutoJoin(kind: AutoJoinKind, enabled: Boolean) {
        val state = sharing.value as? AgentSharingState.Ready ?: return
        if (kind == AutoJoinKind.Surfaces && state.surfaces == null) return
        scope.launch { setSetting(kind.key, DesktopSettings.autoJoinValue(enabled)) }
    }

    /**
     * Sets one of the person's user settings (API.md, `PUT /v0/user-settings/:key`):
     * shown at once, kept on this phone first, then sent with the time the
     * person made it, so a change made offline goes when the link is back
     * and never overwrites a later one from another device.
     */
    suspend fun setSetting(key: String, value: JsonElement) {
        catalogLock.withLock {
            catalogState.update { it.withPendingSetting(key, value, AgentClient.newId(), System.currentTimeMillis()) }
        }
        withContext(Dispatchers.IO) { writeCache(catalogState.value) }
        settingsQueued.trySend(Unit)
    }

    /** The person's own profile on this agent, as Settings' Profile row and page show it. */
    val profile: AgentProfileSource by lazy { AgentProfileSource(client, events, scope) }

    /** The computer's accounts' plan usage, followed while a composer shows ([AgentUsageSource.follow]). */
    val usage: AgentUsageSource by lazy {
        AgentUsageSource(
            { awaitBootstrap(); client.decode<JsonObject>("GET", "/v0/usage") },
            events,
            scope,
            askAgain = { accounts ->
                client.send("POST", "/v0/usage/refresh", buildJsonObject { put("providerIds", JsonArray(accounts.map(::JsonPrimitive))) })
            },
            // Happy Cloud: each connection's accounts and their pool, as desktop's picker reads them.
            readCloud = if (!client.cloud) null else ({
                awaitBootstrap()
                val connections = CloudProviders.list(client).filter { !it.included && it.credentialsListed && it.credentials.isNotEmpty() }
                val usage = CloudAccountUsage.readAll(client, connections)
                val now = System.currentTimeMillis()
                connections.associate { it.id to AccountUsage.cloud(it, usage[it.id], now) }
            }),
        )
    }

    /**
     * Whether the server [url] is locked to is this connection: its
     * installation, as its health last said, or its Happy Cloud server by
     * name. Its share and web app links read as its own.
     */
    fun isHere(url: HappyUrl): Boolean {
        val connection = connection ?: return false
        return when {
            url.instanceId != null -> connection.instanceId == url.instanceId
            url.server != null -> com.slopus.happy.connection.HappyCloud.serverName(connection.server) == url.server
            else -> true
        }
    }

    /** The connection as it is kept now; null once it is gone from the phone. */
    val connection: com.slopus.happy.connection.AgentConnection? get() = connections.accounts.value.firstOrNull { it.id == connectionId }

    /** What the Happy references in this connection's messages read as, and the titles and names they need read. */
    val references: com.slopus.happy.references.ReferenceReader by lazy {
        com.slopus.happy.references.ReferenceReader(
            scope, catalog, events,
            readArtifact = { checkSessionAllowed(); ArtifactClient(client).artifact(it) },
            readUsers = { checkSessionAllowed(); team.names(it.toSet()) },
            directory = team.users.map { users -> users.mapNotNull { (id, user) -> user.name.takeIf(String::isNotEmpty)?.let { id to it } }.toMap() },
        )
    }
    /**
     * The connection's todo lists, kept on the phone and changed offline
     * first; made with the session so changes kept from an earlier run go
     * out once the link is up, whether or not a list is opened.
     */
    val todos: com.slopus.happy.todos.TodoLibrary = com.slopus.happy.todos.connectionTodos(this, client, scope)

    /** The connection's vaults: their routes, live events and the uploads in flight, which outlive the screen that started them. */
    val vaults: com.slopus.happy.vaults.Vaults by lazy {
        com.slopus.happy.vaults.Vaults(
            client, events, scope,
            kept = { key -> kotlinx.coroutines.withContext(Dispatchers.IO) { cachedResource(key) } },
            keep = { key, value -> kotlinx.coroutines.withContext(Dispatchers.IO) { keepResource(key, value) } },
        )
    }

    /** Whether the computer takes message attachments, as this connection's first upload found. */
    val attachmentRoute = com.slopus.happy.conversation.AttachmentRoute()

    /** Bots' pictures, as home's rows draw them. */
    /** Chat media kept on this phone for good, beside the catalog (iOS `MediaLibrary.agent`); null where nothing is kept. */
    val media: com.slopus.happy.media.MediaLibrary? = cacheFile?.let { com.slopus.happy.media.MediaLibrary(File(it.parentFile, it.nameWithoutExtension + ".media")) }

    /**
     * The document Surfaces open here and those with changes still to send
     * (iOS's `SyncEngine.documents`), kept beside the catalog in
     * `<connection>.documents/`; their live frames come off this session's stream.
     */
    val documents = DocumentLibrary(client, cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".documents") }, scope)

    /** Who else is on the conversations and Surfaces this phone shows. */
    val viewers = Viewers(scope, AgentViewersBackend(client))

    val pictures = AgentPictures(connectionId, cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".pictures") }) { path -> client.send("GET", path, category = RequestCategory.File).body }

    /** One conversation as the catalog knows it, live; null while unknown. */
    fun agent(agentId: String): Flow<WireAgent?> = catalogState
        .map { it.agents[agentId] }
        .distinctUntilChanged()
        .map { it?.let(AgentCatalog::decodeAgent) }

    /** A conversation the chat read on its own (bootstrap, a send's answer): home sees it at once. */
    fun upsertAgent(agent: WireAgent) {
        val element = AgentClient.json.encodeToJsonElement(WireAgent.serializer(), agent) as JsonObject
        catalogState.update { it.withAgent(element) }
    }

    /** A task as `POST /v0/tasks` answered (`task`, and its `membership`): home lists it before `task.created` comes. */
    fun upsertTask(task: JsonObject, membership: JsonObject? = null) {
        catalogState.update { it.withTask(task, membership) }
    }

    /**
     * Opening a chat reads it (iOS's `markRead`): its dot goes from home at
     * once and stays gone until the computer has heard, through a kill.
     */
    suspend fun markRead(agentId: String, messageId: String? = null) {
        // How far goes where the server keeps it (happy-cluster's §5), each newer one in place of the last.
        val at = messageId?.takeIf { client.conversationFeatures.value.reads }
        if (at == null && intents.pending.value.any { it.kind == Intent.READ && it.target == agentId }) return
        intents.enqueue(Intent.READ, agentId, at?.let { buildJsonObject { put("messageId", it) } } ?: JsonObject(emptyMap()))
    }

    /** Archives a task, bot (`kind`) or subtask (`agent`): its row goes at once, with what nests under it, and comes back only if the computer refuses. */
    suspend fun archive(kind: String, id: String): Intent = intents.enqueue(Intent.ARCHIVE, id, of(kind))

    /** Leaves a task or Surface (`kind`): out of this person's list at once. */
    suspend fun leave(kind: String, id: String): Intent = intents.enqueue(Intent.LEAVE, id, of(kind))

    /** Names a task or bot (`kind`): the row wears it at once. */
    suspend fun rename(kind: String, id: String, title: String): Intent =
        intents.enqueue(Intent.RENAME, id, buildJsonObject { put("kind", kind); put("title", title) })

    /** The server's pins with [changes] over them, and the `returnedAt` they gave; null where the server has no pins. */
    private fun shownPins(catalog: AgentCatalog, changes: List<PendingPin>): Pair<TaskPins?, Map<String, Long>> {
        var pins = catalog.pins() ?: return null to emptyMap()
        val returned = HashMap<String, Long>()
        for (pending in changes) {
            returned += pending.returned
            pins = pending.change.apply(pins, pending.at)
        }
        return pins to returned
    }

    /**
     * Changes the person's pins (happy-cluster docs/pinned-tasks.md): shown
     * at once, then sent in order and retried with the same body and
     * `mutationId` until the server answers; its answer (the higher
     * revision) then shows. A refusal drops the change and says why in
     * home's notice. Nothing happens where the server has no pins.
     */
    fun changePins(change: PinChange) {
        val catalog = catalogState.value
        val (pins, _) = shownPins(catalog, pinChanges.value)
        pins ?: return
        val at = System.currentTimeMillis()
        val pending = PendingPin(change, at, change.returned(pins, at))
        pinChanges.update { it + pending }
        scope.launch { pinLock.withLock { deliverPin(pending) } }
    }

    private suspend fun deliverPin(pending: PendingPin) {
        var attempt = 0
        try {
            while (true) {
                phase.first { it == SyncPhase.Verified }
                try {
                    val (method, path, body) = pending.change.request()
                    val image = pending.change as? PinChange.Image
                    val response = if (image != null) client.sendBytes(method, path, image.bytes, mapOf("Content-Type" to image.mime))
                        else client.send(method, path, body)
                    val answer = AgentClient.json.parseToJsonElement(response.text) as? JsonObject
                    catalogLock.withLock { catalogState.update { it.withTaskPins(answer?.get("taskPins")).withReturned(pending.returned) } }
                    return
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AgentApiException) {
                    if (e.status in 400..499 && e.status != 408 && e.status != 429) {
                        notice(if (Permission.refused(e.status, e.code, e.message)) IntentRefusal.FORBIDDEN else e.message.orEmpty())
                        return
                    }
                } catch (_: Exception) {
                    // Not heard: tried again once the link is back.
                }
                delay(settingsBackoff(attempt++))
            }
        } finally {
            pinChanges.update { list -> list.filterNot { it === pending } }
        }
    }

    /** The server's folders with [changes] over them; null where it has none. */
    private fun shownFolders(catalog: AgentCatalog, changes: List<FolderChange>): List<Folder>? =
        catalog.folderList()?.let { list -> changes.fold(list) { folders, change -> change.apply(folders) } }

    /**
     * Changes the person's folders (docs/sidebar-folders-mentions-presence.md
     * §1.5): shown at once, then sent in order and retried with the same body
     * and `mutationId` until the server answers. The change stays shown
     * until what it touched is read back: the answer's folder (the larger
     * `version` wins), the folder a move left, and the whole list where a
     * fold or order the answer carries may have been overtaken. A refusal
     * drops it, says why in home's notice and reads the list again.
     */
    fun changeFolder(change: FolderChange) {
        if (catalogState.value.folders == null) return
        folderChanges.update { it + change }
        if (!folderWorker.isActive) return
        folderOutbox.trySend(change)
    }

    private val folderWorker: Job by lazy { scope.launch { for (change in folderOutbox) deliverFolder(change) } }

    private suspend fun deliverFolder(change: FolderChange) {
        var attempt = 0
        try {
            while (true) {
                phase.first { it == SyncPhase.Verified }
                val places = catalogState.value.folderPlaces
                val sight = catalogState.value.folderSight
                try {
                    val (method, path, body) = change.request()
                    val response = if (change is FolderChange.Image) client.sendBytes(method, path, change.bytes, mapOf("Content-Type" to change.mime))
                        else client.send(method, path, body)
                    val answer = response.text.takeIf { it.isNotBlank() }?.let { AgentClient.json.parseToJsonElement(it) as? JsonObject }
                    var overtaken = false
                    catalogLock.withLock {
                        catalogState.update { catalog ->
                            when (change) {
                                is FolderChange.Delete -> catalog.withoutFolder(change.folderId)
                                // The person's own order and folds carry no version: an answer a newer one overtook is read again.
                                is FolderChange.Place -> {
                                    val list = (answer?.get("folders") as? JsonArray)?.filterIsInstance<JsonObject>()
                                    if (list == null || catalog.folderPlaces != places || catalog.folderSight != sight) catalog.also { overtaken = true } else catalog.withFolders(list)
                                }
                                else -> (answer?.get("folder") as? JsonObject)?.let { folder ->
                                    if (catalog.takes(folder, places, sight)) catalog.withFolder(folder) else catalog.also { overtaken = true }
                                } ?: catalog
                            }
                        }
                    }
                    // A move into a new folder takes the item out of the old one now that the new one is made, shown as
                    // gone until then; a new folder's place among the others, and the folder a move left, are read.
                    if (change is FolderChange.Create && change.from != null) {
                        for (item in change.items) {
                            val out = FolderChange.Remove(change.from, item, FolderChange.newId())
                            folderChanges.update { list -> list + out }
                            deliverFolder(out)
                        }
                    }
                    if (overtaken || change is FolderChange.Create) readFolders() else (change as? FolderChange.Add)?.fromFolderId?.let { readFolder(it) }
                    return
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AgentApiException) {
                    if (e.status in 400..499 && e.status != 408 && e.status != 429) {
                        notice(if (Permission.refused(e.status, e.code, e.message)) IntentRefusal.FORBIDDEN else e.message.orEmpty())
                        readFolders()
                        return
                    }
                } catch (_: Exception) {
                    // Not heard: tried again once the link is back.
                }
                delay(settingsBackoff(attempt++))
            }
        } finally {
            folderChanges.update { list -> list.filterNot { it === change } }
        }
    }

    /** Reads one folder again (`folder.updated` at another version, one cut short, one a move left); gone when no longer listed. */
    private suspend fun readFolder(id: String) {
        val places = catalogState.value.folderPlaces
        val sight = catalogState.value.folderSight
        try {
            val folder = client.decode<JsonObject>("GET", "/v0/folders/${AgentClient.escape(id)}")["folder"] as? JsonObject ?: return
            // Hidden while it was read, or what the person sees changed: a late answer must not bring it (or a lost item)
            // back, nor drop a folder newly shared, so the whole list is read instead.
            val taken = catalogLock.withLock {
                val catalog = catalogState.value
                catalog.takes(folder, places, sight).also { if (it) catalogState.value = catalog.withFolder(folder) }
            }
            if (!taken) queueFolders()
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            if (e.status == 404) catalogLock.withLock { catalogState.update { it.withoutFolder(id) } }
        } catch (_: Exception) {
            missedRefresh()
        }
    }

    /** The whole folder list read again soon, once for a burst ([reread]'s coalescing). */
    private fun queueFolders() {
        scope.launch { reread(AgentCatalog.Stale(AgentCatalog.Stale.FOLDERS, "")) }
    }

    /** Reads the whole folder list again: what the person sees changed (§1.6). */
    private suspend fun readFolders() {
        try {
            // A list read while a folder was hidden or the person's order changed is older than that: read again.
            // A list read while a folder was hidden, the person's order changed or what they see changed is older than that:
            // read again, and after three such, once things settle.
            repeat(3) {
                val places = catalogState.value.folderPlaces
                val sight = catalogState.value.folderSight
                val list = (client.decode<JsonObject>("GET", "/v0/folders")["folders"] as? JsonArray)?.filterIsInstance<JsonObject>() ?: return
                val kept = catalogLock.withLock {
                    val current = catalogState.value
                    (current.folderPlaces == places && current.folderSight == sight).also { if (it) catalogState.value = current.withFolders(list) }
                }
                if (kept) return
            }
            queueFolders()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            missedRefresh()
        }
    }

    /** After a snapshot: the folders it cut short, and the reads past its first page (§1.1, §3.3). */
    private suspend fun completeSnapshot(bootstrap: WireDesktopBootstrap) {
        // Automata change while away with no snapshot of their own: read again.
        catalogState.value.folderList()?.flatMap(Folder::items)?.toSet()?.let { items ->
            folderItemsMissing.clear()
            scope.launch { readFolderItems(items, messaging?.list?.value?.takeIf { it.loaded }?.channels?.mapTo(HashSet()) { it.id }, automata = true) }
        }
        bootstrap.folders.orEmpty().filter { (it["truncated"] as? JsonPrimitive)?.content == "true" }.mapNotNull { it.string("id") }.forEach { readFolder(it) }
        if (bootstrap.conversationReadsComplete != false) return
        var after = bootstrap.conversationReads.orEmpty().lastOrNull()?.string("agentId")
        try {
            while (after != null) {
                val asOf = catalogState.value.conversationReads
                val page = client.decode<JsonObject>("GET", "/v0/conversation-reads?after=${AgentClient.escape(after)}")
                val reads = (page["reads"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
                catalogLock.withLock { catalogState.update { it.withReads(reads, asOf) } }
                after = reads.lastOrNull()?.string("agentId")?.takeIf { (page["complete"] as? JsonPrimitive)?.content == "false" }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            missedRefresh()
        }
    }

    /** The computer's refusal of something done here, in home's notice for a few seconds. */
    private fun notice(reason: String) {
        scope.launch {
            noticeState.value = reason
            delay(NOTICE_MILLIS)
            if (noticeState.value == reason) noticeState.value = null
        }
    }

    /**
     * Leaves a Surface (iOS's `leave(surfaceId:)`): its row goes from home
     * at once and comes back if the agent refuses. It takes the Surface out
     * of the person's own list; its content stays for everyone in it. The
     * leave is tried at once and kept until the computer hears it, so one
     * that can't go yet goes when the link is back. Null once left or on
     * its way; otherwise the
     * agent's own words for the refusal, empty where it gave none (the
     * screen says it in its own).
     */
    suspend fun leaveSurface(surfaceId: String): String? {
        // A second ask while one is on its way sends nothing more and shares its answer.
        val intent = intents.pending.value.firstOrNull { it.kind == Intent.LEAVE && it.target == surfaceId }
        // The person confirmed and waits on it: tried at once, link or not (iOS's `attempt`).
        val verdict = if (intent != null) intents.attempt(intent.id)
            else intents.enqueueAndAttempt(Intent.LEAVE, surfaceId, of("surface")).verdict
        return (verdict as? IntentOutbox.Verdict.Refused)?.reason
    }

    private fun of(kind: String) = buildJsonObject { put("kind", kind) }

    /**
     * Sends [intent] (iOS SyncEngine's `deliver`). Gone already (404)
     * counts as done; any other 4xx but a timeout or rate limit is the
     * computer's no, and drops it; everything else is tried again.
     */
    private suspend fun deliver(intent: Intent) {
        val id = AgentClient.escape(intent.target)
        val mutation = buildJsonObject { put("mutationId", intent.id) }
        try {
            when (intent.kind) {
                SURFACE_JOIN -> {
                    val body = client.decode<JsonObject>("POST", "/v0/surfaces/$id/join", mutation)
                    val surface = body["surface"] as? JsonObject
                        ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
                    catalogLock.withLock { catalogState.update { it.withSurface(surface) } }
                }
                TASK_JOIN -> joinTask(id, mutation)
                // Back, then in their list: a server that already joins on unarchive takes the join as nothing new.
                Intent.UNARCHIVE -> if (intent.of == "task") {
                    unarchiveAt("/v0/tasks/$id", intent.id)
                    joinTask(id, JsonObject(emptyMap()))
                } else {
                    throw IntentRefusal("")
                }
                Intent.READ -> client.send("POST", "/v0/agents/$id/read", intent.value)
                Intent.LEAVE -> client.send("POST", if (intent.of == "surface") "/v0/surfaces/$id/leave" else "/v0/tasks/$id/leave", mutation)
                Intent.ARCHIVE -> when (intent.of) {
                    "agent" -> client.send("POST", "/v0/agents/$id/archive", mutation)
                    "bot" -> archiveAt("/v0/bots/$id", "bot")
                    else -> archiveAt("/v0/tasks/$id", "task")
                }
                Intent.RENAME -> {
                    val title = (intent.value["title"] as? JsonPrimitive)?.contentOrNull ?: return
                    when (intent.of) {
                        "bot" -> renameAt("/v0/bots/$id", "bot", title, intent.id)
                        "surface" -> renameAt("/v0/surfaces/$id", "surface", title, intent.id)
                        else -> renameAt("/v0/tasks/$id", "task", title, intent.id)
                    }
                }
                else -> throw IntentRefusal("")
            }
        } catch (e: AgentApiException) {
            if (Permission.refused(e.status, e.code, e.message)) throw IntentRefusal(IntentRefusal.FORBIDDEN)
            if (e.status in 400..499 && (e.status != 404 || intent.kind == SURFACE_JOIN) && e.status != 408 && e.status != 429) throw IntentRefusal(e.message.orEmpty())
            if (e.status != 404) throw e
        }
        // Left or archived: out of the catalog too, so it stays gone once the intent is. A task left is
        // out of the list only, so opening it again joins the person ([TaskAccess]).
        if (intent.kind == Intent.LEAVE && (intent.of ?: "task") == "task") {
            catalogLock.withLock { catalogState.update { it.withoutMembership(intent.target) } }
        } else if (intent.kind == Intent.LEAVE || intent.kind == Intent.ARCHIVE) {
            catalogLock.withLock { catalogState.update { it.withoutListed(intent.of ?: "task", intent.target) } }
        }
        val title = (intent.value["title"] as? JsonPrimitive)?.contentOrNull
        if (intent.kind == Intent.RENAME && title != null) catalogLock.withLock { catalogState.update { it.withName(intent.of ?: "task", intent.target, title) } }
    }

    /** Joins [id]'s task; it takes its place in the person's list with the answer's membership. */
    private suspend fun joinTask(id: String, body: JsonObject) {
        val answer = client.decode<JsonObject>("POST", "/v0/tasks/$id/join", body)
        val task = answer["task"] as? JsonObject ?: return
        catalogLock.withLock { catalogState.update { it.withTask(task, answer["membership"] as? JsonObject) } }
    }

    /** A restore names the version it restores (`If-Match`); one that lost a race reads the newer version and restores that. */
    private suspend fun unarchiveAt(path: String, mutationId: String) {
        repeat(2) { attempt ->
            try {
                client.send("POST", "$path/unarchive", buildJsonObject { put("mutationId", mutationId) }, headers = mapOf("If-Match" to versionOf(path, "task")))
                return
            } catch (e: AgentApiException) {
                if (e.status != 409 || attempt == 1) throw e
            }
        }
    }

    /** Archival names the version it archives (`If-Match`). */
    private suspend fun archiveAt(path: String, key: String) {
        val version = versionOf(path, key)
        client.send("POST", "$path/archive", JsonObject(emptyMap()), headers = mapOf("If-Match" to version))
    }

    /** A rename names the version it renames (`If-Match`); one that lost a race reads the newer version and renames that. */
    private suspend fun renameAt(path: String, key: String, name: String, mutationId: String) {
        repeat(2) { attempt ->
            try {
                client.send("PATCH", path, buildJsonObject { put("name", name); put("mutationId", mutationId) }, headers = mapOf("If-Match" to versionOf(path, key)))
                return
            } catch (e: AgentApiException) {
                if (e.status != 409 || attempt == 1) throw e
            }
        }
    }

    private suspend fun versionOf(path: String, key: String): String {
        val body = AgentClient.json.parseToJsonElement(client.send("GET", path).text) as? JsonObject
        return ((body?.get(key) as? JsonObject)?.get("version") as? JsonPrimitive)?.contentOrNull ?: throw AgentApiException(500, "invalid_response", null)
    }

    /** Every Surface on the computer, joined or not, kept with the catalog (iOS's `SurfaceCatalogFeed`). */
    val surfaces: StateFlow<SurfaceCatalog> = catalogWithIntents.map { (catalog, pending) ->
        SurfaceCatalog.of(catalog.withSurfaceIntents(pending))
    }
        .distinctUntilChanged()
        .flowOn(Dispatchers.Default)
        .stateIn(scope, SharingStarted.Eagerly, SurfaceCatalog.of(catalogState.value))

    /** One Surface, live; null while the catalog doesn't know it. */
    fun surface(surfaceId: String): Flow<Surface?> = surfaces.map { it[surfaceId] }.distinctUntilChanged()

    private val joinRefusalState = MutableStateFlow<Map<String, String>>(emptyMap())

    /** Joins the agent refused, by Surface, with its words (empty where it gave none), until [dismissJoinRefusal]. */
    val joinRefusals: StateFlow<Map<String, String>> = joinRefusalState.asStateFlow()

    fun dismissJoinRefusal(surfaceId: String) = joinRefusalState.update { it - surfaceId }

    /**
     * Joins a Surface the person opened without being in it
     * (`POST /v0/surfaces/:id/join`, desktop de78af49): it takes its place
     * in their list at once and the computer's answer places it. A refusal
     * takes it out again and is kept in [joinRefusals] for the open Surface
     * to say, which stays open. A joined Surface sends nothing. Runs in the
     * session, so leaving the screen doesn't cancel it. Answers null once
     * joined or kept for retry, otherwise the refusal.
     */
    fun joinSurface(surfaceId: String): Deferred<String?> = scope.async {
        val intent = surfaceJoinLock.withLock {
            val known = catalogState.value.withSurfaceIntents(intents.pending.value)
            if (known.surfaces[surfaceId]?.let(Surface::parse)?.joinedBy(known.userId) == true) return@async null
            intents.pending.value.firstOrNull { it.kind == SURFACE_JOIN && it.target == surfaceId }
                ?: intents.enqueue(SURFACE_JOIN, surfaceId)
        }
        val refusal = (intents.attempt(intent.id) as? IntentOutbox.Verdict.Refused)?.reason
        if (refusal != null) joinRefusalState.update { it + (surfaceId to refusal) }
        refusal
    }

    /** What opening [agentId]'s conversation means for its task, live ([TaskAccess]); null for no task's. */
    fun taskAccess(agentId: String): Flow<TaskAccess?> = combine(catalogState, intents.pending) { catalog, pending ->
        TaskAccess.of(catalog, agentId, TaskAccess.brought(pending).keys)?.let { access ->
            val existing = pending.lastOrNull { it.target == access.taskId && (it.kind == TASK_JOIN || it.kind == Intent.UNARCHIVE && it.of == "task") }
            access.copy(pendingId = existing?.id)
        }
    }
        .distinctUntilChanged()
        .flowOn(Dispatchers.Default)

    /**
     * Brings the person into a task they opened (iOS SyncEngine's `bringIn`):
     * joins one they left, and restores one archived (or still being
     * archived) that is theirs to restore, then joins it. It is in their list
     * at once ([withTaskIntents]), kept and sent as any intent, tried at once.
     * Runs in the session, so leaving the screen doesn't cancel it. Null when
     * there is nothing to do; otherwise whether the server took it.
     */
    fun bringIn(access: TaskAccess): Deferred<Boolean>? {
        access.pendingId?.let { id -> return scope.async { intents.verdict(id) is IntentOutbox.Verdict.Taken } }
        val kind = when (access.state) {
            TaskAccess.State.Join -> TASK_JOIN
            TaskAccess.State.Restore -> Intent.UNARCHIVE
            TaskAccess.State.Archiving -> Intent.UNARCHIVE.takeIf { access.mayRestore }
            TaskAccess.State.Member, TaskAccess.State.Locked -> null
        } ?: return null
        return scope.async {
            val result = intents.enqueueAndAttempt(kind, access.taskId, of("task"))
            val verdict = if (result.verdict == IntentOutbox.Verdict.Waiting) intents.verdict(result.intent.id) else result.verdict
            verdict is IntentOutbox.Verdict.Taken
        }
    }

    /**
     * A Surface's one shared chat (desktop b3204bde, `ensureSurfaceChat`):
     * the agent it already has, or the one the computer makes the first time
     * anyone asks. A request that never arrived, or a computer still
     * preparing the chat's folder, is asked again (1, 2, 4 s, under one
     * mutationId); a refusal is thrown at once. Answers the chat's agent ID.
     */
    suspend fun ensureSurfaceChat(surfaceId: String): String {
        surfaces.value[surfaceId]?.chatAgentId?.let { return it }
        val mutationId = AgentClient.newId()
        var wait = 1_000L
        while (true) {
            try {
                val body = client.decode<JsonObject>("POST", "/v0/surfaces/${AgentClient.escape(surfaceId)}/chat", buildJsonObject { put("mutationId", mutationId) })
                (body["surface"] as? JsonObject)?.let { surface -> catalogLock.withLock { catalogState.update { it.withSurface(surface) } } }
                return (body["agent"] as? JsonObject)?.string("id") ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
            } catch (error: AgentApiException) {
                if (error.status in 400..499 || wait > 4_000) throw error
            } catch (error: AgentConnectionException) {
                if (error.reason != AgentConnectionException.Reason.Unavailable || wait > 4_000) throw error
            }
            delay(wait)
            wait *= 2
        }
    }

    /**
     * Refresh the Surface catalog for the lists' pull gesture. A journal or
     * local Surface change during the read wins; its snapshot cannot roll
     * that change back. Merge by resource version and retain accessible
     * instances omitted by older daemons' joined-only response.
     * False means this daemon has no Surface routes (404/501).
     */
    suspend fun refreshSurfaces(): Boolean {
        val before = catalogLock.withLock { catalogState.value }
        val body = try { client.decode<JsonObject>("GET", "/v0/surfaces") }
        catch (error: AgentApiException) { if (error.status == 404 || error.status == 501) return false else throw error }
        val rows = body["surfaces"] as? JsonArray ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        val surfaces = rows.map { it as? JsonObject ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse) }
        if (surfaces.any { Surface.parse(it) == null }) throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        catalogLock.withLock {
            catalogState.update { current ->
                if (current.cursor != before.cursor || current.surfaces !== before.surfaces) current
                else surfaces.fold(current) { catalog, surface -> catalog.withSurface(surface) }
            }
        }
        return true
    }

    /**
     * Whether people make bots here: nowhere for now (Kirill), so new work
     * is always a task. Happy Cloud refuses a person's `POST /v0/bots`
     * anyway: its bots come from its admin bot.
     */
    val makesBots: Boolean get() = false

    /** A bot as `POST /v0/bots` or a change to it answered: home lists it before `bot.created` or `bot.updated` comes. */
    fun upsertBot(bot: JsonObject) {
        catalogState.update { it.withResource("bot", bot) }
    }

    /**
     * New work compose opened and left before its first message (iOS
     * Store's `unsent`): compose again opens the same one, with its kind,
     * name and words. In memory only, like a draft nothing exists for yet.
     */
    @Volatile var unsentWork: UnsentWork? = null

    /** Each agent's one conversation, for whoever shows or follows it ([HeldConversations]). */
    val conversations = HeldConversations(scope)
    internal val cloudMetrics = if (client.cloud) CloudMetrics(clock) {
        val account = AnalyticsAccounts.of(this)
        val span = Analytics.span()
        return@CloudMetrics { event -> span.record(event, account) }
    } else null
    internal val cloudOutbox = cacheFile?.takeIf { client.cloud }?.let { CloudOutbox(File(it.parentFile, "${it.nameWithoutExtension}.outbox")) }
    // The session owns Cloud writes. Removal cancels them and waits for disk work before wiping.
    private val conversationJob = SupervisorJob(scope.coroutineContext[Job])
    internal val conversationScope = CoroutineScope(conversationJob + Dispatchers.Default)

    private suspend fun recoverCloudSends(box: CloudOutbox) {
        try { box.load() } catch (e: CancellationException) { throw e } catch (_: Exception) { return }
        phase.first { it == SyncPhase.Verified }
        for (send in box.pending.value.distinctBy { it.agentId }) conversationScope.launch {
            val task = send.task?.takeUnless { feed.value.conversations.any { row -> row.agentId == send.agentId } }
            val hold = conversations.hold(send.agentId) {
                makeConversation(send.agentId, null, newTask = task, initialChoice = send.choice, draftTask = send.draftTask)
            }
            try {
                hold.conversation.restoreSends()
            } finally { hold.release() }
        }
    }

    /** Where the reader left each agent's conversation, to open on again; read and kept on the main thread. */
    val scrollPlaces = HashMap<String, ScrollPlace>()

    /** For each snapshot read under way, the events applied since it was asked for. Under [catalogLock]. */
    private val snapshotWindows = ArrayList<MutableList<AgentEvent>>()

    private val completions = CompletionWatch()

    // The link starts below, on another thread, before the constructor returns:
    // everything it reads is declared above, or it can find it still null.
    init {
        scope.coroutineContext[Job]!!.invokeOnCompletion { stopHealth(closing = true) }
        scope.coroutineContext[Job]?.invokeOnCompletion { chatStarting.value = false }
        cloudOutbox?.let { box -> conversationScope.launch { recoverCloudSends(box) } }
        intents.handle(setOf(Intent.READ, Intent.ARCHIVE, Intent.LEAVE, Intent.RENAME, SURFACE_JOIN, TASK_JOIN, Intent.UNARCHIVE), ::deliver)
        feedLibrary.start()
        // Disk and journal here; startSecondary owns the once-per-connect catalog read.
        artifacts.start(events, verified = flowOf(false))
        pages?.let { store -> scope.launch { pagesAvailable.collectLatest { if (it) store.follow() } } }
        inbox?.let { store -> scope.launch { client.conversationFeatures.map { it.inbox }.distinctUntilChanged().collectLatest { if (it) store.follow() } } }
        scope.launch {
            intents.rejections.collectLatest { rejection ->
                if (rejection.intent.kind == SURFACE_JOIN) {
                    joinRefusalState.update { it + (rejection.intent.target to rejection.reason) }
                    return@collectLatest
                }
                // Read/seen refusals stay quiet; todos and screens show their own refusals.
                if (rejection.intent.kind == Intent.READ || rejection.intent.kind in FeedLibrary.KINDS || rejection.intent.kind.startsWith("todo.") || rejection.heard) return@collectLatest
                noticeState.value = rejection.reason
                delay(NOTICE_MILLIS)
                if (noticeState.value == rejection.reason) noticeState.value = null
            }
        }
        scope.launch {
            var restored = false
            suspend fun restoreCache() {
                if (restored) return
                val span = Timing.begin("link.cache")
                traced("AgentSession.readCache") { readCache() }?.let { cached -> catalogLock.withLock { catalogState.update { if (it.loaded) it else cached } } }
                span.end("bytes=${cacheFile?.length() ?: 0}")
                restored = true
            }
            // A team server that wants signing in again (a refused refresh) stops the link at once,
            // even with its event stream still open, and it resumes from its cursor after.
            val signedIn = connections.accounts.map { list -> list.none { it.id == connectionId && it.signInRequired } }.distinctUntilChanged()
            // A redial ([networkReturned], [networkMoved]) starts the link over, as iOS's `SyncEngine.reconnect` pauses and starts it.
            combine(active.distinctUntilChanged(), signedIn, redials, ::Triple).collectLatest { (on, signedIn) ->
                linking = on && signedIn
                if (!linking) {
                    cloudMetrics?.paused()
                    chatStarting.value = false
                    if (signedIn) finishHealth(false) else stopHealth()
                    restoreCache()
                }
                when {
                    !signedIn -> statusState.value = AgentLinkStatus.SignInRequired
                    // Off the collector: Tailcat's reads block their thread, and on the collector's
                    // they would hold up the next value, so a background could not stop the link.
                    on -> try { coroutineScope {
                        launch {
                            Timing.mark("link.start", "suspended=${suspended.get()}")
                            beginHealth()
                            // Bring up the shared query/stream tunnel while the kept catalog loads.
                            val warmAsked = CompletableDeferred<Unit>()
                            val warming = launch {
                                try { client.warm(2) { warmAsked.complete(Unit) } }
                                catch (e: CancellationException) { throw e }
                                catch (_: Exception) { /* Warming is best effort; the stream reports a refusal. */ }
                                finally { warmAsked.complete(Unit) }
                            }
                            try {
                                warmAsked.await()
                                restoreCache()
                                // Kept through a background: its tunnels check every way to the
                                // agent before the stream asks them for anything.
                                if (suspended.getAndSet(false)) {
                                    val span = Timing.begin("link.resume")
                                    linkLock.withLock { route?.second }?.resumed()
                                    span.end()
                                }
                                live()
                            } finally { warming.cancel() }
                        }
                    } } finally { phaseState.value = SyncPhase.Offline }
                    statusState.value == AgentLinkStatus.SignInRequired -> statusState.value = AgentLinkStatus.Connecting
                }
            }
        }.invokeOnCompletion { chatStarting.value = false }
        scope.launch {
            settingsQueued.receiveAsFlow().collect { deliverSettings() }
        }
        if (cacheFile != null) {
            // Loading can beat this collector. Its first value may already be a home to keep.
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                catalogState.cacheSnapshots().collect { writeCache(it) }
            }
        }
    }

    /**
     * The phone has a network again (iOS's `SyncEngine.reconnect`): a link
     * not live starts over now, not when its backoff says, and an attempt
     * made without a network is dropped.
     */
    fun networkReturned() {
        // Android can report the very same network after an outage. Its old sockets may
        // still appear connected locally although the server has forgotten them.
        if (client.cloud) return networkMoved()
        Timing.mark("net.returned")
        // Every tunnel kept checks its relay and every path first, replacing only what doesn't answer.
        scope.launch {
            linkLock.withLock { route?.second }?.networkChanged()
            if (!linking || statusState.value != AgentLinkStatus.Connecting) return@launch
            redials.update { it + 1 }
        }
    }

    /**
     * The phone's way out moved to another network, Wi-Fi to cellular
     * (iOS's `SyncEngine.moved`): the stream went out the old way, where it
     * can hang with nothing said until its 40-second silence while home
     * says connected. A running link lets go of the stream's tunnel and the
     * queries' shared main client, and starts
     * over at once, from its cursor, saying connecting until the stream
     * answers; every other tunnel is checked as on a return. A check passes
     * while the old way still answers, and that read then hung with it
     * (13 s, emulator, Wi-Fi silenced a second after the switch).
     */
    fun networkMoved() {
        Timing.mark("net.moved")
        scope.launch {
            val transport = linkLock.withLock { route?.second }
            val status = statusState.value
            if (linking && (status == AgentLinkStatus.Connected || status == AgentLinkStatus.Connecting)) {
                cloudMetrics?.interrupted()
                statusState.value = AgentLinkStatus.Connecting
                // Before the redial, so it asks new tunnels, not ones that went out the old way.
                transport?.reset(RequestCategory.Realtime)
                transport?.reset(RequestCategory.Query)
                redials.update { it + 1 }
            }
            transport?.networkChanged()
        }
    }

    /**
     * The app went to the background (iOS's `AgentConnections.suspended`):
     * the next time the link runs, open now or later, its tunnels are
     * resumed first ([Transport.resumed]). Not on a cold start.
     */
    fun backgrounded() {
        suspended.set(true)
        cloudMetrics?.paused()
        if (client.cloud && statusState.value == AgentLinkStatus.Connected) statusState.value = AgentLinkStatus.Connecting
    }

    /** A fast background/foreground pair can be conflated by the active state flow. */
    fun foregrounded() {
        if (client.cloud && suspended.get() && linking) redials.update { it + 1 }
    }

    /** Stops the link and lets go of the tunnel. */
    suspend fun close() {
        stopHealth(closing = true)
        conversationJob.cancel()
        withContext(kotlinx.coroutines.NonCancellable) { conversationJob.join() }
        chatStarting.value = false
        // Open documents keep what they hold and say goodbye, briefly: a lost link must not hold the close up.
        withContext(kotlinx.coroutines.NonCancellable) { kotlinx.coroutines.withTimeoutOrNull(2_000) { documents.stop() } }
        messaging?.clearAttachmentDrafts()
        withContext(kotlinx.coroutines.NonCancellable) { kotlinx.coroutines.withTimeoutOrNull(2_000) { calls?.closeLeaving() } }
        scope.cancel()
        withContext(kotlinx.coroutines.NonCancellable) {
            media?.stop()
            linkLock.withLock { route?.second?.close(); route = null }
        }
    }

    private suspend fun live() {
        var backoff = INITIAL_BACKOFF
        var firstConnect = true
        while (true) {
            val alreadyWarmed = firstConnect
            firstConnect = false
            awaitSignedIn()
            beginHealth()
            if (statusState.value != AgentLinkStatus.Connected) statusState.value = AgentLinkStatus.Connecting
            // The sign-in this attempt runs under: a refusal it meets signs out only that one.
            val grant = connections.grant(connectionId)
            if (!chatStartUsed) { chatStartUsed = true; chatStarting.value = true }
            try {
                coroutineScope {
                    val cursor = catalogState.value.cursor?.takeIf {
                        resumeAllowed && catalogState.value.loaded && lastHeard?.let { clock() - it in 0 until 30_000L } == true
                    }
                    if (cursor == null) resumeAllowed = false
                    val owner = this
                    val streamAsked = CompletableDeferred<Unit>()
                    val opening = async {
                        val span = Timing.begin("link.stream")
                        try { client.events(cursor) { streamAsked.complete(Unit) }.also { span.end("cursor=${cursor != null}") } }
                        finally { streamAsked.complete(Unit) }
                    }
                    streamAsked.await()
                    val chat = synchronized(chatLock) {
                        chatRead = null
                        chatScope = owner
                        openChat()?.let { prepareChat(it, owner) }
                    }
                    chatStarting.value = false
                    if (!alreadyWarmed) launch { client.warm(2) }
                    val stream = opening.await()
                    phaseState.value = SyncPhase.P0Connecting
                    val snapshot = async {
                        chat?.asked?.forEach { it.await() }
                        if (cursor == null) readSnapshot()
                    }
                    follow(stream, snapshot, resumed = cursor != null) { backoff = INITIAL_BACKOFF }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentConnectionException) {
                when (e.reason) {
                    AgentConnectionException.Reason.Revoked -> {
                        stopHealth(terminal = true)
                        statusState.value = AgentLinkStatus.Revoked
                        connections.update(connectionId) { it.copy(revoked = true) }
                        return
                    }
                    AgentConnectionException.Reason.UpdateRequired -> {
                        stopHealth(terminal = true)
                        statusState.value = AgentLinkStatus.UpdateRequired
                        return
                    }
                    AgentConnectionException.Reason.SignInRequired, AgentConnectionException.Reason.ProfileRequired -> {
                        stopHealth()
                        val profile = e.reason == AgentConnectionException.Reason.ProfileRequired
                        connections.signedOut(connectionId, profile, grant)
                        backoff = INITIAL_BACKOFF
                        continue
                    }
                    else -> reconnecting()
                }
            } catch (e: AgentApiException) {
                // A 409 cursor_unavailable or any refused read: read the snapshot again.
                lastHeard = null
                reconnecting()
            } catch (_: Exception) {
                reconnecting()
            } finally {
                chatStarting.value = false
                intents.setOnline(false)
                synchronized(chatLock) { chatScope = null }
                phaseState.value = SyncPhase.Offline
            }
            delay(backoff + (backoff * JITTER * (random.nextDouble() * 2 - 1)).toLong())
            backoff = (backoff * 2).coerceAtMost(MAX_BACKOFF)
        }
    }

    /**
     * An attempt failed, however it failed: the link is asked again with
     * backoff for as long as it is open, so it is on its way back, as a Happy
     * account's socket is (iOS's `HomeSnapshot.reconnecting`). No link is
     * ever offline: its headers say connecting.
     */
    private fun reconnecting() {
        cloudMetrics?.interrupted()
        finishHealth(false)
        statusState.value = AgentLinkStatus.Connecting
    }

    /**
     * While a team server wants signing in again, the link waits, saying so,
     * and resumes from its cursor once the person has.
     */
    private suspend fun awaitSignedIn() {
        if (connections.accounts.value.none { it.id == connectionId && it.signInRequired }) return
        statusState.value = AgentLinkStatus.SignInRequired
        connections.accounts.first { list -> list.none { it.id == connectionId && it.signInRequired } }
    }

    private suspend fun bootstrapIdentity(bootstrap: WireDesktopBootstrap) {
        val known = connections.accounts.value.firstOrNull { it.id == connectionId }
        val info = AgentIdentity.bootstrap(bootstrap.health, bootstrap.config, known?.name.orEmpty())
        bootstrapConfig = bootstrap.config ?: JsonObject(emptyMap())
        client.noteHealth(bootstrap.health ?: JsonObject(emptyMap()))
        spacesAvailability.noteHealth(info.spaces)
        pluginsAvailability.noteHealth(info.plugins)
        pipelinesAvailability.noteHealth(info.pipelines)
        featuresAvailability.noteHealth(info.features)
        providerSignInAvailability.noteHealth(info.providerSignIn)
        artifactImagesAvailability.noteHealth(info.artifactImages)
        systemMonitorAvailability.noteHealth(info.systemMonitorSurfaces || info.hostSystemMonitor)
        hostSystemMonitorAvailability.noteHealth(info.hostSystemMonitor)
        taskDraftsAvailability.noteHealth(info.taskDrafts)
        val capabilities = bootstrap.health?.get("capabilities") as? JsonObject
        foldersAvailability.noteHealth(capabilities?.get("folders") == JsonPrimitive(true))
        hideSubtasksAvailability.noteHealth(capabilities?.get("hideSubtasksSetting") == JsonPrimitive(true))
        pagesAvailability.noteHealth(capabilities?.get("pages") == JsonPrimitive(true))
        callsAvailability.noteHealth(info.calls)
        avatarHash = info.thumbhash?.takeIf { it != known?.thumbhash || known.avatarFile == null }
        if (known != null) {
            val hasNode = bootstrap.config?.get("node") is JsonObject
            // A pairing acts for whoever its daemon says, a team's member or (standalone) nobody; a sign-in for who signed in.
            // Said only by a `profile.userId` that is there, a member or null: an older daemon's bootstrap has none, and says nothing.
            val said = bootstrap.profile?.containsKey("userId") == true
            val member = bootstrap.profile?.string("userId")
            connections.update(connectionId, info.avatar) {
                val pairing = it.server == null && said
                it.copy(name = info.name, thumbhash = if (hasNode) info.thumbhash else it.thumbhash, revoked = false, instanceId = info.instanceId ?: it.instanceId, userId = if (pairing) member else it.userId, memberRead = it.memberRead || pairing, daemonVersion = info.daemonVersion ?: it.daemonVersion, protocol = info.protocol ?: it.protocol, pushRegistrations = info.pushRegistrations ?: it.pushRegistrations)
            }
        }
    }

    private suspend fun readSnapshot() {
        reads.update { it + 1 }
        val failed = cloudMetrics?.home?.attempt()
        val span = Timing.begin("link.snapshot")
        val response = com.slopus.happy.connection.ResponseTiming()
        val window = ArrayList<AgentEvent>()
        catalogLock.withLock { snapshotWindows += window }
        try {
            val bootstrap = withContext(response) { client.decode<WireDesktopBootstrap>("GET", "/v0/bootstrap/desktop") }
                // Happy Cloud has no projects or workspaces (hc-api 879dff0ad): none listed, so none read.
                .let { if (client.cloud) it.copy(projects = emptyList(), workspaces = emptyList()) else it }
            val decoded = Timing.now()
            val owner = connections.accounts.value.firstOrNull { it.id == connectionId }?.takeIf { it.server != null }?.userId
            if (owner != null && bootstrap.profile?.string("userId") != owner) {
                throw AgentConnectionException(AgentConnectionException.Reason.SignInRequired)
            }
            bootstrapIdentity(bootstrap)
            // A Happy Cloud server's word is its onboarding's (`finished`), read by its driver on every hello, never this `completed`.
            if (awaitsSetup() && onboarding == null) {
                // Its own word decides; a bootstrap that says nothing of it is asked outright before the wait is given up.
                val said = bootstrap.onboarding.setupCompleted()
                if (said != null) setupSaid(said) else scope.launch { checkSetup() }
            }
            team.bootstrap(bootstrap.teammates, bootstrap.profile)
            catalogLock.withLock {
                snapshotWindows.removeAll { it === window }
                catalogState.update { it.withBootstrap(bootstrap, window) }
            }
            scope.launch { completeSnapshot(bootstrap) }
            feedLibrary.bootstrap(bootstrap.feedUnread, bootstrap.cursor, bootstrap.health?.let(com.slopus.happy.feed.FeedCapabilities::of))
            inbox?.bootstrap(bootstrap.inboxUnread)
            span.end("send=${response.sent - span.startedAt} ${response.describe()} decode=${decoded - response.lastByte} apply=${Timing.now() - decoded}")
            cloudMetrics?.home?.fresh()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (catalogState.value.loaded) failed?.invoke()
            throw e
        } finally {
            withContext(kotlinx.coroutines.NonCancellable) { catalogLock.withLock { snapshotWindows.removeAll { it === window } } }
            reads.update { it - 1 }
        }
    }

    /** The journal from the catalog's cursor until the stream ends or fails. */
    private suspend fun follow(stream: com.slopus.happy.connection.TransportStream, snapshot: Deferred<Unit>, resumed: Boolean, onConnected: () -> Unit): Unit = coroutineScope {
        var secondary: Job? = null
        // A proxy can keep the socket busy with comments but never deliver the hello.
        val greeting = if (client.cloud) launch {
            delay(15_000)
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        } else null
        try {
            val parser = ServerSentEventParser()
            while (true) {
                val bytes = stream.read() ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
                lastHeard = clock()
                for (frame in parser.append(bytes)) {
                    // Live document frames go to their documents, never to the journal.
                    if (DocumentStreams.isDocumentFrame(frame.event)) {
                        documents.frame(frame.event, frame.data)
                        continue
                    }
                    if (frame.event == Viewers.FRAME) {
                        viewers.frame(frame.data)
                        continue
                    }
                    val event = frame.toAgentEvent() ?: continue
                    if (event.type == AgentEvent.HELLO) {
                        greeting?.cancel()
                        Timing.mark("link.hello")
                        documents.streams.opened(event.data)
                        val hello = AgentHello.of(event)
                        feedLibrary.hello(continues = hello.resumed && !hello.gap)
                        val wasVerified = phaseState.value == SyncPhase.Verified
                        val replace = (resumed || wasVerified) && (hello.gap || (client.cloud && !hello.resumed))
                        // An interrupted replacement must fetch a whole snapshot next time. A
                        // heartbeat here does not make the new cursor safe to resume from.
                        if (replace) resumeAllowed = false
                        phaseState.value = SyncPhase.P0Live
                        catalogLock.withLock { catalogState.update { it.withHello(hello) } }
                        helloDaemon = hello.daemonId
                        drainingState.value = hello.draining
                        if (!client.cloud) statusState.value = AgentLinkStatus.Connected
                        viewers.opened(event.data.string("streamId"))
                        snapshot.await()
                        if (replace) readSnapshot()
                        resumeAllowed = true
                        phaseState.value = SyncPhase.Verified
                        statusState.value = AgentLinkStatus.Connected
                        cloudMetrics?.verified()
                        Timing.mark("link.verified", "resumed=$resumed")
                        finishHealth(true)
                        intents.setOnline(true)
                        if (catalogState.value.pendingSettings.isNotEmpty()) settingsQueued.trySend(Unit)
                        secondary?.cancel()
                        secondary = launch { startSecondary() }
                        avatarHash?.let { hash ->
                            avatarHash = null
                            scope.launch {
                                val avatar = AgentIdentity.avatar(client.requester, null, client.isOAuth())
                                connections.update(connectionId, avatar) { it.copy(thumbhash = hash) }
                            }
                        }
                        onConnected()
                    } else {
                        if (event.type == "daemon.draining" && event.data["draining"]?.toString() != "false") {
                            val from = event.data.string("daemonId")
                            if (from == null || helloDaemon == null || from == helloDaemon) drainingState.value = true
                        }
                        if (event.type == PUSH_NOTIFICATION_CLEARED) event.data.string("agentId")?.let { agentId ->
                            val ids = (event.data["notificationIds"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
                            clearPushes(agentId, ids)
                        }
                        snapshot.await()
                        if (event.type == "config.updated") bootstrapConfig = null
                        if (client.cloud && event.type in TaskLineChanges.REREAD_BY) scope.launch { rereadTaskChanges() }
                        if (event.type == "git.updated") {
                            val id = event.data.string("workspaceId")
                            val state = WorkspaceLineChanges.parse(event.data["git"])
                            if (id != null && state != null && id in gitWorkspaceIds(feed.value)) receiveGit(mapOf(id to state))
                        }
                        apply(event)
                        if (event.type.startsWith("feed.")) feedLibrary.receive(event)
                        if (event.type == "profile.updated") profileChanged(event)
                    }
                    val listed = { agentId: String -> feed.value.conversations.any { it.agentId == agentId } }
                    if (completions.finished(event, catalogState.value, listed, System.currentTimeMillis()) != null) chime()
                    eventFlow.emit(event)
                }
            }
        } finally {
            greeting?.cancel()
            secondary?.cancel()
            documents.closed()
            viewers.closed()
            feedLibrary.disconnected()
            stream.close()
        }
    }

    /** Delivery is already allowed at Verified. Each read stage follows the previous one. */
    private suspend fun startSecondary() {
        awaitChatReads()
        feedLibrary.connected().join()
        awaitChatReads()
        artifacts.refresh().join()
        awaitChatReads()
        readTaskChanges()
        awaitChatReads()
        val ids = gitWorkspaceIds(feed.value)
        readGit(ids)
        awaitChatReads()
        documents.resumeUnsent()
        watchGit(ids)
    }

    /**
     * A profile changed (iOS `profileChanged`, `authorChanged`): standalone,
     * the event carries it ([AgentCatalog.apply]); in a team it only names
     * who, so the person's own is read again and another member's face too.
     */
    private fun profileChanged(event: AgentEvent) {
        if (event.data["profile"] is JsonObject) return
        val id = event.data.string("userId") ?: return
        if (id != catalogState.value.userId) {
            scope.launch { reread(AgentCatalog.Stale(AgentCatalog.Stale.SNAPSHOT, "")) }
            return
        }
        scope.launch {
            val profile = try {
                client.decode<JsonObject>("GET", "/v0/profile")["profile"] as? JsonObject
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            } ?: return@launch
            catalogLock.withLock { catalogState.update { it.withProfile(profile) } }
        }
    }

    private fun gitWorkspaceIds(feed: AgentFeed): Set<String> = feed.rows.mapNotNull { row ->
        when (row) {
            is AgentFeedRow.Conversation -> row.workspaceId
            is AgentFeedRow.Folder -> row.id
            else -> null
        }
    }.toSet()

    /** One renewing subscription per foreground account; rows never start network work. */
    private suspend fun readGit(ids: Set<String>) {
        if (client.cloud) return
        gitSnapshots.update { it.filterKeys(ids::contains) }
        try {
            val response = client.send("POST", "/v0/git/watch", buildJsonObject {
                put("workspaceIds", JsonArray(ids.sorted().map(::JsonPrimitive)))
            })
            val body = AgentClient.json.parseToJsonElement(response.text) as? JsonObject
            val snapshots = body?.get("snapshots") as? JsonObject
            receiveGit(snapshots.orEmpty().mapNotNull { (id, value) ->
                WorkspaceLineChanges.parse(value)?.takeIf { id in ids }?.let { id to it }
            }.toMap())
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { /* Git is optional; never block the home feed. */ }
    }

    private suspend fun watchGit(initialIds: Set<String>) {
        // Happy Cloud has no folders, so no git.
        if (client.cloud) return
        var previous = initialIds
        combine(feed.map(::gitWorkspaceIds).distinctUntilChanged(), phase) { ids, phase ->
            ids to (phase == SyncPhase.Verified)
        }.distinctUntilChanged().collectLatest { (ids, connected) ->
            if (!connected) return@collectLatest
            if (ids != previous) { awaitChatReads(); readGit(ids) }
            previous = ids
            while (true) {
                delay(30_000)
                awaitChatReads()
                readGit(ids)
            }
        }
    }

    /** Happy Cloud's line counts, every task's in one read; rows never read their own. A failed read keeps what shows. */
    private suspend fun readTaskChanges() {
        if (!client.cloud) return
        taskChangesLock.withLock {
            try {
                taskChanges.value = TaskLineChanges.parse(client.decode<JsonObject>("GET", TaskLineChanges.PATH))
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* Counts are optional; never block the home feed. */ }
        }
    }

    /** Reads the counts again once for a burst of checkout and repository events. */
    private suspend fun rereadTaskChanges() {
        if (!taskChangesQueued.compareAndSet(false, true)) return
        try {
            delay(SNAPSHOT_COALESCE)
        } finally {
            // Events from here on queue the next read.
            taskChangesQueued.set(false)
        }
        readTaskChanges()
    }

    private fun receiveGit(states: Map<String, WorkspaceLineChanges>) {
        gitSnapshots.update { previous ->
            previous + states.filter { (id, state) -> state.scannedAt >= (previous[id]?.scannedAt ?: 0.0) }
        }
    }

    private suspend fun apply(event: AgentEvent) {
        val stale = catalogLock.withLock {
            snapshotWindows.forEach { it += event }
            val applied = catalogState.value.apply(event)
            catalogState.value = applied.catalog
            applied.stale
        }
        for (resource in stale) scope.launch { reread(resource) }
    }

    /** A failed read of a changed resource leaves a hole even though SSE is still
     * delivering events. Use the link's bounded backoff and require a full snapshot. */
    private fun missedRefresh() {
        if (!client.cloud) return
        resumeAllowed = false
        if (linking && phaseState.value == SyncPhase.Verified) {
            statusState.value = AgentLinkStatus.Connecting
            redials.update { it + 1 }
        }
    }

    /** Reads again one resource whose version chain broke, or the snapshot (once for a burst of Surface events). */
    private suspend fun reread(stale: AgentCatalog.Stale) {
        if (stale.kind == AgentCatalog.Stale.SNAPSHOT) {
            if (!snapshotQueued.compareAndSet(false, true)) return
            try {
                delay(SNAPSHOT_COALESCE)
            } finally {
                // Events from here on queue the next read.
                snapshotQueued.set(false)
            }
            try {
                readSnapshot()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                missedRefresh()
            }
            return
        }
        if (stale.kind == AgentCatalog.Stale.FOLDERS) {
            if (!foldersQueued.compareAndSet(false, true)) return
            try {
                delay(SNAPSHOT_COALESCE)
            } finally {
                foldersQueued.set(false)
            }
            readFolders()
            return
        }
        if (stale.kind == "folder") return readFolder(stale.id)
        // Happy Cloud has no projects or workspaces to read.
        if ((stale.kind == "workspace" || stale.kind == "project") && client.cloud) return
        reads.update { it + 1 }
        val (path, key) = when (stale.kind) {
            "project" -> "/v0/projects/${AgentClient.escape(stale.id)}" to "project"
            "workspace" -> "/v0/workspaces/${AgentClient.escape(stale.id)}" to "workspace"
            "bot" -> "/v0/bots/${AgentClient.escape(stale.id)}" to "bot"
            "task" -> "/v0/tasks/${AgentClient.escape(stale.id)}" to "task"
            else -> "/v0/agents/${AgentClient.escape(stale.id)}" to "agent"
        }
        try {
            val answer = client.decode<JsonObject>("GET", path)
            val resource = answer[key] as? JsonObject ?: return
            catalogLock.withLock {
                catalogState.update { catalog ->
                    if (stale.kind == "task") catalog.withTask(resource, answer["membership"] as? JsonObject) else catalog.withResource(stale.kind, resource)
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            missedRefresh()
        } finally {
            reads.update { it - 1 }
        }
    }

    /**
     * Sends the settings changed here, one at a time, while the link is up
     * (iOS's SyncEngine `deliver`): each with its `mutationId` and the time
     * the person made it, the agent's answer kept. A failure keeps the
     * change and its time for the next try; a refusal (4xx) or a revoked
     * phone stops, the change still shown here, as API.md asks of a daemon
     * that has no user settings.
     */
    private suspend fun deliverSettings() {
        var attempt = 0
        while (true) {
            if (phaseState.value != SyncPhase.Verified) return
            val (key, change) = catalogState.value.pendingSettings.entries.minByOrNull { it.key }?.toPair() ?: return
            try {
                val answer = client.decode<JsonObject>(
                    "PUT",
                    "/v0/user-settings/${AgentClient.escape(key)}",
                    buildJsonObject {
                        put("mutationId", change.mutationId)
                        put("value", change.value)
                        put("updatedAt", change.updatedAt)
                    },
                )
                catalogLock.withLock {
                    catalogState.update { it.settingAcknowledged(key, change.mutationId, answer["setting"] as? JsonObject) }
                }
                attempt = 0
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentApiException) {
                if (e.status in 400..499) return
                delay(settingsBackoff(attempt++))
            } catch (e: AgentConnectionException) {
                if (e.reason == AgentConnectionException.Reason.Revoked) return
                delay(settingsBackoff(attempt++))
            } catch (_: Exception) {
                delay(settingsBackoff(attempt++))
            }
        }
    }

    /** 1, 2, 4 … 30 seconds, as iOS retries a setting. */
    private fun settingsBackoff(attempt: Int): Long = (INITIAL_BACKOFF shl attempt.coerceAtMost(5)).coerceAtMost(30_000L)

    /**
     * Search's daemon half for [query] (`POST /v0/search`); null
     * where health hasn't said the daemon has it, and the phone's own
     * results stand alone.
     */
    suspend fun search(query: String): com.slopus.happy.search.SearchAnswer? =
        if (client.search) com.slopus.happy.search.SearchClient(client).search(query, v2 = client.conversationFeatures.value.searchV2) else null

    /**
     * A resource kept beside the catalog for offline use (iOS's
     * `cachedResource` and `keepResource`), by [key]: the artifact list's
     * first page. Deleted with the catalog when the connection goes.
     */
    fun cachedResource(key: String): JsonObject? {
        DiskThread.check()
        return try {
            resourceFile(key)?.takeIf { it.exists() }?.readText()?.let { AgentClient.json.parseToJsonElement(it) as? JsonObject }
        } catch (_: Exception) {
            null
        }
    }

    fun keepResource(key: String, value: JsonObject) {
        DiskThread.check()
        val file = resourceFile(key) ?: return
        try {
            file.parentFile?.mkdirs()
            val temp = File(file.path + ".tmp")
            temp.writeText(value.toString())
            if (!temp.renameTo(file)) temp.delete()
        } catch (_: Exception) {
            // Offline misses this page; the next read keeps it.
        }
    }

    private fun resourceFile(key: String): File? =
        cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + "." + key.filter(Char::isLetterOrDigit) + ".json") }

    private fun readCache(): AgentCatalog? {
        DiskThread.check()
        return try {
            cacheFile?.takeIf { it.exists() }?.readText()?.let { AgentClient.json.decodeFromString(AgentCatalog.serializer(), it) }
        } catch (_: Exception) {
            null
        }
    }

    private fun writeCache(catalog: AgentCatalog) {
        DiskThread.check()
        val file = cacheFile ?: return
        try {
            file.parentFile?.mkdirs()
            val temp = File(file.path + ".tmp")
            temp.writeText(AgentClient.json.encodeToString(AgentCatalog.serializer(), catalog))
            if (!temp.renameTo(file)) temp.delete()
        } catch (_: Exception) {
            // Offline home misses this change; the next one writes it.
        }
    }

    private companion object {
        /** Where the connection keeps whether it has pipelines. */
        const val PIPELINES_AVAILABLE = "pipelines-available"
        const val BILLING_AVAILABLE = "billing-available"
        const val FEATURES_AVAILABLE = "features-available"
        /** Where the connection keeps whether its accounts sign in here. */
        const val PROVIDER_SIGN_IN_AVAILABLE = "provider-sign-in-available"
        const val ARTIFACT_IMAGES_AVAILABLE = "artifact-images-available"
        const val SYSTEM_MONITOR_AVAILABLE = "system-monitor-available"
        const val HOST_SYSTEM_MONITOR_AVAILABLE = "host-system-monitor-available"
        const val TASK_DRAFTS_AVAILABLE = "task-drafts-available"
        const val FOLDERS_AVAILABLE = "folders-available"
        const val PAGES_AVAILABLE = "pages-available"
        const val HIDE_SUBTASKS_AVAILABLE = "hide-subtasks-available"
        const val CALLS_AVAILABLE = "calls-available"
        /** The person wrote in a chat: its push alerts go (happy-cluster's private event). */
        const val PUSH_NOTIFICATION_CLEARED = "push.notification.cleared"

        /** Surface events that come together read the snapshot once. */
        const val SNAPSHOT_COALESCE = 300L
        const val INITIAL_BACKOFF = 1_000L

        /** How long a refusal stays in home's notice (iOS SyncEngine's 5 s). */
        const val NOTICE_MILLIS = 5_000L
        const val MAX_BACKOFF = 5_000L
        const val JITTER = 0.5
    }
}

/** What home's rows take besides the catalog. */
private data class FeedExtras(
    val users: Map<String, TeamUser>,
    val plugins: Boolean,
    val pipelines: Boolean,
    val channels: com.slopus.happy.messaging.MessagingList?,
    val spaces: Boolean,
    val pages: List<com.slopus.happy.pages.PageLine>?,
    val inbox: Int?,
)

/** `completed` of a computer's onboarding answer when it is a JSON boolean; null when it isn't there or is anything else. */
internal fun JsonObject?.setupCompleted(): Boolean? =
    (this?.get("completed") as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toBooleanStrictOrNull()

