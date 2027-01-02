package com.slopus.happy.agent

import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.clienttools.AgentClientToolsBackend
import com.slopus.happy.clienttools.ClientTools
import com.slopus.happy.clienttools.ClientToolsProcess
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingApi
import com.slopus.happy.onboarding.OnboardingDriver
import com.slopus.happy.onboarding.notificationConsent
import com.slopus.happy.onboarding.withNotificationsInChat
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentIdentity
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.agentTransport
import com.slopus.happy.connection.Transport
import com.slopus.happy.conversation.AccountUsage
import com.slopus.happy.conversation.Bootstrap
import com.slopus.happy.conversation.MessagesPage
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsAccounts
import com.slopus.happy.analytics.CloudMetrics
import com.slopus.happy.conversation.CloudOutbox
import com.slopus.happy.ui.conversation.makeConversation
import com.slopus.happy.ui.conversation.syncChat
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
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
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
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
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
 * open, or its server's onboarding chat is on screen, and the app in the foreground): `/v0/events/stream`, then the snapshot
 * unless resuming a recent cursor, reconnecting with backoff (Cloud gets one fast retry)
 * and resuming from the last cursor within 30 seconds of stream bytes.
 * A resumed `hello` with `gap` reads the snapshot again. The catalog is kept in [cacheFile] and read off the main
 * thread as the session starts, so home shows from disk, offline too, and
 * a cold process reads a fresh bootstrap before verifying the new stream.
 */
