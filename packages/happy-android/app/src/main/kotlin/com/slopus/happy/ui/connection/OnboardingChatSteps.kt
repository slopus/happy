package com.slopus.happy.ui.connection

import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.StepCopy
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.emptyFlow

/*
 * The onboarding chat's setup steps (happy-cluster docs/onboarding-chat.md,
 * "Setup steps"): an agent item may offer one onboarding gate's card. The
 * card stays with that item for good and turns into its finished state
 * where it is; the chat's own item saying what the step came to is never a
 * bubble of its own.
 */

/** One setup step's card under the agent item that offered it. */
data class SetupStepCard(
    /** The agent item it belongs to. */
    val item: String,
    /** The gate's id, as `/v0/onboarding` names it. */
    val step: String,
    val focus: String? = null,
    val phase: Phase = Phase.Pending,
    /** A required step has no Skip. */
    val required: Boolean = false,
    /** Something here can do the step; false, the phone is still getting ready for it (its action spins), or failed to ([trouble]). */
    val acts: Boolean = true,
    /** Getting ready failed: the card says so, and its action is Try again. */
    val trouble: Boolean = false,
    /** What the step is about, where the phone knows it: the computer approved. */
    val subject: String? = null,
    /** The computer approved has signed in and is joining. */
    val linking: Boolean = false,
    /** The AI step: what a look at the person's own computers found to import, each with its Import. */
    val found: List<FoundSignIn> = emptyList(),
    /** The agent's own words for it (`offers_copy`), each over the app's own. */
    val custom: StepCopy? = null,
) {
    enum class Kind { Computer, Inference, GitHub, GitLab, Plugins, Teammates, Profile, MobileApp, Notifications, Card, Credit, Other }

    /** Where the step stands. Every phase draws in the same frame. */
    sealed interface Phase {
        data object Pending : Phase

        /** The person started it: the browser is open, the link is being made. */
        data object Working : Phase

        /** The person did their part (approved the computer's sign-in): done once the server sees the rest. */
        data object Waiting : Phase

        /** Finished, with what it came to (`Connected GitHub (sam)`). */
        data class Done(val label: String = "") : Phase

        data object Skipped : Phase

        /**
         * Offered again further down before it came to anything: this card is the earlier one, and says so.
         * It never turns into a result.
         */
        data object Continued : Phase
    }

    val kind: Kind
        get() = when {
            step == "computer" -> Kind.Computer
            step == "inference" -> Kind.Inference
            step == "plugins" && focus == "github" -> Kind.GitHub
            step == "plugins" && focus == "gitlab" -> Kind.GitLab
            step == "plugins" -> Kind.Plugins
            step == "teammates" -> Kind.Teammates
            step == "profile" -> Kind.Profile
            step == "mobileApp" -> Kind.MobileApp
            step == "notifications" -> Kind.Notifications
            step == "paymentMethod" -> Kind.Card
            step == "payment" -> Kind.Credit
            else -> Kind.Other
        }

    /** Still the person's to do or skip. */
    val open: Boolean get() = phase == Phase.Pending || phase == Phase.Working || phase == Phase.Waiting

    /**
     * The AI step narrowed to one provider (`offers_focus` `claude` or `chatgpt`), as Desktop does: that provider
     * first, its Import as the card's action where a computer of the person's has it, else its sign-in. Any other
     * focus is none.
     */
    val aiFocus: String? get() = focus?.takeIf { kind == Kind.Inference && it in AI_FOCUSES }

    /** The found sign-in the card's own action imports: the focused provider's, where one can be imported. */
    val focusedFound: FoundSignIn?
        get() = aiFocus?.let { focus ->
            found.firstOrNull { it.service == AI_FOCUSES[focus] && (it.state == FoundSignIn.State.Ready || it.state is FoundSignIn.State.Failed || it.state == FoundSignIn.State.Importing) }
        }

    /** Its place in [SetupStepHost.live]: a card narrowed to one plugin follows that plugin. */
    val key: String get() = focus?.let { "$step:$it" } ?: step
}

/**
 * A step as the phone itself knows it between the chat's reads: what the
 * person started here, and what they approved and the server hasn't said yet.
 */
data class SetupStepLive(
    val phase: SetupStepCard.Phase = SetupStepCard.Phase.Pending,
    val required: Boolean = false,
    /** The computer approved here, by name. */
    val subject: String? = null,
    /** The computer approved here has signed in and is joining. */
    val linking: Boolean = false,
    /** The AI step: what was found on the person's own computers ([SetupStepCard.found]). */
    val found: List<FoundSignIn> = emptyList(),
)

