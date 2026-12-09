package com.slopus.happy.ui.connection

import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.CloudJoinVia
import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Form
import com.slopus.happy.cloudflow.Home
import com.slopus.happy.cloudflow.Problem
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.KeepGate
import com.slopus.happy.connection.KeptServer
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.gates.CloudOnboardingJoins
import com.slopus.happy.ui.gates.CloudOnboardingProfiled
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * A waitlisted server kept on the phone, as the flow names it when no
 * account's list is under it (the account menu's Waitlist row): its
 * address and name, no id of the account's, and its own connection
 * ([CloudServer.connection]), which is what tells [CloudFlowNetwork.ask]
 * to ask with the sign-in the phone kept there.
 */
internal fun keptCloudServer(connection: AgentConnection): CloudServer? {
    val server = connection.server ?: return null
    return CloudServer(id = "", name = HappyCloud.serverName(server) ?: return null, url = server, connection = connection.id)
}

/**
 * Whether [connection] was kept while its server kept its member waiting
 * and they haven't gone in since: on the waitlist, or let in (by any
 * check: the flow's, the app's own on resume, a push) with no profile of
 * theirs yet, or its notice up. Its sign-in now is the member's join.
 */
internal fun keptWaiting(connection: AgentConnection): Boolean =
    connection.waitlisted || connection.needsKeptCloudProfile || connection.waitlistNotice

private fun expired() = CloudAnswer(Result.Expired, ServerAuthException.Reason.SignInRequired, CloudException.Reason.SignInRequired)

private fun failed(reason: ServerAuthException.Reason) = CloudAnswer(Result.Failed, reason)

private fun admitted(access: ServerAccess, pass: CloudPass) = CloudAnswer(
    Result.Admitted(
        when (access) {
            ServerAccess.Active -> Access.Active
            ServerAccess.Waitlisted -> Access.Waitlisted
            ServerAccess.Banned -> Access.Banned
        },
        pass,
    ),
)

/**
 * The flow's `create`: [create] (`POST /v1/servers`), the reserve's and
 * plain Create's alike, answered as the flow reads it. What it has the app
 * write ([made]: the server just made, with [picture]'s bytes) and report
 * ([told]: `cloud_server_created`, with how long it took, or why it made
 * none) is done once the flow takes the answer, as the person sees it;
 * a create left before it answered writes and tells nothing.
 */