class AgentSession internal constructor(
    val connectionId: String,
    internal val connections: AgentConnections,
    private val cacheFile: File?,
    active: Flow<Boolean>,
    parent: CoroutineScope,
    makeTransport: (com.slopus.happy.connection.AgentConnectionCredentials) -> Transport = { agentTransport(it.address, it.port, it.publicUrl, it.tailcatAvailable != false) },
    private val random: Random = Random.Default,
    /** Plays the sound of a person's message in a channel or DM ([com.slopus.happy.messaging.HumanSoundWatch] decides when). */
    private val humanSound: () -> Unit = {},
    private val openChat: () -> String? = { null },
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    initiallyActive: Boolean = false,
    /** The connection is the open one, in front: [active] without a chat's own link ([AgentSessions.chatShown]). */
    opened: Flow<Boolean> = active,
    historyAllowed: Flow<Boolean> = flowOf(false),
    /** This process as every server's agents reach it ([clientTools]). */
    private val clientToolsProcess: ClientToolsProcess? = null,
    /** Appearance's Group tool calls, which this connection's chats follow ([com.slopus.happy.conversation.ToolSections]). */
    val toolCallsGrouped: StateFlow<Boolean> = MutableStateFlow(false),
    /** Appearance's Show thinking, which this connection's chats follow: off, they hold no thinking rows. */
    val thinkingShown: StateFlow<Boolean> = MutableStateFlow(false),
    /** Each Happy Cloud server's last onboarding: [onboarding] starts from it, and keeps what it reads. */
    private val onboardingCache: com.slopus.happy.onboarding.CloudOnboardingMarks? = null,
    /** Onboarding completed here: the agent the server landed the person in, null for home. */
    private val onboardingCompleted: (landing: String?) -> Unit = {},
    /** The person's notification consent as each onboarding read says it ([com.slopus.happy.push.NotificationConsents]). */
    private val notificationConsent: (com.slopus.happy.onboarding.NotificationConsent?) -> Unit = {},
    /** A new message queued by the person on this device, once per send. */
    internal val onUserMessage: () -> Unit = {},
    /**
     * Takes away the push alerts shown for a chat (the agent's id), and any
     * named by their notification ids: the person wrote there, from this
     * phone or another device (`push.notification.cleared`).
     */
    internal val clearPushes: (agentId: String, notificationIds: List<String>) -> Unit = { _, _ -> },
    /** Files staged for a viewer or another app ([com.slopus.happy.conversation.MediaFiles.DIRECTORY]): a vault's go when the person loses it. */
    private val stagedFiles: File? = null,
    /** The phone's microphone, encoder and speaker for Happy Calls; without it the session has no [calls]. */
    private val callAudio: (() -> com.slopus.happy.calls.CallAudio)? = null,
) {
    private val scope = CoroutineScope(parent.coroutineContext + SupervisorJob(parent.coroutineContext[Job]) + Dispatchers.IO)
    private val linkLock = Mutex()
    private val snapshotQueued = AtomicBoolean(false)
    private val vaultsQueued = AtomicBoolean(false)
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
            clientToolsProcess?.clientId?.takeIf { client.clientTools },
        )
    }

    /** Shut as the session closes ([close]): nothing it kept is written again. */
    private val seal = com.slopus.happy.data.WriteSeal()

    // Empty until the kept catalog is read off the main thread (init), then live.
    private val catalogState = MutableStateFlow(AgentCatalog())
    private val catalogLock = Mutex()
    private val surfaceJoinLock = Mutex()

    /** Everything home is drawn from; current to [AgentCatalog.cursor]. */
    val catalog: StateFlow<AgentCatalog> = catalogState.asStateFlow()
    private fun accountOwner() = connection?.takeIf { it.server != null && !it.sessionEnded }?.userId
    internal val taskDirectory = TaskDirectory(
        owner = { accountOwner()?.takeIf { it == catalogState.value.userId } },
        kept = { cachedResource(TaskDirectory.RESOURCE) },
        keep = { value ->
            if (value == null) seal.write { resourceFile(TaskDirectory.RESOURCE)?.delete() }
            else keepResource(TaskDirectory.RESOURCE, value)
        },
        get = { path -> client.decode<JsonObject>("GET", path) },
    )

    private val statusState = MutableStateFlow(AgentLinkStatus.Connecting)
    private val redials = MutableStateFlow(0)
    /** Whether the live link runs now (the connection open, the app in front, signed in). */
    @Volatile private var linking = false
    /** Kept through the last background, its tunnels not resumed since ([backgrounded]). */
    private val suspended = AtomicBoolean(false)
    /** The app is away, by [backgrounded] and [returning]. Both under [returnLock]. */
    private var away = false
    /** The app was away, and the link has not started anew since it came back: its stream is from before. */
    private var redialOnReturn = false
    private val returnLock = Any()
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
    /** A connection can be removed or signed in again while a startup response is in flight. */
    private data class SignIn(val generation: Long, val userId: String?)

    private fun signIn() = if (client.cloud) SignIn(connections.grant(connectionId), accountOwner()) else null

    private fun checkSignIn(started: SignIn?) {
        if (started != null && (started != signIn() || connection?.sessionEnded != false)) {
            // A changed sign-in should retry with its own credentials. Never sign it out on an earlier reply.
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        }
    }

    private class ChatRead(val agentId: String, val signIn: SignIn?, val result: Deferred<Result<Pair<Bootstrap, MessagesPage>>>, val asked: List<Deferred<Unit>>) {
        var takenBy: ChatReader? = null
        var hello: AgentEvent? = null
    }
    private val chatLock = Any()
    private var chatRead: ChatRead? = null
    private var chatHello: AgentEvent? = null
    @Volatile internal var chatGeneration = 0L
        private set
    private var chatScope: CoroutineScope? = null
    // Ordering only. An inactive session must never hold a conversation's own reads.
    private val chatStarting = MutableStateFlow(initiallyActive)
    private var chatStartUsed = false

    /** A navigation hint received after stream startup starts immediately, without holding home. */
    fun hintOpenChat(agentId: String) = synchronized(chatLock) {
        if (warmup?.opening(agentId) == true) chatRead = null
        else chatScope?.let { prepareChat(agentId, it) }
        Unit
    }

    private fun prepareChat(agentId: String, owner: CoroutineScope): ChatRead {
        chatRead?.takeIf { it.agentId == agentId }?.let { return it }
        chatReads.update { it + 1 }
        val account = signIn()
        val bootstrapAsked = CompletableDeferred<Unit>()
        val messagesAsked = CompletableDeferred<Unit>()
        // The capability may already be on disk. An unknown server gets the two parallel
        // reads immediately, without waiting for home to announce support.
        val combined = client.cloud && catalogState.value.chatBootstrap
        val asked = if (combined) listOf(bootstrapAsked) else listOf(bootstrapAsked, messagesAsked)
        val result = owner.async {
            try {
                val request: com.slopus.happy.conversation.AgentRequest = { method, path, body, category ->
                    val signal = if (path.substringBefore('?').endsWith("/bootstrap")) bootstrapAsked else messagesAsked
                    try {
                        client.send(method, path, body, category = category, onAsked = { signal.complete(Unit) })
                    } catch (e: AgentApiException) {
                        refusedChat(agentId, account, e)
                        throw com.slopus.happy.conversation.ConversationApiException(e.status, e.code, e.message, e.body as? JsonObject)
                    } finally {
                        signal.complete(Unit)
                    }
                }
                val api = com.slopus.happy.conversation.ConversationApi(null, request, cloud = client.cloud)
                val span = Timing.begin("chat.read")
                Result.success(coroutineScope {
                    if (combined) api.bootstrapWithHistory(agentId)?.let { return@coroutineScope it }
                    val bootstrap = async { api.bootstrap(agentId) }
                    val messages = async { api.messages(agentId) }
                    bootstrap.await() to messages.await()
                }).also { span.end() }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { Result.failure(e) }
        }
        result.invokeOnCompletion { bootstrapAsked.complete(Unit); messagesAsked.complete(Unit); chatReads.update { it - 1 } }
        return ChatRead(agentId, account, result, asked).also { chatRead = it }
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

    // Record the boundary before Verified wakes delivery, even when the chat isn't collecting yet.
    private fun noteChatHello(event: AgentEvent) = synchronized(chatLock) {
        warmup?.clear()
        chatHello = event
        chatGeneration++
        val read = chatRead ?: return@synchronized
        val hello = AgentHello.of(event)
        if (read.hello != null || hello.gap || hello.cursor.isNullOrBlank()) chatRead = null
        else read.hello = event
    }

    /** Recheck after resolving the transport and on each OAuth retry, just before sending. */
    internal fun checkChatWrite(generation: Long) {
        checkSessionAllowed()
        if (phase.value != SyncPhase.Verified || generation != chatGeneration) throw CancellationException("Chat link changed")
    }

    /** One conversation's claim. Only its own read can stand in for this exact opening hello. */
    internal inner class ChatReader(private val agentId: String) {
        private var startedAfter: AgentEvent? = null
        private var preparedGeneration: Long? = null
        private var waiting = false
        private var through: String? = null

        fun needsResync(event: AgentEvent): Boolean = synchronized(chatLock) {
            // A read started by delivery after verification is already catching up this hello.
            if (startedAfter === event) return@synchronized false
            val read = chatRead?.takeIf { it.takenBy === this && it.hello === event } ?: return@synchronized true
            // An in-flight claim checks both cursors on return, falling back to an ordinary read.
            !waiting && !covers(read)
        }

        /** A preload may have been adopted before the greeting that proves it current. */
        fun coversGeneration(generation: Long): Boolean = synchronized(chatLock) {
            if (preparedGeneration == generation && generation == chatGeneration) return@synchronized true
            val read = chatRead ?: return@synchronized false
            generation == chatGeneration && read.takenBy === this && !waiting && covers(read)
        }

        private fun covers(read: ChatRead): Boolean {
            val start = read.hello?.data?.string("cursor") ?: return false
            return through?.let { start <= it } == true
        }

        suspend fun take(): Pair<Bootstrap, MessagesPage>? {
            checkChatAllowed()
            chatStarting.first { !it }
            checkChatAllowed()
            val read = synchronized(chatLock) {
                startedAfter = chatHello
                preparedGeneration = null
                through = null
                chatRead?.takeIf { it.agentId == agentId && it.takenBy == null && chatScope != null && openChat() == agentId }
                    ?.also { it.takenBy = this; waiting = true }
            } ?: run {
                val generation = chatGeneration
                val signIn = signIn()
                val result = warmup?.take(agentId) ?: return null
                checkChatAllowed()
                checkSignIn(signIn)
                return synchronized(chatLock) {
                    if (generation != chatGeneration || phase.value != SyncPhase.Verified || agentId != openChat()) return@synchronized null
                    preparedGeneration = generation
                    result
                }
            }
            try {
                val result = read.result.await()
                checkChatAllowed()
                checkSignIn(read.signIn)
                return synchronized(chatLock) {
                    if (chatRead !== read || chatScope == null || openChat() != agentId) return@synchronized null
                    result.getOrNull()?.let { (bootstrap, page) ->
                        if (bootstrap.cursor != null && page.cursor != null) through = minOf(bootstrap.cursor, page.cursor)
                    }
                    if (read.hello != null && !covers(read)) {
                        startedAfter = read.hello
                        null
                    } else result.getOrThrow()
                }
            } catch (error: CancellationException) {
                // The engine can pause while this independently held conversation still wants history.
                currentCoroutineContext().ensureActive()
                checkChatAllowed()
                return null
            } finally {
                synchronized(chatLock) { waiting = false }
            }
        }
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
        val foreground = agentId == openChat()
        val account = signIn()
        if (foreground) chatReads.update { it + 1 }
        try {
            return read()
        } catch (e: AgentApiException) {
            refusedChat(agentId, account, e)
            throw e
        } finally {
            if (foreground) chatReads.update { it - 1 }
        }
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
        cacheFile?.let { FileIntentStorage(File(it.parentFile, it.nameWithoutExtension + ".intents.json"), seal) } ?: MemoryIntentStorage(),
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

    /**
     * Whether tasks, Happy Spaces and channels offer Change icon… and Remove icon, and an artifact's page its
     * picture too: bootstrap health's `capabilities.entityAvatars`.
     */
    private val entityAvatarsAvailability = keptCapability(ENTITY_AVATARS_AVAILABLE)
    val entityAvatarsAvailable: StateFlow<Boolean> get() = entityAvatarsAvailability.available

    /**
     * Whether Change icon… opens the icon picker, the server's built-in icons beside a picture
     * of the person's: bootstrap health's `capabilities.entityIcons`. Without it, the photo picker alone.
     */
    private val entityIconsAvailability = keptCapability(ENTITY_ICONS_AVAILABLE)
    val entityIconsAvailable: StateFlow<Boolean> get() = entityIconsAvailability.available

    /**
     * Whether bots wear the built-in icons too, and a Space is renamed (`PATCH /v0/spaces/:id`):
     * bootstrap health's `capabilities.entityPictures`. Without it, a bot takes pictures alone and a Space's name is as it is.
     */
    private val entityPicturesAvailability = keptCapability(ENTITY_PICTURES_AVAILABLE)
    val entityPicturesAvailable: StateFlow<Boolean> get() = entityPicturesAvailability.available

    /** Whether the picker offers the server's coloured art (`kind: "art"`): bootstrap health's `capabilities.entityArt`. */
    private val entityArtAvailability = keptCapability(ENTITY_ART_AVAILABLE)
    val entityArtAvailable: StateFlow<Boolean> get() = entityArtAvailability.available

    /** Whether the picker offers the server's emoji (`kind: "emoji"`): bootstrap health's `capabilities.entityEmoji`. */
    private val entityEmojiAvailability = keptCapability(ENTITY_EMOJI_AVAILABLE)
    val entityEmojiAvailable: StateFlow<Boolean> get() = entityEmojiAvailability.available

    /**
     * Whether automata, artifacts, repositories and the server itself take every avatar kind and Edit's
     * picker too: bootstrap health's `capabilities.entityAvatarsEverywhere`.
     */
    private val entityAvatarsEverywhereAvailability = keptCapability(ENTITY_AVATARS_EVERYWHERE_AVAILABLE)
    val entityAvatarsEverywhereAvailable: StateFlow<Boolean> get() = entityAvatarsEverywhereAvailability.available

    @Volatile private var entityIconCatalog: EntityIconCatalog? = null

    /** The server's icons and palette for the picker (`GET /v0/entity-icons`), read once per session. */
    suspend fun entityIcons(): EntityIconCatalog =
        entityIconCatalog ?: EntityIconCatalog.of(client.decode<JsonObject>("GET", EntityIconCatalog.PATH)).also { entityIconCatalog = it }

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

    /** Whether new work may be made private (its owner's alone, with a self-destruct timer): bootstrap health's `capabilities.privateTasks`. */
    private val privateTasksAvailability = keptCapability(PRIVATE_TASKS_AVAILABLE)
    val privateTasksAvailable: StateFlow<Boolean> get() = privateTasksAvailability.available

    /** The connection's artifacts, kept on the phone and read on every connect. */
    val artifacts = com.slopus.happy.artifacts.ArtifactCatalogFeed(
        scope, fetch = { cursor -> ArtifactClient(client).catalog(cursor) },
        fetchOne = { id -> ArtifactClient(client).artifact(ArtifactSource.Catalog(id)) },
        kept = { cachedResource(com.slopus.happy.artifacts.ArtifactCatalogFeed.RESOURCE) },
        keep = { keepResource(com.slopus.happy.artifacts.ArtifactCatalogFeed.RESOURCE, it) },
    )

    /** The person's inbox (§12) on a Happy Cloud server, followed while health says `inbox`; null on any other. */
    val inbox: com.slopus.happy.inbox.InboxStore? =
        if (client.cloud) com.slopus.happy.inbox.InboxStore({ method, path, body -> client.decode<JsonObject>(method, path, body) }, events, scope, me = { catalogState.value.userId }) else null

    /** What was shared with the person and the automata they see, followed while health says `shares`. */
    val shares = com.slopus.happy.shares.SharesStore(com.slopus.happy.shares.SharesClient { method, path, body -> client.decode<JsonObject>(method, path, body) }, events, scope,
        kept = { withContext(Dispatchers.IO) { cachedResource(com.slopus.happy.shares.SharesStore.AUTOMATA_RESOURCE) } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(com.slopus.happy.shares.SharesStore.AUTOMATA_RESOURCE, value) } },
    )

    /** Health's `capabilities.shares`: Share shows, and shared things join Recent. */
    val sharesAvailable: StateFlow<Boolean> = client.conversationFeatures.map { it.shares }.distinctUntilChanged().stateIn(scope, SharingStarted.Eagerly, false)

    /** Whose conversations are automata's and whose aren't, as anything but their list and the catalog said it. */
    val agentKinds = com.slopus.happy.automata.AgentKinds(
        kept = { withContext(Dispatchers.IO) { cachedResource(com.slopus.happy.automata.AgentKinds.RESOURCE) } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(com.slopus.happy.automata.AgentKinds.RESOURCE, value) } },
    )

    /**
     * Whether [agentId]'s conversation is an automaton's, as [com.slopus.happy.automata.AutomatonLookup] decides it:
     * the one place that does, whatever opened the conversation. [asked]: the ask for the list whose answer settles
     * one nothing here knows ([com.slopus.happy.shares.SharesStore.askAutomata]). [root]: whether its record names no parent; null unread.
     */
    fun automatonLookup(agentId: String, asked: Int? = null, root: Boolean? = null): Flow<com.slopus.happy.automata.AutomatonLookup> =
        combine(client.healthRead, client.conversationFeatures, shares.state, catalogState, agentKinds.state) { read, features, state, catalog, kinds ->
            com.slopus.happy.automata.AutomatonLookup.of(agentId, client.cloud, features.shares.takeIf { read }, state, catalog, kinds, asked, root)
        }.distinctUntilChanged()

    /** [automatonLookup] as it stands now. */
    fun automatonLookupNow(agentId: String, asked: Int? = null, root: Boolean? = null): com.slopus.happy.automata.AutomatonLookup =
        com.slopus.happy.automata.AutomatonLookup.of(
            agentId, client.cloud, client.conversationFeatures.value.shares.takeIf { client.healthRead.value }, shares.state.value, catalogState.value, agentKinds.state.value, asked, root,
        )

    /** [agentId]'s chat was read and nothing makes it an automaton's: remembered, where the server really said so. */
    internal fun ordinary(agentId: String) {
        if (client.cloud && (catalogState.value.hasOwner(agentId) || shares.state.value.listed != null)) {
            agentKinds.note(mapOf(agentId to com.slopus.happy.automata.AgentKind.Ordinary))
        }
    }

    /** An automaton's canvas, followed by the screen that shows it. */
    internal fun automatonCanvas(automatonId: String) =
        com.slopus.happy.automata.AutomatonCanvasSource(automatonId, com.slopus.happy.automata.ClusterAutomata(client), events, conversationScope)

    /** What was shared, while the server has shares. */
    private val sharedEntries: Flow<List<com.slopus.happy.shares.SharedEntry>> =
        combine(sharesAvailable, shares.state) { on, state -> if (on) state.entries else emptyList() }.distinctUntilChanged()

    /** The server has automata: the read of them succeeded, while it has shares. Home's Automations row. */
    private val automataAvailable: Flow<Boolean> =
        combine(sharesAvailable, shares.state) { on, state -> on && state.listed != null }.distinctUntilChanged()

    /** The inbox's unread for home's row; null where the server keeps no inbox. */
    private val inboxUnread: Flow<Int?> =
        if (inbox == null) flowOf(null) else combine(client.conversationFeatures, inbox.state) { features, state -> if (features.inbox) state.unread else null }.distinctUntilChanged()

    /** Whether the server keeps Hide subtasks (§11): bootstrap health's `capabilities.hideSubtasksSetting`. */
    private val hideSubtasksAvailability = keptCapability(HIDE_SUBTASKS_AVAILABLE)
    val hideSubtasksAvailable: StateFlow<Boolean> get() = hideSubtasksAvailability.available

    /** Whether the server lays out the new sidebar (docs/sidebar-layout.md): bootstrap health's `capabilities.sidebarLayout`. */
    private val sidebarLayoutAvailability = keptCapability(SIDEBAR_LAYOUT_AVAILABLE)
    val sidebarLayoutAvailable: StateFlow<Boolean> get() = sidebarLayoutAvailability.available

    /** Whether the server splits and separates two sidebar items: bootstrap health's `capabilities.sidebarSplits`. */
    private val sidebarSplitsAvailability = keptCapability(SIDEBAR_SPLITS_AVAILABLE)
    val sidebarSplitsAvailable: StateFlow<Boolean> get() = sidebarSplitsAvailability.available

    /** Whether the server keeps tab folders in the sidebar: bootstrap health's `capabilities.sidebarFolders`. */
    private val sidebarFoldersAvailability = keptCapability(SIDEBAR_FOLDERS_AVAILABLE)
    val sidebarFoldersAvailable: StateFlow<Boolean> get() = sidebarFoldersAvailability.available

    /** Whether a tab folder is shared with people (`POST /v0/shares`): bootstrap health's `capabilities.sidebarFolderShares`. */
    private val sidebarFolderSharesAvailability = keptCapability(SIDEBAR_FOLDER_SHARES_AVAILABLE)
    val sidebarFolderSharesAvailable: StateFlow<Boolean> get() = sidebarFolderSharesAvailability.available

    /** Whether the server says who has a folder or a document shared with people (`GET /v0/shares/people`): bootstrap health's `capabilities.sharePeople`. */
    private val sharePeopleAvailability = keptCapability(SHARE_PEOPLE_AVAILABLE)
    val sharePeopleAvailable: StateFlow<Boolean> get() = sharePeopleAvailability.available

    /** Whether a private document is shared with people (`POST /v0/shares`): bootstrap health's `capabilities.privateDocumentShares`. */
    private val privateDocumentSharesAvailability = keptCapability(PRIVATE_DOCUMENT_SHARES_AVAILABLE)
    val privateDocumentSharesAvailable: StateFlow<Boolean> get() = privateDocumentSharesAvailability.available

    /** Whether a tab folder wears a picture of its own: bootstrap health's `capabilities.sidebarFolderAvatars`. */
    private val sidebarFolderAvatarsAvailability = keptCapability(SIDEBAR_FOLDER_AVATARS_AVAILABLE)
    val sidebarFolderAvatarsAvailable: StateFlow<Boolean> get() = sidebarFolderAvatarsAvailability.available

    /** The person's new sidebar, its spaces, pins and recents, followed while health says `sidebarLayout`; kept on the phone. */
    val sidebarLayout = com.slopus.happy.sidebar.SidebarLayoutStore(
        { method, path, body -> client.decode<JsonObject>(method, path, body) }, events, scope,
        kept = { withContext(Dispatchers.IO) { cachedResource(com.slopus.happy.sidebar.SidebarLayoutStore.RESOURCE) } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(com.slopus.happy.sidebar.SidebarLayoutStore.RESOURCE, value) } },
        avatar = { folderId, change ->
            checkSessionAllowed()
            AgentClient.json.parseToJsonElement(EntityAvatarChange.send(client, com.slopus.happy.sidebar.SidebarFolder.avatarPath(folderId), change).text) as? JsonObject ?: JsonObject(emptyMap())
        },
    )

    /** Whether the server keeps widgets: bootstrap health's `capabilities.widgets`. */
    private val widgetsAvailability = keptCapability(WIDGETS_AVAILABLE)

    /** Whether the server keeps the team's handbook: bootstrap health's `capabilities.handbook`. Home's Handbook row. */
    private val handbookAvailability = keptCapability(HANDBOOK_AVAILABLE)
    val handbookAvailable: StateFlow<Boolean> get() = handbookAvailability.available

    /** Whether the server keeps vaults: bootstrap health's `capabilities.vaultsApi` on Happy Cloud, a daemon's `vaults`. Home's Files row. */
    private val vaultsAvailability = keptCapability(if (client.cloud) CLOUD_VAULTS_AVAILABLE else VAULTS_AVAILABLE)

    /**
     * Whether home lists Memory: a server with the team's handbook keeps its
     * memory too (memory has no health flag of its own; it is a feature
     * plugin), unless the person's feature plugins say it is off. A route
     * refused as not installed turns it off ([Feature.notInstalled]).
     */
    private val memoryAvailable: Flow<Boolean> =
        combine(handbookAvailability.available, features.unavailable(com.slopus.happy.memory.Memory.FEATURE)) { served, off -> served && !off }.distinctUntilChanged()

    /** Every live widget, followed while health says `widgets`; its state is null while it doesn't. */
    val widgets = com.slopus.happy.widgets.WidgetStore({ method, path, body -> client.decode<JsonObject>(method, path, body) }, events)

    /** The scripts of the widgets on screen, closed as the session ends. */
    val widgetScripts = com.slopus.happy.widgets.WidgetScripts(
        com.slopus.happy.widgets.CoreWidgetInterpreter, widgets.state,
        com.slopus.happy.widgets.WidgetTexts(
            com.slopus.happy.widgets.WidgetTexts.PREAMBLES, cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".preambles") }, seal,
            ask = { path -> client.send("GET", path).body }, reread = widgets::reread,
        )::text,
    )

    /** The base styles the server draws widgets' web pages with. */
    val widgetPageStyles = com.slopus.happy.widgets.WidgetTexts(
        com.slopus.happy.widgets.WidgetTexts.PAGE_STYLES,
        cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".pagestyles") }, seal,
        ask = { path -> client.send("GET", path).body }, reread = widgets::reread,
    )

    /** Whether the server has home suggestion cards (happy-cluster's home cards): bootstrap health's `capabilities.homeCards`. */
    private val homeCardsAvailability = keptCapability(HOME_CARDS_AVAILABLE)

    /** Whether the server raises GenUI forms (docs/genui-forms.md): bootstrap health's `capabilities.genuiForms`. */
    private val genuiFormsAvailability = keptCapability(GENUI_FORMS_AVAILABLE)

    /**
     * The GenUI forms waiting for the person, followed while health says `genuiForms`: the tray over a chat's
     * composer and the chat list's labels read them. Off, every chat keeps its inline cards.
     */
    val genuiForms = com.slopus.happy.forms.HttpFormSource(client)

    /** The server's home suggestion cards, read on every connect while health says `homeCards`; in memory only. */
    val homeCards = HomeCardsStore({ method, path, body -> client.decode<JsonObject>(method, path, body) }, events)

    /** Whether the server has stickers (docs/stickers.md): bootstrap health's `capabilities.stickers`. */
    private val stickersAvailability = keptCapability(STICKERS_AVAILABLE)
    /** Kept from the last run until health is read, unlike [ConversationFeatures.stickers]: a start with no network has the smiley it had. */
    val stickersAvailable: StateFlow<Boolean> get() = stickersAvailability.available

    /** The stickers the member may send, followed while health says `stickers`. */
    val stickers = com.slopus.happy.stickers.StickersStore(
        { method, path, body -> client.decode<JsonObject>(method, path, body) }, events,
        kept = { keptFlag(STICKERS_TO_SEND) },
        keep = { value -> keepFlag(STICKERS_TO_SEND, value) },
    )

    /** The one order this connection's pictures are read in: avatars, icons, stickers, documents' and chats'. */
    val pictureQueue = com.slopus.happy.media.PictureQueue.reading(cloud = client.cloud)

    /** The widgets' pictures and web pages, kept by digest. */
    val widgetFiles = com.slopus.happy.widgets.WidgetFiles(
        cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".widgetfiles") }, seal, pictureQueue,
        ask = { path -> client.send("GET", path, category = RequestCategory.Picture).body }, reread = widgets::reread,
    )

    /** The widgets' web pages that run, wherever they stand; ended as the session closes. */
    val widgetPages = com.slopus.happy.ui.widgets.WidgetPages(client, widgetPageStyles, widgets.state, widgetFiles::read)

    /** Stickers' pictures by digest, read once and drawn by every chat of the connection. */
    val stickerArt = com.slopus.happy.stickers.StickerArt(
        com.slopus.happy.stickers.StickerImages(cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".stickers") }, pictureQueue) { path -> client.send("GET", path, category = RequestCategory.Picture).body },
    )

    /** Hide subtasks as the person set it, on any device: off unless turned on (§11). */
    val subtasksHidden: StateFlow<Boolean> = catalogState.map { DesktopSettings.subtasksHidden(it.settingValues) }
        .distinctUntilChanged()
        .stateIn(scope, SharingStarted.Eagerly, false)

    /** Where [agentId]'s row opens with a mention of the person waiting ([AgentCatalog.waitingMention]); null without the server's window around a message. */
    fun mentionIn(agentId: String): HappyLink.Message? =
        if (client.conversationFeatures.value.messageWindow) catalogState.value.waitingMention(agentId) else null

    /** Hides or shows subtasks on home, here and on every device. */
    fun setSubtasksHidden(hidden: Boolean) {
        scope.launch { setSetting(DesktopSettings.HIDE_SUBTASKS, JsonPrimitive(hidden)) }
    }

    /** Whether the person shares when they read others' messages (§5.4); on unless turned off. */
    val receiptsSent: StateFlow<Boolean> = catalogState.map { DesktopSettings.receiptsSent(it.settingValues) }
        .distinctUntilChanged()
        .stateIn(scope, SharingStarted.Eagerly, true)

    /** Shares or stops sharing the person's reads, here and on every device. */
    fun setReceiptsSent(sent: Boolean) {
        scope.launch { setSetting(DesktopSettings.SEND_RECEIPTS, JsonPrimitive(sent)) }
    }

    /** The provider accounts' sign-ins (Settings › Inference), made when a page first asks. */
    val providerAccounts: ProviderAccounts by lazy { ProviderAccounts(AgentProviderSignIns(client), events, scope) }

    /** A capability kept in the connection's resources under [resource], so home's row doesn't come and go on each start. */
    private fun keptCapability(resource: String) = CapabilityAvailability(
        probe = null,
        kept = { keptFlag(resource) },
        keep = { value -> keepFlag(resource, value) },
        scope = scope,
    )

    private suspend fun keptFlag(resource: String): Boolean? =
        withContext(Dispatchers.IO) { (cachedResource(resource)?.get("available") as? kotlinx.serialization.json.JsonPrimitive)?.content?.toBooleanStrictOrNull() }

    private suspend fun keepFlag(resource: String, value: Boolean) {
        withContext(Dispatchers.IO) { keepResource(resource, JsonObject(mapOf("available" to kotlinx.serialization.json.JsonPrimitive(value)))) }
    }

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
        if (handoff != null || answer.continueOnDesktop) {
            val waiting = answer.continueOnDesktop || handoff?.waiting == true
            if (!waiting && !awaitsSetup()) return
            connections.update(connectionId) { account ->
                if (account.sessionEnded || connections.grant(connectionId) != grant) account else {
                    setupState.value = !waiting
                    account.copy(awaitsSetup = waiting)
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
            if (driver.answered.value?.continueOnDesktop == true) return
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
        }, link.signedOut, link.accessRefused, link.clientId)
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

    /** Whether the person set this server up in the signup chat, as the server last said (else as it was kept). */
    private fun interviewed(): Boolean = onboarding?.let { (it.answered.value ?: it.flow.value.onboarding)?.interviewed } == true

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
                    val client = onboardingClient(grant)
                    val answer = client.decode<JsonObject>("GET", "/v0/onboarding")
                    OnboardingApi.resolve(client, answer).also {
                        if (grant == connections.grant(connectionId) && key != null) onboardingCache?.keepOnboarding(key, answer)
                        // Read on each `onboarding.updated` (a consent change publishes one) and as the app comes back.
                        notificationConsent(it.notificationConsent)
                    }
                },
                // Never from a phone that waits for the computer's setup ([awaitComputerSetup]): the computer completes it.
                complete = { grant ->
                    // After the signup chat the Chief of Staff starts at once: the chat was its introduction. Opened from the chat
                    // just now, so does it, even where the last answer read here was from before the chat's end.
                    val chatted = onboarding?.flow?.value?.chatted == true
                    if (awaitsSetup()) null else OnboardingApi.complete(onboardingClient(grant.generation), grant.binding, chiefIntro = !interviewed() && !chatted).also {
                        if (grant.generation == connections.grant(connectionId)) onboardingCompleted(it.agent)
                    }
                },
                events = events, active = active, scope = scope, open = opened,
                mark = { onboardingCache?.computerStep(onboardingKey) },
                paymentsEnabled = { ClusterPayments(onboardingClient(connections.grant(connectionId))).account().enabled },
                generation = { connections.grant(connectionId) },
                received = ::cloudSetupSaid,
                waiting = ::awaitsSetup,
                initial = onboardingKey?.let { onboardingCache?.onboarding(it)?.withNotificationsInChat() },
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
        FeedLookups.of(scope, client, beforeNetwork = { checkSessionAllowed() }) { ArtifactClient(client).artifact(ArtifactSource.Catalog(it)) }.also { lookups ->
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

    /** People's names read by ID (`GET /v0/users?ids=`, [references]): anyone on the server, the team directory's or not. */
    private val readNames = MutableStateFlow<Map<String, String>>(emptyMap())

    /**
     * Everyone this phone can name: the team directory's people, then
     * anyone else's name as read by ID, such as a DM's other person who
     * shares no team or task with the reader.
     */
    val people: StateFlow<Map<String, TeamUser>> = combine(team.users, readNames) { known, read ->
        known + read.mapNotNull { (id, name) ->
            val user = known[id]
            if (user != null && user.name.isNotEmpty()) null else id to (user?.copy(name = name) ?: TeamUser(id, name))
        }
    }.stateIn(scope, SharingStarted.Eagerly, team.users.value)

    /** Each agent the person sent a message to, by its ID ([com.slopus.happy.share.ShareTargets]). */
    internal val sentToAgents = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 16, onBufferOverflow = kotlinx.coroutines.channels.BufferOverflow.DROP_OLDEST)

    /**
     * What another app shared with an agent, by its ID, on disk until its
     * chat's draft has it ([com.slopus.happy.conversation.Conversation.putInDraft]).
     * Read from disk when a chat first asks.
     */
    internal val sharedWords by lazy {
        com.slopus.happy.messaging.MessagingTextDrafts(
            scope,
            kept = { withContext(Dispatchers.IO) { cachedResource(SHARED_WORDS) } },
            keep = { value -> withContext(Dispatchers.IO) { keepResource(SHARED_WORDS, value) } },
        )
    }

    /** The server's previews of its own links in messages (`capabilities.happyLinkPreviews`), kept for this connection alone. */
    val happyPreviews = com.slopus.happy.shares.HappyPreviews { url ->
        com.slopus.happy.shares.HappyPreview.parse(client.decode<kotlinx.serialization.json.JsonObject>("GET", "/v0/link-previews?url=" + java.net.URLEncoder.encode(url, "UTF-8")))
    }

    /**
     * Links sent to an agent's chat from the share sheet (Send to…), by its ID, on disk until
     * the end of its draft has them ([com.slopus.happy.conversation.Conversation.appendToDraft]).
     */
    internal val sharedLinks by lazy {
        com.slopus.happy.messaging.MessagingTextDrafts(
            scope,
            kept = { withContext(Dispatchers.IO) { cachedResource(SHARED_LINKS) } },
            keep = { value -> withContext(Dispatchers.IO) { keepResource(SHARED_LINKS, value) } },
        )
    }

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
                onStickerGone = { stickers.refresh() },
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

    /**
     * A Happy Cloud server's `GET /v0/config` `config`, read again on every
     * connect and `config.updated`, for its `featureFlags` (calls, quests);
     * null until read, and on any other server. A failed read keeps what was known.
     */
    private val cloudConfig: StateFlow<JsonObject?> = MutableStateFlow<JsonObject?>(null).also { config ->
        if (client.cloud) scope.launch {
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
    }

    init {
        calls?.let { store ->
            scope.launch {
                combine(callsAvailability.available, cloudConfig) { served, flags -> com.slopus.happy.calls.callsOffered(served, flags) }
                    .distinctUntilChanged()
                    .collect { store.availableUpdate(it) }
            }
        }
    }

    /** Whether a Happy Cloud server's links are on, and the computers they may name; null on any other server. */
    val links: com.slopus.happy.links.ServerLinks? = if (!client.cloud) null else com.slopus.happy.links.ServerLinks(
        cloudConfig, events, scope,
        read = { checkSessionAllowed(); Computers.names(client) },
        kept = { keptFlag(com.slopus.happy.links.ServerLinks.RESOURCE) },
        keep = { keepFlag(com.slopus.happy.links.ServerLinks.RESOURCE, it) },
    )

    /**
     * A Happy Cloud server's quests (prototype, `/v0/quests`): null on any
     * other server. Its list is null while the config's `featureFlags` lack
     * `quests`. Each is a task ([com.slopus.happy.content.ContentKind.Quest]);
     * Happy Agent's own projects are [AgentCatalog.projects], unrelated.
     */
    val quests: com.slopus.happy.quests.QuestsStore? =
        if (client.cloud) {
            val api = com.slopus.happy.quests.QuestsClient(client)
            com.slopus.happy.quests.QuestsStore(
                read = { checkSessionAllowed(); api.list() },
                events = events, config = cloudConfig, scope = scope,
                kept = { withContext(Dispatchers.IO) { cachedResource(com.slopus.happy.quests.QuestsStore.RESOURCE) } },
                keep = { value -> withContext(Dispatchers.IO) { keepResource(com.slopus.happy.quests.QuestsStore.RESOURCE, value) } },
            )
        } else {
            null
        }

    /** What the server refused of the changes made here to its tasks' content, until the person is told ([com.slopus.happy.content.UnsavedEdits]). */
    val unsavedEdits: com.slopus.happy.content.UnsavedEditsBoard = com.slopus.happy.content.UnsavedEditsBoard { agentId ->
        contents?.titleOf(agentId).orEmpty()
    }

    /** The tasks of a Happy Cloud server that have content ([com.slopus.happy.content.ContentTasks]); null on any other. */
    val contents: com.slopus.happy.content.ContentTasks? = if (!client.cloud) null else com.slopus.happy.content.ContentTasks(
        scope, events, cloudConfig, catalogState,
        kept = { withContext(Dispatchers.IO) { cachedResource(CONTENTS) } },
        keep = { value -> withContext(Dispatchers.IO) { keepResource(CONTENTS, value) } },
        readable = ::readsAgent,
        reread = { reread(AgentCatalog.Stale(AgentCatalog.Stale.SNAPSHOT, "")) },
        forget = { agentId, kind ->
            // The one place a kind says what of it this phone keeps.
            when (kind) {
                com.slopus.happy.content.ContentKind.Document -> ownDocuments.forget(agentId)
                com.slopus.happy.content.ContentKind.TodoList -> todoLists.forget(agentId)
                // Its page kept nothing but what it chose on a card and what it staged for other apps.
                com.slopus.happy.content.ContentKind.Artifact -> ArtifactSource.Task(agentId).let { source ->
                    com.slopus.happy.ui.genui.GenUiState.forget(client, source)
                    withContext(Dispatchers.IO) { stagedFiles?.listFiles { file -> file.name.startsWith("${source.fileKey}-") }?.forEach { it.deleteRecursively() } }
                }
                // All of it is its task's, which goes below.
                com.slopus.happy.content.ContentKind.Quest, null -> Unit
            }
            forgetTask(agentId)
        },
    )

    /** The kinds the server's tasks show as their content; one whose flag is off is a plain task's. */
    private val contentsOn: Flow<Set<com.slopus.happy.content.ContentKind>> = (contents?.offer ?: MutableStateFlow(null)).map { it?.on.orEmpty() }.distinctUntilChanged()

    /**
     * Whether the person may read [agentId], as the server says now; one they may is in the catalog as it stands.
     * Not theirs is `404`, or `403 no_access` where a policy or its privacy keeps a published one from them. Any
     * other refusal is of the request, says nothing of the agent and is asked again.
     */
    private suspend fun readsAgent(agentId: String): Boolean {
        val agent = try {
            client.decode<JsonObject>("GET", "/v0/agents/${AgentClient.escape(agentId)}")["agent"] as? JsonObject
        } catch (e: AgentApiException) {
            if (e.status == 404 || (e.status == 403 && e.code == "no_access")) return false
            throw e
        } ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        // One this phone doesn't hold stays out of its catalog, unless its page asks ([meetContent]).
        catalogLock.withLock { catalogState.update { if (agentId in it.agents) it.withAgent(agent) else it } }
        return true
    }

    /** Reads [agentId], one this phone hasn't met, for the content its task may have. One that can't be read says nothing. */
    internal suspend fun meetContent(agentId: String) {
        if (contents?.offer?.value?.on.isNullOrEmpty() || agentId in catalogState.value.agents) return
        if (catalogState.value.sidebarOnly) return meetOwner(agentId)
        try {
            val agent = client.decode<JsonObject>("GET", "/v0/agents/${AgentClient.escape(agentId)}")["agent"] as? JsonObject ?: return
            if (com.slopus.happy.content.ContentKind.of(agent["about"]) == null) return
            catalogLock.withLock { catalogState.update { it.withAgent(agent) } }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }

    /** What [agentId]'s page shows now ([contentShown]). */
    private fun shownNow(agentId: String, catalog: AgentCatalog, pending: List<Intent>, permissions: ServerPermissions, offer: com.slopus.happy.content.ContentOffer?, readOnly: Set<String>, plain: Set<String>): com.slopus.happy.content.ContentShown {
        val task = com.slopus.happy.content.ContentTask.of(catalog, agentId, IntentOverlay.of(pending), TaskAccess.brought(pending).keys, permissions.canWrite && agentId !in readOnly)
        return when {
            agentId in plain -> com.slopus.happy.content.ContentShown.Plain
            task != null && offer?.on?.contains(task.kind) == true -> com.slopus.happy.content.ContentShown.Content(task)
            // One that may have content, or one never met where they have it: not known yet.
            offer == null && task != null -> com.slopus.happy.content.ContentShown.Asking
            !offer?.on.isNullOrEmpty() && agentId !in catalog.agents && catalog.taskOf(agentId) == null -> com.slopus.happy.content.ContentShown.Asking
            else -> com.slopus.happy.content.ContentShown.Plain
        }
    }

    fun contentShownNow(agentId: String): com.slopus.happy.content.ContentShown {
        val contents = contents ?: return com.slopus.happy.content.ContentShown.Plain
        return shownNow(agentId, catalogState.value, intents.pending.value, permissions.value, contents.offer.value, contents.readOnly.value, contents.plain.value)
    }

    /** What [agentId]'s page shows, live: its conversation, or its task's content with the conversation beside it. */
    fun contentShown(agentId: String): Flow<com.slopus.happy.content.ContentShown> {
        val contents = contents ?: return flowOf(com.slopus.happy.content.ContentShown.Plain)
        return combine(catalogWithIntents, permissions, contents.offer, contents.readOnly, contents.plain) { (catalog, pending), permissions, offer, readOnly, plain ->
            shownNow(agentId, catalog, pending, permissions, offer, readOnly, plain)
        }.distinctUntilChanged().flowOn(Dispatchers.Default)
    }

    /**
     * The list of quests may be the first, or the only, word of a change (`quests.changed`): of a chat here that
     * turned into one, whose agent is read for what it is now, and of one that is no longer the person's to read.
     */
    init {
        quests?.let { store ->
            scope.launch {
                var before = emptySet<String>()
                store.quests.collect { list ->
                    // One with no task is a server's from before they were tasks: it has no agent.
                    val now = list.orEmpty().filter { it.taskId != null }.mapTo(HashSet()) { it.id }
                    if (list != null) contents?.unlisted(before - now)
                    before = now
                    for (id in now) if (id in catalogState.value.agents && catalogState.value.contentOf(id) == null) scope.launch {
                        try {
                            readsAgent(id)
                        } catch (e: CancellationException) {
                            throw e
                        } catch (_: Exception) {
                            // Its own events, or the next snapshot, say it too.
                        }
                    }
                }
            }
        }
    }

    /**
     * Makes a task with an empty [kind] as its content, under [ids], a draft of the person's own, and answers its agent.
     * The empty one of that [kind] they left behind is that one again, as New Tab's thread is. A lost answer asked
     * again under the same IDs makes no second.
     */
    suspend fun createContent(kind: com.slopus.happy.content.ContentKind, ids: com.slopus.happy.conversation.NewTask): String {
        catalogState.value.emptyDraftAgent(kind)?.let { return it }
        val answer = client.decode<JsonObject>("POST", "/v0/tasks", buildJsonObject {
            put("id", ids.taskId)
            put("agentId", ids.agentId)
            put("mutationId", ids.mutationId)
            put("draft", true)
            put("about", buildJsonObject { put("kind", kind.wire) })
        })
        val task = answer["task"] as? JsonObject
        val agentId = (task?.get("agent") as? JsonObject)?.string("id") ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        catalogLock.withLock { catalogState.update { it.withTask(task, answer["membership"] as? JsonObject) } }
        return agentId
    }

    /** Makes a draft task private, or shared again; a published one is private for good. */
    suspend fun setTaskPrivate(taskId: String, private: Boolean) {
        val answer = client.decode<JsonObject>("PATCH", "/v0/tasks/${AgentClient.escape(taskId)}", buildJsonObject { put("private", private) })
        (answer["task"] as? JsonObject)?.let { task -> catalogLock.withLock { catalogState.update { it.withTask(task) } } }
    }

    /** Names the task of [content] [title], which outlives the page it was typed on; one that doesn't take is said ([com.slopus.happy.content.ContentTasks.titleRefused]). */
    fun retitle(content: com.slopus.happy.content.ContentTask, title: String) {
        val taskId = content.taskId ?: return
        // Undispatched, so two names go in the order they were typed.
        scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            renameNow("task", taskId, title)?.let { contents?.titleRefused(com.slopus.happy.content.TitleRefused(content.agentId, title, it)) }
        }
    }

    /** Chats no longer the person's to read: whoever still holds one writes nothing of it back ([keepChat], [upsertAgent]). */
    private val goneChats = HashSet<String>()

    /** [agentId]'s newest history kept on this phone, unless it is no longer theirs. */
    internal fun keepChat(agentId: String, value: JsonObject) { synchronized(goneChats) { if (agentId !in goneChats) keepResource(CHAT + agentId, value) } }
    internal fun keptChat(agentId: String): JsonObject? = synchronized(goneChats) {
        if (agentId in goneChats) return null
        val kept = cachedResource(CHAT + agentId) ?: return null
        val owner = kept.string("preparedFor") ?: return kept
        // A prepared page is only an offline preview. While connected ChatReader can
        // adopt the original response with its live journal and grant checks intact.
        if (phase.value == SyncPhase.Verified) return null
        val catalog = catalogState.value
        val access = TaskAccess.of(catalog, agentId) ?: return null
        kept.takeIf {
            owner == historyOwner() && catalog.userId == owner && access.state == TaskAccess.State.Member &&
                catalog.cursor != null && catalog.cursor == kept.string("preparedAtCursor") &&
                access.taskId == kept.string("preparedTask")
        }
    }

    /** [agentId]'s task is no longer the person's: it leaves this phone with everything under it, what was read of it, what waited to be sent and its alerts. Answers the agents that went. */
    private suspend fun forgetTask(agentId: String): Set<String> {
        val gone = catalogLock.withLock {
            val gone = catalogState.value.withoutAgentTask(agentId).second
            // First, so an answer read before this and handled after it changes nothing.
            synchronized(goneChats) { goneChats += gone }
            catalogState.update { it.withoutAgentTask(agentId).first }
            gone
        }
        withContext(Dispatchers.IO) { synchronized(goneChats) { gone.forEach { if (it in goneChats) resourceFile(CHAT + it)?.delete() } } }
        cloudOutbox?.let { box ->
            try {
                box.load()
                box.pending.value.filter { it.agentId in gone }.forEach { box.remove(it.agentId, it.id) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Never delivered either: the server refuses it.
            }
        }
        for (id in gone) {
            messaging?.drafts?.let { drafts ->
                val key = com.slopus.happy.messaging.MessagingSource.agentDraft(id)
                drafts.answer(key, null)
                drafts.forward(key, null)
            }
            clearPushes(id, emptyList())
        }
        return gone
    }

    init {
        // Theirs again: its chat is kept as any other's.
        if (contents != null) scope.launch {
            catalogState.collect {
                catalogLock.withLock { synchronized(goneChats) { if (goneChats.isNotEmpty()) catalogState.value.agents.let { now -> goneChats.removeAll { it in now } } } }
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

    /** Whether the server shows its quests, and those last read; none on any other server. */
    private val questsShown: Flow<Pair<Boolean, List<com.slopus.happy.quests.Quest>>> =
        quests?.let { store -> combine(store.shown, store.quests) { shown, list -> (shown == true) to list.orEmpty() }.distinctUntilChanged() }
            ?: kotlinx.coroutines.flow.flowOf(false to emptyList())

    /** Home's rows, derived off the main thread; equal rows keep their instances. */
    val feed: StateFlow<AgentFeed> = combine(
        catalogWithIntents, combine(gitSnapshots, taskChanges, ::Pair),
        feedLibrary.state.map { if (it.available == true) it.unread else null }.distinctUntilChanged(),
        combine(
            combine(people, widgets.state.map { it != null }.distinctUntilChanged(), combine(handbookAvailable, memoryAvailable, vaultsAvailability.available, ::Triple), ::Triple),
            combine(pluginsAvailable, pipelinesAvailable, automataAvailable, ::Triple), combine(messaging?.list ?: MutableStateFlow(null), spacesAvailable, inboxUnread, ::Triple),
            combine(sharedEntries, questsShown, contentsOn, ::Triple),
        ) { (users, widgets, team), (plugins, pipelines, automations), (channels, spaces, inbox), (shared, quests, contents) ->
            FeedExtras(users, plugins, pipelines, automations, channels, spaces, inbox, shared, widgets, team.first, team.second, team.third, quests.first, quests.second, contents)
        },
    ) { (catalog, pending), (git, tasks), feedUnread, extras ->
        AgentFeed.derive(
            catalog.withPending(pending).withTaskIntents(pending), git = git, taskChanges = tasks, intents = IntentOverlay.of(pending), feedUnread = feedUnread, users = extras.users,
            plugins = extras.plugins, pipelines = extras.pipelines, automations = extras.automations, widgets = extras.widgets,
            handbook = extras.handbook, memory = extras.memory, files = extras.files, recent = client.cloud, cloud = client.cloud, messaging = extras.channels, spaces = extras.spaces,
            reads = catalog.reads(),
            // Read off the catalog these rows are of, never a flow beside it: hidden ones would show for a moment.
            hideSubtasks = DesktopSettings.subtasksHidden(catalog.settingValues),
            inboxUnread = extras.inbox,
            shared = extras.shared,
            quests = extras.quests,
            questList = extras.questList,
            contents = extras.contents,
        )
    }
        // The forms waiting in each conversation, beside its title; none while the server raises none.
        .combine(genuiForms.summaries) { feed, forms -> feed.withForms(forms) }
        .distinctUntilChanged()
        .scan(null as AgentFeed?) { previous, next -> AgentFeed.reuse(previous, next) }
        // The seed is no feed: never shown, so a cached home never blinks empty.
        .filterNotNull()
        .distinctUntilChanged { a, b -> a === b }
        .flowOn(Dispatchers.Default)
        .stateIn(scope, SharingStarted.Eagerly, AgentFeed.derive(catalogState.value))

    /**
     * The Chief of Staff's name as this server calls it ([AgentFeed.chiefOfStaffName]), live: bootstrap's,
     * a rename by its `bot.updated`, and the kept catalog's before either; null for the generic words.
     */
    val chiefOfStaffName: StateFlow<String?> = feed
        .map { it.chiefOfStaffName() }
        .distinctUntilChanged()
        .stateIn(scope, SharingStarted.Eagerly, feed.value.chiefOfStaffName())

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
        AgentSharingState.from(catalog, accounts.firstOrNull { it.id == connectionId }?.protocol, client.cloud)
    }.distinctUntilChanged().stateIn(scope, SharingStarted.Eagerly,
        AgentSharingState.from(catalogState.value, connections.accounts.value.firstOrNull { it.id == connectionId }?.protocol, client.cloud))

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

    /** The settings on the owner's Settings › Server page, on the main thread ([ServerSettingsEditor]). */
    val serverSettings: ServerSettingsEditor by lazy {
        val source = ServerSettingsSource { method, path, body -> client.decode<JsonObject>(method, path, body) }
        ServerSettingsEditor(source, events, CoroutineScope(scope.coroutineContext + SupervisorJob(scope.coroutineContext[Job]) + Dispatchers.Main.immediate))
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

    /**
     * What the composer's `@` and `#` offer besides people: the person's
     * vaults (a local daemon's Surfaces), bots, tasks and project chats, and the channels
     * ([com.slopus.happy.autocomplete.MentionPlaces]), derived off the main thread.
     */
    val mentionPlaces: com.slopus.happy.autocomplete.MentionSource by lazy {
        val channels = messaging?.let { source -> combine(source.list, source.browsed) { list, browsed -> list.linkable(browsed) } }
            ?: kotlinx.coroutines.flow.flowOf(emptyList())
        val automata = combine(sharesAvailable, shares.state) { on, state -> if (on) state.listed.orEmpty() else emptyList() }.distinctUntilChanged()
        val mentionCompute = combine(
            mentionComputers?.items ?: kotlinx.coroutines.flow.flowOf(null), mentionRepositories?.items ?: kotlinx.coroutines.flow.flowOf(null),
        ) { computers, repositories -> computers.orEmpty() to repositories.orEmpty() }
        val places = combine(
            combine(catalog, feed, client.conversationFeatures.map { it.vaultLinks }.distinctUntilChanged(), ::Triple), channels, artifacts.state.map { it.items }.distinctUntilChanged(), mentionSpaces, combine(automata, mentionCompute, ::Pair),
        ) { (catalog, feed, vaultLinks), linkable, artifacts, spaces, (automata, compute) ->
            com.slopus.happy.autocomplete.MentionPlaces.of(catalog, feed, linkable, artifacts, spaces, automata, cloud = client.cloud, vaultLinks = vaultLinks, computers = compute.first, repositories = compute.second)
        }
            .distinctUntilChanged()
            .flowOn(Dispatchers.Default)
            .stateIn(scope, SharingStarted.Eagerly, com.slopus.happy.autocomplete.MentionPlaces.Empty)
        // `#` offers every channel the reader can open: their own, and every public one, read as it opens.
        com.slopus.happy.autocomplete.MentionSource(
            places,
            messaging?.let { source ->
                suspend {
                    source.readPublic()
                    com.slopus.happy.autocomplete.MentionPlaces.channels(source.list.value.linkable(source.browsed.value))
                }
            },
            ask = {
                readMentionSpaces()
                mentionComputers?.ask()
                mentionRepositories?.ask()
            },
        ).also { readMentionSpaces() }
    }

    /** A Happy Cloud server's computers the person sees, read once an `@` or a message names one; null on any other server. */
    private val mentionComputers: OnDemandList<com.slopus.happy.autocomplete.MentionComputer>? = if (!client.cloud) null else OnDemandList(
        scope, events, { it.type == "compute.nodes.updated" || it.type == "runners.updated" || OnDemandList.access(it) }, Dispatchers.IO,
    ) { checkSessionAllowed(); Computers.mentions(client) }

    /** Its repositories, read as [mentionComputers] are. */
    private val mentionRepositories: OnDemandList<com.slopus.happy.autocomplete.MentionRepository>? = if (!client.cloud) null else OnDemandList(
        scope, events, { it.type.startsWith("repository.") || OnDemandList.access(it) }, Dispatchers.IO,
    ) { checkSessionAllowed(); Repositories.mentions(client) }

    private val mentionSpacesState = MutableStateFlow<List<com.slopus.happy.spaces.Space>?>(null)
    /** The Spaces the person joined, as Spaces' own list reads them (`GET /v0/spaces?joined=true`): an `@` offers them and their links read by name. Null until read. */
    private val mentionSpaces: Flow<List<com.slopus.happy.spaces.Space>> = mentionSpacesState.map { it.orEmpty() }
    private val mentionSpacesRead = java.util.concurrent.atomic.AtomicBoolean(false)

    /** Reads [mentionSpaces] once, where the server has Spaces, and again as they change; a failed read is asked again by the next `@`. */
    private fun readMentionSpaces() {
        if (!spacesAvailable.value || !mentionSpacesRead.compareAndSet(false, true)) return
        scope.launch(Dispatchers.IO) {
            suspend fun read() = try {
                mentionSpacesState.value = com.slopus.happy.spaces.SpacesClient(client).list(joined = true, query = "").spaces
                true
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                false
            }
            if (!read()) {
                mentionSpacesRead.set(false)
                return@launch
            }
            events.filter(com.slopus.happy.spaces.SpacesClient.Companion::changes).collect { read() }
        }
    }

    /** What the Happy references in this connection's messages read as, and the titles and names they need read. */
    val references: com.slopus.happy.references.ReferenceReader by lazy {
        com.slopus.happy.references.ReferenceReader(
            scope, catalog, events,
            readArtifact = { checkSessionAllowed(); ArtifactClient(client).artifact(ArtifactSource.Catalog(it)) },
            readUsers = { checkSessionAllowed(); TeamMembers.names(client, it) },
            readAgent = { id ->
                checkSessionAllowed()
                client.decode<JsonObject>("GET", "/v0/agents/${AgentClient.escape(id)}")["agent"] as? JsonObject
                    ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
            },
            directory = team.users.map { users -> users.mapNotNull { (id, user) -> user.name.takeIf(String::isNotEmpty)?.let { id to it } }.toMap() },
            users = readNames,
            channels = messaging?.let { source ->
                combine(source.list, source.browsed) { list, browsed -> list.linkable(browsed).associate { (channel, _) -> channel.id to channel.name.orEmpty() } }
            } ?: kotlinx.coroutines.flow.flowOf(emptyMap()),
            // A link to a channel the reader isn't in is named from the server's public ones, read once.
            readChannels = { messaging?.askPublic() },
            spaces = mentionSpaces.map { spaces -> spaces.associate { it.id to it.title } },
            readSpaces = ::readMentionSpaces,
            cloud = client.cloud,
            computers = mentionComputers?.items?.map { items -> items?.associate { it.id to it.name } } ?: kotlinx.coroutines.flow.flowOf(emptyMap()),
            repositories = mentionRepositories?.items?.map { items -> items?.associate { it.id to it.name } } ?: kotlinx.coroutines.flow.flowOf(emptyMap()),
            readComputers = { mentionComputers?.ask() },
            readRepositories = { mentionRepositories?.ask() },
            quests = quests?.let { com.slopus.happy.quests.QuestsStore.names(it.quests) } ?: kotlinx.coroutines.flow.flowOf(emptyMap()),
            links = links?.on ?: kotlinx.coroutines.flow.flowOf(false),
            // Channels and DMs by ID, as a share link (`surfaces/<id>`) names them.
            chats = messaging?.let { source ->
                combine(source.list, team.users) { list, people ->
                    val me = catalogState.value.userId
                    list.channels.associate { joined ->
                        val channel = joined.channel
                        channel.id to (channel.name?.takeIf { !channel.isDm && it.isNotBlank() }?.let { "#$it" }
                            ?: channel.others(me).mapNotNull { people[it]?.name?.ifBlank { null } }.joinToString(", "))
                    }
                }
            } ?: kotlinx.coroutines.flow.flowOf(emptyMap()),
        )
    }

    init {
        // A DM's people the team directory doesn't name are read by ID; one a read failed for is asked
        // again when the DMs or the names change, and on every reconnect.
        messaging?.let { source ->
            scope.launch {
                kotlinx.coroutines.flow.merge(
                    combine(source.list, people) { list, _ -> list },
                    events.filter { it.type == AgentEvent.HELLO }.map { source.list.value },
                ).collect { list ->
                    val me = catalogState.value.userId
                    references.readPeople(list.channels.filter { it.channel.isDm }.flatMap { it.channel.others(me) })
                }
            }
        }
    }
    /**
     * The connection's todo lists, kept on the phone and changed offline
     * first; made with the session so changes kept from an earlier run go
     * out once the link is up, whether or not a list is opened.
     */
    val todos: com.slopus.happy.todos.TodoLibrary = com.slopus.happy.todos.connectionTodos(this, client, scope)

    /** The todos of the server's tasks that are todo lists ([contents]), by their agents' IDs, as [todos] keeps an artifact's. */
    val todoLists: com.slopus.happy.todos.TodoLibrary = com.slopus.happy.todos.connectionTodoLists(
        this, client, scope, served = { contents?.shows(com.slopus.happy.content.ContentKind.TodoList) == true },
    ) { agentId, text -> refusedContent(com.slopus.happy.content.ContentKind.TodoList, agentId, text) }

    private fun refusedContent(kind: com.slopus.happy.content.ContentKind, agentId: String, text: String) {
        unsavedEdits.add(kind, agentId, text)
        contents?.refused(agentId)
    }

    /** The connection's vaults: their routes, live events and the uploads in flight, which outlive the screen that started them. */
    val vaults: com.slopus.happy.vaults.Vaults by lazy {
        com.slopus.happy.vaults.Vaults(
            client, events, scope,
            kept = { key -> kotlinx.coroutines.withContext(Dispatchers.IO) { cachedResource(key) } },
            keep = { key, value -> kotlinx.coroutines.withContext(Dispatchers.IO) { keepVaultFolder(key, value) } },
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
    val documents = DocumentLibrary(client, cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".documents") }, scope, seal)

    /** What the server's tasks that are documents hold ([contents]), by their agents' IDs, as [documents] keeps an artifact's, in a folder of their own. */
    val ownDocuments: DocumentLibrary = DocumentLibrary(
        client, cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".owndocuments") }, scope, seal,
        com.slopus.happy.documents.DocumentHome.Own, served = { contents?.shows(com.slopus.happy.content.ContentKind.Document) == true },
    ) { agentId, text -> refusedContent(com.slopus.happy.content.ContentKind.Document, agentId, text) }

    /** Who else is on the conversations and Surfaces this phone shows. */
    val viewers = Viewers(scope, AgentViewersBackend(
        client,
        deviceKind = { if (deviceIsTablet()) "tablet" else "phone" },
        deviceId = { client.environment.sendingDeviceId.takeIf { client.conversationFeatures.value.userLocation } },
    ))

    /** What this device is, as the server's other reports of it say; a phone where it can't be read. */
    private suspend fun deviceIsTablet(): Boolean = try {
        clientToolsProcess?.device()?.tablet == true
    } catch (_: java.io.IOException) {
        false
    }

    /** Whether the people on screen are online, when they last were, and their statuses. */
    val peopleNow = com.slopus.happy.presence.PeopleNow(
        scope, events,
        served = { client.conversationFeatures.value.let { it.presence || it.userStatus } },
        read = { ids -> com.slopus.happy.presence.PeopleNow.read(client, ids) },
    )

    /** What this server's agents may do in the app; null where nothing is offered (a session apart from the app). */
    val clientTools: ClientTools? = clientToolsProcess?.let { ClientTools(scope, AgentClientToolsBackend(client), it, connectionId) }

    val pictures = AgentPictures(
        connectionId, cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + ".pictures") }, pictureQueue,
        fetchFile = { path -> client.send("GET", path, category = RequestCategory.File).body },
    ) { path -> client.send("GET", path, category = RequestCategory.Picture).body }

    /** The installation this connection is to, as health last named it. */
    internal fun instanceId(): String? = connections.accounts.value.firstOrNull { it.id == connectionId }?.instanceId

    /** One conversation as the catalog knows it, live; null while unknown. */
    fun agent(agentId: String): Flow<WireAgent?> = catalogState
        .map { it.agents[agentId] }
        .distinctUntilChanged()
        .map { it?.let(AgentCatalog::decodeAgent) }

    /** A conversation the chat read on its own (bootstrap, a send's answer): home sees it at once. One read before it was lost ([goneChats]) doesn't come back by it. */
    fun upsertAgent(agent: WireAgent) {
        val element = AgentClient.json.encodeToJsonElement(WireAgent.serializer(), agent) as JsonObject
        catalogState.update { if (synchronized(goneChats) { agent.id in goneChats }) it else it.withAgent(element) }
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

    /** Sets a private task's self-destruct timer to [afterMs] from now, or clears it with null (`PATCH /v0/tasks/:id`); `task.updated` brings the time. */
    suspend fun setTaskSelfDestruct(taskId: String, afterMs: Long?) {
        client.send("PATCH", "/v0/tasks/$taskId", buildJsonObject { put("selfDestructAfterMs", afterMs?.let { JsonPrimitive(it) } ?: kotlinx.serialization.json.JsonNull) })
    }

    /** Deletes a private task for good (`DELETE /v0/tasks/:id`): off home at once. One already gone is gone. */
    suspend fun deleteTask(taskId: String) {
        try {
            client.send("DELETE", "/v0/tasks/$taskId")
        } catch (e: AgentApiException) {
            if (e.status != 404) throw e
        }
        catalogLock.withLock { catalogState.update { it.withoutTask(taskId) } }
    }

    /**
     * Puts [change] (a picture or a built-in icon) on a task as its own icon, or takes its icon away with null
     * (`PUT`/`DELETE /v0/tasks/:id/avatar`). Nothing changes here until the computer answers:
     * its `{task, membership}` goes to the catalog, as `task.updated` would bring it. A refusal throws.
     */
    suspend fun setTaskIcon(taskId: String, change: EntityAvatarChange?) {
        val answer = EntityAvatarChange.send(client, EntityIcon.taskPath(taskId), change)
        val body = AgentClient.json.parseToJsonElement(answer.text) as? JsonObject
        val task = body?.get("task") as? JsonObject ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        catalogLock.withLock { catalogState.update { it.withTask(task, body["membership"] as? JsonObject) } }
    }

    /**
     * The server's own avatar as `PUT` or `DELETE /v0/node/avatar` answered (`{ config }`,
     * `capabilities.entityAvatarsEverywhere`): kept on its connection, its picture read again.
     */
    suspend fun noteNodeAvatar(answer: JsonObject) {
        val avatar = ((answer["config"] as? JsonObject)?.get("node") as? JsonObject)?.get("avatar") as? JsonObject
        val face = avatar?.takeIf { com.slopus.happy.connection.isFace(it) }
        val picture = if (avatar == null || face?.string("kind") == "emoji") com.slopus.happy.connection.NodeAvatar.None
            else AgentIdentity.avatar(client.requester, null, client.isOAuth())
        connections.update(connectionId, picture) { it.copy(thumbhash = avatar?.string("thumbhash"), face = face) }
    }

    /** Renames the server itself (`PATCH /v0/config`, `node.name`; a Happy Cloud server's owner's): its connection is called so at once. */
    suspend fun renameNode(name: String) {
        client.send("PATCH", "/v0/config", buildJsonObject { put("node", buildJsonObject { put("name", name) }) })
        connections.update(connectionId) { it.copy(name = name) }
    }

    /** Names a task or bot (`kind`): the row wears it at once. */
    suspend fun rename(kind: String, id: String, title: String): Intent =
        intents.enqueue(Intent.RENAME, id, buildJsonObject { put("kind", kind); put("title", title) })

    /** [rename], tried at once: null once taken or on its way, else the server's refusal, empty where it gave no words. */
    suspend fun renameNow(kind: String, id: String, title: String): String? =
        (intents.enqueueAndAttempt(Intent.RENAME, id, buildJsonObject { put("kind", kind); put("title", title) }).verdict as? IntentOutbox.Verdict.Refused)?.reason

    /**
     * Names a vault, tried at once: every screen wears the name when the server has taken it, and a refusal
     * (`content.write`, the vault's `manage` policy) throws.
     */
    suspend fun renameVault(id: String, name: String) {
        renameVaultAt(AgentClient.escape(id), name, AgentClient.newId())
        catalogLock.withLock { catalogState.update { it.withName(if (client.cloud) "vault" else "surface", id, name) } }
    }

    // A new snapshot owns its continuation. Older pages must never restore a badge it cleared.
    private var snapshotGeneration = 0L

    /** After a snapshot: the reads past its first page (§3.3). */
    private suspend fun completeSnapshot(bootstrap: WireDesktopBootstrap, generation: Long) {
        if (bootstrap.readsComplete != false) return
        val query = if (bootstrap.sidebarOnly) "mentionsOnly=true&" else ""
        var after = bootstrap.reads.orEmpty().lastOrNull()?.string("agentId")
        try {
            while (after != null) {
                val asOf = catalogLock.withLock {
                    if (generation != snapshotGeneration) return
                    catalogState.value.conversationReads
                }
                val page = client.decode<JsonObject>("GET", "/v0/conversation-reads?${query}after=${AgentClient.escape(after)}")
                val reads = (page["reads"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
                catalogLock.withLock {
                    if (generation != snapshotGeneration) return
                    catalogState.update { it.withReads(reads, asOf) }
                }
                if ((page["complete"] as? JsonPrimitive)?.content != "false") return
                val next = reads.lastOrNull()?.string("agentId") ?: return
                if (next <= after) return
                after = next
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
        // Happy Cloud has no Surface to join or leave: one an earlier build kept is done, with nothing sent.
        if (client.cloud && (intent.kind == SURFACE_JOIN || intent.kind == Intent.LEAVE && intent.of == "surface")) return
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
                    // With its chats, the work in it stopped and its worktree's folder removed (API.md).
                    "workspace" -> archiveAt("/v0/workspaces/$id", "workspace")
                    else -> archiveAt("/v0/tasks/$id", "task")
                }
                Intent.RENAME -> {
                    val title = (intent.value["title"] as? JsonPrimitive)?.contentOrNull ?: return
                    when (intent.of) {
                        "bot" -> renameAt("/v0/bots/$id", "bot", title, intent.id)
                        // `surface` on Happy Cloud is a vault an earlier build renamed.
                        "surface", "vault" -> renameVaultAt(id, title, intent.id)
                        else -> renameAt("/v0/tasks/$id", "task", title, intent.id)
                    }
                }
                else -> throw IntentRefusal("")
            }
        } catch (e: AgentApiException) {
            // A vault the person has lost: the name given it isn't, and goes when it is back ([vaultAccess]).
            if (client.cloud && intent.renamesVault && (e.status == 403 || e.status == 404)) {
                refreshVaults()
                if (intent.target !in catalogState.value.readableVaults) throw IntentHeld(IntentRefusal.FORBIDDEN)
            }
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
        if (intent.kind == Intent.RENAME && title != null) catalogLock.withLock { catalogState.update { it.withName(if (client.cloud && intent.of == "surface") "vault" else intent.of ?: "task", intent.target, title) } }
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

    /** Happy Cloud takes a vault's name without a version; a computer's, a Surface, is renamed as a bot is. */
    private suspend fun renameVaultAt(id: String, name: String, mutationId: String) {
        if (client.cloud) client.send("PATCH", "/v0/vaults/$id", buildJsonObject { put("name", name); put("mutationId", mutationId) })
        else renameAt("/v0/surfaces/$id", "surface", name, mutationId)
    }

    private suspend fun versionOf(path: String, key: String): String {
        val body = AgentClient.json.parseToJsonElement(client.send("GET", path).text) as? JsonObject
        return ((body?.get(key) as? JsonObject)?.get("version") as? JsonPrimitive)?.contentOrNull ?: throw AgentApiException(500, "invalid_response", null)
    }

    /** Names given here and not yet taken, and on a local daemon the Surfaces joined and left, over the catalog. */
    private fun AgentCatalog.withPending(pending: List<Intent>): AgentCatalog = if (client.cloud) withVaultIntents(pending) else withSurfaceIntents(pending)

    /** A local daemon's Surfaces, joined or not (none on Happy Cloud), kept with the catalog (iOS's `SurfaceCatalogFeed`). */
    val surfaces: StateFlow<SurfaceCatalog> = catalogWithIntents.map { (catalog, pending) ->
        SurfaceCatalog.of(catalog.withPending(pending))
    }
        .distinctUntilChanged()
        .flowOn(Dispatchers.Default)
        .stateIn(scope, SharingStarted.Eagerly, SurfaceCatalog.of(catalogState.value))

    /** The connection's vaults, live: Happy Cloud's own, or a local daemon's vault Surfaces. */
    val vaultList: StateFlow<VaultList> = catalogWithIntents.map { (catalog, pending) ->
        VaultList.of(catalog.withPending(pending), client.cloud)
    }
        .distinctUntilChanged()
        .flowOn(Dispatchers.Default)
        .stateIn(scope, SharingStarted.Eagerly, VaultList.of(catalogState.value, client.cloud))

    /** One vault, live; null while the list doesn't hold it. */
    fun vault(vaultId: String): Flow<Vault?> = vaultList.map { it[vaultId] }.distinctUntilChanged()

    private val vaultReads = Mutex()

    /**
     * Reads the vaults again (`GET /v0/vaults`; a local daemon's with its
     * Surfaces). One read at a time, so the last to answer is the newest. A
     * Happy Cloud server without `vaultsApi` has none, and is never asked
     * the old way.
     */
    suspend fun refreshVaults() {
        if (!client.cloud) {
            refreshSurfaces()
            return
        }
        // Not heard from yet: what the phone holds stands.
        if (!client.healthRead.value) return
        vaultReads.withLock {
            if (!client.conversationFeatures.value.vaults) {
                catalogLock.withLock { catalogState.update { it.withVaults(emptyList()) } }
                return
            }
            val rows = client.decode<JsonObject>("GET", "/v0/vaults")["vaults"] as? JsonArray
                ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
            vaultAccess { it.withVaults(rows.filterIsInstance<JsonObject>()) }
        }
    }

    private val vaultAccessLock = Mutex()
    /** The vaults lost since this session began; under [vaultAccessLock]. */
    private val lostVaults = HashSet<String>()

    /**
     * Takes Happy Cloud's word of which vaults the person may read ([change]).
     * One lost loses what the phone kept of it, and its open folders empty;
     * what the person did there and hadn't gone stays, as failed. One that is
     * back is read again, and those go. The sidebar's layout is left alone:
     * its place waits for it.
     */
    private suspend fun vaultAccess(change: (AgentCatalog) -> AgentCatalog) = vaultAccessLock.withLock {
        val (before, after) = catalogLock.withLock { catalogState.value.let { it to change(it).also { next -> catalogState.value = next } } }
        val readable = after.readableVaults
        val lost = before.readableVaults - readable
        withContext(Dispatchers.IO) { forgetVaults(readable, before.vaults.keys + after.vaults.keys, lost) }
        lostVaults += lost
        val back = lostVaults.filter { it in readable }.toSet()
        lostVaults -= back
        vaults.access(lost, back)
        happyPreviews.forgetVaults(lost + back)
        if (vaults.uploads.access(readable)) notice(IntentRefusal.FORBIDDEN)
        intents.resume { it.renamesVault && it.target in readable }
    }

    /** Deletes what is kept of vaults not [readable]: every folder's copy but theirs, and the files read of the [lost]. [known] tells IDs apart. */
    private fun forgetVaults(readable: Set<String>, known: Set<String>, lost: Set<String>) {
        for (id in lost) stagedFiles?.listFiles { file -> file.name.startsWith(com.slopus.happy.vaults.VaultDownloads.staged(id)) }?.forEach { it.deleteRecursively() }
        val file = cacheFile ?: return
        val prefix = file.nameWithoutExtension + ".vault"
        val others = setOf(VAULTS_AVAILABLE, CLOUD_VAULTS_AVAILABLE).mapNotNull { resourceFile(it)?.name }
        val ids = known.associateBy { it.filter(Char::isLetterOrDigit) }
        file.parentFile?.listFiles { kept -> kept.name.startsWith(prefix) && kept.name !in others }?.forEach { kept ->
            val rest = kept.name.removePrefix(prefix)
            val owner = ids.keys.filter(rest::startsWith).maxByOrNull { it.length }
            if (owner == null || ids[owner] !in readable) kept.delete()
        }
    }

    /** Keeps a vault folder's copy (`vault:<id>:<folder>`), but never one of a Happy Cloud vault lost while it was read. */
    private suspend fun keepVaultFolder(key: String, value: JsonObject) {
        if (!client.cloud) {
            keepResource(key, value)
            return
        }
        vaultAccessLock.withLock {
            val catalog = catalogState.value
            if (!catalog.vaultsRead || key.split(':').getOrNull(1) in catalog.readableVaults) keepResource(key, value)
        }
    }

    /**
     * Looks [vaultId] up where the list doesn't hold it: one made a moment
     * ago, or a link's before the list was read. On a local daemon the list
     * is all there is.
     */
    suspend fun findVault(vaultId: String): VaultLookup {
        if (vaultList.value[vaultId] != null) return VaultLookup.Found
        if (!client.cloud || (client.healthRead.value && !client.conversationFeatures.value.vaults)) return VaultLookup.None
        return try {
            val vault = client.decode<JsonObject>("GET", "/v0/vaults/${AgentClient.escape(vaultId)}")["vault"] as? JsonObject
                ?: return VaultLookup.Failed
            if (vault.isArchived()) return VaultLookup.None
            vaultAccess { it.withVault(vault) }
            VaultLookup.Found
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            if (e.status == 403 || e.status == 404) VaultLookup.None else VaultLookup.Failed
        } catch (_: Exception) {
            VaultLookup.Failed
        }
    }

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
        if (client.cloud) return@async null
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
    fun taskAccess(agentId: String): Flow<TaskAccess?> = combine(catalogState, intents.pending, phase) { catalog, pending, phase ->
        val task = TaskAccess.of(catalog, agentId, TaskAccess.brought(pending).keys)?.let { access ->
            val existing = pending.lastOrNull { it.target == access.taskId && (it.kind == TASK_JOIN || it.kind == Intent.UNARCHIVE && it.of == "task") }
            access.copy(pendingId = existing?.id)
        }
        task to (task == null && catalog.sidebarOnly && phase == SyncPhase.Verified)
    }
        .distinctUntilChanged()
        .map { (task, missing) ->
            if (missing) meetOwner(agentId)
            task
        }
        .distinctUntilChanged()
        .flowOn(Dispatchers.Default)

    private data class FocusedRead(val path: String, val account: SignIn?, val snapshot: Long)
    private val focusedReads = HashMap<FocusedRead, Deferred<Unit>>()

    /** The content, conversation, details and feed routes may open the same link together.
     * Keep only the in-flight work. One route closing must not cancel another route's read. */
    private suspend fun focused(path: String, read: suspend (FocusedRead) -> Unit) {
        val key = FocusedRead(path, signIn(), catalogLock.withLock { snapshotGeneration })
        val shared = synchronized(focusedReads) {
            focusedReads[key] ?: scope.async(start = CoroutineStart.LAZY) { read(key) }.also { work ->
                focusedReads[key] = work
                work.invokeOnCompletion { synchronized(focusedReads) { focusedReads.remove(key, work) } }
            }
        }
        shared.await()
    }

    /** Opening an agent from a link can name a subtask, a task outside the layout, or no task at all. */
    internal suspend fun meetOwner(agentId: String) {
        val catalog = catalogState.value
        if (!catalog.sidebarOnly) return
        val root = catalog.agents[agentId]?.string("rootAgentId") ?: agentId
        if (root in catalog.rootOwners()) return
        focused("/v0/agents/${AgentClient.escape(agentId)}") { readOwner(agentId, it) }
    }

    private suspend fun readOwner(agentId: String, read: FocusedRead) {
        try {
            val answer = client.decode<JsonObject>("GET", read.path)
            checkSignIn(read.account)
            val agent = (answer["agent"] as? JsonObject)?.takeIf { it.string("id") == agentId } ?: return
            val taskId = answer.string("taskId")
            if (taskId != null) meetTask(taskId)
            catalogLock.withLock {
                checkSignIn(read.account)
                if (read.snapshot == snapshotGeneration && (taskId == null || taskId in catalogState.value.tasks)) {
                    catalogState.update { it.withAgent(agent) }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            if (e.status == 403 || e.status == 404) withContext(Dispatchers.IO) { taskDirectory.removeAgent(agentId) }
        } catch (_: Exception) {
            // History reports access errors. A lookup alone never joins, restores or deletes a task.
        }
    }

    /** Feed and direct links need a single task, including an explicitly absent membership. */
    internal suspend fun meetTask(taskId: String, refresh: Boolean = false) {
        val catalog = catalogState.value
        if (!catalog.sidebarOnly || (!refresh && taskId in catalog.tasks)) return
        focused("/v0/tasks/${AgentClient.escape(taskId)}") { readTask(taskId, refresh, it) }
    }

    private suspend fun readTask(taskId: String, refresh: Boolean, request: FocusedRead) {
        val window = ArrayList<AgentEvent>()
        catalogLock.withLock {
            if (request.snapshot != snapshotGeneration || (!refresh && taskId in catalogState.value.tasks)) return
            snapshotWindows += window
        }
        try {
            val answer = try {
                client.decode<JsonObject>("GET", request.path)
            } catch (e: AgentApiException) {
                if (e.status == 403 || e.status == 404) withContext(Dispatchers.IO) { taskDirectory.remove(taskId) }
                if (!refresh || (e.status != 404 && !(e.status == 403 && e.code == "no_access"))) throw e
                null
            }
            catalogLock.withLock {
                checkSignIn(request.account)
                if (request.snapshot != snapshotGeneration || (!refresh && taskId in catalogState.value.tasks)) return
                // The server may have answered just before a leave, deletion or membership change.
                catalogState.update { current ->
                    val read = if (answer == null) current.withoutTask(taskId) else current.withTaskRead(taskId, answer)
                    window.fold(read) { next, event ->
                        val owner = event.data.string("taskId") ?: (event.data["membership"] as? JsonObject)?.string("taskId")
                        if (event.type.startsWith("task.") && owner == taskId) next.apply(event, cloud = true).catalog else next
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // A task missing from this page may still be reached on the next open.
        } finally {
            withContext(kotlinx.coroutines.NonCancellable) { catalogLock.withLock { snapshotWindows.removeAll { it === window } } }
        }
    }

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

    private val warmup = if (!client.cloud) null else HistoryWarmup(
        feed = feed,
        selected = openChat,
        cursor = { catalogState.value.cursor },
        eligible = ::canPrepare,
        awaitIdle = {
            awaitChatReads()
            if (sidebarLayoutAvailable.value) sidebarLayout.state.first { it.loaded }
            openChat()?.let { id ->
                conversations.loadedConversations.value[id]?.state?.first { it.synced && !it.syncing }
            }
        },
        idle = ::chatIdle,
        known = ::alreadyHave,
        request = ::prefetchHistory,
        save = ::keepPrepared,
        clock = clock,
    )

    internal fun visibleChats(ids: List<String>) {
        warmup?.visible = ids
    }

    private fun chatIdle(): Boolean {
        if (phase.value != SyncPhase.Verified || chatReads.value != 0) return false
        if (sidebarLayoutAvailable.value && !sidebarLayout.state.value.loaded) return false
        val open = openChat() ?: return true
        val state = conversations.loadedConversations.value[open]?.state?.value
        if (state != null) return state.synced && !state.syncing
        return synchronized(chatLock) { chatRead?.let { it.agentId == open && it.takenBy != null && it.result.isCompleted } == true }
    }

    private fun historyOwner() = connection?.takeIf { it.server != null && !it.signInRequired && !it.revoked }?.userId

    private fun canPrepare(target: HistoryWarmup.Target): Boolean {
        val catalog = catalogState.value
        if (!catalog.chatBootstrap || catalog.userId != target.owner || target.generation != chatGeneration ||
            phase.value != SyncPhase.Verified || historyOwner() != target.owner || connections.grant(connectionId) != target.grant) return false
        val access = TaskAccess.of(catalog, target.agent) ?: return false
        return access.taskId == target.task && access.state == TaskAccess.State.Member
    }

    private fun alreadyHave(target: HistoryWarmup.Target): Boolean {
        if (target.agent in conversations.loadedConversations.value) return true
        // A hint for skipping optional work only. Don't decode entire transcripts here.
        val keptAt = resourceFile(CHAT + target.agent)?.lastModified() ?: return false
        return keptAt >= target.activity && System.currentTimeMillis() - keptAt in 0 until HistoryWarmup.FRESH
    }

    private suspend fun prefetchHistory(target: HistoryWarmup.Target): Pair<Bootstrap, MessagesPage>? {
        val api = com.slopus.happy.conversation.ConversationApi(null, { method, path, body, category ->
            client.send(method, path, body, headers = mapOf("Priority" to "u=7, i"), category = category, onAsked = {
                if (!canPrepare(target) || target.agent == openChat() || target.agent in conversations.loadedConversations.value) {
                    throw CancellationException("Chat no longer needs a background read")
                }
            })
        }, cloud = true)
        return try {
            api.bootstrapWithHistory(target.agent, requireBundled = true)
        } catch (e: AgentApiException) {
            refusedChat(target.agent, SignIn(target.grant, target.owner), e)
            throw e
        }
    }

    // A refusal supersedes even an unchanged catalog. Delete only this sign-in's
    // speculative preview, never a conversation's own history or pending sends.
    private suspend fun refusedChat(agentId: String, account: SignIn?, error: AgentApiException) {
        val owner = account?.userId ?: return
        if (error.status != 403 && error.status != 404 && error.status != 410) return
        withContext(Dispatchers.IO) {
            synchronized(goneChats) {
                val key = CHAT + agentId
                if (account == signIn() && cachedResource(key)?.string("preparedFor") == owner) {
                    seal.write { resourceFile(key)?.delete() }
                }
            }
        }
    }

    // Never replace an opened chat's longer history or pending sends with a speculative page.
    private fun keepPrepared(target: HistoryWarmup.Target, bootstrap: Bootstrap, page: MessagesPage) {
        if (page.runs.isEmpty() || target.agent in conversations.loadedConversations.value) return
        val kept = com.slopus.happy.conversation.KeptConversation(
            runs = page.runs, pending = bootstrap.pending, hasMore = page.hasMore, agent = bootstrap.agent,
            mode = bootstrap.mode, slashCommands = bootstrap.slashCommands, syncedAt = System.currentTimeMillis(),
        ).json()
        val value = JsonObject(kept + mapOf(
            "preparedFor" to JsonPrimitive(target.owner), "preparedTask" to JsonPrimitive(target.task),
            "preparedAtCursor" to JsonPrimitive(target.cursor),
        ))
        synchronized(goneChats) {
            if (target.agent in goneChats || !canPrepare(target) || warmup?.owns(target) != true) return
            val existing = cachedResource(CHAT + target.agent)
            if (existing != null && existing.string("preparedFor") != target.owner) return
            keepResource(CHAT + target.agent, value)
        }
    }


    /** Every bot's and task's chat kept current on the phone, not only the open one ([ChatSync]). */
    val chatSync: ChatSync by lazy {
        ChatSync(
            scope = scope,
            refresh = ::refreshAway,
            catalog = { catalogState.value },
            keptAt = { agentId -> com.slopus.happy.conversation.KeptConversation.parse(cachedResource("conversation$agentId"))?.syncedAt },
            syncOne = { agentId -> syncChat(agentId) },
        )
    }

    /**
     * Home's catalog read again while the live link doesn't run (the app in
     * the background, [ChatSync]): tunnels kept through a background are
     * checked first, as the link would; the link still checks them itself
     * when it next runs. A running link keeps it current, so nothing is read.
     */
    internal suspend fun refreshAway() {
        if (linking) return
        if (suspended.get()) linkLock.withLock { route?.second }?.resumed()
        readSnapshot()
    }
    internal val cloudMetrics = if (client.cloud) CloudMetrics(clock) {
        val account = AnalyticsAccounts.of(this)
        val span = Analytics.span()
        return@CloudMetrics { event -> span.record(event, account) }
    } else null
    internal val cloudOutbox = cacheFile?.takeIf { client.cloud }?.let { CloudOutbox(File(it.parentFile, "${it.nameWithoutExtension}.outbox"), seal) }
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

    // These stores take a full read on subscription and again on each hello. Cloud's
    // bootstrap enables them just before the first hello is delivered. Subscribe just
    // after it instead, so the initial read covers it and every reconnect still refreshes.
    private val firstHelloDelivered = CompletableDeferred<Unit>()

    private fun followOnConnect(follow: suspend () -> Unit) = scope.launch {
        if (client.cloud) firstHelloDelivered.await()
        follow()
    }

    // The link starts below, on another thread, before the constructor returns:
    // everything it reads is declared above, or it can find it still null.
    init {
        scope.coroutineContext[Job]!!.invokeOnCompletion { stopHealth(closing = true) }
        scope.coroutineContext[Job]?.invokeOnCompletion { chatStarting.value = false }
        cloudOutbox?.let { box -> conversationScope.launch { recoverCloudSends(box) } }
        intents.handle(setOf(Intent.READ, Intent.ARCHIVE, Intent.LEAVE, Intent.RENAME, SURFACE_JOIN, TASK_JOIN, Intent.UNARCHIVE), ::deliver)
        feedLibrary.start()
        if (warmup != null) scope.launch {
            // One batch per foreground grant, even on a flaky link. A reconnect
            // invalidates old answers but must not start the downloads all over.
            val account = combine(connections.grants(connectionId), connections.accounts.map { historyOwner() }, ::SignIn)
            var startedFor: SignIn? = null
            combine(opened, phase, account, ::Triple).distinctUntilChanged().collectLatest { (front, state, signIn) ->
                if (!front) startedFor = null
                val user = signIn.userId ?: return@collectLatest
                if (!front || state != SyncPhase.Verified || !catalogState.value.chatBootstrap || startedFor == signIn) return@collectLatest
                historyAllowed.distinctUntilChanged().collectLatest { allowed ->
                    if (allowed && startedFor != signIn) {
                        try {
                            warmup.fill(user, chatGeneration, signIn.generation) { startedFor = signIn }
                        } finally {
                            warmup.clear()
                        }
                    }
                }
            }
        }
        // Disk and journal here; startSecondary owns the once-per-connect catalog read.
        artifacts.start(events, verified = flowOf(false))
        if (client.cloud) {
            scope.launch { shares.restore() }
            scope.launch { agentKinds.follow() }
            scope.launch { shares.state.map { it.entries }.distinctUntilChanged().collect { agentKinds.note(com.slopus.happy.automata.AgentKinds.ofShares(it)) } }
            inbox?.let { store -> scope.launch { store.state.map { it.entries }.distinctUntilChanged().collect { agentKinds.note(com.slopus.happy.automata.AgentKinds.ofInbox(it)) } } }
        }
        followOnConnect { sharesAvailable.collectLatest { if (it) shares.follow() } }
        inbox?.let { store -> followOnConnect { client.conversationFeatures.map { it.inbox }.distinctUntilChanged().collectLatest { if (it) store.follow() } } }
        scope.launch { sidebarLayoutAvailable.collectLatest { if (it) sidebarLayout.follow(sessionConnects = client.cloud) } }
        followOnConnect { homeCardsAvailability.available.collectLatest { if (it) homeCards.follow() } }
        scope.launch { stickersAvailability.available.collectLatest { if (it) stickers.follow() } }
        followOnConnect { widgetsAvailability.available.collectLatest { if (it) widgets.follow() } }
        scope.launch { widgetScripts.follow() }
        scope.coroutineContext[Job]!!.invokeOnCompletion { widgetPages.close() }
        scope.launch { widgetPages.follow() }
        followOnConnect { genuiFormsAvailability.available.collectLatest { if (it) genuiForms.follow(events) } }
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
            combine(active.distinctUntilChanged(), signedIn, redials, ::Triple).onEach { (on, signedIn) ->
                // collectLatest cancels the link before running its next block. Close
                // the gate first, before any cancelled chat claim wakes its reader.
                if (!on || !signedIn) phaseState.value = SyncPhase.Offline
            }.collectLatest { (on, signedIn) ->
                if (on && signedIn) synchronized(returnLock) { if (!away) redialOnReturn = false }
                linking = on && signedIn
                if (!linking) {
                    cloudMetrics?.paused()
                    chatStarting.value = false
                    if (signedIn) finishHealth(false) else stopHealth()
                    restoreCache()
                }
                when {
                    !signedIn -> {
                        if (client.cloud) taskDirectory.invalidate()
                        statusState.value = AgentLinkStatus.SignInRequired
                    }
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
        // Every chat caught up once the link is verified (the app back in front), after the open chat's
        // own reads have had a head start, and again now and then while the app stays in front.
        scope.launch {
            phase.map { it == SyncPhase.Verified }.distinctUntilChanged().collectLatest { verified ->
                if (!verified) return@collectLatest
                delay(CHAT_SYNC_DELAY_MS)
                while (true) {
                    chatSync.start()
                    delay(CHAT_SYNC_EVERY_MS)
                }
            }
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
        if (client.cloud) phaseState.value = SyncPhase.Offline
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
        clientTools?.suspended()
        suspended.set(true)
        synchronized(returnLock) { away = true; redialOnReturn = true }
        cloudMetrics?.paused()
        if (client.cloud) {
            phaseState.value = SyncPhase.Offline
            if (statusState.value == AgentLinkStatus.Connected) statusState.value = AgentLinkStatus.Connecting
        }
    }

    /** The app is about to go to the background: said before the link's stream can close, which would leave nothing to say it on. */
    fun leaving() = viewers.left()

    /** The app is about to be in front: before the link can open a stream there, so its calls count ([ClientTools.Stream]). */
    fun returning() {
        viewers.returned()
        clientTools?.returned()
        synchronized(returnLock) { away = false }
    }

    /**
     * A fast background/foreground pair can be conflated by the active state
     * flow: then the link never stopped, and it starts over here, as the
     * stream from before is never kept. One that did start anew is left alone.
     */
    fun foregrounded() {
        val stale = synchronized(returnLock) { redialOnReturn.also { redialOnReturn = false } }
        if (stale && client.cloud && linking) redials.update { it + 1 }
    }

    /** Stops the link and lets go of the tunnel. */
    suspend fun close() {
        // First: no page asks its server anything while the rest closes.
        widgetPages.close()
        stopHealth(closing = true)
        conversationJob.cancel()
        withContext(kotlinx.coroutines.NonCancellable) { conversationJob.join() }
        chatStarting.value = false
        // Open documents keep what they hold and say goodbye, briefly: a lost link must not hold the close up.
        withContext(kotlinx.coroutines.NonCancellable) { kotlinx.coroutines.withTimeoutOrNull(2_000) { documents.stop(); ownDocuments.stop() } }
        messaging?.clearAttachmentDrafts()
        withContext(kotlinx.coroutines.NonCancellable) { kotlinx.coroutines.withTimeoutOrNull(2_000) { calls?.closeLeaving() } }
        scope.cancel()
        // Whoever closed it may delete what it kept: a write still under way ends first, and no later one brings a file back.
        withContext(kotlinx.coroutines.NonCancellable + Dispatchers.IO) { seal.close() }
        pictureQueue.close()
        withContext(kotlinx.coroutines.NonCancellable) {
            media?.stop()
            linkLock.withLock { route?.second?.close(); route = null }
        }
    }

    private suspend fun live() {
        var retry = LinkRetry(client.cloud, random)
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
                    // Before the stream is asked for: a background from here on ends its calls.
                    val toolCalls = clientTools?.stream()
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
                    // A cloud GET can run while the stream opens. Check its cursor against the
                    // first hello before publishing anything. Tailcat still opens the stream first.
                    val start = if (client.cloud && cursor == null) EarlySnapshot(opening) else null
                    val snapshot = async {
                        if (!client.cloud) opening.await()
                        chat?.asked?.forEach { it.await() }
                        if (cursor == null) readSnapshot(start = start?.takeUnless { opening.isCompleted }) else null
                    }
                    val stream = opening.await()
                    phaseState.value = SyncPhase.P0Connecting
                    follow(stream, toolCalls, snapshot, start?.hello, resumed = cursor != null) { retry.verified(clock()) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentConnectionException) {
                when (e.reason) {
                    AgentConnectionException.Reason.Revoked -> {
                        if (client.cloud) taskDirectory.invalidate()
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
                        retry = LinkRetry(client.cloud, random)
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
            delay(retry.next(clock()))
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
        entityAvatarsAvailability.noteHealth((bootstrap.health?.get("capabilities") as? JsonObject)?.get("entityAvatars") == JsonPrimitive(true))
        entityIconsAvailability.noteHealth((bootstrap.health?.get("capabilities") as? JsonObject)?.get("entityIcons") == JsonPrimitive(true))
        entityPicturesAvailability.noteHealth((bootstrap.health?.get("capabilities") as? JsonObject)?.get("entityPictures") == JsonPrimitive(true))
        entityArtAvailability.noteHealth((bootstrap.health?.get("capabilities") as? JsonObject)?.get("entityArt") == JsonPrimitive(true))
        entityEmojiAvailability.noteHealth((bootstrap.health?.get("capabilities") as? JsonObject)?.get("entityEmoji") == JsonPrimitive(true))
        entityAvatarsEverywhereAvailability.noteHealth((bootstrap.health?.get("capabilities") as? JsonObject)?.get("entityAvatarsEverywhere") == JsonPrimitive(true))
        systemMonitorAvailability.noteHealth(info.systemMonitorSurfaces || info.hostSystemMonitor)
        hostSystemMonitorAvailability.noteHealth(info.hostSystemMonitor)
        taskDraftsAvailability.noteHealth(info.taskDrafts)
        privateTasksAvailability.noteHealth(info.privateTasks)
        val capabilities = bootstrap.health?.get("capabilities") as? JsonObject
        hideSubtasksAvailability.noteHealth(capabilities?.get("hideSubtasksSetting") == JsonPrimitive(true))
        sidebarLayoutAvailability.noteHealth(capabilities?.get("sidebarLayout") == JsonPrimitive(true))
        sidebarSplitsAvailability.noteHealth(capabilities?.get("sidebarSplits") == JsonPrimitive(true))
        sidebarFoldersAvailability.noteHealth(capabilities?.get("sidebarFolders") == JsonPrimitive(true))
        sidebarFolderSharesAvailability.noteHealth(capabilities?.get("sidebarFolderShares") == JsonPrimitive(true))
        sharePeopleAvailability.noteHealth(capabilities?.get("sharePeople") == JsonPrimitive(true))
        privateDocumentSharesAvailability.noteHealth(capabilities?.get("privateDocumentShares") == JsonPrimitive(true))
        sidebarFolderAvatarsAvailability.noteHealth(capabilities?.get("sidebarFolderAvatars") == JsonPrimitive(true))
        homeCardsAvailability.noteHealth(capabilities?.get("homeCards") == JsonPrimitive(true))
        stickersAvailability.noteHealth(capabilities?.get("stickers") == JsonPrimitive(true))
        widgetsAvailability.noteHealth(capabilities?.get(com.slopus.happy.widgets.WidgetStore.CAPABILITY) == JsonPrimitive(true))
        handbookAvailability.noteHealth(capabilities?.get("handbook") == JsonPrimitive(true))
        vaultsAvailability.noteHealth(capabilities?.get(if (client.cloud) "vaultsApi" else "vaults") == JsonPrimitive(true))
        clientTools?.served(capabilities?.get("clientTools") == JsonPrimitive(true))
        if (clientToolsProcess != null && capabilities?.get("userEnvironment") == JsonPrimitive(true)) {
            // Unreadable, sends name no device, as before; the next report tries again.
            try { client.environment.takes(clientToolsProcess.device().deviceId) } catch (_: java.io.IOException) {}
        }
        // After the device is known, so the first heartbeat names it.
        viewers.hearsPresence(capabilities?.get("viewersPresence") == JsonPrimitive(true))
        genuiFormsAvailability.noteHealth(com.slopus.happy.forms.HttpFormSource.served(bootstrap.health))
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
                it.copy(name = info.name, thumbhash = if (hasNode) info.thumbhash else it.thumbhash, face = if (hasNode) info.face else it.face, nodeCanEdit = if (hasNode) info.canEdit else it.nodeCanEdit, revoked = false, instanceId = info.instanceId ?: it.instanceId, userId = if (pairing) member else it.userId, memberRead = it.memberRead || pairing, daemonVersion = info.daemonVersion ?: it.daemonVersion, protocol = info.protocol ?: it.protocol, pushRegistrations = info.pushRegistrations ?: it.pushRegistrations)
            }
        }
    }

    private class EarlySnapshot(val opening: Deferred<*>) {
        val hello = CompletableDeferred<AgentHello?>()
    }

    private suspend fun desktopBootstrap(start: EarlySnapshot? = null): WireDesktopBootstrap {
        val path = "/v0/bootstrap/desktop"
        if (client.cloud) {
            try {
                val response = client.decode<WireDesktopBootstrap>("GET", "$path?view=sidebar&toolView=labels")
                // A full response from a server ignoring the view is valid. Some older
                // endpoints wrap an unsupported query in a 200 with no account profile.
                // Never adopt one, or retry a response naming a different person.
                if (response.profile != null || response.sidebarOnly) {
                    if (start == null) return response
                    val owner = accountOwner()
                    if (owner != null && response.profile?.string("userId") != owner) return response
                    // The GET may have arrived before the subscription. Check the stream's
                    // initial position before publishing. Retry once if coverage is unknown.
                    val hello = start.hello.await()
                    val cursor = hello?.cursor
                    val known = instanceId()
                    val instance = response.health?.string("instanceId")
                    if (known != null && instance != null && known != instance) {
                        synchronized(chatLock) { chatRead = null }
                        return desktopBootstrap()
                    }
                    if (hello == null || hello.gap || cursor.isNullOrBlank() || response.cursor.orEmpty() < cursor) return desktopBootstrap()
                    return response
                }
            } catch (e: AgentApiException) {
                if (e.status != 400 && e.status != 404 && e.status != 422) throw e
            }
        }
        // A server rejecting the opt-in still gets its ordinary read after the stream opens.
        start?.opening?.await()
        return client.decode("GET", path)
    }

    /** [vaults] false where their own read is already on its way ([AgentCatalog.Stale.VAULTS]). */
    private suspend fun readSnapshot(vaults: Boolean = true, start: EarlySnapshot? = null): JsonObject? {
        reads.update { it + 1 }
        val failed = cloudMetrics?.home?.attempt()
        val account = signIn()
        val span = Timing.begin("link.snapshot")
        val response = com.slopus.happy.connection.ResponseTiming()
        val window = ArrayList<AgentEvent>()
        catalogLock.withLock { snapshotWindows += window }
        try {
            val bootstrap = withContext(response) { desktopBootstrap(start) }
                // Happy Cloud has no projects or workspaces (hc-api 879dff0ad): none listed, so none read.
                // The Surfaces it still lists for older apps are its vaults, read as themselves ([refreshVaults]).
                .let { if (client.cloud) it.copy(projects = emptyList(), workspaces = emptyList(), surfaces = null) else it }
            val decoded = Timing.now()
            checkSignIn(account)
            val owner = accountOwner()
            if (owner != null && bootstrap.profile?.string("userId") != owner) {
                taskDirectory.invalidate()
                throw AgentConnectionException(AgentConnectionException.Reason.SignInRequired)
            }
            bootstrapIdentity(bootstrap)
            checkSignIn(account)
            // A Happy Cloud server's word is its onboarding's (`finished`), read by its driver on every hello, never this `completed`.
            if (awaitsSetup() && onboarding == null) {
                // Its own word decides; a bootstrap that says nothing of it is asked outright before the wait is given up.
                val said = bootstrap.onboarding.setupCompleted()
                if (said != null) setupSaid(said) else scope.launch { checkSetup() }
            }
            team.bootstrap(bootstrap.teammates, bootstrap.profile)
            // Only the connection's snapshot precedes journal delivery. A later background
            // repair must not roll back grants or channels changed while it was running.
            if (vaults && bootstrap.sidebarOnly) {
                bootstrap.permissions?.let { permissionsSource?.bootstrap(it) }
                bootstrap.messagingChannels?.let { messaging?.bootstrap(it, bootstrap.cursor) }
            }
            var recheck: String? = null
            val generation = catalogLock.withLock {
                checkSignIn(account)
                snapshotWindows.removeAll { it === window }
                val retain = if (bootstrap.sidebarOnly) buildSet {
                    for (intent in intents.pending.value) if (intent.of == "task" || intent.kind == TASK_JOIN) add(intent.target)
                    val active = openChat()?.let { TaskAccess.of(catalogState.value, it)?.taskId }
                    if (active != null && bootstrap.tasks.none { it.string("id") == active }) {
                        add(active)
                        recheck = active
                    }
                } else emptySet()
                catalogState.update { it.withBootstrap(bootstrap, window, client.cloud, retain) }
                ++snapshotGeneration
            }
            recheck?.let { id -> scope.launch { meetTask(id, refresh = true) } }
            if (client.cloud) taskDirectory.invalidate()
            contents?.settled()
            scope.launch { completeSnapshot(bootstrap, generation) }
            if (client.cloud && vaults) scope.launch { rereadVaults() }
            feedLibrary.bootstrap(bootstrap.feedUnread, bootstrap.cursor, bootstrap.health?.let(com.slopus.happy.feed.FeedCapabilities::of),
                highlights = bootstrap.feedHighlightsUnread.takeIf { bootstrap.sidebarOnly })
            inbox?.bootstrap(bootstrap.inboxUnread)
            span.end("send=${response.sent - span.startedAt} ${response.describe()} decode=${decoded - response.lastByte} apply=${Timing.now() - decoded}")
            cloudMetrics?.home?.fresh()
            return bootstrap.sidebar.takeIf { bootstrap.sidebarOnly }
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

    /**
     * The journal from the catalog's cursor until the stream ends or fails.
     * It is read apart from being handled: a client tool's frame acts as it
     * is read ([toolCalls]), while the rest wait their turn in order, behind
     * a snapshot or a burst of events.
     */
    private suspend fun follow(
        stream: com.slopus.happy.connection.TransportStream,
        toolCalls: ClientTools.Stream?,
        snapshot: Deferred<JsonObject?>,
        start: CompletableDeferred<AgentHello?>?,
        resumed: Boolean,
        onConnected: () -> Unit,
    ): Unit = coroutineScope {
        var secondary: Job? = null
        // A proxy can keep the socket busy with comments but never deliver the hello.
        val greeting = if (client.cloud) launch {
            delay(15_000)
            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
        } else null
        val reader = JournalReader(stream) { cursor -> client.events(cursor) }
        // Bounded, so a stream that outruns the app is held up as before.
        val waiting = Channel<ServerSentEventParser.Frame>(WAITING_FRAMES)
        /** Read and not handled yet: the catalog's cursor is behind the stream while there are any. */
        val unhandled = AtomicInteger()
        val reading = launch {
            try {
                while (true) {
                    val frames = reader.read {
                        if (client.cloud && resumeAllowed && phaseState.value == SyncPhase.Verified && unhandled.get() == 0)
                            catalogState.value.cursor?.takeIf { it.isNotBlank() } else null
                    }
                    lastHeard = clock()
                    for (frame in frames) {
                        if (toolCalls?.frame(frame.event, frame.data) == true) continue
                        unhandled.incrementAndGet()
                        waiting.send(frame)
                    }
                }
            } catch (e: Throwable) {
                // Handled below, after what was read before it.
                waiting.close(e)
            }
        }
        try {
            for (frame in waiting) {
                try {
                    // Live document frames go to their documents, never to the journal.
                    if (DocumentStreams.isDocumentFrame(frame.event)) {
                        documents.frame(frame.event, frame.data)
                        ownDocuments.frame(frame.event, frame.data)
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
                        ownDocuments.streams.opened(event.data)
                        val hello = AgentHello.of(event)
                        // On Cloud startSecondary owns the first page, after the verified
                        // snapshot and chat. A second read here would queue another page.
                        feedLibrary.hello(continues = hello.resumed && !hello.gap, readOnHello = !client.cloud)
                        val wasVerified = phaseState.value == SyncPhase.Verified
                        val replace = (resumed || wasVerified) && (hello.gap || (client.cloud && !hello.resumed))
                        // An interrupted replacement must fetch a whole snapshot next time. A
                        // heartbeat here does not make the new cursor safe to resume from.
                        if (replace) resumeAllowed = false
                        // Hello ends connecting before P0 is live, with nothing suspending between: a
                        // reader that sees P0Live never sees the link still connecting.
                        drainingState.value = hello.draining
                        if (!client.cloud) statusState.value = AgentLinkStatus.Connected
                        phaseState.value = SyncPhase.P0Live
                        catalogLock.withLock { catalogState.update { it.withHello(hello) } }
                        start?.complete(hello)
                        helloDaemon = hello.daemonId
                        viewers.opened(event.data.string("streamId"))
                        clientTools?.opened(event.data.string("streamId"))
                        val layout = snapshot.await().takeUnless { wasVerified }
                        val currentLayout = if (replace) readSnapshot() else layout
                        if (client.cloud && sidebarLayoutAvailable.value) sidebarLayout.connected(currentLayout)
                        if (client.cloud && !replace && (resumed || wasVerified)) taskDirectory.invalidate()
                        // Losing a vault sends no event, so what was missed can't say it.
                        if (!replace && client.cloud && (resumed || wasVerified)) scope.launch { reread(AgentCatalog.Stale(AgentCatalog.Stale.VAULTS, "")) }
                        // A background or path change can revoke the delivery gate during a read.
                        currentCoroutineContext().ensureActive()
                        noteChatHello(event)
                        if (!phaseState.compareAndSet(SyncPhase.P0Live, SyncPhase.Verified)) {
                            throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
                        }
                        resumeAllowed = true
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
                        // A malformed stream that sends an event before hello cannot prove coverage.
                        if (start?.isCompleted == false) start.complete(null)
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
                    eventFlow.emit(event)
                    if (event.type == AgentEvent.HELLO) firstHelloDelivered.complete(Unit)
                } finally {
                    unhandled.decrementAndGet()
                }
            }
        } finally {
            reading.cancel()
            greeting?.cancel()
            secondary?.cancel()
            documents.closed()
            ownDocuments.closed()
            viewers.closed()
            clientTools?.closed()
            feedLibrary.disconnected()
            reader.close()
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
        ownDocuments.resumeUnsent()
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
            scope.launch { if (faceChanged(id)) reread(AgentCatalog.Stale(AgentCatalog.Stale.SNAPSHOT, "")) }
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

    /**
     * Whether what home shows of member [id] changed. A status change says `profile.updated` too, and is no
     * reason to read home again: where the server has statuses, the member alone is read first.
     */
    private suspend fun faceChanged(id: String): Boolean {
        if (!client.conversationFeatures.value.userStatus) return true
        val known = team.users.value[id] ?: return true
        val user = try {
            TeamUser.parse(client.decode<JsonObject>("GET", "/v0/users?ids=${AgentClient.escape(id)}")["users"] as? JsonArray).firstOrNull { it.id == id }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        return user != known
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
        warmup?.changed(event)
        if (catalogState.value.sidebarOnly) taskDirectory.apply(event)
        val stale = catalogLock.withLock {
            snapshotWindows.forEach { it += event }
            val applied = catalogState.value.apply(event, client.cloud)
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
        if (linking && phaseState.compareAndSet(SyncPhase.Verified, SyncPhase.Offline)) {
            statusState.value = AgentLinkStatus.Connecting
            redials.update { it + 1 }
        }
    }

    /** [refreshVaults] for the link: a failed read is a hole the next connect fills. */
    private suspend fun rereadVaults() {
        try {
            refreshVaults()
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            // Refused for good: asking again on every connect would never end. A server's own trouble is asked again.
            if (e.status !in 400..499 || e.status == 408 || e.status == 429) missedRefresh()
        } catch (_: Exception) {
            missedRefresh()
        }
    }

    /** Reads again one resource whose version chain broke, or the snapshot (once for a burst of Surface events). */
    private suspend fun reread(stale: AgentCatalog.Stale) {
        if (stale.kind == AgentCatalog.Stale.VAULTS) {
            if (!vaultsQueued.compareAndSet(false, true)) return
            try {
                delay(SNAPSHOT_COALESCE)
            } finally {
                vaultsQueued.set(false)
            }
            return rereadVaults()
        }
        if (stale.kind == AgentCatalog.Stale.SNAPSHOT) {
            if (!snapshotQueued.compareAndSet(false, true)) return
            try {
                delay(SNAPSHOT_COALESCE)
            } finally {
                // Events from here on queue the next read.
                snapshotQueued.set(false)
            }
            try {
                readSnapshot(vaults = false)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                missedRefresh()
            }
            return
        }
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
                    when {
                        stale.kind != "task" -> catalog.withResource(stale.kind, resource)
                        catalog.sidebarOnly -> catalog.withTaskRead(stale.id, answer)
                        else -> catalog.withTask(resource, answer["membership"] as? JsonObject)
                    }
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
     * Search's daemon half for [query] in [scope] (`POST /v0/search`); null
     * where health hasn't said the daemon has it, and the phone's own
     * results stand alone.
     */
    suspend fun search(query: String, scope: com.slopus.happy.search.SearchScope = com.slopus.happy.search.SearchScope.Everything): com.slopus.happy.search.SearchAnswer? =
        if (client.search) com.slopus.happy.search.SearchClient(client).search(query, v2 = client.conversationFeatures.value.searchV2, scope = scope)
            ?.also { if (client.cloud) agentKinds.note(com.slopus.happy.automata.AgentKinds.ofSearch(it.hits)) } else null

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

    /** Whether it is on disk now. Where it isn't, offline misses this page and the next read keeps it; words nobody else has must look. */
    fun keepResource(key: String, value: JsonObject): Boolean {
        DiskThread.check()
        val file = resourceFile(key) ?: return false
        return try {
            seal.write {
                file.parentFile?.mkdirs()
                val temp = File(file.path + ".tmp")
                temp.writeText(value.toString())
                temp.renameTo(file).also { if (!it) temp.delete() }
            } ?: false
        } catch (_: Exception) {
            false
        }
    }

    private fun resourceFile(key: String): File? =
        cacheFile?.let { File(it.parentFile, it.nameWithoutExtension + "." + key.filter(Char::isLetterOrDigit) + ".json") }

    private fun readCache(): AgentCatalog? {
        DiskThread.check()
        return try {
            cacheFile?.takeIf { it.exists() }?.readText()?.let { AgentClient.json.decodeFromString(AgentCatalog.serializer(), it) }
                // Legacy vault-only caches may predate the profile. A scoped catalog or one
                // with an owner is never restored under someone else's account.
                ?.takeIf { !client.cloud || (if (it.userId == null) !it.sidebarOnly else accountOwner() == it.userId) }
                ?.let { if (client.cloud) it.surfacesToVaults() else it }
        } catch (_: Exception) {
            null
        }
    }

    private fun writeCache(catalog: AgentCatalog) {
        DiskThread.check()
        val file = cacheFile ?: return
        try {
            seal.write {
                file.parentFile?.mkdirs()
                val temp = File(file.path + ".tmp")
                temp.writeText(AgentClient.json.encodeToString(AgentCatalog.serializer(), catalog))
                if (!temp.renameTo(file)) temp.delete()
            }
        } catch (_: Exception) {
            // Offline home misses this change; the next one writes it.
        }
    }

    private companion object {
        /** [chatSync]'s first pass waits this long after the link is verified; then it runs every [CHAT_SYNC_EVERY_MS] while in front. */
        const val CHAT_SYNC_DELAY_MS = 3_000L
        const val CHAT_SYNC_EVERY_MS = 15 * 60_000L
        /** Where the connection keeps whether it has pipelines. */
        const val SHARED_WORDS = "shared-words"
        /** A conversation's newest history, before its agent's ID. */
        const val CHAT = "conversation"
        /** What [contents] knows, beside the catalog. */
        const val CONTENTS = "contents"
        const val SHARED_LINKS = "shared-links"
        const val PIPELINES_AVAILABLE = "pipelines-available"
        const val BILLING_AVAILABLE = "billing-available"
        const val FEATURES_AVAILABLE = "features-available"
        /** Where the connection keeps whether its accounts sign in here. */
        const val PROVIDER_SIGN_IN_AVAILABLE = "provider-sign-in-available"
        const val ARTIFACT_IMAGES_AVAILABLE = "artifact-images-available"
        const val ENTITY_AVATARS_AVAILABLE = "entity-avatars-available"
        const val ENTITY_ICONS_AVAILABLE = "entity-icons-available"
        const val ENTITY_PICTURES_AVAILABLE = "entity-pictures-available"
        const val ENTITY_ART_AVAILABLE = "entity-art-available"
        const val ENTITY_EMOJI_AVAILABLE = "entity-emoji-available"
        const val ENTITY_AVATARS_EVERYWHERE_AVAILABLE = "entity-avatars-everywhere-available"
        const val SYSTEM_MONITOR_AVAILABLE = "system-monitor-available"
        const val HOST_SYSTEM_MONITOR_AVAILABLE = "host-system-monitor-available"
        const val TASK_DRAFTS_AVAILABLE = "task-drafts-available"
        const val PRIVATE_TASKS_AVAILABLE = "private-tasks-available"
        const val GENUI_FORMS_AVAILABLE = "genui-forms-available"
        const val STICKERS_AVAILABLE = "stickers-available"
        /** [com.slopus.happy.stickers.StickersStore.available], which the server's owners switch; [STICKERS_AVAILABLE] is the capability. */
        const val STICKERS_TO_SEND = "stickers-to-send"
        const val HOME_CARDS_AVAILABLE = "home-cards-available"
        const val HIDE_SUBTASKS_AVAILABLE = "hide-subtasks-available"
        const val SIDEBAR_LAYOUT_AVAILABLE = "sidebar-layout-available"
        const val SIDEBAR_SPLITS_AVAILABLE = "sidebar-splits-available"
        const val SIDEBAR_FOLDERS_AVAILABLE = "sidebar-folders-available"
        const val SIDEBAR_FOLDER_SHARES_AVAILABLE = "sidebar-folder-shares-available"
        const val SHARE_PEOPLE_AVAILABLE = "share-people-available"
        const val PRIVATE_DOCUMENT_SHARES_AVAILABLE = "private-document-shares-available"
        const val SIDEBAR_FOLDER_AVATARS_AVAILABLE = "sidebar-folder-avatars-available"
        const val WIDGETS_AVAILABLE = "widgets-available"
        const val HANDBOOK_AVAILABLE = "handbook-available"
        const val VAULTS_AVAILABLE = "vaults-available"
        const val CLOUD_VAULTS_AVAILABLE = "vaults-api-available"
        const val CALLS_AVAILABLE = "calls-available"
        /** The person wrote in a chat: its push alerts go (happy-cluster's private event). */
        const val PUSH_NOTIFICATION_CLEARED = "push.notification.cleared"

        /** Surface events that come together read the snapshot once. */
        const val SNAPSHOT_COALESCE = 300L
        /** Frames read from the stream and not handled yet, at most. */
        const val WAITING_FRAMES = 256
        const val INITIAL_BACKOFF = 1_000L

        /** How long a refusal stays in home's notice (iOS SyncEngine's 5 s). */
        const val NOTICE_MILLIS = 5_000L
    }
}

/** What home's rows take besides the catalog. */
private data class FeedExtras(
    val users: Map<String, TeamUser>,
    val plugins: Boolean,
    val pipelines: Boolean,
    val automations: Boolean,
    val channels: com.slopus.happy.messaging.MessagingList?,
    val spaces: Boolean,
    val inbox: Int?,
    val shared: List<com.slopus.happy.shares.SharedEntry>,
    val widgets: Boolean = false,
    val handbook: Boolean = false,
    val memory: Boolean = false,
    val files: Boolean = false,
    val quests: Boolean = false,
    val questList: List<com.slopus.happy.quests.Quest> = emptyList(),
    val contents: Set<com.slopus.happy.content.ContentKind> = emptySet(),
)

/** `completed` of a computer's onboarding answer when it is a JSON boolean; null when it isn't there or is anything else. */
internal fun JsonObject?.setupCompleted(): Boolean? =
    (this?.get("completed") as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toBooleanStrictOrNull()

