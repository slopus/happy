package com.slopus.happy.ui.connection

import androidx.lifecycle.ViewModel
import com.slopus.happy.cloudflow.Effect
import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Flow
import com.slopus.happy.cloudflow.Form
import com.slopus.happy.cloudflow.Home
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.cloudflow.Ticket
import com.slopus.happy.cloudflow.form
import com.slopus.happy.cloudflow.step
import com.slopus.happy.cloudflow.ticket
import com.slopus.happy.cloudflow.waits
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.KeepGate
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.OAuthGrant
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.connection.ServerSignInState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select

// The connect flow (com.slopus.happy.cloudflow) as this app holds it: a server is the API's own record of it,
// a name the handle as typed, a pass the server's grant, and the account beside a list the one the API named.
typealias CloudHome = Home<CloudServer, CloudMe?>
typealias CloudFlowScreen = Screen<CloudServer, String, CloudMe?>
typealias CloudFlow = Flow<CloudServer, String, CloudMe?>
typealias CloudEvent = Event<CloudServer, String, CloudPass, CloudMe?>
typealias CloudEffect = Effect<CloudServer, String, CloudPass>
typealias CloudResult = Result<CloudServer, CloudPass, CloudMe?>

/**
 * What an answer that the server lets the account in hands back: the
 * server's own sign-in, which [CloudFlowNetwork.keep] saves and
 * [CloudFlowNetwork.enter] signs the device in with. Never a second token.
 * [kept]: the connection the server is already kept as, whose grant this
 * is; [waited]: that connection was kept waiting as the ask began, before
 * it recorded what the server said (its let-in is then the member's join).
 */
class CloudPass(val grant: OAuthGrant, val credential: OAuthCredential, val kept: String? = null, val waited: Boolean = false) {
    override fun toString() = "CloudPass(kept=${kept != null}, waited=$waited)"
}

/**
 * What the network said, as the flow reads it ([result]), with what a
 * screen may say of it: [reason] why connecting failed, [cloud] why the
 * API didn't answer the list or take the name, [sentence] its own words
 * for a name it refused. None of them decides anything.
 *
 * [accepted]: what the answer has the app write or report (an email, a
 * server's onboarding, analytics), run once [step] took it, as it takes
 * it, and never for an answer nobody waited for.
 */
class CloudAnswer(
    val result: CloudResult,
    val reason: ServerAuthException.Reason? = null,
    val cloud: CloudException.Reason? = null,
    val sentence: String? = null,
    val accepted: (() -> Unit)? = null,
)

/**
 * The device signing in to a server that let the account in (the flow's
 * `enter`): its [state] ends on [ServerSignInState.Done] (ready) or
 * [ServerSignInState.Failed]; on the way a new member is asked for their
 * profile ([ServerSignInState.NeedsName], [choosePhoto], [submitName]),
 * which is the sign-in's own step, not the flow's.
 */
interface CloudEntry {
    val state: StateFlow<ServerSignInState>

    fun choosePhoto(jpeg: ByteArray)

    fun submitName(name: String)

    /** Ends it where it is: nothing more of it is asked, saved or said. */
    fun close()
}

/**
 * What the flow's effects do, and nothing else: each is one call, made by
 * [CloudFlowDriver] when [step] returns the effect, and by nobody else.
 * It never saves a waitlisted server or opens one on its own ([keep] and
 * [open] do), and the account and its waitlist setting come only from
 * [load]. What an answer has the app write or report goes in its
 * [CloudAnswer.accepted], never done as the answer arrives.
 */
interface CloudFlowNetwork {
    /** `GET /v1/servers`: [Result.Home], [Result.Failed] or [Result.Expired]. */
    suspend fun load(): CloudAnswer

    /**
     * `POST /v1/servers`: [Result.Created], [Result.Rejected],
     * [Result.Failed] or [Result.Expired]. [form]: the name form it was
     * sent from; [picture]: the picture that form gives the server it makes.
     */
    suspend fun create(name: String, form: Form, picture: (suspend () -> ByteArray?)?): CloudAnswer

    /** A token for [server], then the server's own answer: [Result.Admitted] with the pass, [Result.Failed] or [Result.Expired]. */
    suspend fun ask(server: CloudServer): CloudAnswer

