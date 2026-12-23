package com.slopus.happy.clienttools

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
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
class ClientToolPrompt internal constructor(val call: ClientToolCall, val tool: ClientTool<*>, val details: List<ClientToolDetail>) {
    /** Always allow covers attended runs alone, so only there is it a choice. */
    val canAlwaysAllow: Boolean get() = call.attended

    internal val decision = CompletableDeferred<ClientToolDecision>()
}

/**
 * The tools this app offers one server's agents, and their calls
 * (happy-cluster's docs/client-tools.md), over the account's one event
 * stream. One owner coroutine takes every change in order: the hello, the
 * stream's end, the screen coming and going, frames and answers.
 *
 * Tools are offered only while a screen is there to act on ([show]); with
 * none, the registration is empty. It goes after every hello, a moment
 * after what is offered changes, and every [renewMillis]. One the server
 * refused waits for the next of those; one that never got an answer is sent
 * again sooner, with backoff. A server without the capability is sent nothing.
 *
 * Each call then runs on its own: `received`, the person asked where they
 * must be, `running`, and only once that was answered 204 the tool itself,
 * once per call ID in this process ([ClientToolLedger]). What a call has
 * left to say is not tied to the stream: opening a web page puts the app
 * behind it, and the stream ends as its answer goes.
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
    /** Monotonic milliseconds. */
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    /** What a registration says besides who this is. */
    private data class Offer(val tabs: List<String>, val active: Boolean)

    private sealed interface Event {
        class Served(val served: Boolean) : Event
        class Opened(val streamId: String?) : Event
        data object Closed : Event
        class Offered(val offer: Offer?) : Event
        class Called(val call: ClientToolCall) : Event
        class Cancelled(val callId: String) : Event
        class Registered(val send: Int, val result: Result<List<ClientToolCall>?>) : Event
        class Done(val callId: String) : Event
    }

    private class Running(val job: Job) {
        /** What happened is settled and only its answer is on the way. */
        @Volatile var answering = false
    }

    private val events = Channel<Event>(Channel.UNLIMITED)
    private val servedState = MutableStateFlow(false)
    private val promptsState = MutableStateFlow<List<ClientToolPrompt>>(emptyList())
    @Volatile private var screen: ClientToolsScreen? = null

    /** The server has `capabilities.clientTools`. */
    val served: StateFlow<Boolean> = servedState.asStateFlow()

    /** The calls waiting for the person, the first of them on screen. */
    val prompts: StateFlow<List<ClientToolPrompt>> = promptsState.asStateFlow()

    /** Health's word, at each bootstrap. */
    fun served(value: Boolean) { events.trySend(Event.Served(value)) }

    /** The stream's `hello`. */
    fun opened(streamId: String?) { events.trySend(Event.Opened(streamId)) }

    fun closed() { events.trySend(Event.Closed) }

    /** True when [event] was a client tool's frame. */
    fun frame(event: String, data: String): Boolean {
        when (event) {
            CALL -> ClientToolsWire.called(data)?.let { events.trySend(Event.Called(it)) }
            CANCEL -> ClientToolsWire.cancelled(data)?.let { events.trySend(Event.Cancelled(it)) }
            else -> return false
        }
        return true
    }

    /** [on] is on screen, with [tabs] to switch between; [active] while it takes input. */
    fun show(on: ClientToolsScreen, tabs: List<String>, active: Boolean) {
        screen = on
        events.trySend(Event.Offered(Offer(tabs, active)))
    }

    /** [from] left the screen. Another that took its place stays. */
    fun hide(from: ClientToolsScreen) {
        if (screen !== from) return
        screen = null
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

    // Everything down to `call` belongs to the owner coroutine alone.
    private var streamId: String? = null
    /** Written by the owner, read by the calls. */
    @Volatile private var offer: Offer? = null
    private var sending: Job? = null
    private var sendNumber = 0
    /** What was under way, and not only being answered, when the registration out now went. */
    private var asked = emptySet<String>()
    /** When the registration goes next. */
    private var dueAt: Long? = null
    /** How long the next registration to fail on its way waits. */
    private var retryWait = FIRST_REGISTER_RETRY_MILLIS
    private val running = HashMap<String, Running>()

    @OptIn(ExperimentalCoroutinesApi::class)
    private val owner = scope.launch {
        while (true) {
            // One registration out at a time: the next waits for its answer.
            val due = dueAt.takeIf { sending == null }
            val event: Event? = if (due == null) events.receive() else select<Event?> {
                events.onReceive { it }
                onTimeout((due - now()).coerceAtLeast(0)) { null }
            }
            if (event != null) handle(event)
            if (sending == null && dueAt?.let { it <= now() } == true) register()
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
            is Event.Called -> take(event.call)
            is Event.Cancelled -> {
                // Seen now, should the call itself still be on its way.
                process.ledger.begin(key(event.callId))
                running.remove(event.callId)?.job?.cancel()
            }
            is Event.Registered -> registered(event)
            is Event.Done -> running.remove(event.callId)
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
        asked = running.filterValues { !it.answering }.keys.toSet()
        sending = scope.launch {
            val result = try {
                val tools = offered?.let { ClientToolRegistry.tools(it.tabs) }.orEmpty()
                Result.success(backend.register(stream, ClientToolsWire.registration(process.clientId, process.device(), offered?.active == true, tools)))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Result.failure(e)
            }
            events.send(Event.Registered(number, result))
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
            for (id in asked - open) if (running[id]?.answering == false) running.remove(id)?.job?.cancel()
            calls.forEach(::take)
        }.onFailure {
            due(retryWait)
            retryWait = (retryWait * 2).coerceAtMost(MAX_REGISTER_RETRY_MILLIS)
        }
    }

    /** A call from a frame or a registration's answer: begun the first time it is seen, answered again when its answer was lost. */
    private fun take(call: ClientToolCall) {
        if (call.id in running) return
        val first = process.ledger.begin(key(call.id))
        val answer = if (first) null else process.ledger.answer(key(call.id)) ?: return
        val started = CompletableDeferred<Running>()
        val job = scope.launch {
            val own = started.await()
            try {
                if (answer != null) { own.answering = true; answer(call, answer) } else call(call, own)
            } finally {
                events.trySend(Event.Done(call.id))
            }
        }
        running[call.id] = Running(job).also(started::complete)
    }

    /** In the process's ledger, which every server's calls share. */
    private fun key(callId: String) = "$connectionId/$callId"

    private suspend fun call(call: ClientToolCall, own: Running) {
        val outcome = outcome(call) ?: return
        currentCoroutineContext().ensureActive()
        own.answering = true
        process.ledger.answered(key(call.id), outcome)
        answer(call, outcome)
    }

    /** What came of [call]; null when it was over before anything did. */
    private suspend fun outcome(call: ClientToolCall): ClientToolOutcome? {
        if (!said(call, ClientToolStatus.Received)) return null
        val prepared = try {
            val tool = offered(call.tool) ?: throw ClientToolRefusal("The app does not offer this tool now.")
            tool.prepare(call.arguments)
        } catch (e: ClientToolRefusal) {
            return failed(e.message)
        }
        if (mustAsk(call, prepared.tool)) {
            // Said at once, behind another prompt too: the time to start is short, and the time to answer counts from here.
            if (!said(call, ClientToolStatus.Confirming)) return null
            when (ask(ClientToolPrompt(call, prepared.tool, prepared.details))) {
                null -> return null
                ClientToolDecision.DontAllow -> return ClientToolOutcome.Denied
                ClientToolDecision.AllowOnce, ClientToolDecision.AlwaysAllow -> Unit
            }
        }
        // The licence to act: without its 204 nothing happens.
        if (!said(call, ClientToolStatus.Running)) return null
        return try {
            val result = withTimeoutOrNull(call.timeoutMs) {
                withContext(main) { prepared.run(screen ?: throw ClientToolRefusal("The app is no longer on screen.")) }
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

    private fun failed(error: String) = ClientToolOutcome.Failed(error.take(ClientToolsWire.MAX_ERROR))

    /** The tool named [name] as it is offered with the screen there is now. */
    private fun offered(name: String): ClientTool<*>? = offer?.let { ClientToolRegistry.tools(it.tabs) }?.firstOrNull { it.name == name }

    /** The server's word, or the tool's own; passed over only for the person's Always allow, on what their own message started. */
    private fun mustAsk(call: ClientToolCall, tool: ClientTool<*>): Boolean =
        (call.confirm || tool.confirmation == ClientToolConfirmation.Always) && !(call.attended && process.allowances.allows(connectionId, tool.name))

    /** Waits its turn and then for the person; null when their time ran out, which the server knows by itself. */
    private suspend fun ask(prompt: ClientToolPrompt): ClientToolDecision? {
        promptsState.update { it + prompt }
        try {
            return withTimeoutOrNull(prompt.call.confirmMs) { prompt.decision.await() }
        } finally {
            promptsState.update { it - prompt }
        }
    }

    private suspend fun said(call: ClientToolCall, status: ClientToolStatus): Boolean =
        retried { backend.status(call.id, process.clientId, status) } == ClientToolAnswer.Taken

    private suspend fun answer(call: ClientToolCall, outcome: ClientToolOutcome) {
        retried { backend.result(call.id, process.clientId, outcome) }
    }

    /** [post] until it is answered; null once nobody waits for it any more. Repeating any of them is harmless. */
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
