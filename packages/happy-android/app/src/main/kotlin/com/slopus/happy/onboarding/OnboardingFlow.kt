package com.slopus.happy.onboarding

/*
 * A Happy Cloud server's onboarding on this phone: one state machine, from
 * the server's answer to the walk over home and where it lands the person.
 * It is the reference for the flow: [step] is the only thing that changes
 * it, and nothing of Android, Compose, coroutines or the network is in it.
 * The driver ([OnboardingDriver]) gives it every answer and tap and runs
 * its effects; the app draws [OnboardingFlow.screen] and tells it what is
 * on top ([Top]), and navigates only to make the stack match the screen.
 *
 * Screens and what moves them:
 *
 * | Screen      | Over home                                  | Leaves on                                            |
 * | ----------- | ------------------------------------------ | ---------------------------------------------------- |
 * | `Away`      | nothing                                    | home on top with a step to show, or nothing left     |
 * | `Walking`   | the walk, on the plan's gate               | Leave past the last step, Exit                       |
 * | `Finishing` | the last step (`walked`), else the cover   | its `Completed` (every `Complete` is answered)       |
 * | `Landing`   | the person's Chief of Staff, opening       | `Landed`, once the app has opened it                 |
 * | `Leaving`   | the walk, as the app leaves the server     | `Opened` (the server opened again)                   |
 *
 * The rules that keep it sound, each the answer to a race the screens had:
 *
 * - **One wait, one ticket.** A `Complete` carries a ticket and `Finishing`
 *   holds it; a `Completed` with any other ticket changes nothing.
 * - **Nothing is derived twice.** The gate on screen, Back's step and
 *   whether a step blocks come from [OnboardingPlan] over the server's
 *   last answer every time, never kept beside it.
 * - **The stack follows the screen.** The walk opens only over home and
 *   only while a step is left; a walk gone from the stack while `Walking`
 *   (a restore, another screen replacing it) is put back once home is on
 *   top, and one left on the stack while `Away` is taken down.
 * - **The cover only ever goes.** It is on when the account opens with a
 *   step to show, or just joined; it goes once something else is in place
 *   over home ([Event.Settled]), once nothing is to show, or at its limit.
 */

/** What is on top of the open account's stack, as far as the flow cares. */
enum class Top { Home, Walk, Other }

sealed interface Screen {
    data object Away : Screen

    data object Walking : Screen

    /** `POST /v0/onboarding/complete` sent; [lands]: its answer says where the person goes; [walked]: the walk stays on screen meanwhile. */
    data class Finishing(val ticket: Int, val lands: Boolean, val walked: Boolean) : Screen

    /** The server landed the person in [agent]'s conversation. */
    data class Landing(val agent: String) : Screen

    /** Exit while a step blocks: out of the server. */
    data object Leaving : Screen
}

sealed interface Event {
    /** The account came on screen: [joined] just now on this phone, [profiled] as it was joined. */
    data class Opened(val joined: Boolean = false, val profiled: Boolean = false) : Event

    /** What the server answers onboarding is: a read, or a route's answer (a skip). */
    data class Read(val onboarding: CloudOnboarding) : Event

    data class Shown(val top: Top) : Event

    /** Continue, or a step left once done or skipped. */
    data class Leave(val gate: String) : Event

    data object Back : Event

    /** Save and exit, or Exit while a step blocks. */
    data object Exit : Event

    /** The answer to `Complete(ticket)`: the agent the server lands the person in; null for home, a refusal, a failure or the limit. */
    data class Completed(val ticket: Int, val agent: String?) : Event

    /** The app opened (or couldn't open) the landing's conversation. */
    data object Landed : Event

    /** What covers home is in place, or the cover's limit passed: it goes. */
    data object Settled : Event
}

sealed interface Effect {
    /** `POST /v0/onboarding/complete`, answered once with [Event.Completed] within its limit. */
    data class Complete(val ticket: Int, val lands: Boolean) : Effect
}

data class Next(val flow: OnboardingFlow, val effects: List<Effect> = emptyList())

data class OnboardingFlow(
    /** What the server last answered; null until read, with nothing kept on this phone. */
    val onboarding: CloudOnboarding? = null,
    val screen: Screen = Screen.Away,
    /** Steps the person left behind on this walk. */
    val passed: Set<String> = emptySet(),
    /** The gate on screen, kept there until the person leaves it. */
    val pinned: String? = null,
    /** Save and exit: the walk stays away while nothing blocks the person. */
    val later: Boolean = false,
    /** Joined on this phone and not yet landed: it ends where the server lands the person. */
    val joined: Boolean = false,
    /** Completed here once already: never completed again on its own. */
    val completed: Boolean = false,
    val top: Top = Top.Other,
    /** Home stays hidden under the first screen's gradient. */
    val covered: Boolean = false,
    val tickets: Int = 0,
) {
    /** The steps as they stand, the gate on screen first; null until read. */
    val plan: OnboardingPlan? get() = onboarding?.let { OnboardingPlan.of(it, passed, pinned) }

    /** Whether the walk has a step to put in front of the person. */
    val shows: Boolean get() = plan?.let { it.current != null && (!later || it.blocked) } ?: false
}

