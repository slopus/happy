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
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeoutOrNull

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
        // Under something that isn't the flow's: nothing moves, saves or opens until its page is on top again. The session
        // found ended outside the flow (the name check) is an answer too.
        if (covered && (event is Event.Answer || event is Event.Tick || event is Event.SessionEnded)) {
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
        if (covered) return
        val due = held.toList()
        held.clear()
        due.forEach(::send)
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
    }

    private fun perform(effect: CloudEffect) {
        when (effect) {
            is Effect.Load -> ticketed(effect.t, limits.load) { network.load() }
            is Effect.Create -> {
                val jpeg = picture
                val form = state.value.screen.form ?: Form.Create
                ticketed(effect.t, limits.create) { network.create(effect.name, form, jpeg) }
            }
            is Effect.Ask -> ticketed(effect.t, limits.ask) { network.ask(effect.server) }
            is Effect.Enter -> enter(effect)
            is Effect.Keep -> {
                // The account the list was read as; a kept server opened on its own keeps the one it was kept with.
                val owner = (state.value.screen as? Screen.Keeping)?.home?.account
                ticketed(effect.t, limits.keep) { network.keep(effect.server, effect.pass, owner, gate(effect.t)) }
            }
            is Effect.Open -> leaving = if (network.open(effect.server)) CloudLeave.Switching else CloudLeave.Home
            Effect.SignOut -> network.signOut()
            Effect.Close -> leaving = CloudLeave.Closed
        }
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
                withTimeoutOrNull(limit) { work.await() } ?: CloudAnswer(Result.Failed, ServerAuthException.Reason.TimedOut, CloudException.Reason.Unreachable)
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
                within(limits.enter, now.entry)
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
     * is asked and stops while the person is: a name takes as long as it
     * takes, and the time before it and after it add up. It is [now]'s
     * time that passed, read again at each look, never the time a wait was
     * asked for: a process the system held still meanwhile, or an interval
     * the person's turn cut short, counts for what it was.
     */
    private suspend fun within(limit: Long, entry: CloudEntry): CloudAnswer = coroutineScope {
        val end = async(start = CoroutineStart.UNDISPATCHED) { entry.state.first { it is ServerSignInState.Done || it is ServerSignInState.Failed } }
        val late = CompletableDeferred<Unit>()
        val clock = launch {
            // The network's time spent in the turns that are over.
            var spent = 0L
            entry.state.map { it is ServerSignInState.NeedsName && !it.saving }.distinctUntilChanged().collectLatest { person ->
                if (person) return@collectLatest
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
                }
            }
        }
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
    internal fun gate(t: Ticket): KeepGate = object : KeepGate {
        override fun open() = state.value.screen.waits == t && !coverState.value

        override suspend fun await(): Boolean {
            state.combine(coverState) { flow, covered -> flow.screen.waits != t || !covered }.first { it }
            return state.value.screen.waits == t
        }
    }

    private fun answered(t: Ticket, answer: CloudAnswer) {
        details[t] = answer
        send(Event.Answer(t, answer.result))
    }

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
