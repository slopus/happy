package com.slopus.happy.ui.connection

import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatLook
import com.slopus.happy.connection.ChatRole
import kotlinx.coroutines.flow.StateFlow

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
    /** Something here can do the step; false, its actions show dimmed. */
    val acts: Boolean = true,
) {
    enum class Kind { Computer, Inference, GitHub, GitLab, Plugins, Teammates, Other }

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
    }

    val kind: Kind
        get() = when {
            step == "computer" -> Kind.Computer
            step == "inference" -> Kind.Inference
            step == "plugins" && focus == "github" -> Kind.GitHub
            step == "plugins" && focus == "gitlab" -> Kind.GitLab
            step == "plugins" -> Kind.Plugins
            step == "teammates" -> Kind.Teammates
            else -> Kind.Other
        }

    /** Still the person's to do or skip. */
    val open: Boolean get() = phase == Phase.Pending || phase == Phase.Working || phase == Phase.Waiting

    /** Its place in [SetupStepHost.live]: a card narrowed to one plugin follows that plugin. */
    val key: String get() = focus?.let { "$step:$it" } ?: step
}

/**
 * A step as the phone itself knows it between the chat's reads: what the
 * person started here, and what they approved and the server hasn't said yet.
 */
data class SetupStepLive(val phase: SetupStepCard.Phase = SetupStepCard.Phase.Pending, val required: Boolean = false)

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
 * A card's phase is its step's, not its message's: the chat's own item for
 * the step ([ChatItem.step], after the card) settles it, and until then
 * [live] says what the phone knows. So a step offered twice (the person
 * asked something in between) shows the same on both cards, and neither
 * changes size.
 */
fun setupCards(items: List<ChatItem>, live: Map<String, SetupStepLive> = emptyMap(), acts: Boolean = true): Map<String, SetupStepCard> {
    val cards = LinkedHashMap<String, SetupStepCard>()
    items.forEachIndexed { index, item ->
        val step = item.offersStep?.takeIf { item.role == ChatRole.Agent } ?: return@forEachIndexed
        val known = item.offersFocus?.let { live["$step:$it"] } ?: live[step]
        val result = items.subList(index + 1, items.size).firstOrNull { it.role == ChatRole.User && it.step?.id == step }
        val phase = when {
            result?.step == null -> known?.phase ?: SetupStepCard.Phase.Pending
            result.step.skipped -> SetupStepCard.Phase.Skipped
            else -> SetupStepCard.Phase.Done(result.text)
        }
        cards[item.id] = SetupStepCard(item.id, step, item.offersFocus, phase, known?.required ?: false, acts)
    }
    return cards
}

/**
 * What the chat's cards and its theme input need of the app: the steps as
 * the phone knows them, their actions, and the look shown and kept. The
 * app's is [CloudSetupSteps]; a fixture's plays a script.
 */
interface SetupStepHost {
    /** By gate id, and `gate:focus` for one plugin of the plugins step. */
    val live: StateFlow<Map<String, SetupStepLive>>

    /** False until something here can do a step (the phone signed in to the chat's server): the cards' actions show dimmed. */
    val acts: StateFlow<Boolean>

    /** The look on now ([ChatLook.id]): the one the theme input rings. */
    val look: StateFlow<String>

    /**
     * The chat has something for the host to do, a step's card or the theme input: it gets ready (the app's signs
     * the phone in to the chat's server). Never called for a server before the steps, whose chat stays as it was.
     */
    fun wake() {}

    fun perform(action: SetupStepAction, card: SetupStepCard)

    /** Shows [look] at once, on this phone alone: the picker's try. */
    fun show(look: ChatLook)

    /** Keeps [look] as the account's synced theme setting (`ui.theme`), so every device follows. */
    fun keep(look: ChatLook)
}