    /**
     * Signs the device in to [server] with [pass] and saves the connection,
     * only while [gate] says, right before it is saved, that its answer is
     * still waited for and the flow's page isn't covered.
     */
    fun enter(server: CloudServer, pass: CloudPass, gate: KeepGate = KeepGate.Always): CloudEntry

    /**
     * Saves [server] on the device, waitlisted, with [pass] and the Happy
     * Cloud account it is kept by ([owner]: the list's, where one was
     * read): [Result.Ready] only once it is stored where a restart finds
     * it, [Result.Failed] when it couldn't be. Stored only while [gate]
     * says, right before the write, that its answer is still waited for and
     * the flow's page isn't covered.
     */
    suspend fun keep(server: CloudServer, pass: CloudPass, owner: CloudMe?, gate: KeepGate = KeepGate.Always): CloudAnswer

    /**
     * Opens [server], which the device is signed in to. False when it is
     * the one open already, which opening changes nothing of.
     */
    fun open(server: CloudServer): Boolean

    /** Ends the account's session. */
    fun signOut()

    /** [signOut], for the flow acting as sign-in [acting] (null: not known): another account's since is left signed in. */
    fun signOut(acting: Long?) = signOut()

    /** The account's sign-in now, by its number ([CloudAccount.signIn]); null signed out. */
    fun signIn(): Long? = null

    /** Whether sign-ins [a] and [b] are the same account ([CloudAccount.sameAccount]). */
    fun sameAccount(a: Long, b: Long): Boolean = a == b
}

/** On screen: neither closed nor over. */
val Screen<*, *, *>.shown: Boolean get() = this !is Screen.Closed && this !is Screen.Entered

/** How long each of the flow's waits may go on before it has failed, in milliseconds. */
class CloudFlowLimits(
    val load: Long = 30_000,
    val create: Long = 30_000,
    val ask: Long = 30_000,
    /** The whole sign-in, but the person's own time on their profile, which isn't counted. */
    val enter: Long = 30_000,
    val keep: Long = 30_000,
)

/** What the screen may say of the last answer taken; never where the flow goes. */
data class CloudFlowNotes(
    /** Why the list wasn't read, while that is the screen. */
    val load: CloudException.Reason? = null,
    /** Why the name wasn't taken on, and the API's own sentence for it, while the name form says so. */
    val naming: CloudException.Reason? = null,
    val refusal: String? = null,
    /** Why connecting failed, while that is the screen. */
    val failure: ServerAuthException.Reason? = null,
)

/** How the flow's pages leave the screen, for navigation to do once ([CloudFlowDriver.takeLeave]). */
enum class CloudLeave {
    /** [Effect.Close]: the flow's pages go, and what was under them shows. */
    Closed,

    /** A server opened that was open already: its home, which is under the flow's pages. */
    Home,

    /** A server opened in place of what was open: the app's whole stack goes with it, the flow's pages too. */
    Switching,
}

/**
 * The one driver of Happy Cloud's connect flow (`packages/happy-cloud-flow`):
 * it owns the [flow], gives [step] every tap and every answer from the
 * network ([send]), and runs the effects [step] returns. Nothing else
 * moves the flow: screens draw [flow]'s screen and send events, and
 * navigation follows it ([CloudFlowNavigator]).
 *
 * What the model asks of the code around it, kept here:
 * - every effect with a ticket is answered exactly once, by an
 *   [Event.Answer] with its ticket, within its [limits]; a timeout, a
 *   throw and a cancellation are [Result.Failed];
 * - an answer goes nowhere but to [step], which drops one nobody waits
 *   for, and work whose ticket no screen waits for any more is cancelled;
 *   what an answer writes or reports ([CloudAnswer.accepted]) is done
 *   only once [step] took it; effects cancelled with the driver answer
 *   nobody at all;
 * - while something outside the flow covers its page ([cover]: an
 *   invite, the scanner, a page opened over it), answers and ticks are
 *   held, and given to [step] when the page is on top again; taken off
 *   screen meanwhile, they are dropped;
 * - a waitlisted server is saved only by running [Effect.Keep], and a
 *   server opened only by running [Effect.Open];
 * - the pass of the answer that let the account in is the one
 *   [Effect.Keep] and [Effect.Enter] are run with.
 *
 * Kept by the activity (its ViewModel), so it outlives every screen of the
 * flow and a rotation, and ends with the activity; where its pages are on
 * the back stack ([place]) is kept with it, for the navigator of an
 * activity made anew. All of it runs on the main thread.
 */