internal suspend fun cloudCreate(
    create: suspend () -> CloudServer,
    picture: (suspend () -> ByteArray?)?,
    told: (CloudException?, Long) -> Unit,
    superseded: () -> Boolean = { false },
    made: (CloudServer, ByteArray?) -> Unit,
): CloudAnswer {
    val began = System.nanoTime()
    fun took() = (System.nanoTime() - began) / 1_000_000
    return try {
        val server = create()
        val took = took()
        val jpeg = server.origin?.let {
            try {
                picture?.invoke()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
        }
        CloudAnswer(Result.Created(server)) {
            told(null, took)
            made(server, jpeg)
        }
    } catch (e: CloudException) {
        val took = took()
        val tell = { told(e, took) }
        when (e.reason) {
            // Refused because another sign-in took its place: not its session's end.
            CloudException.Reason.SignInRequired -> if (superseded()) CloudAnswer(Result.Failed, cloud = CloudException.Reason.Unreachable, accepted = tell)
                else CloudAnswer(Result.Expired, ServerAuthException.Reason.SignInRequired, e.reason, accepted = tell)
            CloudException.Reason.Taken -> CloudAnswer(Result.Rejected(Problem.Taken), cloud = e.reason, accepted = tell)
            // The API's own refusal, in its own words where it said any.
            CloudException.Reason.Limit, CloudException.Reason.Invalid -> CloudAnswer(Result.Rejected(Problem.Refused), cloud = e.reason, sentence = e.error, accepted = tell)
            else -> CloudAnswer(Result.Failed, cloud = e.reason, accepted = tell)
        }
    }
}

/** Which of the account's sign-ins the flow may end. */
internal object CloudSignIns {
    /**
     * Whether the flow, acting as sign-in [acting] (null: not known), may
     * sign out the sign-in there [now]: the same, or the same account's
     * since ([same]); never another account's that took its place.
     */
    fun mayEnd(acting: Long?, now: Long?, same: (Long, Long) -> Boolean): Boolean =
        acting == null || now == null || same(acting, now)

    /**
     * What a call sent as sign-in [sent], refused as signed out, answers
     * with the sign-in there [now]: `expired`, its session over (or the same
     * account's since, which the driver asks again as); `failed` once another
     * account signed in in its place, whose session it says nothing of.
     */
    fun refused(sent: Long, now: Long?, same: (Long, Long) -> Boolean): CloudResult =
        if (mayEnd(sent, now, same)) Result.Expired else Result.Failed
}

/**
 * The flow's work on servers kept on the phone ([AgentConnections]): one
 * asked with the sign-in kept there, and a waitlisted one kept.
 */
internal class CloudKeptServers(private val connections: AgentConnections, private val scope: CoroutineScope) {
    /**
     * The server kept as connection [id], asked with the sign-in kept there
     * (`GET /v0/server/access`): its access as it answers now, active,
     * waitlisted or banned, whatever was recorded of it meanwhile (the
     * app's own check on resume, a push, the notice), and that sign-in as
     * the pass; not reached, [Result.Failed]. That access is kept on the
     * connection only as the flow takes the answer ([CloudAnswer.accepted]).
     *
     * Its own sign-in ended is not the Happy Cloud account's session
     * ending: [Result.Failed] for a sign-in required, never
     * [Result.Expired], so it signs no account out. No token is asked for
     * it here: its page shows it signed out, with the way to sign in to it
     * again ([continueCloudWaitlist]) before anything of its waitlist.
     */
    suspend fun ask(id: String): CloudAnswer {
        val kept = connections.accounts.value.firstOrNull { it.id == id } ?: return failed(ServerAuthException.Reason.SignInRequired)
        if (kept.sessionEnded) return failed(ServerAuthException.Reason.SignInRequired)
        // Read before this ask records its answer: whether the let-in that may come is the member's join.
        val waited = keptWaiting(kept)
        fun reason() = if (connections.accounts.value.any { it.id == id && it.sessionEnded }) ServerAuthException.Reason.SignInRequired else ServerAuthException.Reason.Unreachable
        return try {
            // Read, not kept: what it says of the connection is kept only once the flow takes it, never an answer held or
            // dropped (the app's own check and a push keep theirs at once).
            val read = connections.readAccess(id) ?: return failed(reason())
            val (grant, credential) = connections.serverGrant(id) ?: return failed(ServerAuthException.Reason.SignInRequired)
            val answer = admitted(read.access, CloudPass(grant, credential, kept = id, waited = waited))
            CloudAnswer(answer.result) { scope.launch { connections.recordAccess(id, read) } }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failed(reason())
        }
    }

    /**
     * [origin] kept on the phone, waitlisted, signed in with [pass], under
     * the Happy Cloud account [account] (its email and id, where the list
     * said them): returns once it is stored where a restart finds it, and
     * throws when it couldn't be. Who the server is (its name, its picture)
     * is asked after, never holding the answer up.
     */
    suspend fun keep(origin: AgentOrigin, pass: CloudPass, account: CloudMe?, replacing: String?, gate: KeepGate = KeepGate.Always): KeptServer {
        val fallback = HappyCloud.handle(origin.value) ?: origin.host
        val saved = connections.keepServer(
            origin, pass.credential, pass.grant.access,
            fallbackName = fallback,
            replacing = replacing,
            admission = ServerAccess.Waitlisted,
            email = account?.email,
            cloudUser = account?.id,
            gate = gate,
        )
        scope.launch { connections.identify(saved.account.id, pass.grant.access, fallback) }
        return saved
    }
}

/**
 * The connect flow's effects against Happy Cloud and its servers
 * ([CloudFlowNetwork]), each one request or one write and nothing more:
 * what an answer leads to is [com.slopus.happy.cloudflow.step]'s to say,
 * and what it has the app write or report is done once `step` took it
 * ([CloudAnswer.accepted]).
 *
 * Every request of the account's is pinned to the sign-in that was there
 * as it began ([CloudAccount.signIn]): one that began as another account
 * is refused before it is sent, never answered as this one's.
 */
internal class AppCloudFlowNetwork(
    private val graph: AppGraph,
    private val account: CloudAccount,
    private val scope: CoroutineScope,
    private val context: android.content.Context,
) : CloudFlowNetwork {
    /** Servers made here since the app started, by origin: `cloud_server_created` told them, so their sign-in is no join. */
    private val made = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    /** A waitlisted server [keep] saved: its connection, the sign-in whose it is, and whether the phone had none there before (its let-in, here, is its join). */
    private class Kept(val signIn: Long?, val id: String, val added: Boolean)

    /** What [keep] saved since the app started, by origin: asked again with the sign-in kept, not a token more of the account's. */
    private val kept = java.util.concurrent.ConcurrentHashMap<String, Kept>()

    private val keptServers = CloudKeptServers(graph.agentConnections, scope)

    /** The last sign-in [enter] began, for [open] to read whom it signed in. */
    @Volatile private var entered: Entry? = null

    /** The sign-in whose list last gave the welcome's "Last used" its email. */
    @Volatile private var labelled: Long? = null

    override suspend fun load(): CloudAnswer {
        val signIn = account.signIn.value ?: return expired()
        return try {
            val listing = account.home(signIn)
            CloudAnswer(Result.Home(Home(listing.serverWaitlist, listing.servers, listing.account))) {
                // The list shown: the sign-in's first says whether its account is new, and its email is the sign-in's label.
                account.listedFor(signIn, listing.servers.isEmpty())
                if (labelled != signIn && account.signIn.value == signIn) {
                    labelled = signIn
                    graph.cloudLastSignIn.remember(listing.account?.email, account.signInMethod)
                }
            }
        } catch (e: CloudException) {
            if (e.reason == CloudException.Reason.SignInRequired) lapsed(signIn) else CloudAnswer(Result.Failed, cloud = e.reason)
        }
    }

    /**
     * [signIn]'s call refused as signed out: its session over, or the same
     * account signed in again since, `expired` (which the driver asks again
     * under the sign-in there now, never giving it to the flow,
     * [CloudFlowDriver]); refused because another account signed in in its
     * place, not that session's end and not the flow's to sign out: `failed`,
     * and the flow, opened again for that account
     * ([CloudFlowDriver.signedIn]), has dropped it by then.
     */
    private fun lapsed(signIn: Long): CloudAnswer =
        if (CloudSignIns.refused(signIn, account.signIn.value, account::sameAccount) == Result.Failed) {
            CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable, CloudException.Reason.Unreachable)
        } else {
            expired()
        }

    /** Another account signed in in [signIn]'s place. */
    private fun superseded(signIn: Long) = !CloudSignIns.mayEnd(signIn, account.signIn.value, account::sameAccount)

    override fun signIn(): Long? = account.signIn.value

    override fun sameAccount(a: Long, b: Long): Boolean = account.sameAccount(a, b)

    override suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?): CloudAnswer {
        val signIn = account.signIn.value ?: return expired()
        return cloudCreate({ account.create(name, signIn) }, picture, told = AnalyticsReasons::cloudServerCreated, superseded = { superseded(signIn) }) { server, jpeg ->
            server.origin?.let { origin ->
                made += origin
                // Its picture, for once its creator's profile is saved, and its walk, which ends in a landing as a join's does.
                graph.cloudOnboardingMarks.create(origin, jpeg)
                CloudOnboardingJoins.add(origin)
            }
        }
    }

    override suspend fun ask(server: CloudServer): CloudAnswer {
        // The phone's own row (no account's list under it): that connection, by its id, never looked up again by address.
        server.connection?.let { return keptServers.ask(it) }
        val origin = server.origin?.let(HappyCloud::originOf) ?: return failed(ServerAuthException.Reason.InvalidAddress)
        val signIn = account.signIn.value ?: return expired()
        // One this sign-in kept: asked with the sign-in kept, whatever its access was recorded as since.
        kept[origin.value]?.takeIf { it.signIn != null && account.sameAccount(it.signIn, signIn) }?.let { mine ->
            if (graph.agentConnections.accounts.value.any { it.id == mine.id && !it.sessionEnded }) return keptServers.ask(mine.id)
        }
        val (grant, credential) = try {
            account.serverToken(origin, server.id, signIn)
        } catch (e: ServerAuthException) {
            // The account's own session, over: nothing of the server's.
            return if (e.reason == ServerAuthException.Reason.SignInRequired) lapsed(signIn) else failed(e.reason)
        }
        return try {
            admitted(graph.serverAuth.access(origin, grant.access.value), CloudPass(grant, credential))
        } catch (e: ServerAuthException) {
            failed(e.reason)
        }
    }

    override suspend fun keep(server: CloudServer, pass: CloudPass, owner: CloudMe?, gate: KeepGate): CloudAnswer {
        // Asked with the sign-in the phone keeps: it is kept already, while that connection is.
        pass.kept?.let { id ->
            return if (graph.agentConnections.accounts.value.any { it.id == id && !it.sessionEnded }) CloudAnswer(Result.Ready) else failed(ServerAuthException.Reason.SignInRequired)
        }
        val origin = server.origin?.let(HappyCloud::originOf) ?: return failed(ServerAuthException.Reason.InvalidAddress)
        val signIn = account.signIn.value
        val existing = HappyCloud.connection(graph.agentConnections.accounts.value, origin.value, graph.openAgentId.value)
        val open = graph.accountStore.registry.value.activeId
        return try {
            // Written only while the flow still waits for this answer, its page uncovered, looked at right before the write.
            val saved = keptServers.keep(origin, pass, owner, replacing = existing?.id, gate = gate)
            kept[origin.value] = Kept(signIn, saved.account.id, saved.added)
            if (existing == null) graph.cloudOnboardingMarks.joining(origin.value, open = open)
            graph.cloudOnboardingMarks.keepTitle(origin.value, server.title)
            CloudAnswer(Result.Ready)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Not stored: Try again, never the waitlist.
            android.util.Log.w("CloudFlow", "Couldn't keep waitlist sign-in: ${e.javaClass.simpleName}")
            failed(ServerAuthException.Reason.Unreachable)
        }
    }

    override fun enter(server: CloudServer, pass: CloudPass, gate: KeepGate): CloudEntry {
        val address = server.origin ?: server.url
        // Kept here on its waitlist: this sign-in takes that connection over.
        val waiting = kept.remove(address)
        val accounts = graph.agentConnections.accounts.value
        val existing = accounts.firstOrNull { it.id == (pass.kept ?: waiting?.id) } ?: HappyCloud.connection(accounts, address, graph.openAgentId.value)
        // Kept while its server kept its member waiting, as the ask found it before recording the let-in, or as it stands
        // (a let-in recorded by the app's own check is still one): a join, as one new to the phone is.
        val waited = existing != null && (pass.waited || keptWaiting(existing))
        val joined = existing == null || waited
        // A join's onboarding Exit goes back to what is open now.
        if (existing == null) graph.cloudOnboardingMarks.joining(address, open = graph.accountStore.registry.value.activeId)
        if (server.id.isNotEmpty()) graph.cloudOnboardingMarks.keepTitle(address, server.title)
        val flow = ServerSignInFlow(
            scope, graph.agentConnections, graph.serverAuth, existing?.id, existing?.instanceId,
            keepOnboarding = graph.cloudOnboardingMarks::keepOnboarding,
            surface = graph.signInSurface(),
            // One just made was told by its `cloud_server_created`, not as a join.
            joinedVia = CloudJoinVia.SignIn.takeUnless { address in made },
            gate = gate,
        )
        return Entry(flow, joined, existing?.id?.takeIf { waited }).also {
            entered = it
            flow.enterWith(address, pass.grant to pass.credential, kept = pass.kept, added = waiting?.added == true)
        }
    }

    /** One sign-in of the device ([enter]), with what [open] needs of it once it is done. */
    private inner class Entry(private val flow: ServerSignInFlow, val joined: Boolean, private val waited: String?) : CloudEntry {
        override val state: StateFlow<ServerSignInState> get() = flow.state

        /** Create your profile was made here: the server's onboarding starts past its profile step. */
        var named = false
            private set

        override fun choosePhoto(jpeg: ByteArray) = flow.choosePhoto(jpeg)

        override fun submitName(name: String) {
            named = true
            // Let in and giving their name: the notice that they were let in has nothing left to say.
            waited?.let { id -> scope.launch { graph.agentConnections.dismissWaitlistNotice(id) } }
            flow.submitName(name)
        }

        override fun close() = flow.close()
    }

    override fun open(server: CloudServer): Boolean {
        val entry = entered ?: return false
        val done = entry.state.value as? ServerSignInState.Done ?: return false
        entered = null
        val address = done.account.server
        if (address != null) {
            if (entry.named) CloudOnboardingProfiled.add(address)
            if (entry.joined) CloudOnboardingJoins.add(address)
        }
        // The name is in and the server kept: a picture that didn't go up is said, and can be added later.
        if (done.photoFailed) android.widget.Toast.makeText(context, R.string.cloud_profile_photo_failed, android.widget.Toast.LENGTH_LONG).show()
        // Already the open one: opening it changes nothing.
        if (graph.openAgentId.value == done.account.id) return false
        graph.open(done.account.id)
        return true
    }

    override fun signOut() = signOut(null)

    override fun signOut(acting: Long?) {
        // The next account's servers are asked as its own.
        kept.clear()
        // Only the account the flow acted as: another that took its place meanwhile (an invite's) isn't the flow's to end.
        if (!CloudSignIns.mayEnd(acting, account.signIn.value, account::sameAccount)) return
        // A session that ended on its own is signed out already, and says so on the welcome.
        if (account.state.value == CloudAccountState.SignedIn) account.signOut()
    }
}
