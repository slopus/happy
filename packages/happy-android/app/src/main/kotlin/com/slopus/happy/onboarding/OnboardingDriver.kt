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

data class OnboardingGrant(val generation: Long, val binding: String?, val chiefIntro: Boolean = true)

class OnboardingDriver(
    private val read: suspend (Long) -> CloudOnboarding,
    private val complete: suspend (OnboardingGrant) -> OnboardingCompletion?,
    events: SharedFlow<AgentEvent>,
    active: Flow<Boolean>,
    private val scope: CoroutineScope,
    initial: CloudOnboarding? = null,
    private val completeLimit: Long = 10_000L,
    private val mark: () -> ComputerStepMark? = { null },
    /** Whether the phone's notification permission is decided ([CloudOnboarding.withNotificationsDecided]). */
    private val notificationsDecided: () -> Boolean = { false },
    /** Whether the server takes payments now (`GET /v0/payments`'s `enabled`), asked once an open payment gate comes. */
    private val paymentsEnabled: suspend () -> Boolean = { true },
    private val generation: () -> Long = { 0L },
    private val received: suspend (CloudOnboarding, Long) -> Unit = { _, _ -> },
    private val waiting: () -> Boolean = { false },
    private val now: () -> Long = System::currentTimeMillis,
    /** Keeps [OnboardingFlow.walks] for the next launch, each time it is known. */
    private val keepWalking: (Boolean) -> Unit = {},
) {
    private val state = MutableStateFlow(OnboardingFlow(onboarding = initial))
    val flow = state.asStateFlow()
    private val live = MutableStateFlow<CloudOnboarding?>(null)
    private var grant = generation()
    private val retryAt = MutableStateFlow<Long?>(null)

    /** What the server last answered while this ran: never the kept answer it started from. */
    val answered = live.asStateFlow()
    private val asks = Channel<Unit>(Channel.CONFLATED)
    private val reads = Mutex()
    /** `GET /v0/payments` said payments are off; null until asked. */
    @Volatile private var paymentsOff: Boolean? = null

    private fun currentGrant() = OnboardingGrant(generation(), live.value?.desktopHandoff?.sessionBinding)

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
            combine(active, state, live, retryAt) { front, flow, answer, retry ->
                val handoff = answer?.desktopHandoff
                when {
                    !front -> null
                    answer == null -> 0L
                    handoff?.waiting == true -> handoff.expiresAt ?: 0L
                    // Another device can finish any time during the walk, even without an event.
                    handoff != null && (flow.walking || retry != null) -> 0L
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
        retryAt.value = null
        live.value = null
        state.value = OnboardingFlow(top = state.value.top)
        asks.trySend(Unit)
    }

    @Synchronized
    fun send(event: Event) {
        grantChanged()
        val next = step(state.value, event)
        state.value = next.flow
        next.flow.walks?.let(keepWalking)
        val request = next.complete ?: return
        // Old servers can drop the phone step on their last read. The wait may clear before
        // the coroutine runs, so suppress the effect here, while we still own that answer.
        if (waiting() && live.value?.desktopHandoff == null) {
            state.value = step(next.flow, Event.Completed(request.ticket, null)).flow
            state.value.walks?.let(keepWalking)
            return
        }
        val current = OnboardingGrant(grant, live.value?.desktopHandoff?.sessionBinding)
        scope.launch {
            // A cancelled call, refusal or timeout answers home too. Serialize against pending reads:
            // neither an old snapshot nor a stale completion can win a handoff or a new sign-in.
            val assignment = next.flow.onboarding?.chatFirst
            val result = runCatching {
                if (assignment != null) return@runCatching completeChat(current, request.ticket, assignment)
                withTimeout(completeLimit) {
                    reads.withLock {
                        // A pre-upgrade cache can draw a walk, but must never authorize a completion.
                        if (current != currentGrant()) return@withLock null
                        if (live.value == null) {
                            answer(current.generation, read(current.generation))
                            // The preserved walk was from an older server. Only an effect of the
                            // fresh, session-aware answer may finish it after an upgrade.
                            if (live.value?.desktopHandoff != null) return@withLock null
                        }
                        val handoff = state.value.onboarding?.desktopHandoff
                        if (current != currentGrant() || handoff != null && (handoff.state != DesktopHandoff.State.None || handoff.required ||
                            handoff.pairRedeemed && live.value?.canFinishPair != true)) null
                        else complete(current)
                    }
                }
            }
            synchronized(this@OnboardingDriver) {
                if (current == currentGrant()) {
                    // If a reply was lost, read back immediately. Only a later, fresh pairRedeemed
                    // may retry a failed POST. A successful POST or durable completion never retries.
                    retryAt.value = if (assignment == null && result.isFailure && live.value?.desktopHandoff?.state == DesktopHandoff.State.None) now() + 5_000L else null
                    val completion = result.getOrNull()
                    send(Event.Completed(request.ticket, completion?.agent, intro = assignment == null && completion?.chatFirst == null && completion?.chiefStarted == false))
                }
            }
            asks.trySend(Unit)
        }
    }

    /** Resolve a lost reply by a fresh, bound read. Already started means no second POST. */
    private suspend fun completeChat(current: OnboardingGrant, ticket: Int, assignment: ChatFirst): OnboardingCompletion? {
        repeat(3) { attempt ->
            if (attempt != 0) delay(attempt * 1_000L)
            try {
                return withTimeout(completeLimit) {
                    reads.withLock {
                        if (current != currentGrant()) return@withLock null
                        if (attempt != 0 || live.value == null) answer(current.generation, read(current.generation))
                        val latest = live.value ?: return@withLock null
                        if (current != currentGrant() || state.value.screen != Screen.Finishing(ticket) || latest.chatFirst != assignment) return@withLock null
                        if (attempt != 0 && !latest.needsChat && latest.chiefOfStaff?.started == true) {
                            return@withLock OnboardingCompletion(latest.chiefOfStaff.agentId)
                        }
                        if (!latest.canStartChat || attempt != 0 && !latest.needsChat) return@withLock null
                        complete(current.copy(chiefIntro = false))
                    }
                }
            } catch (error: Exception) {
                if (error is OnboardingIncomplete || error is kotlinx.coroutines.CancellationException && error !is kotlinx.coroutines.TimeoutCancellationException) throw error
                if (error is com.slopus.happy.agent.AgentApiException && error.status in 400..499 && error.status != 429) throw error
            }
        }
        return null
    }

    /** A result may have reached the relay despite a missing reply. Ask for the current state. */
    internal fun refresh() { asks.trySend(Unit) }

    // Serialize background reads, Check again, reclaim and skips so an older answer cannot undo a newer one.
    suspend fun check() = reads.withLock {
        val current = generation()
        answer(current, read(current))
    }

    private suspend fun answer(current: Long, onboarding: CloudOnboarding) {
        // Asked once; refused or unreachable counts as on, so the step says what went wrong itself.
        if (paymentsOff == null && onboarding.asksPayments) {
            paymentsOff = try { !paymentsEnabled() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { false }
        }
        val answer = onboarding.withNotificationsDecided(notificationsDecided()).withPaymentsOff(paymentsOff == true).withComputerStep(mark())
        synchronized(this) {
            grantChanged()
            if (current != grant) return
            // Never downgrade a live handoff to an old server's finished flag on a partial answer.
            val previous = live.value?.desktopHandoff
            require(previous == null || answer.desktopHandoff != null)
            require(previous?.sessionBinding == null || answer.desktopHandoff?.sessionBinding != null)
            val upgraded = state.value.onboarding != null && previous == null && answer.desktopHandoff != null
            if (upgraded || previous != null && previous.sessionBinding != answer.desktopHandoff?.sessionBinding) {
                retryAt.value = null
                state.value = OnboardingFlow(top = state.value.top, joined = upgraded && state.value.joined)
            }
            live.value = answer
            val retry = retryAt.value?.let { now() >= it && answer.canFinishPair } == true
            if (retry || answer.desktopHandoff?.state != DesktopHandoff.State.None) retryAt.value = null
            send(Event.Read(answer, retryPair = retry))
        }
        received(answer, current)
    }

    /** The accepted grant can precede the event. Hold the phone immediately, never undo a newer answer. */
    suspend fun pending(current: Long, pending: DesktopHandoff) = reads.withLock {
        val previous = live.value ?: return@withLock
        if (previous.desktopHandoff?.state == DesktopHandoff.State.None && flow.value.pinned == OnboardingGate.CONTINUE_ON_COMPUTER) {
            answer(current, previous.copy(desktopHandoff = pending.copy(sessionBinding = previous.desktopHandoff.sessionBinding, desktop = previous.desktopHandoff.desktop)))
        }
        asks.trySend(Unit)
    }

    suspend fun cancel(current: Long, authorized: () -> Boolean = { true }, cancel: suspend () -> Unit) = reads.withLock {
        if (generation() != current || !authorized()) return@withLock
        try {
            cancel()
        } finally {
            if (generation() == current && authorized()) asks.trySend(Unit)
        }
    }

    /**
     * The intro's Start: sends the Chief of Staff its first prompt ([start] answers its conversation), then lands
     * there. Throws what [start] throws, the intro staying for another press; a refusal reads onboarding again.
     */
    suspend fun startChief(start: suspend (OnboardingGrant) -> String) {
        val current = currentGrant() // Capture before waiting on any in-flight read or account change.
        try {
            reads.withLock {
                grantChanged()
                if (current != currentGrant() || state.value.screen != Screen.Intro) return@withLock
                val agent = start(current)
                if (current == currentGrant()) send(Event.Started(agent))
            }
        } finally {
            asks.trySend(Unit)
        }
    }

    suspend fun skip(gate: String, skip: suspend (OnboardingGrant) -> CloudOnboarding) {
        val current = currentGrant() // Capture before waiting on any in-flight read or account change.
        reads.withLock {
            grantChanged()
            if (current != currentGrant()) return@withLock
            if (live.value == null) {
                answer(current.generation, read(current.generation))
                if (live.value?.desktopHandoff != null) return@withLock
            }
            val flow = state.value
            if (current != currentGrant() || flow.pinned != gate || flow.screen != Screen.Walking) return@withLock
            if (flow.plan?.currentDone == false) {
                if (flow.plan?.skippable != true) return@withLock
                try {
                    val result = try {
                        skip(current)
                    } catch (cancel: kotlinx.coroutines.CancellationException) {
                        throw cancel
                    } catch (failed: Exception) {
                        // A lost reply isn't a refusal. Leave only if this grant's fresh read
                        // confirms the exact gate was skipped; never replay the mutation.
                        if (current != currentGrant()) throw failed
                        val fresh = read(current.generation)
                        answer(current.generation, fresh)
                        if (current != currentGrant() || fresh.gates.none { it.id == gate && it.status == OnboardingGate.Status.Skipped }) throw failed
                        send(Event.Leave(gate))
                        return@withLock
                    }
                    answer(current.generation, result)
                } finally {
                    asks.trySend(Unit)
                }
            }
            if (current == currentGrant()) send(Event.Leave(gate))
        }
    }
}
