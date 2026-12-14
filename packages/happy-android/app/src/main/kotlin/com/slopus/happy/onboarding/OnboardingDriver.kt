package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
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
    private val mark: () -> ComputerStepMark? = { null },
    private val generation: () -> Long = { 0L },
    private val received: suspend (CloudOnboarding, Long) -> Unit = { _, _ -> },
    private val waiting: () -> Boolean = { false },
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val state = MutableStateFlow(OnboardingFlow(onboarding = initial))
    val flow = state.asStateFlow()
    private val live = MutableStateFlow<CloudOnboarding?>(null)
    private var grant = generation()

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
        scope.launch {
            // Recover even when SSE is disconnected, the grant expires silently or the first read failed.
            combine(active, state) { front, flow ->
                val handoff = flow.onboarding?.desktopHandoff
                when {
                    !front -> null
                    flow.onboarding == null -> 0L
                    handoff?.waiting == true -> handoff.expiresAt ?: 0L
                    // Issuance can succeed even if the relay or the grant reply was lost.
                    handoff != null && flow.pinned == OnboardingGate.CONTINUE_ON_COMPUTER -> 0L
                    else -> null
                }
            }.distinctUntilChanged().collectLatest { expiry ->
                if (expiry == null) return@collectLatest
                while (true) {
                    val untilExpiry = expiry - now()
                    delay(if (untilExpiry in 1..5_000L) untilExpiry else 5_000L)
                    asks.trySend(Unit)
                }
            }
        }
    }

    /** The connection was reused for a fresh sign-in. Nothing from the older grant may move its walk. */
    @Synchronized
    fun grantChanged() {
        val next = generation()
        if (grant == next) return
        grant = next
        live.value = null
        state.value = OnboardingFlow(top = state.value.top)
        asks.trySend(Unit)
    }

    @Synchronized
    fun send(event: Event) {
        grantChanged()
        val next = step(state.value, event)
        state.value = next.flow
        val request = next.complete ?: return
        // Old servers can drop the phone step on their last read. The wait may clear before
        // the coroutine runs, so suppress the effect here, while we still own that answer.
        if (waiting()) {
            state.value = step(next.flow, Event.Completed(request.ticket, null)).flow
            return
        }
        val current = grant
        scope.launch {
            // A cancelled call, refusal or timeout answers home too. Serialize against pending reads:
            // neither an old snapshot nor a stale completion can win a handoff or a new sign-in.
            val agent = runCatching {
                withTimeout(completeLimit) {
                    reads.withLock {
                        // A pre-upgrade cache can draw a walk, but must never authorize a completion.
                        if (current != generation()) return@withLock null
                        if (live.value == null) answer(current, read())
                        val handoff = state.value.onboarding?.desktopHandoff
                        if (current != generation() || handoff != null && (handoff.state != DesktopHandoff.State.None || handoff.required)) null
                        else complete()
                    }
                }
            }.getOrNull()
            synchronized(this@OnboardingDriver) {
                if (current == generation()) send(Event.Completed(request.ticket, agent))
            }
            asks.trySend(Unit)
        }
    }

    // Serialize background reads, Check again, reclaim and skips so an older answer cannot undo a newer one.
    suspend fun check() = reads.withLock { answer(generation(), read()) }

    private suspend fun answer(current: Long, onboarding: CloudOnboarding) {
        val answer = onboarding.withComputerStep(mark())
        synchronized(this) {
            grantChanged()
            if (current != grant) return
            live.value = answer
            send(Event.Read(answer))
        }
        received(answer, current)
    }

    /** The accepted grant can precede the event. Hold the phone immediately, never undo a newer answer. */
    suspend fun pending(current: Long, pending: DesktopHandoff) = reads.withLock {
        val previous = live.value ?: return@withLock
        if (previous.desktopHandoff?.state == DesktopHandoff.State.None && flow.value.pinned == OnboardingGate.CONTINUE_ON_COMPUTER) {
            answer(current, previous.copy(desktopHandoff = pending))
        }
        asks.trySend(Unit)
    }

    suspend fun cancel(current: Long, cancel: suspend () -> Unit) = reads.withLock {
        if (generation() != current) return@withLock
        try {
            cancel()
        } finally {
            asks.trySend(Unit)
        }
    }

    suspend fun skip(gate: String, skip: suspend () -> CloudOnboarding) = reads.withLock {
        val current = generation()
        val flow = state.value
        if (flow.pinned != gate || flow.screen != Screen.Walking) return@withLock
        if (flow.plan?.currentDone == false) {
            answer(current, skip())
            asks.trySend(Unit)
        }
        if (current == generation()) send(Event.Leave(gate))
    }
}