/**
 * One row of the AI step's card for a computer of the person's own (Kirill, 2026-12-19: every card is approvable
 * from the phone as on Desktop): a sign-in or key found there, "Claude Max on MacBook", imported with a tap; or, for
 * the computer itself, that it is being looked on, or that nothing was found there. The computer does the import, so
 * nothing secret passes through the phone.
 */
data class FoundSignIn(
    /** `computerId/itemId`; the computer's own id for its [State.Looking] and [State.NoneFound] rows. */
    val id: String,
    /** The computer's name, where it has one. */
    val computer: String?,
    val state: State,
    /** As the runner names its vendor: `claude-code`, `codex`, `openai`, … */
    val provider: String = "",
    /** "Claude", "ChatGPT". */
    val service: String = "",
    /** A subscription's plan, such as `max`. */
    val plan: String? = null,
    /** A key, not a sign-in to a plan. */
    val key: Boolean = false,
) {
    sealed interface State {
        data object Looking : State
        data object NoneFound : State
        data object Ready : State
        data object Importing : State
        data object Imported : State
        data class Failed(val message: String?) : State
    }
}

/** The AI step's focuses, each with the service its finds are named by (`data.found`'s `service`). */
internal val AI_FOCUSES = mapOf("claude" to "Claude", "chatgpt" to "ChatGPT")

/** What a card's controls ask for. */
enum class SetupStepAction {
    /** The step's own action: scan, sign in, connect, share. */
    Primary,

    /** The other ways to do it (the AI step's other providers). */
    More,
    Skip,

    /** Stop what [Primary] started. */
    Cancel,
}

/**
 * The cards of [items], by the agent item each belongs to.
 *
 * A card follows what comes after it for its step: the chat's own item for
 * the step ([ChatItem.step]) settles it with what the step came to. The
 * step offered again before that (the person asked something in between)
 * leaves the earlier card [SetupStepCard.Phase.Continued], for good: one
 * card of a step is live at a time, the newest, and only it follows [live]
 * (what the phone knows) and shows the result. No card changes size for
 * any of it.
 */
fun setupCards(
    items: List<ChatItem>,
    live: Map<String, SetupStepLive> = emptyMap(),
    acts: Boolean = true,
    trouble: Boolean = false,
    /** The item the agent waits on ([OnboardingChatState.awaiting]). */
    awaiting: String? = null,
): Map<String, SetupStepCard> {
    val cards = LinkedHashMap<String, SetupStepCard>()
    items.forEachIndexed { index, item ->
        val step = item.offersStep?.takeIf { item.role == ChatRole.Agent } ?: return@forEachIndexed
        val heard = item.offersFocus?.let { live["$step:$it"] } ?: live[step]
        // The step offered again after it was skipped (the AI step, notifications): the server opens its gate again as
        // it serves this card, so a skip still heard belongs to the earlier card, not this one.
        val again = item.id == awaiting && items.subList(0, index).any { it.role == ChatRole.Agent && it.offersStep == step }
        val known = heard?.takeUnless { again && it.phase == SetupStepCard.Phase.Skipped }
        // What comes first after it: the step's result, or the step offered again.
        val next = items.subList(index + 1, items.size).firstOrNull {
            (it.role == ChatRole.User && it.step?.id == step) || (it.role == ChatRole.Agent && it.offersStep == step)
        }
        val phase = when {
            next == null -> known?.phase ?: SetupStepCard.Phase.Pending
            next.role == ChatRole.Agent -> SetupStepCard.Phase.Continued
            next.step?.skipped == true -> SetupStepCard.Phase.Skipped
            else -> SetupStepCard.Phase.Done(next.text)
        }.let {
            // This phone is the app the mobileApp step asks for: done here, whatever the server has heard yet.
            if (step == "mobileApp" && (it == SetupStepCard.Phase.Pending || it == SetupStepCard.Phase.Working || it == SetupStepCard.Phase.Waiting)) SetupStepCard.Phase.Done() else it
        }.let {
            // Only one card or form is live, the one the agent waits on: a later one of any step or kind supersedes
            // this, which goes on below (Steve, 2026-12-21).
            val superseded = awaiting != null && awaiting != item.id && items.subList(index + 1, items.size).any { later -> later.id == awaiting }
            if (superseded && (it == SetupStepCard.Phase.Pending || it == SetupStepCard.Phase.Working)) SetupStepCard.Phase.Continued else it
        }
        val card = SetupStepCard(
            item.id, step, item.offersFocus, phase, known?.required ?: false, acts, trouble = trouble && !acts,
            subject = known?.subject, linking = known?.linking ?: false, found = known?.found.orEmpty(), custom = item.offersCopy,
        )
        // The focused provider's finds first; the others stay below.
        cards[item.id] = card.aiFocus?.let { focus -> card.copy(found = card.found.sortedBy { if (it.service == AI_FOCUSES[focus]) 0 else 1 }) } ?: card
    }
    return cards
}

