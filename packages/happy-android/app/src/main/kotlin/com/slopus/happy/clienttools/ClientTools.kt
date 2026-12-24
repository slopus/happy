package com.slopus.happy.clienttools

import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.onTimeout
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.CoroutineContext

enum class ClientToolDecision { AllowOnce, AlwaysAllow, DontAllow }

/** A call the person is asked about ([ClientTools.prompts]). */
class ClientToolPrompt internal constructor(
    val call: ClientToolCall,
    val tool: ClientTool<*>,
    val details: List<ClientToolDetail>,
    /** When the person's time is up, on the store's clock. */
    internal val until: Long,
) {
    /** Always allow covers attended runs alone, so only there is it a choice. */
    val canAlwaysAllow: Boolean get() = call.attended

    /** Null once its time ran out. */
    internal val decision = CompletableDeferred<ClientToolDecision?>()
}

/**
 * The tools this app offers one server's agents, and their calls
 * (happy-cluster's docs/client-tools.md), over the account's one event
 * stream. One owner coroutine takes what concerns the registration in order:
 * the hello, the stream's end, the screen coming and going and the answers.
 *
 * Tools are offered only while a screen is there to act on ([show]); with
 * none, the registration is empty. It goes after every hello, a moment
 * after what is offered changes, and every [renewMillis]. One the server
 * refused waits for the next of those; one that never got an answer is sent
 * again sooner, with backoff. A server without the capability is sent nothing.
 *
 * A call waits for none of that, nor for the server: its frame is read on
 * the stream's own thread ([Stream.frame]) and it acts in one step to
 * [main], after the person's Allow where they must be asked, once per call
 * ID in this process ([ClientToolLedger]). Only then is the result posted.
 * What a call has left to say is not tied to the stream: opening a web page
 * puts the app behind it, and the stream ends as its answer goes.
 */
