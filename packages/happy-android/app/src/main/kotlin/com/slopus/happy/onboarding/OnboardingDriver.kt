package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Runs one Happy Cloud server's [OnboardingFlow]: gives [step] every event
 * and runs its effects. Onboarding is read on every connect, on each event
 * that may move a gate ([CloudOnboarding.REFRESH_EVENTS]) and each time the
 * connection is [active] again (a sign-in on another phone sends nothing);
 * a read that fails keeps what was read before, and reads run one at a
 * time, asks made meanwhile one more read.
 */
class OnboardingDriver(
    private val read: suspend () -> CloudOnboarding,
    /** `POST /v0/onboarding/complete`: the agent the server lands the person in, null for home ([OnboardingApi.complete]). */
    private val complete: suspend () -> String?,
    events: SharedFlow<AgentEvent>,
    active: Flow<Boolean>,
    private val scope: CoroutineScope,
    /** What the server last answered on this phone, shown until it is read. */
    initial: CloudOnboarding? = null,
    private val completeLimit: Long = COMPLETE_LIMIT,
) {
    private val state = MutableStateFlow(OnboardingFlow(onboarding = initial))
    val flow: StateFlow<OnboardingFlow> = state.asStateFlow()

    private val asks = Channel<Unit>(Channel.CONFLATED)

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { if (it.type == AgentEvent.HELLO || it.type in CloudOnboarding.REFRESH_EVENTS) refresh() }
        }
        scope.launch { active.distinctUntilChanged().filter { it }.collect { refresh() } }
        scope.launch {
            for (ask in asks) {
                try {
                    send(Event.Read(read()))
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Offline or refused: the flow keeps what it showed.
                }
            }
        }
    }

    fun send(event: Event) {
        val effects = synchronized(state) {
            val next = step(state.value, event)
            state.value = next.flow
            next.effects
        }
        effects.forEach(::run)
    }

    private fun run(effect: Effect) = when (effect) {
        is Effect.Complete -> scope.launch {
            val agent = withTimeoutOrNull(completeLimit) {
                try {
                    complete()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    null
                }
            }
            send(Event.Completed(effect.ticket, agent))
            refresh()
        }
    }

    fun refresh() {
        asks.trySend(Unit)
    }

    /** Reads it now, for a screen that waits on the answer ("Check again"); throws when it can't. */
    suspend fun check() {
        send(Event.Read(read()))
    }

    /** A route's answer that already says what onboarding is now (a skip); read again, for what is kept. */
    fun took(onboarding: CloudOnboarding) {
        send(Event.Read(onboarding))
        refresh()
    }

    companion object {
        /** How long a finish waits for where the server lands the person before it goes home instead. */
        const val COMPLETE_LIMIT = 10_000L
    }
}
