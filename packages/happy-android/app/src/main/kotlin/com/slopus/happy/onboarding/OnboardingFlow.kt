package com.slopus.happy.onboarding

/** One flow per connection. See docs/onboarding-flow.md for the transitions and replay format. */
enum class Top { Home, Walk, Other }

sealed interface Screen {
    data object Away : Screen
    data object Walking : Screen
    data class Finishing(val ticket: Int) : Screen
    data class Landing(val agent: String) : Screen
    /**
     * The walk's last page: what the Chief of Staff is, its Start sending the first prompt
     * ([CloudOnboarding.introducesChief]). Shown after completing, and over home again while
     * onboarding is finished and that prompt is still unsent.
     */
    data object Intro : Screen
}

sealed interface Event {
    /**
     * [resumed]: this phone left a walk under way here ([CloudOnboardingMarks.walking]),
     * so home is covered before the gates are read. [chatted]: its onboarding chat was just completed here
     * ([OnboardingFlow.chatted]).
     */
    data class Opened(val joined: Boolean = false, val profiled: Boolean = false, val resumed: Boolean = false, val chatted: Boolean = false) : Event
    data class Read(val onboarding: CloudOnboarding, val retryPair: Boolean = false) : Event
    data class Shown(val top: Top) : Event
    data class Leave(val gate: String) : Event
    data object Exit : Event
    /** [intro]: the server finished without starting the Chief of Staff (`chiefStarted: false`). */
    data class Completed(val ticket: Int, val agent: String?, val intro: Boolean = false) : Event
    /** The intro's Start sent the Chief of Staff its first prompt: land in [agent]. */
    data class Started(val agent: String) : Event
    data object Landed : Event
    data object Settled : Event
    /**
     * From the chat ([OnboardingFlow.chatted]): its cover's time is up, or the Chief of Staff's first prompt didn't go.
     * What is there shows: the intro, with its Start, comes under the cover first.
     */
    data object Unchat : Event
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
    /**
     * Set up in Happy Cloud's onboarding chat, just completed here: home stays under the chat's gradient from its
     * first frame until the Chief of Staff's conversation is there under it (Kirill, 2026-12-19: "flickers to chief
     * of staff screen"). Only a step shows before; never home, nor the intro unless its first prompt fails to go.
     */
    val chatted: Boolean = false,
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
     * From the chat, the Chief of Staff's first prompt owed: it goes at once under the cover, with no intro page
     * between; a failure shows the intro ([Event.Unchat]).
     */
    val startsChief get() = chatted && covered && screen == Screen.Intro

    /** A page of the walk is on screen: a step, or the Chief of Staff's intro after it. */
    val stepping get() = walking || screen == Screen.Intro && !startsChief

    /**
     * Whether a walk is under way, for the next launch to cover home: true
     * while a step, its completion or the Chief of Staff's intro shows, false once it has landed or the
     * gates read leave nothing to walk, null while that isn't known.
     */
    val walks: Boolean? get() = when (screen) {
        Screen.Walking, is Screen.Finishing, Screen.Intro -> true
        is Screen.Landing -> false
        // The intro closed with back is still owed: the next launch covers home for it too.
        Screen.Away -> if (onboarding != null && plan?.current == null && !onboarding.introducesChief) false else null
    }
}

