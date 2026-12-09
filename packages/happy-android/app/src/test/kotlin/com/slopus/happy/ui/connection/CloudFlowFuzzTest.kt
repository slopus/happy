package com.slopus.happy.ui.connection

import com.slopus.happy.cloudflow.Access
import com.slopus.happy.cloudflow.Effect
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Form
import com.slopus.happy.cloudflow.Home
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.cloudflow.Ticket
import com.slopus.happy.cloudflow.ticket
import com.slopus.happy.cloudflow.waits
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.KeepGate
import com.slopus.happy.connection.KeepWithdrawnException
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.OAuthGrant
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInState
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.fail
import org.junit.Test
import kotlin.random.Random

/**
 * The connect flow's driver played at random (`packages/happy-cloud-flow`'s
 * README asks each client for it): the real [CloudFlowDriver], the real
 * `step`, and the real pieces of the network that decide what an answer
 * is ([cloudCreate], [CloudSignIns]), over a world the test keeps apart
 * from the driver and settles itself, one moment at a time, in any order:
 * a server that executes each call against the world as it is when it
 * executes (as the account the call was sent as), a response that comes
 * back later or is lost, a phone's store kept as text and read back, the
 * server really selected, the person's taps, covers (an invite, the
 * scanner, a sheet, the background, a server's own sign-in), sign-ins of
 * the same account and of others arriving from elsewhere and heard by
 * the flow later, sessions ending on the server, the clock, the app's own
 * access checks and pushes, a store write failing.
 *
 * The rules are read off those records, never off the driver's own
 * bookkeeping, after every move; then every run ends with the person
 * carried through to a server of theirs: covers go, calls succeed, the
 * waiting member is let in, and they must be on it. Over the default seeds
 * every kind of move and every branch listed in [Coverage.WANTED] must be
 * reached, or the suite fails: a run that never got there proves nothing.
 *
 * What it can't reach, and why: the back stack itself and Back nobody
 * pressed ([CloudFlowNavigationTest], [CloudFlowBackTest]: the navigator
 * needs a composition per seed, too slow here; its part, a sign-in heard
 * and a flow dismissed, is played by hand); the real [AgentConnections]
 * and [com.slopus.happy.connection.CloudAccount] (their IO runs on their
 * own threads, so no seed would replay: [CloudKeptServersTest],
 * `TeamServerTest` and `CloudAccountTest` hold them); a browser sign-in
 * under way; the name check's timers ([CloudNameCheckTest]).
 *
 * Deterministic from its seed; a failure prints the seed and every move
 * with what the flow did. `-PcloudFlowSeeds=N` (and `-PcloudFlowSeed=S`,
 * the first) runs N seeds instead of the fixed set.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CloudFlowFuzzTest {
    @Test
    fun theDriverKeepsItsRulesInAnyOrder() {
        val count = System.getProperty("cloudFlowSeeds")?.toInt()
        val first = System.getProperty("cloudFlowSeed")?.toLong() ?: 1L
        val seeds = if (count != null) first until first + count else 1L..SEEDS
        val coverage = Coverage()
        val moves = System.getProperty("cloudFlowMoves")?.toInt() ?: MOVES
        for (seed in seeds) play(seed, moves, coverage)
        println("CloudFlowFuzzTest: ${seeds.count()} seeds passed\n" + coverage.report())
        if (seeds.count() >= SEEDS) coverage.check()
    }

    private fun play(seed: Long, moves: Int, coverage: Coverage) {
        val run = Run(seed, coverage)
        try {
            runTest { run.play(this, moves) }
        } catch (e: Throwable) {
            throw AssertionError("seed $seed broke a rule: ${e.message}\nmoves, and what the flow did:\n" + run.moves.withIndex().joinToString("\n") { (i, m) -> "  $i. $m" }, e)
        }
    }

    /** How often each kind of move was made and each branch of interest reached. */
    private class Coverage {
        val counts = HashMap<String, Int>()

        fun hit(what: String) {
            counts[what] = (counts[what] ?: 0) + 1
        }

        fun report() = counts.entries.sortedBy { it.key }.joinToString("\n") { "  ${it.key}: ${it.value}" }

        fun check() {
            val missing = WANTED.filter { (counts[it] ?: 0) < AT_LEAST }
            if (missing.isNotEmpty()) fail("never reached (or under $AT_LEAST times): $missing\n" + report())
        }

        companion object {
            const val AT_LEAST = 3

            /** Every kind of move, and the branches the rules are about. */
            val WANTED = listOf(
                // The person.
                "move: open Happy Cloud", "move: open a kept server's page", "move: tap a server", "move: tap Create",
                "move: submit a name", "move: Back", "move: Try again", "move: Use another account", "move: close",
                "move: switch to the kept server", "move: sign in again to the kept server", "move: follow a server's link",
                // Covers.
                "move: an invite opens", "move: the scanner opens", "move: a sheet opens", "move: the app goes to the background",
                "move: a cover goes", "move: the activity is made anew", "move: the invite is accepted",
                "move: the invite signs the account out",
                // Accounts.
                "move: the same account signs in", "move: another account signs in", "move: an account the phone can't read signs in",
                "move: the flow hears of the sign-in", "move: the session ends on the server", "move: the kept server's own sign-in ends",
                // The network and the system.
                "move: the server executes a call", "move: a response comes back", "move: a response is lost", "move: a sign-in to a server ends",
                "move: time passes", "move: tick", "move: the app's own check lets the kept server in", "move: a push bans the kept server",
                "move: the kept server lets its member in", "move: the store's next write fails", "move: the name check finds the session over",
                // Branches.
                "screen Loading", "screen LoadFailed", "screen List", "screen Naming", "screen Creating", "screen Connecting",
                "screen Entering", "screen Keeping", "screen Reserved", "screen Failed", "screen Banned", "screen SignedOut",
                "answer held", "held answers dropped", "asked again as the same account", "refused after another account: failed",
                "an old account's answer arrived", "the flow opened again for another account", "a write waited for the cover",
                "a limit ran out", "a store write failed", "a result fixed as it was sent", "a server opened", "the kept server opened", "let in by the app's own check",
                "an empty account named its first server", "a waitlist kept", "the healthy end reached a server",
            )
        }
    }

    /** What a server executed: its answer as it was when it executed. */
    private sealed interface Raw {
        data class Listed(val home: CloudHome) : Raw
        data class Made(val server: CloudServer) : Raw
        data class Refusal(val reason: CloudException.Reason, val sentence: String? = null) : Raw
        data class Let(val access: Access, val sub: String, val url: String) : Raw

        /** 401: the session it was sent with is over. */
        data object SignedOut : Raw

        /** No response: the network, or the server, failed. */
        data object Lost : Raw

        /** The phone's write: done. */
        data object Written : Raw
    }

    private class Run(val seed: Long, val coverage: Coverage) {
        /** Whether a Happy Cloud account is under what [this] shows (a kept server's own page has none). */
        fun CloudFlowScreen.hasAccount(): Boolean = when (this) {
            is Screen.Loading, is Screen.LoadFailed, is Screen.List, is Screen.Naming, is Screen.Creating -> true
            is Screen.Connecting -> home != null
            is Screen.Entering -> home != null
            is Screen.Keeping -> home != null
            is Screen.Reserved -> home != null
            is Screen.Failed -> home != null
            is Screen.Banned -> home != null
            else -> false
        }

        val random = Random(seed)
        val moves = ArrayList<String>()
        lateinit var driver: CloudFlowDriver
        lateinit var test: TestScope

        fun note(what: String) {
            if (moves.isNotEmpty()) moves[moves.lastIndex] = moves.last() + "\n       " + what
        }

        fun hit(what: String) = coverage.hit(what)

        // ---- The independent records. ----

        /** The first rule broken (one broken inside a coroutine, too, is the move's that ran it). */
        var broken: String? = null

        fun check(rule: Boolean, what: () -> String) {
            if (rule) return
            val said = what()
            if (broken == null) broken = said
            throw AssertionError(said)
        }

        /** What is over the flow's page, by kind. */
        val covers = ArrayList<String>()
        val covered get() = covers.isNotEmpty()

        /** Time the page was uncovered, in all (the clock limits count). */
        var uncovered = 0L
        var since = 0L
        fun uncoveredNow() = uncovered + if (covered) 0 else test.testScheduler.currentTime - since

        fun setCovered(by: List<String>) {
            val was = covered
            if (!was) uncovered += test.testScheduler.currentTime - since
            covers.clear()
            covers += by
            if (!covered) since = test.testScheduler.currentTime
            driver.cover(covered)
        }

        // The account, on the phone and on the server.
        val people = listOf("alex", "blake", "casey")
        var signIn: Long? = null
        var lastSignIn = 0L

        /** Whose each sign-in is, as its token says; none, the phone can't read it. */
        val subOf = HashMap<Long, String>()

        /** Whose each is, really: the server's. */
        val ownerOf = HashMap<Long, String>()
        val liveSessions = HashSet<Long>()

        /** The sign-in changed and the flow hasn't heard yet (its navigator collects the latest a frame later). */
        var unheard = false

        /** For each ticket, whether the account changed to another while it was out: a failure it may then answer. */
        val changedDuring = HashSet<Ticket>()

        fun changeSignIn(n: Long?) {
            val was = signIn
            signIn = n
            unheard = true
            if (was != null && n != null && !same(was, n) || was != null && n == null) {
                for (t in issued.keys) if (t !in stepped) changedDuring += t
            }
        }

        fun same(a: Long, b: Long) = a == b || subOf[a].let { it != null && it == subOf[b] }

        fun me(sub: String) = CloudMe("u-$sub", sub, "$sub@example.com")

        // Happy Cloud's servers.
        val serversOf = HashMap<String, MutableList<CloudServer>>()
        val waitlistOf = HashMap<String, Boolean>()
        val accessOf = HashMap<Pair<String, String>, Access>()
        val names = HashSet<String>()

        /** The phone's store, as written: one line per server, read back by parsing. */
        val disk = HashMap<String, String>()

        data class Row(val url: String, val access: String, val sub: String, val email: String, val ended: Boolean)

        fun row(url: String): Row? = disk[url]?.split('|')?.let { Row(it[0], it[1], it[2], it[3], it[4] == "ended") }

        fun write(row: Row) {
            disk[row.url] = listOf(row.url, row.access, row.sub, row.email, if (row.ended) "ended" else "live").joinToString("|")
        }

        val everStored = HashSet<String>()
        var failWrites = false

        /** The server really selected, as the app's `open` made it. */
        var selected: String? = null

        val kept = CloudServer(id = "", name = "kept", url = "https://kept.example", connection = "kept1")

        // The calls.
        inner class Call(val kind: String, val ticket: Ticket?, val sentAs: Long?, val sub: String?, val server: CloudServer?, val name: String?) {
            var raw: Raw? = null
            val back = CompletableDeferred<Raw>()
            var told = 0
            override fun toString() = "$kind${server?.let { " " + it.name } ?: ""}${name?.let { " $it" } ?: ""} (ticket $ticket, as ${sub ?: "nobody"})"
        }

        val calls = ArrayList<Call>()
        fun outstanding() = calls.filter { !it.back.isCompleted }
        val callsFor = HashMap<Ticket, MutableList<Call>>()
        val answerOf = java.util.IdentityHashMap<CloudAnswer, Call>()

        inner class Entry(val server: CloudServer, val pass: CloudPass, val gate: KeepGate, val ticket: Ticket?) : CloudEntry {
            override val state = MutableStateFlow<ServerSignInState>(ServerSignInState.Finishing(server.url))
            var closed = false
            var ending = false
            override fun choosePhoto(jpeg: ByteArray) = Unit
            override fun submitName(name: String) = Unit
            override fun close() {
                closed = true
            }

            fun live() = !closed && !ending && state.value is ServerSignInState.Finishing
        }

        val entries = ArrayList<Entry>()
        val enteredBy = HashMap<String, Entry>()

        // What the flow did, as seen from outside it.
        val issued = HashMap<Ticket, Long>()
        val answered = HashMap<Ticket, Int>()
        val taken = HashSet<Ticket>()
        val failedFor = HashSet<Ticket>()
        var lastEvent: CloudEvent? = null
        var pressed: String? = null
        val synthesized = java.util.IdentityHashMap<CloudAnswer, Boolean>()

        fun passOf(sub: String, url: String, kept: String? = null) =
            CloudPass(OAuthGrant(AccessToken("$sub $url", null), null), OAuthCredential("happy", "client"), kept)

        fun subOfPass(pass: CloudPass) = pass.grant.access.value.substringBefore(' ')

        val network = object : CloudFlowNetwork {
            /** A call sent: only for the ticket the page waits for, the page on top. */
            fun send(kind: String, server: CloudServer? = null, name: String? = null, sentAs: Long? = signIn): Call {
                val waits = driver.flow.value.screen.waits
                check(!covered) { "$kind sent while ${covers.last()} covers the page" }
                check(waits != null) { "$kind sent for no ticket" }
                check(sentAs == null || flowFor == null || same(flowFor!!, sentAs)) { "$kind sent as ${subOf[sentAs] ?: "an unknown account"} for a flow opened for ${subOf[flowFor]}" }
                val call = Call(kind, waits, sentAs, sentAs?.let(ownerOf::get), server, name)
                calls += call
                callsFor.getOrPut(waits!!) { ArrayList() }.add(call)
                if (callsFor.getValue(waits).count { it.kind == kind } > 1) hit("asked again as the same account")
                // Executed as it arrives, or later: its result is fixed then, whatever the world becomes meanwhile.
                if (random.nextInt(3) == 0) {
                    execute(call)
                    hit("a result fixed as it was sent")
                }
                return call
            }

            /** A 401 as the phone takes it: the session it was sent as ends there, if it is still the one; then the real rule. */
            fun refused(call: Call): CloudAnswer {
                val sent = call.sentAs ?: return CloudAnswer(Result.Expired, ServerAuthException.Reason.SignInRequired)
                if (signIn == sent) changeSignIn(null)
                val result = CloudSignIns.refused(sent, signIn, ::same)
                if (result == Result.Failed) {
                    hit("refused after another account: failed")
                    failedFor += call.ticket!!
                }
                return CloudAnswer(result, ServerAuthException.Reason.SignInRequired, CloudException.Reason.SignInRequired)
            }

            fun told(call: Call, answer: CloudAnswer, also: () -> Unit = {}) = CloudAnswer(answer.result, answer.reason, answer.cloud, answer.sentence) {
                call.told++
                check(call.told == 1) { "$call told twice" }
                check(!covered) { "$call told while covered" }
                check(lastEvent.let { it is Event.Answer && it.t == call.ticket }) { "$call told on $lastEvent" }
                also()
            }.also { answerOf[it] = call }

            fun failedAnswer(call: Call, reason: ServerAuthException.Reason = ServerAuthException.Reason.Unreachable) =
                CloudAnswer(Result.Failed, reason, CloudException.Reason.Unreachable).also { answerOf[it] = call; failedFor += call.ticket!! }

            override suspend fun load(): CloudAnswer {
                if (signIn == null) return CloudAnswer(Result.Expired)
                val call = send("load")
                return when (val raw = call.back.await()) {
                    is Raw.Listed -> told(call, CloudAnswer(Result.Home(raw.home)))
                    Raw.SignedOut -> refused(call).also { answerOf[it] = call }
                    else -> failedAnswer(call)
                }
            }

            override suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?): CloudAnswer {
                if (signIn == null) return CloudAnswer(Result.Expired)
                val call = send("create", name = name)
                val raw = call.back.await()
                // The real mapping of a create's response.
                val answer = cloudCreate(
                    {
                        when (raw) {
                            is Raw.Made -> raw.server
                            is Raw.Refusal -> throw CloudException(raw.reason, raw.sentence)
                            Raw.SignedOut -> {
                                if (signIn == call.sentAs) changeSignIn(null)
                                throw CloudException(CloudException.Reason.SignInRequired)
                            }
                            else -> throw CloudException(CloudException.Reason.Unreachable)
                        }
                    },
                    picture = null,
                    told = { _, _ ->
                        call.told++
                        check(call.told == 1) { "$call told twice" }
                        check(!covered) { "$call told while covered" }
                    },
                    superseded = { call.sentAs != null && !CloudSignIns.mayEnd(call.sentAs, signIn, ::same) },
                ) { _, _ -> }
                if (answer.result == Result.Failed) failedFor += call.ticket!!
                answerOf[answer] = call
                return answer
            }

            override suspend fun ask(server: CloudServer): CloudAnswer {
                server.connection?.let { return keptAsk() }
                if (signIn == null) return CloudAnswer(Result.Expired)
                val call = send("ask", server)
                return when (val raw = call.back.await()) {
                    is Raw.Let -> CloudAnswer(Result.Admitted(raw.access, passOf(raw.sub, raw.url))).also { answerOf[it] = call }
                    Raw.SignedOut -> refused(call).also { answerOf[it] = call }
                    else -> failedAnswer(call)
                }
            }

            /** The kept server asked with its own sign-in: what it says is kept only as the flow takes it. */
            suspend fun keptAsk(): CloudAnswer {
                val before = row(kept.url)
                if (before == null || before.ended) {
                    return CloudAnswer(Result.Failed, ServerAuthException.Reason.SignInRequired).also { failedFor += driver.flow.value.screen.waits!! }
                }
                val call = send("kept ask", kept, sentAs = null)
                return when (val raw = call.back.await()) {
                    is Raw.Let -> told(call, CloudAnswer(Result.Admitted(raw.access, passOf(raw.sub, kept.url, kept = "kept1")))) {
                        row(kept.url)?.let { write(it.copy(access = raw.access.name.lowercase())) }
                    }
                    Raw.SignedOut -> {
                        row(kept.url)?.let { write(it.copy(ended = true)) }
                        failedAnswer(call, ServerAuthException.Reason.SignInRequired)
                    }
                    else -> failedAnswer(call)
                }
            }

            override suspend fun keep(server: CloudServer, pass: CloudPass, owner: CloudMe?, gate: KeepGate): CloudAnswer {
                val ticket = driver.flow.value.screen.waits
                pass.kept?.let { return CloudAnswer(Result.Ready) }
                // The phone's write, once it is let: a move of its own.
                val call = Call("keep", ticket, signIn, signIn?.let(ownerOf::get), server, null)
                calls += call
                call.back.await()
                if (!gate.open()) {
                    hit("a write waited for the cover")
                    while (!gate.open()) if (!gate.await()) throw KeepWithdrawnException()
                }
                check(!covered && driver.flow.value.screen.waits == ticket) { "keep of ${server.name} written while covered or not awaited" }
                if (failWrites) {
                    failWrites = false
                    hit("a store write failed")
                    failedFor += ticket!!
                    throw IllegalStateException("store write failed")
                }
                val sub = subOfPass(pass)
                check(owner == null || owner.name == sub) { "${server.name} kept with ${owner?.name}'s email for $sub's sign-in" }
                write(Row(server.url, "waitlisted", sub, owner?.email ?: "", ended = false))
                everStored += server.url
                hit("a waitlist kept")
                return CloudAnswer(Result.Ready)
            }

            override fun enter(server: CloudServer, pass: CloudPass, gate: KeepGate): CloudEntry {
                check(!covered) { "enter begun while covered" }
                val entry = Entry(server, pass, gate, driver.flow.value.screen.waits)
                entries += entry
                return entry
            }

            override fun open(server: CloudServer): Boolean {
                check(!covered) { "${server.name} opened while covered" }
                val stored = row(server.url)
                check(stored != null && stored.access == "active" && !stored.ended) { "${server.name} opened with no sign-in of it stored in: $stored" }
                val now = signIn
                if (server.connection == null && now != null) {
                    check(subOf[now] == null || stored!!.sub == subOf[now]) { "${stored!!.sub}'s ${server.name} opened while ${subOf[now]} is signed in" }
                }
                selected = server.url
                hit("a server opened")
                if (server.url == kept.url) hit("the kept server opened")
                return true
            }

            override fun signOut() = signOut(null)

            override fun signOut(acting: Long?) {
                val now = signIn ?: return
                // The real rule of whose sign-out it is.
                if (!CloudSignIns.mayEnd(acting, now, ::same)) return
                check(acting != null && same(acting, now)) { "the flow, acting as ${acting?.let(subOf::get)}, signed out ${subOf[now]}" }
                liveSessions -= now
                changeSignIn(null)
            }

            override fun signIn(): Long? = signIn

            override fun sameAccount(a: Long, b: Long) = same(a, b)
        }

        /** What the server answers [call] with, executing it now, as the account it was sent as. */
        fun execute(call: Call) {
            val sub = call.sub
            val live = call.sentAs != null && call.sentAs in liveSessions
            call.raw = when (call.kind) {
                "load" -> if (!live) Raw.SignedOut else Raw.Listed(Home(waitlistOf.getValue(sub!!), serversOf.getValue(sub).toList(), me(sub)))
                "create" -> when {
                    !live -> Raw.SignedOut
                    random.nextInt(8) == 0 -> Raw.Refusal(CloudException.Reason.Limit, "No more servers for now")
                    call.name in names -> Raw.Refusal(CloudException.Reason.Taken)
                    else -> {
                        val made = CloudServer(id = "s-${call.name}", name = call.name!!, url = "https://${call.name}.example", role = "owner")
                        names += call.name
                        serversOf.getValue(sub!!) += made
                        accessOf[made.url to sub] = if (waitlistOf.getValue(sub)) Access.Waitlisted else Access.Active
                        Raw.Made(made)
                    }
                }
                "ask" -> if (!live) Raw.SignedOut else Raw.Let(accessOf[call.server!!.url to sub!!] ?: Access.Active, sub, call.server.url)
                "kept ask" -> {
                    val stored = row(kept.url)
                    if (stored == null || stored.ended || keptSignInEnded) Raw.SignedOut
                    else Raw.Let(accessOf[kept.url to stored.sub] ?: Access.Waitlisted, stored.sub, kept.url)
                }
                "keep" -> Raw.Written
                else -> error(call.kind)
            }
        }

        /** The kept server's own sign-in, ended on its server. */
        var keptSignInEnded = false

        fun settleEntry(entry: Entry, done: Boolean) {
            entry.ending = true
            test.backgroundScope.launch {
                if (!done) {
                    failedFor += entry.ticket ?: -1
                    entry.state.value = ServerSignInState.Failed(entry.server.url, ServerAuthException.Reason.Unreachable)
                    return@launch
                }
                // Its connection written under its gate, as the real sign-in writes it.
                if (!entry.gate.open()) {
                    hit("a write waited for the cover")
                    while (!entry.gate.open()) {
                        if (!entry.gate.await()) {
                            entry.state.value = ServerSignInState.Failed(entry.server.url, ServerAuthException.Reason.Unreachable)
                            return@launch
                        }
                    }
                }
                check(!covered) { "${entry.server.name}'s connection written while covered" }
                val sub = subOfPass(entry.pass)
                write(Row(entry.server.url, "active", sub, "$sub@example.com", ended = false))
                everStored += entry.server.url
                entry.state.value = ServerSignInState.Done(AgentConnection(entry.server.url, entry.server.name, addedAt = 1, server = entry.server.url))
            }
        }

        // ---- The navigator's part, played by hand. ----

        fun openFlow() {
            pagesUp = true
            flowFor = signIn
            driver.openedFor = signIn
            driver.open(account = signIn != null)
        }

        /** A sign-in landed, from elsewhere: the flow hears of it later. */
        fun land(sub: String?, real: String) {
            // The sign-in before it ends on the server, or not.
            signIn?.let { if (random.nextBoolean()) liveSessions -= it }
            val n = ++lastSignIn
            if (sub != null) subOf[n] = sub
            ownerOf[n] = real
            serversOf.getOrPut(real) { ArrayList() }
            waitlistOf.getOrPut(real) { random.nextBoolean() }
            liveSessions += n
            changeSignIn(n)
        }

        fun hear() {
            unheard = false
            val n = signIn ?: return driver.signedOut()
            if (!driver.shown) return
            if (driver.flow.value.screen == Screen.SignedOut) {
                // Under an invite, the invite's sign-in: its Join comes back over the welcome, which waits for the person.
                if (covers.contains("an invite")) return
                flowFor = n
                driver.openedFor = n
                return driver.send(Event.SignedIn)
            }
            val before = flowFor
            val dismissedBefore = dismissals
            // From here on the flow is for the account there now (opened again for another, the same one's pages kept).
            flowFor = n
            driver.signedIn(n, kept = driver.flow.value.screen.let { it is Screen.Reserved && it.home == null || it is Screen.Connecting && it.home == null || it is Screen.Entering && it.home == null || it is Screen.Failed && it.home == null || it is Screen.Banned && it.home == null })
            if (before == null || !same(before, n)) {
                if (before != null && dismissals > dismissedBefore) hit("the flow opened again for another account")
            }
            // The same account signing in again is not another account: its pages stay.
            if (before != null && same(before, n)) check(dismissals == dismissedBefore) { "the same account's sign-in took the flow's pages down" }
        }

        fun cover(kind: String) = setCovered(covers + kind)

        fun uncover(kind: String) = setCovered(covers - kind)

        // ---- The moves. ----

        fun possible(): List<Pair<String, () -> Unit>> = buildList {
            fun often(name: String, n: Int = 8, move: () -> Unit) = repeat(n) { add(name to move) }
            val screen = driver.flow.value.screen
            val person = !covered
            if (person && !driver.shown) {
                often("open Happy Cloud") { openFlow() }
                if (row(kept.url) != null) add("open a kept server's page" to {
                    pagesUp = true
                    driver.openKept(kept)
                })
            }
            if (person && driver.shown) {
                (screen as? Screen.List)?.home?.servers?.forEach { s -> often("tap a server") { driver.tap(s.id) } }
                if (screen is Screen.List) often("tap Create") { driver.send(Event.CreateTapped) }
                if (screen is Screen.Naming) often("submit a name", 8) { driver.submit(listOf("acme", "gamma", "delta", "omega", "zeta").random(random)) }
                add("Back" to { pressed = "Back"; driver.send(Event.Back) })
                if (screen is Screen.Failed || screen is Screen.LoadFailed) often("Try again") { driver.send(Event.Retry) }
                if (screen is Screen.List || screen is Screen.LoadFailed || screen is Screen.Loading) add("Use another account" to { pressed = "Use another account"; driver.send(Event.AnotherAccount) })
                if (random.nextInt(3) == 0) add("close" to { dismiss() })
            }
            if (person && row(kept.url)?.let { it.access == "active" && !it.ended } == true) add("switch to the kept server" to {
                // Outside the flow: the app opens it, and the flow's pages go with the stack.
                dismiss()
                selected = kept.url
            })
            if (person && row(kept.url)?.ended == true) add("sign in again to the kept server" to { cover("a server's sign-in") })
            if (covers.contains("a server's sign-in")) often("a cover goes", 2) {
                // That sign-in made the kept connection again.
                keptSignInEnded = false
                row(kept.url)?.let { write(it.copy(ended = false)) }
                uncover("a server's sign-in")
            }
            if (person && disk.isNotEmpty() && random.nextInt(4) == 0) add("follow a server's link" to {
                // Taken up first, then the flow goes: one call stack.
                val url = disk.keys.sorted().random(random)
                val usable = row(url)!!.let { it.access == "active" && !it.ended }
                if (usable) selected = url
                dismiss()
            })
            // Covers come one at a time, now and then, and go soon.
            if (covers.size < 2 && random.nextInt(3) == 0) {
                add("an invite opens" to { cover("an invite") })
                add("the scanner opens" to { cover("the scanner") })
                add("a sheet opens" to { cover("a sheet") })
                add("the app goes to the background" to { cover("the background") })
                add("the activity is made anew" to {
                    cover("recreation")
                    uncover("recreation")
                })
            }
            for (c in covers.toSet()) if (c != "a server's sign-in") often("a cover goes", 3) { uncover(c) }
            if (covers.contains("an invite")) {
                if (signIn != null) add("the invite signs the account out" to {
                    liveSessions -= signIn!!
                    changeSignIn(null)
                })
                if (signIn != null) add("the invite is accepted" to {
                    // Its server's sign-in, in, and the app opens it: the flow's pages go with the stack.
                    val sub = ownerOf.getValue(signIn!!)
                    val url = "https://invited-${sub}.example"
                    write(Row(url, "active", sub, "$sub@example.com", ended = false))
                    everStored += url
                    uncover("an invite")
                    dismiss()
                    selected = url
                })
            }
            // Sign-ins from elsewhere: now and then, over an invite more often.
            if (random.nextInt(if (covers.contains("an invite")) 2 else 6) == 0) {
                signIn?.let { now -> add("the same account signs in" to { land(subOf[now], ownerOf.getValue(now)) }) }
                add("another account signs in" to {
                    val who = people.filter { it != signIn?.let(ownerOf::get) }.random(random)
                    land(who, who)
                })
                add("an account the phone can't read signs in" to { land(null, people.random(random)) })
            }
            if (unheard) often("the flow hears of the sign-in", 3) { hear() }
            // The same account again, or another, with calls of the last sign-in out: the cases their rules are about.
            if (signIn != null && outstanding().any { it.sentAs == signIn && it.raw == null } && random.nextInt(3) == 0) {
                signIn?.let { now -> add("the same account signs in" to { land(subOf[now], ownerOf.getValue(now)) }) }
                add("another account signs in" to {
                    val who = people.filter { it != signIn?.let(ownerOf::get) }.random(random)
                    land(who, who)
                })
            }
            // What the system does: each now and then.
            val rare = random.nextInt(4) == 0
            if (rare && signIn != null) add("the session ends on the server" to { liveSessions -= signIn!! })
            if (rare && row(kept.url)?.ended == false && !keptSignInEnded) add("the kept server's own sign-in ends" to { keptSignInEnded = true })
            for (call in outstanding().filter { it.raw == null }.shuffled(random).take(2)) often("the server executes a call", 6) { execute(call) }
            for (call in outstanding().filter { it.raw != null }.shuffled(random).take(2)) often("a response comes back", 6) { call.back.complete(call.raw!!) }
            outstanding().randomOrNull(random)?.let { call -> add("a response is lost" to { call.back.complete(if (call.kind == "keep") Raw.Written else Raw.Lost) }) }
            entries.filter { it.live() }.randomOrNull(random)?.let { e -> often("a sign-in to a server ends", 6) { settleEntry(e, done = random.nextInt(5) > 0) } }
            add("time passes" to { advance(random.nextLong(1, 40_000)) })
            if (driver.shown) often("tick", 2) { driver.send(Event.Tick) }
            if (rare) add("the app's own check lets the kept server in" to {
                row(kept.url)?.takeIf { !it.ended }?.let {
                    accessOf[kept.url to it.sub] = Access.Active
                    write(it.copy(access = "active"))
                }
            })
            if (rare) add("a push bans the kept server" to {
                row(kept.url)?.takeIf { !it.ended }?.let {
                    accessOf[kept.url to it.sub] = Access.Banned
                    write(it.copy(access = "banned"))
                }
            })
            if (rare) add("the kept server lets its member in" to { row(kept.url)?.let { accessOf[kept.url to it.sub] = Access.Active } })
            if (rare) add("the store's next write fails" to { failWrites = true })
            if (driver.shown && signIn?.let { it !in liveSessions } == true) add("the name check finds the session over" to { driver.send(Event.SessionEnded) })
        }

        fun watch() {
            driver.withdrawn = { t ->
                answered[t] = (answered[t] ?: 0) - 1
                note("withdrawn $t, to be asked again")
            }
            driver.answers = { t, answer ->
                answered[t] = (answered[t] ?: 0) + 1
                check(answered.getValue(t) == 1) { "ticket $t answered ${answered[t]} times" }
                if (answerOf[answer] == null) synthesized[answer] = true
                answerOf[answer]?.sub?.let { whose -> if (signIn?.let(ownerOf::get).let { it != null && it != whose }) hit("an old account's answer arrived") }
                if (covered) {
                    hit("answer held")
                    heldTickets += t
                }
                note("answered $t: ${answer.result.toString().take(60)}")
            }
            driver.stepped = { event, after, effects ->
                note("step ${event.toString().take(70)} -> ${after.screen.toString().take(70)} ${effects.joinToString { it.toString().take(30) }}")
                val before = lastScreen
                lastEvent = event
                lastScreen = after.screen
                if (event is Event.Answer) {
                    heldTickets -= event.t
                    // What the flow itself is given: one answer per ticket, ever.
                    check(stepped.add(event.t)) { "ticket ${event.t} given to the flow twice" }
                }
                hit("screen ${after.screen::class.simpleName}")
                if (event is Event.Answer || event is Event.Tick || event is Event.SessionEnded) check(!covered) { "$event taken while covered" }
                if (event is Event.Answer && before.waits == event.t) {
                    taken += event.t
                    if (event.result == Result.Expired) {
                        // An expired of a session the same account's replaced never reaches the flow: asked again instead.
                        val sent = callsFor[event.t]?.lastOrNull()?.sentAs
                        val now = signIn
                        check(sent == null || now == null || now == sent || !same(sent, now)) { "an expired of ${subOf[sent]}'s last sign-in taken after they signed in again" }
                    }
                    if (event.result == Result.Failed) {
                        // An error page only where a call really failed, or really ran out of its time on top.
                        val ran = counted[event.t] ?: 0
                        check(event.t in failedFor || event.t in changedDuring || ran >= LIMIT - SLACK) { "ticket ${event.t} failed after $ran ms of its limit, with no call of it failing" }
                        if (event.t !in failedFor && event.t !in changedDuring) hit("a limit ran out")
                    }
                    val home = (event.result as? Result.Home)?.home
                    if (home != null) {
                        val now = signIn
                        val whose = callsFor[event.t]?.lastOrNull()?.sub
                        // Never another account's list, once the flow heard of the one there now.
                        if (now != null && !unheard && subOf[now] != null) {
                            check(home.account?.name == subOf[now] && home.account?.email == "${subOf[now]}@example.com") { "${home.account?.email}'s list shown for ${subOf[now]}" }
                        }
                        if (home.servers.isEmpty()) hit("an empty account named its first server")
                    }
                    if (before is Screen.Keeping && after.screen is Screen.Reserved) {
                        check(row(before.server.url) != null) { "${before.server.name}'s waitlist shown before it was kept" }
                    }
                }
                if (event is Event.Dismissed) {
                    dismissals++
                    // What was given and not taken is nobody's now.
                    for ((t, n) in answered) if (n == 1 && t !in stepped) dropped += t
                }
                if (event is Event.Dismissed && heldTickets.isNotEmpty()) {
                    hit("held answers dropped")
                    heldTickets.clear()
                }
                for (effect in effects) {
                    effect.ticket?.let { issued[it] = uncoveredNow() }
                    if (effect == Effect.SignOut) {
                        check(event is Event.SessionEnded || (event is Event.Answer && event.result == Result.Expired) || (event is Event.Back && pressed == "Back") || (event is Event.AnotherAccount && pressed == "Use another account")) {
                            "signed out on $event, which nobody pressed"
                        }
                    }
                }
            }
        }

        var lastScreen: CloudFlowScreen = Screen.Closed

        val stepped = HashSet<Ticket>()
        val dropped = HashSet<Ticket>()

        /** The time each ticket's limit should have spent: while a call of it is out, or it waits uncovered. */
        val counted = HashMap<Ticket, Long>()

        /** The flow's pages are on the back stack, as the navigator would have them. */
        var pagesUp = false

        fun counts(t: Ticket): Boolean {
            if ((answered[t] ?: 0) != 0 || driver.flow.value.screen.waits != t) return false
            val out = calls.any { it.ticket == t && !it.back.isCompleted } || entries.any { it.ticket == t && it.live() }
            val sent = calls.any { it.ticket == t } || entries.any { it.ticket == t }
            return sent && (out || !covered)
        }

        /** Time passes, in steps, each counted against the tickets it ran for. */
        fun advance(ms: Long) {
            var left = ms
            while (left > 0) {
                val step = minOf(left, 250L)
                val running = issued.keys.filter(::counts)
                test.advanceTimeBy(step)
                test.runCurrent()
                for (t in running) counted[t] = (counted[t] ?: 0) + step
                left -= step
                rules()
            }
        }

        /** The navigator's part: the flow's pages go as the flow leaves (closed, a server opened). */
        fun follow() {
            if (pagesUp && !driver.shown && driver.takeLeave() != null) pagesUp = false
        }

        fun dismiss() {
            pagesUp = false
            if (driver.shown) driver.send(Event.Dismissed)
        }
        var dismissals = 0

        /** The sign-in the flow was opened for, as its navigator opened it. */
        var flowFor: Long? = null

        /** Answers given while the page was covered, not yet taken. */
        val heldTickets = HashSet<Ticket>()

        suspend fun play(scope: TestScope, count: Int) {
            test = scope
            driver = CloudFlowDriver(network, limits = CloudFlowLimits(LIMIT, LIMIT, LIMIT, LIMIT, LIMIT), scope = scope.backgroundScope, now = { scope.testScheduler.currentTime })
            watch()
            // Alex, signed in, with a kept waitlisted server from before.
            land("alex", "alex")
            unheard = false
            // Alex has a server and one that keeps them waiting; Blake has none; Casey is banned from one.
            fun has(sub: String, name: String, access: Access) {
                val server = CloudServer(id = "s-$name", name = name, url = "https://$name.example", role = "member")
                names += name
                serversOf.getOrPut(sub) { ArrayList() } += server
                accessOf[server.url to sub] = access
            }
            has("alex", "acme", Access.Active)
            has("alex", "beta", Access.Waitlisted)
            has("casey", "gamma", Access.Banned)
            for (who in people) {
                serversOf.getOrPut(who) { ArrayList() }
                waitlistOf.getOrPut(who) { random.nextBoolean() }
            }
            write(Row(kept.url, "waitlisted", "alex", "alex@example.com", ended = false))
            everStored += kept.url
            accessOf[kept.url to "alex"] = Access.Waitlisted
            repeat(count) {
                val options = possible()
                val (name, move) = options[random.nextInt(options.size)]
                moves += name
                hit("move: $name")
                pressed = null
                move()
                scope.runCurrent()
                rules()
            }
            healthyEnd()
            driver.onCleared()
        }

        /** After every move: what isn't checked as it happens. */
        fun rules() {
            broken?.let { throw AssertionError(it) }
            follow()
            check(!pagesUp || driver.shown) { "the flow's pages left up over ${driver.flow.value.screen}" }
            // One limit for one ticket: never run past.
            for (t in issued.keys) if (counts(t)) check((counted[t] ?: 0) <= LIMIT + SLACK) { "ticket $t ran ${counted[t]} ms, past its limit" }
            // Nothing given is left waiting with nothing over the page and the flow's account there.
            val pending = answered.filter { (t, n) -> n == 1 && t !in stepped && t !in dropped }.keys
            val screen = driver.flow.value.screen
            val replacedNow = flowFor != null && signIn != null && !same(flowFor!!, signIn!!) && screen.hasAccount()
            if (pending.isNotEmpty() && driver.shown && !covered && !unheard && !replacedNow) check(false) { "answers $pending held with nothing over the page" }
            // Nothing stored is ever taken away by the flow.
            for (url in everStored) check(disk.containsKey(url)) { "$url's stored sign-in is gone" }
            // A kept row is always one the app shows: waiting, signed out (with Sign in again), let in or banned.
            row(kept.url)?.let { check(it.access in setOf("waitlisted", "active", "banned")) { "the kept row is ${it.access}" } }
        }

        /**
         * The run ends healthy: covers go, every call succeeds, the
         * waiting member is let in, and the person, doing only what a
         * person does on each page, is on a server of theirs.
         */
        fun healthyEnd() {
            moves += "-- the healthy end --"
            setCovered(emptyList())
            failWrites = false
            if (unheard) hear()
            selected = null
            // Let everyone in everywhere, from now on.
            for (key in accessOf.keys.toList()) accessOf[key] = Access.Active
            for (who in people) waitlistOf[who] = false
            var actions = 0
            repeat(300) {
                test.runCurrent()
                rules()
                if (selected != null) {
                    hit("the healthy end reached a server")
                    finalChecks()
                    return
                }
                val call = outstanding().firstOrNull()
                val entry = entries.firstOrNull { it.live() }
                val screen = driver.flow.value.screen
                when {
                    call != null -> {
                        if (call.raw == null) execute(call)
                        // Executed earlier, refused or lost: it answers as it did, and the person carries on.
                        moves += "settle $call: ${call.raw}"
                        call.back.complete(call.raw!!)
                    }
                    entry != null -> {
                        moves += "the sign-in to ${entry.server.name} ends, in"
                        settleEntry(entry, done = true)
                    }
                    screen.waits != null -> check(false) { "stuck on $screen with nothing outstanding" }
                    else -> {
                        actions++
                        check(actions < 40) { "the person never reached a server" }
                        when (screen) {
                            is Screen.Closed, is Screen.Entered -> {
                                moves += "open Happy Cloud"
                                openFlow()
                            }
                            Screen.SignedOut -> {
                                moves += "sign in"
                                if (signIn?.let { it in liveSessions } != true) land("alex", "alex")
                                unheard = false
                                flowFor = signIn
                                driver.openedFor = signIn
                                driver.send(Event.SignedIn)
                            }
                            is Screen.List -> {
                                val target = screen.home.servers.firstOrNull { s -> s.url != "https://kept.example" }
                                moves += if (target != null) "tap ${target.name}" else "tap Create"
                                if (target != null) driver.tap(target.id) else driver.send(Event.CreateTapped)
                            }
                            is Screen.Naming -> {
                                val name = "end$actions$seed"
                                moves += "submit $name"
                                driver.submit(name)
                            }
                            is Screen.Reserved -> {
                                // Let in: the app's own check, and the page's ticks; the person does nothing.
                                actions--
                                moves += "tick"
                                row(screen.server.url)?.let { if (!it.ended) write(it.copy(access = "active")) }
                                if (row(screen.server.url)?.ended == true) {
                                    actions++
                                    moves += "sign in again to the kept server"
                                    keptSignInEnded = false
                                    write(row(screen.server.url)!!.copy(ended = false))
                                    hit("let in by the app's own check")
                                }
                                advance(5_000)
                                driver.send(Event.Tick)
                            }
                            is Screen.Failed, is Screen.LoadFailed -> {
                                moves += "Try again"
                                if (row(kept.url)?.ended == true) {
                                    keptSignInEnded = false
                                    write(row(kept.url)!!.copy(ended = false))
                                }
                                driver.send(Event.Retry)
                            }
                            else -> {
                                moves += "Back"
                                pressed = "Back"
                                driver.send(Event.Back)
                            }
                        }
                    }
                }
            }
            check(false) { "the healthy end never settled" }
        }

        fun finalChecks() {
            check(!pagesUp) { "a server opened under the flow's pages, which never left" }
            advance(4 * LIMIT)
            test.runCurrent()
            // Every ticket ever issued answered exactly once.
            for (t in issued.keys) check(answered[t] == 1) { "ticket $t answered ${answered[t] ?: 0} times" }
        }
    }

    private companion object {
        const val SEEDS = 120L
        const val MOVES = 160

        /** How far the test's view of a limit may be from the driver's: its time steps, and the driver's clock's. */
        const val SLACK = 400L
        const val LIMIT = 30_000L
    }
}