class ClientTools(
    private val scope: CoroutineScope,
    private val backend: ClientToolsBackend,
    private val process: ClientToolsProcess,
    /** Whose Always allow these calls are held to. */
    private val connectionId: String,
    /** Where tools run. */
    private val main: CoroutineContext = Dispatchers.Main.immediate,
    private val renewMillis: Long = RENEW_MILLIS,
    private val settleMillis: Long = SETTLE_MILLIS,
    /** Monotonic milliseconds that count the phone's sleep, as a call's time limits do. */
    private val now: () -> Long = SystemClock::elapsedRealtime,
) {
    /** What a registration says besides who this is. */
    private data class Offer(val tabs: List<String>, val active: Boolean)

    private class Shown(val screen: ClientToolsScreen, val tabs: List<String>)

    private sealed interface Event {
        class Served(val served: Boolean) : Event
        class Opened(val streamId: String?) : Event
        data object Closed : Event
        class Offered(val offer: Offer?) : Event
        class Registered(val send: Int, val generation: Int?, val result: Result<List<ClientToolCall>?>) : Event
    }

    private class Running {
        lateinit var job: Job
        /** What happened is settled and only its answer is on the way. */
        @Volatile var answering = false
    }

    private val events = Channel<Event>(Channel.UNLIMITED)
    private val servedState = MutableStateFlow(false)
    private val promptsState = MutableStateFlow<List<ClientToolPrompt>>(emptyList())
    /** What calls act on, with its tabs. */
    @Volatile private var shown: Shown? = null
    /** Everything the calls do off [main]. */
    private val aside = scope.coroutineContext.minusKey(Job)
    private val streamLock = Any()
    /** Which stream's calls are taken: one the app was suspended on never counts again. */
    private var generation = 0
    private var away = false
    /** The calls under way, by ID. Guarded by itself. */
    private val running = HashMap<String, Running>()

    /** The server has `capabilities.clientTools`. */
    val served: StateFlow<Boolean> = servedState.asStateFlow()

    /** The calls waiting for the person, the first of them on screen. */
    val prompts: StateFlow<List<ClientToolPrompt>> = promptsState.asStateFlow()

    /** Health's word, at each bootstrap. */
    fun served(value: Boolean) { events.trySend(Event.Served(value)) }

    /** The stream's `hello`. */
    fun opened(streamId: String?) { events.trySend(Event.Opened(streamId)) }

    fun closed() { events.trySend(Event.Closed) }

    /**
     * One event stream's frames, made before it is opened. Calls are taken
     * from it until the app next goes to the background ([suspended]): what
     * was left unread in it then may be long over. What is still open comes
     * with the next stream's registration.
     */
    inner class Stream internal constructor(private val number: Int?) {
        /** True when [event] was a client tool's frame, which is handled by the time this returns. */
        fun frame(event: String, data: String): Boolean {
            when (event) {
                CALL -> ClientToolsWire.called(data)?.let { take(it, number) }
                // However old, it is still true.
                CANCEL -> ClientToolsWire.cancelled(data)?.let(::cancel)
                else -> return false
            }
            return true
        }
    }

    fun stream(): Stream = Stream(current())

    private fun current(): Int? = synchronized(streamLock) { generation.takeUnless { away } }

    /** The app went to the background, where it may be frozen at any moment: told before that can happen. */
    fun suspended() = synchronized(streamLock) {
        away = true
        generation++
        Unit
    }

    /** The app is coming back: told before a new stream is opened. */
    fun returned() {
        synchronized(streamLock) { away = false }
        // Timers stand still while the phone sleeps.
        val at = now()
        promptsState.value.filter { it.until <= at }.forEach { it.decision.complete(null) }
    }

    /** [on] is on screen, with [tabs] to switch between; [active] while it takes input. */
    fun show(on: ClientToolsScreen, tabs: List<String>, active: Boolean) {
        shown = Shown(on, tabs)
        events.trySend(Event.Offered(Offer(tabs, active)))
    }

    /** [from] left the screen. Another that took its place stays. */
    fun hide(from: ClientToolsScreen) {
        if (shown?.screen !== from) return
        shown = null
        events.trySend(Event.Offered(null))
    }

    /**
     * The person's answer to [prompt]. Always allow is kept, and answers the
     * others waiting for the same tool that it covers; where it isn't a
     * choice, it is no answer and the prompt stays.
     */
    fun decide(prompt: ClientToolPrompt, decision: ClientToolDecision) {
        if (decision == ClientToolDecision.AlwaysAllow && !prompt.canAlwaysAllow) return
        if (!prompt.decision.complete(decision) || decision != ClientToolDecision.AlwaysAllow) return
        process.allowances.allow(connectionId, prompt.tool.name)
        promptsState.value.filter { it.call.attended && it.tool.name == prompt.tool.name }.forEach { it.decision.complete(ClientToolDecision.AllowOnce) }
    }

    // Everything down to `registered` belongs to the owner coroutine alone.
    private var streamId: String? = null
    private var offer: Offer? = null
    private var sending: Job? = null
    private var sendNumber = 0
    /** What was under way, and not only being answered, when the registration out now went. */
    private var asked = emptySet<String>()
    /** When the registration goes next. */
    private var dueAt: Long? = null
    /** How long the next registration to fail on its way waits. */
    private var retryWait = FIRST_REGISTER_RETRY_MILLIS

    @OptIn(ExperimentalCoroutinesApi::class)
    private val owner = scope.launch {
        while (true) {
            // One registration out at a time: the next waits for its answer.
            val due = dueAt.takeIf { sending == null }
            val event: Event? = if (due == null) events.receive() else select<Event?> {
                events.onReceive { it }
                onTimeout((due - now()).coerceAtLeast(0)) { null }
            }
            if (event == null) register() else {
                handle(event)
                if (sending == null && dueAt?.let { it <= now() } == true) register()
            }
        }
    }

    private fun handle(event: Event) {
        when (event) {
            is Event.Served -> {
                if (servedState.value == event.served) return
                servedState.value = event.served
                if (event.served) due(0)
            }
            is Event.Opened -> {
                stopSending()
                streamId = event.streamId
                due(0)
            }
            Event.Closed -> {
                stopSending()
                streamId = null
            }
            is Event.Offered -> {
                if (event.offer == offer) return
                offer = event.offer
                due(settleMillis)
            }
            is Event.Registered -> registered(event)
        }
    }

    private fun due(after: Long) {
        val at = now() + after
        dueAt = minOf(dueAt ?: at, at)
    }

    private fun stopSending() {
        sending?.cancel()
        sending = null
        sendNumber++
        dueAt = null
        retryWait = FIRST_REGISTER_RETRY_MILLIS
    }

    private fun register() {
        dueAt = null
        val stream = streamId ?: return
        if (!servedState.value) return
        dueAt = now() + renewMillis
        val offered = offer
        val number = ++sendNumber
        asked = synchronized(running) { running.filterValues { !it.answering }.keys.toSet() }
        // An answer from before the app was suspended is as old as a frame from then.
        val asOf = current()
        sending = scope.launch {
            val result = try {
                val tools = offered?.let { ClientToolRegistry.tools(it.tabs) }.orEmpty()
                Result.success(backend.register(stream, ClientToolsWire.registration(process.clientId, process.device(), offered?.active == true, tools)))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Result.failure(e)
            }
            events.send(Event.Registered(number, asOf, result))
        }
    }

    private fun registered(event: Event.Registered) {
        if (event.send != sendNumber) return
        sending = null
        event.result.onSuccess { calls ->
            retryWait = FIRST_REGISTER_RETRY_MILLIS
            // Refused, and the same again would be too: the renewal, the next hello or a change asks again.
            if (calls == null) return
            val open = calls.map { it.id }.toSet()
            // Over while nobody could say so here: a prompt left up asks about nothing.
            for (id in asked - open) over(id)
            calls.forEach { take(it, event.generation) }
        }.onFailure {
            due(retryWait)
            retryWait = (retryWait * 2).coerceAtMost(MAX_REGISTER_RETRY_MILLIS)
        }
    }

    /** [callId] is over: remembered, should the call itself still be on its way. */
    private fun cancel(callId: String) {
        process.ledger.begin(key(callId))
        synchronized(running) { running.remove(callId) }?.job?.cancel()
    }

    /** [callId] is over as far as the server is concerned, unless its result is on the way. */
    private fun over(callId: String) {
        synchronized(running) { running[callId]?.takeUnless { it.answering }?.also { running.remove(callId) } }?.job?.cancel()
    }

    /** A call from a frame or a registration's answer: begun the first time it is seen, answered again when its answer was lost. */
    private fun take(call: ClientToolCall, from: Int?) = synchronized(streamLock) { if (!away && from == generation) begin(call) }

    private fun begin(call: ClientToolCall) {
        val arrived = now()
        val own = Running()
        synchronized(running) {
            if (call.id in running) return
            val first = process.ledger.begin(key(call.id))
            val answer = if (first) null else process.ledger.answer(key(call.id)) ?: return
            own.answering = answer != null
            // Straight to where it acts, and on from there: the one change of thread a call waits for.
            own.job = scope.launch(if (answer == null) main else aside, CoroutineStart.LAZY) {
                if (answer != null) answer(call, answer) else call(call, arrived, own)
            }
            running[call.id] = own
        }
        own.job.invokeOnCompletion { synchronized(running) { running.remove(call.id, own) } }
        own.job.start()
    }

    /** In the process's ledger, which every server's calls share. */
    private fun key(callId: String) = "$connectionId/$callId"

    private suspend fun call(call: ClientToolCall, arrived: Long, own: Running) {
        val outcome = outcome(call, arrived) ?: return
        currentCoroutineContext().ensureActive()
        process.ledger.answered(key(call.id), outcome)
        own.answering = true
        withContext(aside) { answer(call, outcome) }
    }

    /** What came of [call]; null when it was over before anything did. On [main]. */
    private suspend fun outcome(call: ClientToolCall, arrived: Long): ClientToolOutcome? {
        // What is left of the first limit that applies; past it, nothing is started.
        val until = arrived + if (call.confirm) call.confirmMs else call.timeoutMs
        if (now() >= until) return null
        return try {
            val tool = shown?.let { ClientToolRegistry.tools(it.tabs) }?.firstOrNull { it.name == call.tool }
                ?: throw ClientToolRefusal("The app does not offer this tool now.")
            val prepared = tool.prepare(call.arguments)
            if (mustAsk(call, prepared.tool)) {
                val decision = ask(ClientToolPrompt(call, prepared.tool, prepared.details, until))
                if (decision == null || now() >= until) return null
                if (decision == ClientToolDecision.DontAllow) return ClientToolOutcome.Denied
            }
            // The person's time is over and the tool's own begins.
            if (call.confirm) running(call)
            val result = withTimeoutOrNull(if (call.confirm) call.timeoutMs else until - now()) {
                prepared.run(shown?.screen ?: throw ClientToolRefusal("The app is no longer on screen."))
            }
            when {
                result == null -> failed("The app did not finish in time. It may have happened.")
                result.toString().encodeToByteArray().size > ClientToolsWire.MAX_RESULT_BYTES -> failed("It was done, but the result is too large to send.")
                else -> ClientToolOutcome.Completed(result)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: ClientToolRefusal) {
            failed(e.message)
        } catch (_: Exception) {
            failed("The app could not do it.")
        }
    }

    /** Says that the person allowed [call], beside the act: never waited for and never sent again. Told that the call is over, it stops. */
    private fun running(call: ClientToolCall) {
        scope.launch {
            val answer = try {
                backend.running(call.id, process.clientId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                return@launch
            }
            if (answer == ClientToolAnswer.Ended) over(call.id)
        }
    }

    private fun failed(error: String) = ClientToolOutcome.Failed(error.take(ClientToolsWire.MAX_ERROR))

    /** The server's word, or the tool's own; passed over only for the person's Always allow, on what their own message started. */
    private fun mustAsk(call: ClientToolCall, tool: ClientTool<*>): Boolean =
        (call.confirm || tool.confirmation == ClientToolConfirmation.Always) && !(call.attended && process.allowances.allows(connectionId, tool.name))

    /** Waits its turn and then for the person; null when their time ran out, which the server knows by itself. */
    private suspend fun ask(prompt: ClientToolPrompt): ClientToolDecision? {
        promptsState.update { it + prompt }
        try {
            return withTimeoutOrNull(prompt.until - now()) { prompt.decision.await() }
        } finally {
            promptsState.update { it - prompt }
        }
    }

    private suspend fun answer(call: ClientToolCall, outcome: ClientToolOutcome) {
        retried { backend.result(call.id, process.clientId, outcome) }
    }

    /** [post] until it is answered; null once nobody waits for it any more. Repeating it is harmless. */
    private suspend fun retried(post: suspend () -> ClientToolAnswer): ClientToolAnswer? = withTimeoutOrNull(GIVE_UP_MILLIS) {
        var wait = FIRST_RETRY_MILLIS
        while (true) {
            try {
                return@withTimeoutOrNull post()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                delay(wait)
                wait = (wait * 2).coerceAtMost(MAX_RETRY_MILLIS)
            }
        }
        @Suppress("UNREACHABLE_CODE") null
    }

    companion object {
        const val CALL = "client_tool.call"
        const val CANCEL = "client_tool.cancel"
        const val RENEW_MILLIS = 60_000L
        /** A turn of the phone takes the screen away and brings it back. */
        const val SETTLE_MILLIS = 250L
        const val FIRST_REGISTER_RETRY_MILLIS = 1_000L
        const val MAX_REGISTER_RETRY_MILLIS = 30_000L
        const val FIRST_RETRY_MILLIS = 500L
        const val MAX_RETRY_MILLIS = 5_000L
        /** Longer than any call may wait for the person. */
        const val GIVE_UP_MILLIS = 150_000L
    }
}