fun step(flow: OnboardingFlow, event: Event): Next = with(flow) {
    when (event) {
        is Event.Opened -> {
            val opened = copy(
                joined = joined || event.joined,
                passed = if (event.profiled) passed + "profile" else passed,
                closed = false,
                chatted = chatted || event.chatted,
            )
            // Nothing read yet: a walk left under way here covers home until the gates say otherwise.
            val shows = opened.plan?.let { it.current != null && (!later || it.blocked) || opened.onboarding?.introducesChief == true } ?: event.resumed
            opened.copy(covered = opened.joined || opened.chatted || shows).settle()
        }
        is Event.Read -> {
            val answer = event.onboarding
            // A revoked grant or newly blocking inference invalidates both an old deferral and a pairing skip.
            val prior = onboarding?.desktopHandoff
            val handoff = answer.desktopHandoff
            val retry = handoff?.state == DesktopHandoff.State.None &&
                (prior?.waiting == true || handoff.required && prior?.required == false)
            val read = if (retry) copy(passed = passed - "inference" - OnboardingGate.CONTINUE_ON_COMPUTER, closed = false, later = false) else this
            // The first prompt went from elsewhere, or a step came back: the intro is no longer the page.
            val intro = if (read.screen == Screen.Intro && !answer.introducesChief) read.copy(screen = Screen.Away) else read
            intro.copy(onboarding = answer).settle(retryPair = event.retryPair)
        }
        is Event.Shown -> copy(top = event.top).settle()
        is Event.Leave -> if (screen != Screen.Walking || pinned != event.gate ||
            event.gate == OnboardingGate.CONTINUE_ON_COMPUTER && onboarding?.desktopHandoff?.required == true) Next(this)
            else copy(passed = passed + event.gate, pinned = null).settle(last = event.gate)
        // Back from the intro closes it onto home until the server is opened again.
        Event.Exit -> if (screen == Screen.Intro) Next(copy(screen = Screen.Away, closed = true, covered = false, chatted = false))
            else if (screen != Screen.Walking) Next(this)
            else Next(copy(screen = Screen.Away, pinned = null, later = true, closed = plan?.blocked == true, joined = false, covered = false, chatted = false))
        is Event.Completed -> {
            if (screen != Screen.Finishing(event.ticket)) return Next(this)
            val landing = if (event.intro) Screen.Intro else event.agent?.let(Screen::Landing)
            // Nowhere to land, yet the first prompt is owed (the server's own finish was read meanwhile): still from the chat.
            val goesOn = landing != null || onboarding?.introducesChief == true
            copy(screen = landing ?: Screen.Away, joined = false, pinned = null, covered = covered && goesOn, chatted = chatted && goesOn).settle()
        }
        is Event.Started -> {
            // Sent: no later read of the older answer brings the intro back.
            val started = onboarding?.let { answer -> answer.copy(chiefOfStaff = answer.chiefOfStaff?.copy(started = true)) }
            Next(copy(onboarding = started, screen = if (screen == Screen.Intro) Screen.Landing(event.agent) else screen))
        }
        // In the Chief of Staff: the chat's cover goes once it is drawn ([Event.Settled]).
        Event.Landed -> Next(if (screen is Screen.Landing) copy(screen = Screen.Away, chatted = false) else this)
        // From the chat, only a step takes the cover off before the landing.
        Event.Settled -> Next(if (screen is Screen.Finishing && !walking || chatted && !walking) this else copy(covered = false))
        Event.Unchat -> Next(copy(chatted = false, covered = covered && (screen == Screen.Intro || screen is Screen.Finishing && !walking)))
    }
}

/** Reconcile the server's gates with the walk. Hold the last step while completing. */
private fun OnboardingFlow.settle(last: String? = pinned, retryPair: Boolean = false): Next {
    // Source waits through provider changes, including `finished`. Only None permits the phone
    // to walk or complete. A durable completion also retires old joins and pins on restart.
    if (onboarding?.continueOnDesktop == true) {
        return Next(copy(screen = Screen.Away, pinned = null, joined = false, covered = false, chatted = false))
    }
    val handoff = onboarding?.desktopHandoff
    if (handoff != null && handoff.state != DesktopHandoff.State.None) {
        if (screen is Screen.Landing || screen == Screen.Intro || screen is Screen.Finishing && handoff.state == DesktopHandoff.State.Complete) return Next(this)
        // The onboarding chat's end finishes onboarding on the server, which answers Complete from then on and leaves the
        // Chief of Staff's first prompt to the client: owed as after a walk, with nothing for this phone to complete.
        if (handoff.state == DesktopHandoff.State.Complete && onboarding.introducesChief && !closed) {
            if (screen == Screen.Away && top == Top.Other) return Next(this)
            return Next(copy(screen = Screen.Intro, pinned = null, joined = false, covered = covered || chatted))
        }
        return Next(copy(screen = Screen.Away, pinned = null, joined = false, covered = false, chatted = false))
    }
    if (screen != Screen.Away && screen != Screen.Walking) return Next(this)
    val plan = plan ?: return Next(this)
    if (screen == Screen.Away && top == Top.Other) return Next(this)
    val away = copy(screen = Screen.Away, pinned = null, covered = false, joined = false, chatted = false)
    // The approving phone can die between delivery and leaving its last step. A fresh proof of
    // redemption on this sign-in lets it recover without showing the walk or replaying a landing.
    if (onboarding?.canFinishPair == true) {
        if (tickets != 0 && !retryPair) return Next(away)
        val ticket = tickets + 1
        val next = if (screen == Screen.Walking) copy(screen = Screen.Finishing(ticket)) else away
        return Next(next.copy(tickets = ticket), Complete(ticket))
    }
    if (plan.current != null) {
        if (screen == Screen.Away && (closed || later && !plan.blocked)) return Next(copy(covered = false, chatted = false))
        return Next(copy(screen = Screen.Walking, pinned = plan.current.id))
    }
    // Finished here or elsewhere, the first prompt still unsent: the intro, unless it was closed.
    if (screen == Screen.Away && !joined && onboarding?.introducesChief == true) {
        return Next(if (closed) copy(covered = false, chatted = false) else copy(screen = Screen.Intro, pinned = null))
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
