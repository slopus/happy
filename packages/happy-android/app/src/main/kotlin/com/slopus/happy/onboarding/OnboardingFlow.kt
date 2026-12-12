package com.slopus.happy.onboarding

/** One flow per connection. See docs/onboarding-flow.md for the transitions and replay format. */
enum class Top { Home, Walk, Other }

sealed interface Screen {
    data object Away : Screen
    data object Walking : Screen
    data class Finishing(val ticket: Int) : Screen
    data class Landing(val agent: String) : Screen
    data object Leaving : Screen
}

sealed interface Event {
    data class Opened(val joined: Boolean = false, val profiled: Boolean = false) : Event
    data class Read(val onboarding: CloudOnboarding) : Event
    data class Shown(val top: Top) : Event
    data class Leave(val gate: String) : Event
    data object Back : Event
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
    val joined: Boolean = false,
    val top: Top = Top.Other,
    val covered: Boolean = false,
    val tickets: Int = 0,
) {
    val plan get() = onboarding?.let { OnboardingPlan.of(it, passed, pinned) }
    val walking get() = pinned != null
}

fun step(flow: OnboardingFlow, event: Event): Next = with(flow) {
    when (event) {
        is Event.Opened -> {
            val opened = copy(
                joined = joined || event.joined,
                passed = if (event.profiled) passed + "profile" else passed,
                screen = if (screen == Screen.Leaving) Screen.Away else screen,
                pinned = pinned.takeUnless { screen == Screen.Leaving },
            )
            val shows = opened.plan?.let { it.current != null && (!later || it.blocked) } == true
            opened.copy(covered = opened.joined || shows).settle()
        }
        is Event.Read -> copy(onboarding = event.onboarding).settle()
        is Event.Shown -> copy(top = event.top).settle()
        is Event.Leave -> if (screen != Screen.Walking || pinned != event.gate) Next(this)
            else copy(passed = passed + event.gate, pinned = null).settle(last = event.gate)
        Event.Back, Event.Exit -> {
            val previous = plan?.previous
            when {
                screen != Screen.Walking -> Next(this)
                event == Event.Back && previous != null -> Next(copy(pinned = previous))
                plan?.blocked == true -> Next(copy(screen = Screen.Leaving))
                else -> Next(copy(screen = Screen.Away, pinned = null, later = true, joined = false, covered = false))
            }
        }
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
private fun OnboardingFlow.settle(last: String? = pinned): Next {
    if (screen != Screen.Away && screen != Screen.Walking) return Next(this)
    val plan = plan ?: return Next(this)
    if (screen == Screen.Away && top == Top.Other) return Next(this)
    if (plan.current != null) {
        if (screen == Screen.Away && later && !plan.blocked) return Next(copy(covered = false))
        return Next(copy(screen = Screen.Walking, pinned = plan.current.id))
    }
    val away = copy(screen = Screen.Away, pinned = null, covered = false, joined = false)
    if (plan.legacy) return Next(away)
    val ticket = tickets + 1
    return when {
        joined || screen == Screen.Walking -> Next(copy(screen = Screen.Finishing(ticket), pinned = last, tickets = ticket), Complete(ticket))
        // Only desktop steps left. Complete quietly at most once, even if the server refuses.
        tickets == 0 && onboarding?.finished == false -> Next(away.copy(tickets = ticket), Complete(ticket))
        else -> Next(away)
    }
}
