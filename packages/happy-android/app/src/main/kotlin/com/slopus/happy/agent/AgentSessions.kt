package com.slopus.happy.agent

import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.agentTransport
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.AgentIdentity
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.NetworkChange
import com.slopus.happy.connection.changes
import com.slopus.happy.data.DiskThread
import com.slopus.happy.model.settings.Language
import com.slopus.happy.model.settings.Languages
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import java.io.File

/**
 * Whether a connection's live link runs: it is the [open] one, or its server's onboarding chat is on screen
 * ([chatShown]), and the app is in [front]; never while its server still asks for the profile it kept ([keptProfile]).
 */
internal fun linkRuns(open: Boolean, chatShown: Boolean, front: Boolean, keptProfile: Boolean): Boolean = (open || chatShown) && front && !keptProfile

/**
 * Every agent connection's [AgentSession], made on first use and kept while
 * the connection is on the phone. A session's live link runs only while
 * its connection is the open account and the app is in the foreground;
 * otherwise it stays with its cached catalog. Removing a connection, or
 * its team server's session ending, closes its session and deletes its cache.
 */
class AgentSessions(
    private val connections: AgentConnections,
    private val scope: CoroutineScope,
    /** Where each connection's catalog is cached, one file per connection. */
    private val cacheDir: File?,
    /** The open agent connection's id ([com.slopus.happy.AppGraph.openAgentId]). */
    private val openId: StateFlow<String?>,
    private val foreground: StateFlow<Boolean>,
    /** The phone's default network ([com.slopus.happy.connection.defaultNetwork]). */
    private val network: Flow<Long?> = flowOf(0L),
    /** Each time the network comes to reach the internet, a Wi-Fi's sign-in done ([com.slopus.happy.connection.validations]). */
    private val validated: Flow<Unit> = emptyFlow(),
    private val identityRefreshMillis: Long = 60_000,
    /** Desktop's completion chime, for a conversation that finished while its connection is open ([CompletionWatch]). */
    private val chime: () -> Unit = {},
    /** The sound of a person's message, for one that arrives while its connection is open ([com.slopus.happy.messaging.HumanSoundWatch]). */
    private val humanSound: () -> Unit = {},
    /**
     * Files read through any connection and staged for another app to open
     * or share ([com.slopus.happy.conversation.MediaFiles.DIRECTORY]), not
     * kept per connection: emptied when a team server's session ends, as
     * they are made again on the next open.
     */
    private val stagedFiles: File? = null,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    /** Appearance's Group tool calls, which every connection's chats follow. */
    private val toolCallsGrouped: StateFlow<Boolean> = MutableStateFlow(false),
    /** Appearance's Show thinking, which every connection's chats follow. */
    private val thinkingShown: StateFlow<Boolean> = MutableStateFlow(false),
    /** The language the app is in, which every connection's widgets are read in. */
    private val appLanguage: StateFlow<Language> = MutableStateFlow(Languages.byCode(Languages.DEFAULT)!!),
    /** Each Happy Cloud server's last onboarding, which its session starts from. */
    private val onboardingCache: com.slopus.happy.onboarding.CloudOnboardingMarks? = null,
    /** A connection's onboarding completed: the agent its server landed the person in, null for home. */
    private val onboardingCompleted: (connectionId: String, landing: String?) -> Unit = { _, _ -> },
    /** A Happy Cloud server's word of the person's notification consent, as its onboarding says it. */
    private val notificationConsent: (connectionId: String, consent: com.slopus.happy.onboarding.NotificationConsent?) -> Unit = { _, _ -> },
    /** Takes away a connection's push alerts for a chat, and any named by their notification ids ([AgentSession.clearPushes]). */
    private val clearPushes: (connectionId: String, agentId: String, notificationIds: List<String>) -> Unit = { _, _, _ -> },
    private val onUserMessage: () -> Unit = {},
    /** The phone's audio for Happy Calls ([AgentSession.calls]). */
    private val callAudio: (() -> com.slopus.happy.calls.CallAudio)? = null,
    /** A session started ([AgentSession.calls] is followed from here) or, with null, closed. */
    private val sessionChanged: (connectionId: String, AgentSession?) -> Unit = { _, _ -> },
    /** This process as every server's agents reach it ([AgentSession.clientTools]). */
    private val clientToolsProcess: com.slopus.happy.clienttools.ClientToolsProcess? = null,
    private val makeTransport: (AgentConnectionCredentials) -> Transport = { agentTransport(it.address, it.port, it.publicUrl, it.tailcatAvailable != false) },
) {
    private val sessions = HashMap<String, AgentSession>()
    @Volatile private var openChat: Pair<String, String>? = null

    fun setOpenChat(connectionId: String?, agentId: String?) {
        openChat = if (connectionId != null && agentId != null) connectionId to agentId else null
        if (connectionId != null && agentId != null) synchronized(sessions) { sessions[connectionId] }?.hintOpenChat(agentId)
    }

    private val unreachableState = MutableStateFlow(emptySet<String>())

    /** The connections besides the open one whose last look at who they are got no answer: a computer asleep, say. */
    val unreachable: StateFlow<Set<String>> = unreachableState.asStateFlow()

    init {
        // Discovery covers the other paired accounts; the open session uses
        // its bootstrap identity. These jobs never open a catalog or SSE and
        // their transient failures cannot cancel the selected session.
        scope.launch {
            combine(connections.accounts, foreground, openId) { accounts, front, open ->
                if (front) accounts.filterNot { it.revoked || it.id == open }.map { it.id }.toSet() else emptySet()
            }.distinctUntilChanged().collectLatest { ids ->
                unreachableState.update { it intersect ids }
                coroutineScope {
                    ids.forEach { id -> launch { refreshIdentity(id) } }
                }
            }
        }
        scope.launch {
            // Back from airplane mode: a link waiting out its backoff tries now; off Wi-Fi onto
            // cellular: a live stream is opened again (iOS's Session `networkWatch`).
            network.changes().collect { change ->
                synchronized(sessions) { sessions.values.toList() }.forEach {
                    when (change) {
                        NetworkChange.Returned -> it.networkReturned()
                        NetworkChange.Moved -> it.networkMoved()
                    }
                }
            }
        }
        scope.launch {
            // Past a Wi-Fi's sign-in page: the same network, now reaching the internet, so what waits for the backoff tries now.
            validated.collect { synchronized(sessions) { sessions.values.toList() }.forEach { it.networkReturned() } }
        }
        scope.launch {
            var known: Set<String>? = null
            var endedBefore = emptySet<String>()
            connections.accounts.collect { list ->
                val ids = list.map { it.id }.toSet()
                // A team server whose session ended keeps its entry, for its Sign in, and nothing else: its session and caches go too.
                val ended = list.filter { it.sessionEnded }.map { it.id }.toSet()
                val gone = synchronized(sessions) { sessions.keys.filter { it !in ids || it in ended }.map { sessions.remove(it)!! } }
                gone.forEach { sessionChanged(it.connectionId, null); it.close() }
                // Every connection that went, open or not (another member's replaced, one forgotten), every ended session,
                // and at the start whatever a connection gone while the app wasn't running left behind.
                val wiped = known?.let { it - ids }.orEmpty() + gone.map { it.connectionId } + ended
                val newlyEnded = ended - endedBefore
                withContext(Dispatchers.IO) {
                    wiped.forEach(::deleteCache)
                    if (known == null) sweep(ids)
                    if (newlyEnded.isNotEmpty()) stagedFiles?.deleteRecursively()
                }
                // Loaded by now: a connection gone takes what its agents were always allowed with it.
                clientToolsProcess?.allowances?.keepOnly(ids)
                known = ids
                endedBefore = ended
            }
        }
    }

    private suspend fun refreshIdentity(id: String) {
        val credentials = connections.credentials(id) ?: return
        val transport = connections.transport(id, credentials, makeTransport)
        val renew: (suspend (String) -> String)? = if (credentials.oauth != null) { stale -> connections.renew(id, stale) } else null
        val client = AgentClient.lazy {
            // The sign-in this request is made under: only its refusal signs out, never a newer one's.
            val grant = connections.grant(id)
            AgentClient.Link(
                transport,
                connections.bearer(id, credentials),
                renew,
                credentials.oauth?.let { { profile -> connections.signedOut(id, profile, grant) } },
                credentials.oauth?.let { { access -> connections.update(id) { it.copy(access = access) } } },
            )
        }
        try {
            while (true) {
                val known = connections.accounts.value.firstOrNull { it.id == id && !it.revoked } ?: return
                val grant = connections.grant(id)
                // A team server that wants signing in again waits for the person.
                if (!known.signInRequired) try {
                    val etag = known.avatarFile?.takeIf { File(it).isFile }?.let { known.avatarETag }
                    val info = AgentIdentity.refresh(client.requester, known.name, etag, oauth = credentials.oauth != null)
                    connections.update(id, info.avatar) { it.copy(name = info.name, thumbhash = info.thumbhash ?: it.thumbhash, instanceId = info.instanceId, daemonVersion = info.daemonVersion, protocol = info.protocol, pushRegistrations = info.pushRegistrations ?: it.pushRegistrations) }
                    unreachableState.update { it - id }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: AgentConnectionException) {
                    unreachableState.update { if (error.reason == AgentConnectionException.Reason.Unavailable) it + id else it - id }
                    if (error.reason == AgentConnectionException.Reason.Revoked) {
                        connections.update(id) { it.copy(revoked = true) }
                        return
                    }
                    if (error.reason == AgentConnectionException.Reason.SignInRequired || error.reason == AgentConnectionException.Reason.ProfileRequired) {
                        val profile = error.reason == AgentConnectionException.Reason.ProfileRequired
                        connections.signedOut(id, profile, grant)
                    }
                    transport.reset()
                } catch (_: Exception) {
                    unreachableState.update { it + id }
                    // Reconnect this identity job's tunnel on failure, without
                    // touching the selected session's separate SSE delegate.
                    transport.reset()
                }
                delay(identityRefreshMillis)
            }
        } finally {
            withContext(NonCancellable) { transport.close() }
        }
    }

    /**
     * The app went to the background (one of its activities is no longer
     * started): every session kept resumes its tunnels when it next runs.
     * Told at once, by whoever sets [foreground], so a quick return can't
     * outrun it.
     */
    fun backgrounded() {
        synchronized(sessions) { sessions.values.toList() }.forEach { it.backgrounded() }
    }

    /** The app is about to go: told before [foreground] says so and the links stop. */
    fun leaving() {
        synchronized(sessions) { sessions.values.toList() }.forEach { it.leaving() }
    }

    /** The app is about to be in front: told before [foreground] says so and a link starts. */
    fun returning() {
        synchronized(sessions) { sessions.values.toList() }.forEach { it.returning() }
    }

    fun foregrounded() {
        synchronized(sessions) { sessions.values.toList() }.forEach { it.foregrounded() }
    }

    /** Connections whose server's onboarding chat is on screen ([chatShown]). */
    private val chats = MutableStateFlow(emptySet<String>())

    /**
     * [connectionId]'s server has its onboarding chat on screen: its live link runs as the open connection's does,
     * while the app is in front, so the chat's setup steps hear of their gates (`onboarding.updated`) as they turn.
     * Until [chatHidden]; a connection that is the open one is as it was either way.
     */
    fun chatShown(connectionId: String) = chats.update { it + connectionId }

    fun chatHidden(connectionId: String) = chats.update { it - connectionId }

    /** [connectionId]'s session if one is running, never starting one. */
    fun running(connectionId: String): AgentSession? = synchronized(sessions) { sessions[connectionId] }

    /** The session for [connectionId]; null when no such connection is on the phone, or its team server's session ended. */
    fun session(connectionId: String): AgentSession? {
        if (connections.accounts.value.none { it.id == connectionId && !it.sessionEnded }) return null
        return synchronized(sessions) {
            sessions.getOrPut(connectionId) {
                AgentSession(
                    onUserMessage = onUserMessage,
                    connectionId = connectionId,
                    connections = connections,
                    cacheFile = cacheFile(connectionId),
                    // The live link: the open connection's, and that of a server whose onboarding chat is on screen.
                    active = combine(openId, foreground, connections.accounts, chats) { open, front, accounts, chats ->
                        val account = accounts.firstOrNull { it.id == connectionId }
                        // A chat's server the phone isn't in (waitlisted, or to sign in to again) has no link for its chat.
                        val chat = connectionId in chats && account != null && !account.waitlisted && !account.signInRequired
                        linkRuns(open == connectionId, chat, front, account?.needsKeptCloudProfile == true)
                    },
                    opened = combine(openId, foreground, connections.accounts) { open, front, accounts ->
                        linkRuns(open == connectionId, chatShown = false, front, accounts.any { it.id == connectionId && it.needsKeptCloudProfile })
                    },
                    parent = scope,
                    makeTransport = makeTransport,
                    chime = chime,
                    humanSound = humanSound,
                    openChat = { openChat?.takeIf { it.first == connectionId }?.second },
                    clock = clock,
                    initiallyActive = openId.value == connectionId && foreground.value && connections.accounts.value.none {
                        it.id == connectionId && (it.signInRequired || it.needsKeptCloudProfile)
                    },
                    toolCallsGrouped = toolCallsGrouped,
                    thinkingShown = thinkingShown,
                    appLanguage = appLanguage,
                    onboardingCache = onboardingCache,
                    onboardingCompleted = { onboardingCompleted(connectionId, it) },
                    notificationConsent = { notificationConsent(connectionId, it) },
                    clearPushes = { agentId, ids -> clearPushes(connectionId, agentId, ids) },
                    stagedFiles = stagedFiles,
                    callAudio = callAudio,
                    clientToolsProcess = clientToolsProcess,
                ).also { sessionChanged(connectionId, it) }
            }
        }
    }

    /** [connectionId]'s catalog and what is kept beside it: resources and conversations (`AgentSession.keepResource`), pictures. */
    private fun deleteCache(connectionId: String) {
        val file = cacheFile(connectionId) ?: return
        file.delete()
        file.parentFile?.listFiles { f -> f.name.startsWith(file.nameWithoutExtension + ".") }?.forEach { it.deleteRecursively() }
    }

    /** Deletes the caches of connections not in [ids]. */
    private fun sweep(ids: Set<String>) {
        val keep = ids.mapNotNull { cacheFile(it)?.nameWithoutExtension }.toSet()
        cacheDir?.listFiles()?.forEach { f ->
            if (f.name.substringBefore('.') !in keep) f.deleteRecursively()
        }
    }

    /** The people [connectionId]'s last bootstrap named, as its [TeamDirectory] keeps them; nothing is asked or started. */
    fun keptPeople(connectionId: String): List<TeamUser> {
        DiskThread.check()
        return try {
            keptFile(connectionId, "${TeamDirectory.RESOURCE}.json")?.takeIf { it.exists() }?.readText()
                ?.let { TeamUser.parse((AgentClient.json.parseToJsonElement(it) as? JsonObject)?.get("users") as? JsonArray) }.orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
    }

    /** A file another feature keeps for [connectionId] beside its catalog (`call-history.json`): deleted with it. */
    fun keptFile(connectionId: String, name: String): File? = cacheFile(connectionId)?.let { File(it.parentFile, "${it.nameWithoutExtension}.$name") }

    private fun cacheFile(connectionId: String): File? =
        cacheDir?.let { File(it, "${connectionId.filter { c -> c.isLetterOrDigit() || c == '-' }}.json") }
}
