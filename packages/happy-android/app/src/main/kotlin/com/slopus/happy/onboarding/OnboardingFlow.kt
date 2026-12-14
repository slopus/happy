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
    data class Opened(val joined: Boolean = false, val profiled: Boolean = false) : Event
    data class Read(val onboarding: CloudOnboarding, val retryPair: Boolean = false) : Event
    data class Shown(val top: Top) : Event
    /** [handedOver]: the phone step left because this phone signed a computer in, not by Skip for now. */
    data class Leave(val gate: String, val handedOver: Boolean = false) : Event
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
}

fun step(flow: OnboardingFlow, event: Event): Next = with(flow) {
    when (event) {
        is Event.Opened -> {
            val opened = copy(
                joined = joined || event.joined,
                passed = if (event.profiled) passed + "profile" else passed,
                closed = false,
            )
            val shows = opened.plan?.let { it.current != null && (!later || it.blocked) } == true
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
            else copy(passed = passed + event.gate, pinned = null).settle(last = event.gate, handedOver = event.handedOver)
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
private fun OnboardingFlow.settle(last: String? = pinned, retryPair: Boolean = false, handedOver: Boolean = false): Next {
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
        // Only compute or AI left for the desktop: it completes, not this recovery.
        if (desktopOwes(onboarding.gates)) return Next(away.copy(later = true, tickets = maxOf(tickets, 1)))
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
    // A computer signed in here with only its own steps left open (compute, or AI put off to it): the desktop completes,
    // so neither this walk nor a later quiet completion does. Home, as after ✕: a new walk resumes them if it never does.
    if (handedOver && desktopOwes(onboarding?.gates.orEmpty())) return Next(away.copy(later = true, tickets = tickets + 1))
    val ticket = tickets + 1
    return when {
        joined || screen == Screen.Walking -> Next(copy(screen = Screen.Finishing(ticket), pinned = last, tickets = ticket), Complete(ticket))
        // Only desktop steps left. Complete quietly at most once, even if the server refuses.
        tickets == 0 && onboarding?.finished == false -> Next(away.copy(tickets = ticket), Complete(ticket))
        else -> Next(away)
    }
}

/** Compute or AI still open for the desktop, and nothing else open a person could do. */
private fun desktopOwes(gates: List<OnboardingGate>): Boolean {
    val desktop = { gate: OnboardingGate -> gate.kind == OnboardingGate.Kind.Computer || gate.kind is OnboardingGate.Kind.Inference }
    val open = gates.filter { it.id != OnboardingGate.CONTINUE_ON_COMPUTER && it.status == OnboardingGate.Status.Open && it.canComplete }
    return open.any(desktop) && open.all(desktop)
}
