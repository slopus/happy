package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout

class OnboardingDriver(
    private val read: suspend () -> CloudOnboarding,
    private val complete: suspend () -> String?,
    events: SharedFlow<AgentEvent>,
    active: Flow<Boolean>,
    private val scope: CoroutineScope,
    initial: CloudOnboarding? = null,
    private val completeLimit: Long = 10_000L,
) {
    private val state = MutableStateFlow(OnboardingFlow(onboarding = initial))
    val flow = state.asStateFlow()
    private val live = MutableStateFlow<CloudOnboarding?>(null)

    /** What the server last answered while this ran: never the kept answer it started from. */
    val answered = live.asStateFlow()
    private val asks = Channel<Unit>(Channel.CONFLATED)
    private val reads = Mutex()

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { if (it.type == AgentEvent.HELLO || it.type in CloudOnboarding.REFRESH_EVENTS) asks.trySend(Unit) }
        }
        scope.launch {
            active.distinctUntilChanged().collect {
                if (!it) return@collect
                // Closed over a step that blocks: back in front, so are its steps.
                if (state.value.closed) send(Event.Opened())
                asks.trySend(Unit)
            }
        }
        scope.launch {
            for (ask in asks) runCatching { check() } // Offline keeps the last answer.
        }
    }

    @Synchronized
    fun send(event: Event) {
        val next = step(state.value, event)
        state.value = next.flow
        val request = next.complete ?: return
        scope.launch {
            // A cancelled call, refusal or timeout answers home too.
            val agent = runCatching { withTimeout(completeLimit) { complete() } }.getOrNull()
            send(Event.Completed(request.ticket, agent))
            asks.trySend(Unit)
        }
    }

    // Serialize background reads, Check again and skips so an older answer cannot undo a newer one.
    suspend fun check() = reads.withLock { answer(read()) }

    private fun answer(onboarding: CloudOnboarding) {
        live.value = onboarding
        send(Event.Read(onboarding))
    }

    suspend fun skip(gate: String, skip: suspend () -> CloudOnboarding) = reads.withLock {
        val flow = state.value
        if (flow.pinned != gate || flow.screen != Screen.Walking) return@withLock
        if (flow.plan?.currentDone == false) {
            answer(skip())
            asks.trySend(Unit)
        }
        send(Event.Leave(gate))
    }
}