class CloudFlowDriver(
    private val network: CloudFlowNetwork,
    private val limits: CloudFlowLimits = CloudFlowLimits(),
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
    /** A monotonic clock, in milliseconds, that keeps counting while the phone sleeps: what `enter`'s limit is measured on. */
    private val now: () -> Long = android.os.SystemClock::elapsedRealtime,
) : ViewModel() {
    private val state = MutableStateFlow<CloudFlow>(Flow.start)

    /** The flow, changed by [send] alone. */
    val flow: StateFlow<CloudFlow> = state.asStateFlow()

    private val mutableNotes = MutableStateFlow(CloudFlowNotes())
    val notes: StateFlow<CloudFlowNotes> = mutableNotes.asStateFlow()

    private val mutableEntry = MutableStateFlow<CloudEntry?>(null)

    /** The device's sign-in under way ([Effect.Enter]), for the profile it may ask a new member for. */
    val entry: StateFlow<CloudEntry?> = mutableEntry.asStateFlow()

    /** The sign-in under way and the ticket it answers. */
    private class Entering(val t: Ticket, val entry: CloudEntry) {
        var job: Job? = null
    }

    private var entering: Entering? = null

    /** What each answer on its way to [step] may have the screen say, by its ticket. */
    private val details = HashMap<Ticket, CloudAnswer>()

    /** The picture the name form gave with the name last sent. */
    private var picture: (suspend () -> ByteArray?)? = null

    private val queue = ArrayDeque<CloudEvent>()
    private var draining = false

    /** The effects under way, by the ticket each answers. */
    private val working = HashMap<Ticket, Job>()

    /** Something outside the flow is over its page ([cover]); [held]: the answers and the tick it came in meanwhile. */
    private val coverState = MutableStateFlow(false)
    private var covered: Boolean
        get() = coverState.value
        set(value) {
            coverState.value = value
        }
    private val held = ArrayList<CloudEvent>()

    /** Each request under way or answered, by its ticket ([Effect.Load], [Effect.Create], [Effect.Ask]): asked again as the same account's next sign-in ([signedIn]). */
    private val asked = HashMap<Ticket, CloudEffect>()

    /** The sign-in each of [asked] was last sent as. */
    private val issued = HashMap<Ticket, Long?>()

    /** Each answer as an effect gives it, to [step] or to be held: for tests, which check each is answered once. */
    internal var answers: ((Ticket, CloudAnswer) -> Unit)? = null

    /** Each answer taken back before the flow had it, to be asked again ([signedIn]): for tests, which count answers. */
    internal var withdrawn: ((Ticket) -> Unit)? = null

    /** Each step taken, its event and effects: for tests, which check what the flow did. */
    internal var stepped: ((CloudEvent, CloudFlow, List<CloudEffect>) -> Unit)? = null

    /** Where the flow's pages are on the back stack, as its navigator put them ([CloudFlowNavigator]). */
    internal var place: CloudFlowPlace? = null

    /** The account's sign-in (its number) the flow's list was opened for, as its navigator opened it ([CloudFlowNavigator]). */
    internal var openedFor: Long? = null

    /** [step] asked for the flow's pages to go ([Effect.Close]), or opened a server ([Effect.Open]). */
    private var leaving: CloudLeave? = null

    /** How the flow's pages are to leave the screen, once: navigation's to do ([CloudFlowNavigator]). */
    fun takeLeave(): CloudLeave? = leaving.also { leaving = null }

    /** One event: a tap, or an answer. The only way the flow changes. */
    fun send(event: CloudEvent) {
        // A refusal of a session the same account has replaced since (signed out, then in again, before the flow took it)
        // says nothing of the session there now: never the flow's, its request asked again as the sign-in there now.
        if (event is Event.Answer && event.result == Result.Expired && event.t == state.value.screen.waits && signedInAgain(event.t)) {
            details.remove(event.t)
            withdrawn?.invoke(event.t)
            asked[event.t]?.let(::perform)
            return
        }
        // Under something that isn't the flow's: nothing moves, saves or opens until its page is on top again. The session
        // found ended outside the flow (the name check) is an answer too.
        // So too once another account has signed in, until the flow hears of it ([signedIn]): nothing of the last account's
        // answers moves, opens or signs out meanwhile.
        if ((covered || replaced()) && (event is Event.Answer || event is Event.Tick || event is Event.SessionEnded)) {
            if (event !is Event.Tick || held.none { it is Event.Tick }) held += event
            return
        }
        queue.addLast(event)
        // An effect that answers at once is taken after the step that asked for it.
        if (draining) return
        draining = true
        try {
            while (true) take(queue.removeFirstOrNull() ?: break)
        } finally {
            draining = false
        }
    }

    /**
     * Whether something outside the flow covers its page. Uncovered, what
     * was held is given to [step] in the order it came.
     */
    fun cover(covered: Boolean) {
        if (this.covered == covered) return
        this.covered = covered
        release()
    }

    /** What was held, given to [step] in the order it came, once nothing holds it any more. */
    private fun release() {
        if (covered || replaced()) return
        val due = held.toList()
        held.clear()
        due.forEach(::send)
    }

    /**
     * Another account signed in in place of the one the flow was opened for
     * ([openedFor]), and the flow hasn't heard of it yet ([signedIn]), on a
     * page with that account under it (a kept server's own page has none).
     */
    private fun replaced(): Boolean {
        val was = openedFor ?: return false
        val now = network.signIn() ?: return false
        if (network.sameAccount(was, now)) return false
        return when (val screen = state.value.screen) {
            is Screen.Loading, is Screen.LoadFailed, is Screen.List, is Screen.Naming, is Screen.Creating -> true
            is Screen.Connecting -> screen.home != null
            is Screen.Entering -> screen.home != null
            is Screen.Keeping -> screen.home != null
            is Screen.Reserved -> screen.home != null
            is Screen.Failed -> screen.home != null
            is Screen.Banned -> screen.home != null
            else -> false
        }
    }

    private fun take(event: CloudEvent) {
        if (event is Event.Dismissed) {
            // Off screen: what was held for its page is nobody's.
            held.forEach { if (it is Event.Answer) details.remove(it.t) }
            held.clear()
        }
        val before = state.value
        val detail = (event as? Event.Answer)?.let { details.remove(it.t) }
        val (after, effects) = step(before, event)
        // What the answer the screen waited for has it say; any other step that leaves the screen takes the words with it.
        val taken = detail?.takeIf { before.screen.waits == (event as Event.Answer).t }
        val said = mutableNotes.value
        mutableNotes.value = when (after.screen) {
            is Screen.LoadFailed -> CloudFlowNotes(load = if (taken != null) taken.cloud else said.load)
            is Screen.Naming -> if (taken != null) CloudFlowNotes(naming = taken.cloud, refusal = taken.sentence) else said.takeIf { before.screen is Screen.Naming } ?: CloudFlowNotes()
            is Screen.Failed -> CloudFlowNotes(failure = if (taken != null) taken.reason else said.failure)
            else -> CloudFlowNotes()
        }
        if (after.screen !is Screen.Closed && after.screen !is Screen.Entered) leaving = null
        state.value = after
        stepped?.invoke(event, after, effects)
        asked.keys.retainAll { it == after.screen.waits }
        spent.keys.retainAll { it == after.screen.waits }
        waits.keys.retainAll { it == after.screen.waits }
        issued.keys.retainAll { it == after.screen.waits }
        // Taken: only now is what it fetched written, or told.
        taken?.accepted?.invoke()
        effects.forEach(::perform)
        // Work nobody waits for any more stops where it can; it still answers, and that answer is dropped.
        working.filterKeys { it != after.screen.waits }.values.forEach { it.cancel() }
        // Left before the device was in: its sign-in ends there, and its answer is nobody's.
        entering?.takeIf { after.screen.waits != it.t }?.let { left ->
            left.job?.cancel()
            ended(left)
            answered(left.t, CloudAnswer(Result.Failed))
        }
        // Held for another account's sign-in, and the flow is no longer on a page of an account (signed out): let go.
        if (held.isNotEmpty()) release()
    }

    private fun perform(effect: CloudEffect) {
        when (effect) {
            is Effect.Load -> request(effect, limits.load) { network.load() }
            is Effect.Create -> {
                val jpeg = picture
                val form = state.value.screen.form ?: Form.Create
                request(effect, limits.create) { network.create(effect.name, form, jpeg) }
            }
            is Effect.Ask -> request(effect, limits.ask) { network.ask(effect.server) }
            is Effect.Enter -> enter(effect)
            is Effect.Keep -> {
                // The account the list was read as; a kept server opened on its own keeps the one it was kept with.
                val owner = (state.value.screen as? Screen.Keeping)?.home?.account
                ticketed(effect.t, limits.keep) { network.keep(effect.server, effect.pass, owner, gate(effect.t)) }
            }
            is Effect.Open -> leaving = if (network.open(effect.server)) CloudLeave.Switching else CloudLeave.Home
            // Only the account the flow was opened for: another signed in since stays.
            Effect.SignOut -> network.signOut(openedFor)
            Effect.Close -> leaving = CloudLeave.Closed
        }
    }

    /**
     * One of the account's requests, under [effect]'s ticket ([ticketed]),
     * pinned to the sign-in there as it is sent. Refused as signed out
     * (`expired`) once the same account has signed in again since, it is
     * asked again as that sign-in, within the same limit, and that refusal
     * never reaches the flow: the session that ended was replaced by the
     * same account's. Another account's sign-in is the flow opened again
     * ([signedIn]), which drops it.
     */
    private fun request(effect: CloudEffect, limit: Long, ask: suspend () -> CloudAnswer) {
        val t = checkNotNull(effect.ticket)
        asked[t] = effect
        ticketed(t, limit) {
            var answer: CloudAnswer
            do {
                // Sent only as the account the flow is for: with another signed in in its place, not heard of yet, it isn't
                // sent as them; the flow, opened again for them as it hears, drops this.
                if (replaced()) return@ticketed CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable, CloudException.Reason.Unreachable)
                issued[t] = network.signIn()
                answer = ask()
                // Asked again only as a request is sent: for [t] still waited for, the page on top.
            } while (answer.result == Result.Expired && signedInAgain(t) && gate(t).pass())
            answer
        }
    }

    /** The same account signed in since [t]'s request was last sent as its sign-in. */
    private fun signedInAgain(t: Ticket): Boolean {
        val was = issued[t] ?: return false
        val now = network.signIn() ?: return false
        return now != was && network.sameAccount(was, now)
    }

    /**
     * One effect that answers later: [ask] begins now, and its answer, or
     * [Result.Failed] once [limit] is up, goes to [step] under [t], once,
     * whatever happens to it: a throw, its own cancellation (nobody waits
     * for it any more, or something inside it gave up) and a timeout are
     * [Result.Failed]. Only the driver ending answers nothing. Past its
     * limit it is let go: a request blocked on its socket can't be cut
     * short, and whatever it says then is dropped here.
     */
    private fun ticketed(t: Ticket, limit: Long, ask: suspend () -> CloudAnswer) {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            // Sent only while [t] is waited for and the page is uncovered, looked at right before: covered (the flow opened
            // again for another account under an invite), it waits for the page, and its limit with it; nobody waiting,
            // nothing is sent, and it answers nobody.
            if (!gate(t).pass()) return@launch answered(t, CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable, CloudException.Reason.Unreachable))
            val work = async(start = CoroutineStart.UNDISPATCHED) {
                try {
                    ask()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable, CloudException.Reason.Unreachable)
                }
            }
            if (work.isActive) working[t] = work
            val answer = try {
                // One limit for the ticket: it counts while its call is out and while it waits uncovered, never while its
                // write waits for a cover to go (the person's time: covered is not abandoned), and a call asked again
                // spends what is left of it. Work that answered in time has answered, however long a cover delays it.
                val late = CompletableDeferred<Unit>()
                // Its own child: an answer there already is taken now, with nothing to wait for.
                val clock = if (work.isCompleted) null else launch(start = CoroutineStart.UNDISPATCHED) { lapse(t, limit, waiting(t).map { it > 0 }, late) }
                select {
                    work.onAwait { it }
                    late.onAwait { null }
                }.also { clock?.cancel() } ?: CloudAnswer(Result.Failed, ServerAuthException.Reason.TimedOut, CloudException.Reason.Unreachable)
            } catch (e: CancellationException) {
                // The driver itself ending answers nobody; anything else that stopped the work is a failure.
                ensureActive()
                CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable, CloudException.Reason.Unreachable)
            } finally {
                work.cancel()
                working.remove(t)
            }
            answered(t, answer)
        }
    }

    private fun enter(effect: Effect.Enter<CloudServer, CloudPass>) {
        val entry = try {
            network.enter(effect.server, effect.pass, gate(effect.t))
        } catch (_: Exception) {
            // Not even begun: answered all the same, once.
            return answered(effect.t, CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable))
        }
        val now = Entering(effect.t, entry)
        entering = now
        mutableEntry.value = now.entry
        now.job = scope.launch(start = CoroutineStart.UNDISPATCHED) {
            val answer = try {
                within(effect.t, limits.enter, now.entry)
            } catch (e: CancellationException) {
                // Cancelled by the driver (left, answered there, or the driver ending): nothing more to say.
                ensureActive()
                CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable)
            } catch (_: Exception) {
                CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable)
            }
            ended(now)
            answered(effect.t, answer)
        }
    }

    /**
     * How [entry] ends, or [Result.Failed] once the network has been asked
     * for [limit] in all without an end. The clock runs while the network
     * is asked and stops while the person is, or while the page is
     * covered (its write waits for the page): a name takes as long as it
     * takes, and the time before it and after it add up. It is [now]'s
     * time that passed, read again at each look, never the time a wait was
     * asked for: a process the system held still meanwhile, or an interval
     * the person's turn cut short, counts for what it was.
     */
    private suspend fun within(t: Ticket, limit: Long, entry: CloudEntry): CloudAnswer = coroutineScope {
        val end = async(start = CoroutineStart.UNDISPATCHED) { entry.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed } }
        val late = CompletableDeferred<Unit>()
        // Stopped on the person's turn, and while its write waits for a cover to go.
        val person = entry.state.map { it is ServerSignInState.NeedsName && !it.saving }
        val clock = launch { lapse(t, limit, person.combine(waiting(t)) { turn, gated -> turn || gated > 0 }, late) }
        val answer = select {
            end.onAwait { ended ->
                when (ended) {
                    is ServerSignInState.Done -> CloudAnswer(Result.Ready)
                    else -> CloudAnswer(Result.Failed, (ended as? ServerSignInState.Failed)?.reason)
                }
            }
            late.onAwait { CloudAnswer(Result.Failed, ServerAuthException.Reason.TimedOut) }
        }
        clock.cancel()
        end.cancel()
        answer
    }

    /**
     * Completes [late] once [limit] of [now]'s time has passed while
     * [stopped] said false, the intervals between added up: read again at
     * each look, so a process the system held still counts for what it was.
     */
    private suspend fun lapse(t: Ticket, limit: Long, stopped: kotlinx.coroutines.flow.Flow<Boolean>, late: CompletableDeferred<Unit>) {
        // The time spent in the turns that are over: the ticket's, by every attempt at it.
        var spent = this.spent[t] ?: 0L
        stopped.distinctUntilChanged().collectLatest { stop ->
            if (stop) return@collectLatest
            val began = now()
            try {
                while (true) {
                    val left = limit - spent - (now() - began)
                    if (left <= 0) break
                    delay(minOf(left, CLOCK_STEP))
                }
                late.complete(Unit)
            } finally {
                spent += now() - began
                this.spent[t] = spent
            }
        }
    }

    /** The time each ticket's limit has spent, by every attempt at it ([lapse]). */
    private val spent = HashMap<Ticket, Long>()

    /** How many of each ticket's writes wait for a cover to go ([gate]): its clock stops meanwhile. */
    private val waits = HashMap<Ticket, MutableStateFlow<Int>>()

    private fun waiting(t: Ticket) = waits.getOrPut(t) { MutableStateFlow(0) }

    private fun ended(sign: Entering) {
        sign.entry.close()
        if (entering === sign) {
            entering = null
            mutableEntry.value = null
        }
    }

    /**
     * What a write made for the answer under [t] looks at right before it
     * writes ([KeepGate]): [t] still waited for, and the flow's page not
     * covered; waiting, while covered, until it is on top again or nobody
     * waits. Read from any thread.
     */
    internal fun gate(t: Ticket): KeepGate {
        val gated = waiting(t)
        return object : KeepGate {
            override fun open() = state.value.screen.waits == t && !coverState.value

            override suspend fun await(): Boolean {
                gated.update { it + 1 }
                try {
                    state.combine(coverState) { flow, covered -> flow.screen.waits != t || !covered }.first { it }
                } finally {
                    gated.update { it - 1 }
                }
                return state.value.screen.waits == t
            }
        }
    }

    /** Waits, while covered, until [KeepGate.open] holds: true then; false once nobody waits. */
    private suspend fun KeepGate.pass(): Boolean {
        while (!open()) if (!await()) return false
        return true
    }

    private fun answered(t: Ticket, answer: CloudAnswer) {
        answers?.invoke(t, answer)
        details[t] = answer
        send(Event.Answer(t, answer.result))
    }

    /**
     * The account's sign-in now is [signIn], landed while the flow is on
     * screen past its welcome (the welcome's own is `signedIn`, its
     * navigator's). [kept]: the flow is on a kept server's own page, which
     * has no account under it, and stays as it is.
     *
     * - The same account signed in again (the same `sub`,
     *   [CloudFlowNetwork.sameAccount]): its pages stay and what was held for
     *   it stays, but an `expired` held from the sign-in before is asked
     *   again as this one, and a name check's `sessionEnded` is dropped:
     *   each spoke for a session that was replaced, not ended.
     * - Another account: whatever was held is dropped and the flow is
     *   opened again for it, `dismissed` then `opened`.
     */
    fun signedIn(signIn: Long, kept: Boolean) {
        val was = openedFor
        if (!shown || was == signIn) return
        if (was != null && network.sameAccount(was, signIn)) {
            openedFor = signIn
            held.removeAll { it is Event.SessionEnded }
            val waits = state.value.screen.waits
            val expired = held.filter { it is Event.Answer && it.t == waits && it.result == Result.Expired }
            held.removeAll(expired)
            for (answer in expired) {
                val t = (answer as Event.Answer).t
                details.remove(t)
                withdrawn?.invoke(t)
                asked[t]?.let(::perform) ?: answered(t, CloudAnswer(Result.Failed, ServerAuthException.Reason.Unreachable, CloudException.Reason.Unreachable))
            }
            return release()
        }
        if (kept) return
        openedFor = signIn
        open(account = true)
    }

    /** The account signed out (no sign-in now): what was held only for another account's sign-in goes on. */
    fun signedOut() = release()

    /**
     * The flow comes on screen, with a live session ([account]) or not.
     * One already on screen is taken off first: this is it again, new.
     */
    fun open(account: Boolean) {
        if (shown) send(Event.Dismissed)
        send(Event.Opened(account))
    }

    /** A kept waitlisted server's own screen (the switcher's row). */
    fun openKept(server: CloudServer) {
        if (shown) send(Event.Dismissed)
        send(Event.OpenedKept(server))
    }

    /** A row of the list on screen, by its server's id: that list's own record of it. */
    fun tap(id: String) {
        val listed = (state.value.screen as? Screen.List)?.home?.servers?.firstOrNull { it.id == id } ?: return
        send(Event.ServerTapped(listed))
    }

    /** The name form's button: [name] as typed, and the [picture] the form gives the server it makes. */
    fun submit(name: String, picture: (suspend () -> ByteArray?)? = null) {
        if (state.value.screen !is Screen.Naming) return
        this.picture = picture
        send(Event.Submitted(name))
    }

    /** The flow is on screen: neither closed nor over. */
    val shown: Boolean get() = state.value.screen.shown

    public override fun onCleared() {
        entering?.entry?.close()
        scope.cancel()
    }

    private companion object {
        /** How often [within]'s clock looks at the time the network has been asked: the most a limit is overrun by. */
        const val CLOCK_STEP = 100L
    }
}
