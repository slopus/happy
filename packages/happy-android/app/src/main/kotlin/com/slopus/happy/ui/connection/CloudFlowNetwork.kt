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
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInFlow
import com.slopus.happy.connection.ServerSignInState
import com.slopus.happy.ui.gates.CloudOnboardingJoins
import com.slopus.happy.ui.gates.CloudOnboardingProfiled
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * A waitlisted server kept on the phone, as the flow names it when no
 * account's list is under it (the account menu's Waitlist row): its
 * address and name, and no id of the account's, which is what tells
 * [CloudFlowNetwork.ask] to ask with the sign-in the phone kept.
 */
internal fun keptCloudServer(connection: AgentConnection): CloudServer? {
    val server = connection.server ?: return null
    return CloudServer(id = "", name = HappyCloud.serverName(server) ?: return null, url = server)
}

/**
 * The connect flow's effects against Happy Cloud and its servers
 * ([CloudFlowNetwork]), each one request or one write and nothing more:
 * what an answer leads to is [com.slopus.happy.cloudflow.step]'s to say.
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

    /** A waitlisted server [keep] saved: its connection, and the sign-in whose it is. */
    private class Kept(val signIn: Long?) {
        @Volatile var id: String? = null

        /** The phone had no connection to it before: its let-in, here, is its join. */
        @Volatile var added = false
        @Volatile var job: Job? = null
    }

    /** What [keep] saved since the app started, by origin: asked again with the sign-in kept, not a token more of the account's. */
    private val kept = java.util.concurrent.ConcurrentHashMap<String, Kept>()

    /** The last sign-in [enter] began, for [open] to read whom it signed in. */
    @Volatile private var entered: Entry? = null

    override suspend fun load(): CloudAnswer {
        val signIn = account.signIn.value ?: return expired()
        return try {
            val listing = account.home(signIn)
            CloudAnswer(Result.Home(Home(listing.serverWaitlist, listing.servers, listing.account)))
        } catch (e: CloudException) {
            if (e.reason == CloudException.Reason.SignInRequired) expired() else CloudAnswer(Result.Failed, cloud = e.reason)
        }
    }

    override suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?): CloudAnswer {
        val signIn = account.signIn.value ?: return expired()
        return try {
            // Reserved on the waitlist, it is told once it lets its creator in; made outright, now.
            val server = if (form == Form.Create) AnalyticsReasons.creatingCloudServer { account.create(name, signIn) } else account.create(name, signIn)
            server.origin?.let { origin ->
                made += origin
                // Its picture, for once its creator's profile is saved, and its walk, which ends in a landing as a join's does.
                graph.cloudOnboardingMarks.create(origin, picture?.invoke())
                CloudOnboardingJoins.add(origin)
            }
            CloudAnswer(Result.Created(server))
        } catch (e: CloudException) {
            when (e.reason) {
                CloudException.Reason.SignInRequired -> expired()
                CloudException.Reason.Taken -> CloudAnswer(Result.Rejected(Problem.Taken), cloud = e.reason)
                // The API's own refusal, in its own words where it said any.
                CloudException.Reason.Limit, CloudException.Reason.Invalid -> CloudAnswer(Result.Rejected(Problem.Refused), cloud = e.reason, sentence = e.error)
                else -> CloudAnswer(Result.Failed, cloud = e.reason)
            }
        }
    }

    override suspend fun ask(server: CloudServer): CloudAnswer {
        val origin = server.origin?.let(HappyCloud::originOf) ?: return failed(ServerAuthException.Reason.InvalidAddress)
        // No account's server (the phone's own row), or one this sign-in already keeps: asked with the sign-in kept.
        if (server.id.isEmpty()) return askKept(graph.agentConnections.accounts.value.firstOrNull { it.server == origin.value && it.waitlisted }?.id)
        val signIn = account.signIn.value ?: return expired()
        kept[origin.value]?.takeIf { it.signIn == signIn }?.let { mine ->
            mine.job?.join()
            val id = mine.id
            if (id != null && graph.agentConnections.accounts.value.any { it.id == id && it.waitlisted && !it.sessionEnded }) return askKept(id)
        }
        val (grant, credential) = try {
            account.serverToken(origin, server.id, signIn)
        } catch (e: ServerAuthException) {
            // The account's own session, over: nothing of the server's.
            return if (e.reason == ServerAuthException.Reason.SignInRequired) expired() else failed(e.reason)
        }
        return try {
            admitted(graph.serverAuth.access(origin, grant.access.value), CloudPass(grant, credential))
        } catch (e: ServerAuthException) {
            failed(e.reason)
        }
    }

    /** The server asked with the sign-in the phone keeps for it ([id]); the pass is that sign-in, as it is by now. */
    private suspend fun askKept(id: String?): CloudAnswer {
        id ?: return failed(ServerAuthException.Reason.SignInRequired)
        return try {
            val access = graph.agentConnections.recheckAccess(id)
                ?: return failed(if (graph.agentConnections.accounts.value.any { it.id == id && it.sessionEnded }) ServerAuthException.Reason.SignInRequired else ServerAuthException.Reason.Unreachable)
            val (grant, credential) = graph.agentConnections.serverGrant(id) ?: return failed(ServerAuthException.Reason.SignInRequired)
            admitted(access, CloudPass(grant, credential, kept = id))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failed(ServerAuthException.Reason.Unreachable)
        }
    }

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

    private fun expired() = CloudAnswer(Result.Expired, ServerAuthException.Reason.SignInRequired, CloudException.Reason.SignInRequired)

    private fun failed(reason: ServerAuthException.Reason) = CloudAnswer(Result.Failed, reason)

    override fun keep(server: CloudServer, pass: CloudPass) {
        // Asked with the sign-in the phone keeps: it is kept already.
        if (pass.kept != null) return
        val origin = server.origin?.let(HappyCloud::originOf) ?: return
        val existing = HappyCloud.connection(graph.agentConnections.accounts.value, origin.value, graph.openAgentId.value)
        if (existing == null) graph.cloudOnboardingMarks.joining(origin.value, open = graph.accountStore.registry.value.activeId)
        graph.cloudOnboardingMarks.keepTitle(origin.value, server.title)
        val mine = Kept(account.signIn.value)
        kept.put(origin.value, mine)?.job?.cancel()
        mine.job = scope.launch {
            try {
                val saved = graph.agentConnections.keepServer(
                    origin, pass.credential, pass.grant.access,
                    fallbackName = HappyCloud.handle(origin.value) ?: origin.host,
                    replacing = existing?.id,
                    admission = ServerAccess.Waitlisted,
                )
                mine.added = saved.added
                mine.id = saved.account.id
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // Not kept: the waitlist stays on screen as it was, asked with the account's token meanwhile.
                android.util.Log.w("CloudFlow", "Couldn't keep waitlist sign-in: ${e.javaClass.simpleName}")
            }
        }
    }

    override fun enter(server: CloudServer, pass: CloudPass): CloudEntry {
        val address = server.origin ?: server.url
        // A waitlisted save still on its way would land over this sign-in's: it gives way.
        val waiting = kept.remove(address)
        waiting?.job?.cancel()
        val accounts = graph.agentConnections.accounts.value
        val existing = accounts.firstOrNull { it.id == (pass.kept ?: waiting?.id) } ?: HappyCloud.connection(accounts, address, graph.openAgentId.value)
        // New to the phone, or kept only while it kept its member waiting: a join, whose onboarding's Exit goes back to what is open now.
        val joined = existing == null || existing.waitlisted
        if (existing == null) graph.cloudOnboardingMarks.joining(address, open = graph.accountStore.registry.value.activeId)
        if (server.id.isNotEmpty()) graph.cloudOnboardingMarks.keepTitle(address, server.title)
        val flow = ServerSignInFlow(
            scope, graph.agentConnections, graph.serverAuth, existing?.id, existing?.instanceId,
            keepOnboarding = graph.cloudOnboardingMarks::keepOnboarding,
            surface = graph.signInSurface(),
            // One just made was told by its `cloud_server_created`, not as a join.
            joinedVia = CloudJoinVia.SignIn.takeUnless { address in made },
        )
        return Entry(flow, joined, existing?.takeIf { it.waitlisted }?.id).also {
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

    override fun signOut() {
        // The next account's servers are asked as its own.
        kept.clear()
        // A session that ended on its own is signed out already, and says so on the welcome.
        if (account.state.value == CloudAccountState.SignedIn) account.signOut()
    }
}
