package com.slopus.happy.onboarding

/** One flow per connection. See docs/onboarding-flow.md for the transitions and replay format. */
enum class Top { Home, Walk, Other }

sealed interface Screen {
    data object Away : Screen
    data object Walking : Screen
    data class Finishing(val ticket: Int) : Screen
    data class Landing(val agent: String) : Screen
}

sealed interface Event {
    /**
     * [resumed]: this phone left a walk under way here ([CloudOnboardingMarks.walking]),
     * so home is covered before the gates are read.
     */
    data class Opened(val joined: Boolean = false, val profiled: Boolean = false, val resumed: Boolean = false) : Event
    data class Read(val onboarding: CloudOnboarding, val retryPair: Boolean = false) : Event
    data class Shown(val top: Top) : Event
    data class Leave(val gate: String) : Event
    data object Exit : Event
    data class Completed(val ticket: Int, val agent: String?) : Event
    data object Landed : Event
    data object Settled : Event
}

/** At most one effect per event. Only a Finishing screen waits for its answer. */
data class Complete(val ticket: Int)
data class Next(val flow: OnboardingFlow, val complete: Complete? = null)

data class OnboardingFlow(
    val onboarding: CloudOnboarding? = null,
    val screen: Screen = Screen.Away,
    val passed: Set<String> = emptySet(),
    val pinned: String? = null,
    val later: Boolean = false,
    /** Closed with ✕ while a step blocks: home stays until the server is opened again. */
    val closed: Boolean = false,
    val joined: Boolean = false,
    val top: Top = Top.Other,
    val covered: Boolean = false,
    val tickets: Int = 0,
) {
    val plan get() = onboarding?.let { answer ->
        // Completing the last server gate can make `finished` true while the phone still owes
        // its own last step. This never starts a walk for a returning, finished member.
        val walkingHere = joined || screen == Screen.Walking
        val showPairing = walkingHere && answer.desktopHandoff?.state == DesktopHandoff.State.None
        OnboardingPlan.of(if (showPairing) answer.copy(finished = false) else answer, passed, pinned)
    }
    val walking get() = pinned != null

    /**
     * Whether a walk is under way, for the next launch to cover home: true
     * while a step or its completion shows, false once it has landed or the
     * gates read leave nothing to walk, null while that isn't known.
     */
    val walks: Boolean? get() = when (screen) {
        Screen.Walking, is Screen.Finishing -> true
        is Screen.Landing -> false
        Screen.Away -> if (onboarding != null && plan?.current == null) false else null
    }
}

fun step(flow: OnboardingFlow, event: Event): Next = with(flow) {
    when (event) {
        is Event.Opened -> {
            val opened = copy(
                joined = joined || event.joined,
                passed = if (event.profiled) passed + "profile" else passed,
                closed = false,
            )
            // Nothing read yet: a walk left under way here covers home until the gates say otherwise.
            val shows = opened.plan?.let { it.current != null && (!later || it.blocked) } ?: event.resumed
            opened.copy(covered = opened.joined || shows).settle()
        }
        is Event.Read -> {
            val answer = event.onboarding
            // A revoked grant or newly blocking inference invalidates both an old deferral and a pairing skip.
            val prior = onboarding?.desktopHandoff
            val handoff = answer.desktopHandoff
            val retry = handoff?.state == DesktopHandoff.State.None &&
                (prior?.waiting == true || handoff.required && prior?.required == false)
            val read = if (retry) copy(passed = passed - "inference" - OnboardingGate.CONTINUE_ON_COMPUTER, closed = false, later = false) else this
            read.copy(onboarding = answer).settle(retryPair = event.retryPair)
        }
        is Event.Shown -> copy(top = event.top).settle()
        is Event.Leave -> if (screen != Screen.Walking || pinned != event.gate ||
            event.gate == OnboardingGate.CONTINUE_ON_COMPUTER && onboarding?.desktopHandoff?.required == true) Next(this)
            else copy(passed = passed + event.gate, pinned = null).settle(last = event.gate)
        Event.Exit -> if (screen != Screen.Walking) Next(this)
            else Next(copy(screen = Screen.Away, pinned = null, later = true, closed = plan?.blocked == true, joined = false, covered = false))
        is Event.Completed -> {
            if (screen != Screen.Finishing(event.ticket)) return Next(this)
            val landing = event.agent?.let(Screen::Landing)
            copy(screen = landing ?: Screen.Away, joined = false, pinned = null, covered = covered && landing != null).settle()
        }
        Event.Landed -> Next(if (screen is Screen.Landing) copy(screen = Screen.Away) else this)
        Event.Settled -> Next(if (screen is Screen.Finishing && !walking) this else copy(covered = false))
    }
}

/** Reconcile the server's gates with the walk. Hold the last step while completing. */
private fun OnboardingFlow.settle(last: String? = pinned, retryPair: Boolean = false): Next {
    // Source waits through provider changes, including `finished`. Only None permits the phone
    // to walk or complete. A durable completion also retires old joins and pins on restart.
    val handoff = onboarding?.desktopHandoff
    if (handoff != null && handoff.state != DesktopHandoff.State.None) {
        if (screen is Screen.Landing || screen is Screen.Finishing && handoff.state == DesktopHandoff.State.Complete) return Next(this)
        return Next(copy(screen = Screen.Away, pinned = null, joined = false, covered = false))
    }
    if (screen != Screen.Away && screen != Screen.Walking) return Next(this)
    val plan = plan ?: return Next(this)
    if (screen == Screen.Away && top == Top.Other) return Next(this)
    val away = copy(screen = Screen.Away, pinned = null, covered = false, joined = false)
    // The approving phone can die between delivery and leaving its last step. A fresh proof of
    // redemption on this sign-in lets it recover without showing the walk or replaying a landing.
    if (onboarding?.canFinishPair == true) {
        if (tickets != 0 && !retryPair) return Next(away)
        val ticket = tickets + 1
        val next = if (screen == Screen.Walking) copy(screen = Screen.Finishing(ticket)) else away
        return Next(next.copy(tickets = ticket), Complete(ticket))
    }
    if (plan.current != null) {
        if (screen == Screen.Away && (closed || later && !plan.blocked)) return Next(copy(covered = false))
        return Next(copy(screen = Screen.Walking, pinned = plan.current.id))
    }
    if (plan.legacy || handoff?.required == true || handoff?.pairRedeemed == true) return Next(away)
    val ticket = tickets + 1
    return when {
        joined || screen == Screen.Walking -> Next(copy(screen = Screen.Finishing(ticket), pinned = last, tickets = ticket), Complete(ticket))
        // Only desktop steps left. Complete quietly at most once, even if the server refuses.
        tickets == 0 && onboarding?.finished == false -> Next(away.copy(tickets = ticket), Complete(ticket))
        else -> Next(away)
    }
}