/**
 * The steps of [this] that are over, each with whether it was skipped: what a step came to, and nothing of one still
 * open (pending, started here, waiting on the computer).
 */
fun Map<String, SetupStepLive>.settledSteps(): Map<String, Boolean> = buildMap {
    for ((key, step) in this@settledSteps) when (step.phase) {
        is SetupStepCard.Phase.Done -> put(key, false)
        SetupStepCard.Phase.Skipped -> put(key, true)
        else -> Unit
    }
}

/**
 * Calls [changed] once each time the server's word of the steps turns ([SetupStepHost.settled]): a step done or
 * skipped, here or on another device, or one open again. Never for what it says as this starts, nor on any timer.
 * The chat then reads again at once ([OnboardingChatModel.gateChanged]), as the server works the steps out only as a
 * read starts.
 */
suspend fun SetupStepHost.eachGateChange(changed: () -> Unit) {
    settled.drop(1).collect { changed() }
}

/**
 * What the chat's cards and its theme input need of the app: the steps as
 * the phone knows them, their actions, and the look shown and kept. The
 * app's is [CloudSetupSteps]; a fixture's plays a script.
 */
interface SetupStepHost {
    /** By gate id, and `gate:focus` for one plugin of the plugins step. */
    val live: StateFlow<Map<String, SetupStepLive>>

    /**
     * The steps the server itself says are over, by [live]'s keys, each with whether it was skipped: its word alone,
     * as this phone last read it, never what was only started here. Empty until it has said anything.
     */
    val settled: StateFlow<Map<String, Boolean>> get() = NothingSettled

    /** False until something here can do a step (the phone signed in to the chat's server): the cards' actions spin meanwhile. */
    val acts: StateFlow<Boolean>

    /** Getting ready failed (and is tried again by itself): the cards say so and offer [retry]. */
    val trouble: StateFlow<Boolean> get() = NoTrouble

    /** Why getting ready last failed, where something said; for analytics alone. */
    val troubleCause: Throwable? get() = null

    /**
     * The step cards this phone answered itself, outside the chat (the notifications step, once Android decided), by
     * agent item; for analytics alone.
     */
    val answeredHere: Flow<StepAnsweredHere> get() = emptyFlow()

    /** Try getting ready again now. */
    fun retry() {}

    /** The look on now ([ChatLook.id]): the one the theme input rings. */
    val look: StateFlow<String>

    /**
     * The chat has something for the host to do, a step's card or the theme input: it gets ready (the app's signs
     * the phone in to the chat's server). Never called for a server before the steps, whose chat stays as it was.
     */
    fun wake() {}

    fun perform(action: SetupStepAction, card: SetupStepCard)

    /** The AI step's card is offered: the person's own computers are looked on for sign-ins to import, once. */
    fun lookForSignIns() {}

    fun stopLookingForSignIns() {}

    /** A new notification card while Android has already decided. */
    fun notificationCard(item: String) {}

    /** Imports [found] from its computer. */
    fun import(found: FoundSignIn) {}

    /** Shows [look] at once, on this phone alone: the picker's try. */
    fun show(look: ChatLook)

    /** Keeps [look] as the account's synced theme setting (`ui.theme`), so every device follows. */
    fun keep(look: ChatLook)
}

/** The card of [item] answered by the phone itself at [at] (since boot): [done], or skipped. */
data class StepAnsweredHere(val item: String, val done: Boolean, val at: Long)

private val NoTrouble: StateFlow<Boolean> = MutableStateFlow(false)

/** A host with no server to say anything of the steps. */
private val NothingSettled: StateFlow<Map<String, Boolean>> = MutableStateFlow(emptyMap())

/** The option a setup step's card answers its item with when skipped: the chat records the skip and says so in the card. */
const val SKIP_STEP = "skip"