fun step(flow: OnboardingFlow, event: Event): Next = when (event) {
    is Event.Opened -> {
        val opened = flow.copy(
            joined = flow.joined || event.joined,
            passed = if (event.profiled) flow.passed + "profile" else flow.passed,
            screen = if (flow.screen is Screen.Leaving || flow.screen is Screen.Landing) Screen.Away else flow.screen,
        )
        settle(opened.copy(covered = opened.joined || opened.shows))
    }
    is Event.Read -> settle(flow.copy(onboarding = event.onboarding))
    is Event.Shown -> settle(flow.copy(top = event.top))
    is Event.Leave -> if (flow.screen != Screen.Walking) Next(flow) else leave(flow, event.gate)
    Event.Back -> when {
        flow.screen != Screen.Walking -> Next(flow)
        flow.plan?.previous != null -> settle(flow.copy(pinned = flow.plan?.previous))
        else -> step(flow, Event.Exit)
    }
    Event.Exit -> when {
        flow.screen != Screen.Walking -> Next(flow)
        flow.plan?.blocked == true -> Next(flow.copy(screen = Screen.Leaving))
        else -> settle(flow.copy(later = true, screen = Screen.Away))
    }
    is Event.Completed -> {
        val finishing = flow.screen as? Screen.Finishing
        if (finishing?.ticket != event.ticket) {
            Next(flow)
        } else {
            val landing = event.agent?.takeIf { finishing.lands }
            settle(flow.copy(screen = landing?.let(Screen::Landing) ?: Screen.Away, pinned = null, joined = false, covered = flow.covered && landing != null))
        }
    }
    // The cover stays until the conversation is in place ([Event.Settled]).
    Event.Landed -> Next(if (flow.screen is Screen.Landing) flow.copy(screen = Screen.Away) else flow)
    // A join's landing under the cover is answered within its limit: the cover waits for it.
    Event.Settled -> if ((flow.screen as? Screen.Finishing)?.walked == false) Next(flow) else Next(flow.copy(covered = false))
}

/** [gate] left behind: the next step, or the end of the walk with the last one held on screen. */
private fun leave(flow: OnboardingFlow, gate: String): Next {
    val left = flow.copy(passed = flow.passed + gate, pinned = flow.pinned.takeUnless { it == gate })
    if (left.plan?.current != null) return settle(left)
    return finish(left.copy(pinned = flow.pinned), lands = left.joined || left.passed.isNotEmpty(), walked = true)
}

private fun finish(flow: OnboardingFlow, lands: Boolean, walked: Boolean): Next {
    // A server without gates has nothing to complete, and lands no one.
    if (flow.onboarding?.legacy == true) return Next(flow.copy(screen = Screen.Away, pinned = null, joined = false, completed = true, covered = false))
    val ticket = flow.tickets + 1
    return Next(flow.copy(screen = Screen.Finishing(ticket, lands, walked), completed = true, tickets = ticket), listOf(Effect.Complete(ticket, lands)))
}

/** What the flow does now that it knows more: the screen the server's answer and the stack call for. */
private fun settle(flow: OnboardingFlow): Next {
    val plan = flow.plan ?: return Next(flow)
    return when (flow.screen) {
        Screen.Walking -> {
            val gate = plan.current ?: return finish(flow, lands = flow.joined || flow.passed.isNotEmpty(), walked = true)
            Next(flow.copy(pinned = gate.id))
        }
        Screen.Away -> when {
            // Over home, or the walk still on top from before (a restore): it opens, or stays.
            flow.top != Top.Other && flow.shows -> Next(flow.copy(screen = Screen.Walking, pinned = plan.current?.id))
            flow.top != Top.Home -> Next(flow)
            plan.current == null && flow.joined -> finish(flow, lands = true, walked = false)
            // Nothing a phone shows is left, yet it isn't finished (what is done on a computer): completed once, quietly.
            plan.current == null && !flow.completed && flow.onboarding?.finished == false -> {
                val ticket = flow.tickets + 1
                Next(flow.copy(completed = true, covered = false, tickets = ticket), listOf(Effect.Complete(ticket, lands = false)))
            }
            else -> Next(flow.copy(covered = false))
        }
        else -> Next(flow)
    }
}
