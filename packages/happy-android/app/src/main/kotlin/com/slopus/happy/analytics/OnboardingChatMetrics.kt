package com.slopus.happy.analytics

import android.os.SystemClock
import com.slopus.happy.analytics.AnalyticsEvent.ChatAsked
import com.slopus.happy.analytics.AnalyticsEvent.ChatCompleted
import com.slopus.happy.analytics.AnalyticsEvent.ChatFailed
import com.slopus.happy.analytics.AnalyticsEvent.ChatPromptAnswered
import com.slopus.happy.analytics.AnalyticsEvent.ChatPromptShown
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.OnboardingChatException
import com.slopus.happy.ui.connection.ChatProblem
import com.slopus.happy.ui.connection.OnboardingChatState
import com.slopus.happy.ui.connection.PendingChatMessage
import com.slopus.happy.ui.connection.SKIP_STEP
import com.slopus.happy.ui.connection.SetupStepCard
import com.slopus.happy.ui.connection.shownInput
import com.slopus.happy.ui.connection.textShown

/**
 * One server's signup chat (step `interview`) as analytics tells it: each
 * prompt shown, each answer the server took from this phone, what stopped
 * it, and Complete. Kept with the chat's model
 * ([com.slopus.happy.ui.connection.OnboardingChatModel]), so a rotation, a
 * page over the chat, a new read or the background tells nothing again;
 * one opening of the chat lasts until the person leaves it ([left]).
 *
 * Nothing the agent or the person wrote is kept or told: a prompt is known
 * by the agent item it awaits, in memory only, and goes as its kind, counts
 * and the catalog's own words. Kept only while analytics is on, under the
 * generation it began in. Called on the main thread.
 */
internal class OnboardingChatMetrics(
    private val clock: () -> Long = SystemClock::elapsedRealtime,
    private val generation: () -> Long? = Analytics::generation,
    private val record: (AnalyticsEvent) -> Unit = { Analytics.record(it, AnalyticsAccount.HappyCloud(null, null, null)) },
) {
    /** A prompt shown in this opening, when, and its options' ids: compared here, never told. */
    private class Asked(val said: ChatAsked, val at: Long, val options: List<String>)

    /** An answer on its way: to which prompt, and when the person gave it. */
    private class Sending(val asked: Asked?, val answer: PendingChatMessage, val at: Long)

    private inner class Opening(val generation: Long) {
        val surface = this@OnboardingChatMetrics.surface()
        val requested = clock()
        var arrived: Long? = null
        var avatar: InterviewAvatar? = null
        var answered: Long? = null
        val asked = LinkedHashMap<String, Asked>()
        /** The steps answered outside the chat's model ([stepAnswered]), by item. */
        val steps = HashSet<String>()
        /** What the page says is stopped now, and which of it was refused rather than still tried. */
        val failing = HashSet<ChatFailedAction>()
        val refused = HashSet<ChatFailedAction>()
        var sending: Sending? = null
    }

    /** Where the sign-in this chat is part of began, read once as the chat opens. */
    var surface: () -> OnboardingSurface = { OnboardingSurface.FirstLaunch }

    private var opening: Opening? = null
    private val errors = HashMap<ChatFailedAction, ErrorCode>()
    private var completed = false

    /** The opening under way; what began before analytics went off is forgotten. */
    private fun now(): Opening? {
        val open = opening ?: return null
        if (open.generation == generation()) return open
        opening = null
        return null
    }

    /** The chat came on screen and asks the server: the opening, unless it is still the last one. */
    fun opened() {
        if (now() == null) generation()?.let { opening = Opening(it) }
    }

    /** The person left the chat: opened again, it is a new opening. */
    fun left() {
        opening = null
        errors.clear()
    }

    /** The chat as it is on screen, in front: [card] the setup step's card the agent waits on, if one is drawn. */
    fun showing(state: OnboardingChatState, card: SetupStepCard?, connecting: Throwable?) {
        val open = now() ?: return
        open.avatar = state.avatar?.metric() ?: open.avatar
        if (state.items.isNotEmpty() && open.arrived == null) open.arrived = clock()
        failures(open, state, card, connecting)
        val key = (if (state.status == ChatStatus.Completable) COMPLETE else state.awaiting) ?: return
        if (state.items.isEmpty() || key in open.asked) return
        val index = open.asked.size + 1
        val said = asked(state, card, index) ?: return
        val at = clock()
        val since = open.answered ?: open.requested.takeIf { index == 1 }
        open.asked[key] = Asked(said, at, (state.shownInput as? ChatInput.Options)?.options.orEmpty().map { it.id })
        record(ChatPromptShown(said, since?.let { DurationBucket.of(at - it) }, open.surface, open.avatar))
    }

    /** What [state] asks on screen now, or null when it asks nothing. */
    private fun asked(state: OnboardingChatState, card: SetupStepCard?, index: Int): ChatAsked? {
        if (state.pending != null) return null
        if (state.status == ChatStatus.Completable) return ChatAsked(ChatPrompt.Complete, index)
        val topic = ChatTopic.of(state.topic)
        return when (val input = state.shownInput) {
            is ChatInput.Options -> ChatAsked(ChatPrompt.Options, index, topic, optionCount = input.options.size, isMultiple = input.multiple, hasText = state.textShown)
            is ChatInput.Theme -> ChatAsked(ChatPrompt.Theme, index, topic)
            // A step over already when it was offered (this phone is the mobile app) asks nothing.
            is ChatInput.Step -> ChatAsked(ChatPrompt.Step, index, step = ChatStep.of(input.step), focus = ChatFocus.of(input.focus)).takeIf { card?.open != false }
            // The field alone: the agent's question, or offered on a wait that stalled.
            is ChatInput.Text, ChatInput.None -> ChatAsked(ChatPrompt.Text, index, topic).takeIf { state.textShown }
        }
    }

    /** The person gave [answer] now; told once the server took it ([accepted], [settled]). */
    fun answering(answer: PendingChatMessage) {
        val open = now() ?: return
        open.sending = Sending(open.asked[answer.replyTo], answer, clock())
    }

    /** The server took the answer on its way. */
    fun accepted() {
        val open = now() ?: return
        val sent = open.sending ?: return
        open.sending = null
        open.answered = sent.at
        val asked = sent.asked ?: return
        when (val message = sent.answer.message) {
            is ChatMessage.Step -> answered(open, asked, ChatHow.StepDone, sent.at)
            is ChatMessage.Text -> answered(open, asked, ChatHow.Text, sent.at)
            is ChatMessage.Options -> answered(open, asked, ChatHow.Options, sent.at, picked = message.ids.size)
            is ChatMessage.Option -> when (asked.said.prompt) {
                ChatPrompt.Step -> answered(open, asked, if (message.id == SKIP_STEP) ChatHow.StepSkipped else ChatHow.Option, sent.at, message.id)
                ChatPrompt.Theme -> answered(open, asked, ChatHow.Theme, sent.at, message.id)
                else -> answered(open, asked, ChatHow.Option, sent.at, message.id)
            }
        }
    }

    /** The answer on its way is over without the server's word on it: taken when [items] have it as this phone gave it. */
    fun settled(items: List<ChatItem>) {
        val sent = now()?.sending ?: return
        if (landed(sent.answer, items)) accepted() else dropped()
    }

    /** The server moved past the answer on its way, or refused it. */
    fun dropped() {
        opening?.sending = null
    }

    /**
     * The card of [item] was answered by the phone itself outside the chat
     * (the notifications step, as Android decided at [at]): once.
     */
    fun stepAnswered(item: String, done: Boolean, at: Long) {
        val open = now() ?: return
        val asked = open.asked[item]?.takeIf { it.said.prompt == ChatPrompt.Step } ?: return
        // An answer from before the card was shown in this opening is not to it.
        if (at < asked.at || !open.steps.add(item)) return
        open.answered = at
        answered(open, asked, if (done) ChatHow.StepDone else ChatHow.StepSkipped, at)
    }

    private fun answered(open: Opening, asked: Asked, how: ChatHow, at: Long, option: String? = null, picked: Int? = null) {
        if (asked.said.prompt == ChatPrompt.Complete) return
        record(
            ChatPromptAnswered(
                asked.said, how, DurationBucket.of((at - asked.at).coerceAtLeast(0)), open.surface, open.avatar,
                answer = option?.takeIf { how == ChatHow.Option }?.let(ChatAnswer::of),
                optionIndex = option?.let(asked.options::indexOf)?.takeIf { it >= 0 }?.plus(1),
                pickedCount = picked,
                theme = option?.takeIf { how == ChatHow.Theme }?.let(ChatTheme::of),
            ),
        )
    }

    /** A try at [action] failed; the page says so only later, if at all. */
    fun failing(action: ChatFailedAction, error: Throwable) {
        errors[action] = error(error)
    }

    /** Complete, pressed here or finished by the instructions screen, went through: once per chat. */
    fun completed() {
        val open = now() ?: return
        if (completed) return
        completed = true
        record(ChatCompleted(DurationBucket.of(clock() - (open.arrived ?: open.requested)), open.asked.size, open.surface, open.avatar))
    }

    /** Each thing the page says stops the chat: told as it is first said, and again only once it has gone. */
    private fun failures(open: Opening, state: OnboardingChatState, card: SetupStepCard?, connecting: Throwable?) {
        val refused = when (state.problem) {
            null -> null
            ChatProblem.Read -> ChatFailedAction.Read
            ChatProblem.Complete -> ChatFailedAction.Complete
            else -> ChatFailedAction.Answer
        }
        tried(open, state, ChatFailedAction.Read, refused, trying = false)
        tried(open, state, ChatFailedAction.Answer, refused, trying = state.pending != null)
        tried(open, state, ChatFailedAction.Complete, refused, trying = state.completing)
        if (connecting != null) failing(ChatFailedAction.Connect, connecting)
        follow(open, state, ChatFailedAction.Connect, card != null && card.open && card.trouble, card?.acts == true)
        follow(open, state, ChatFailedAction.AgentStalled, state.stalled, !state.stalled)
    }

    /**
     * [action] is stopped once refused, or while [trying] once the page says "Reconnecting…", until it went through:
     * coming back from the background, which takes the words away, is the same failure. Tried again after a refusal,
     * a new one.
     */
    private fun tried(open: Opening, state: OnboardingChatState, action: ChatFailedAction, refused: ChatFailedAction?, trying: Boolean) {
        val gone = refused != action && (!trying || action in open.refused)
        if (refused == action) open.refused += action else open.refused -= action
        if (gone) open.failing -= action
        follow(open, state, action, said = refused == action || trying && state.reconnecting, gone = false)
    }

    private fun follow(open: Opening, state: OnboardingChatState, action: ChatFailedAction, said: Boolean, gone: Boolean) {
        if (gone) {
            open.failing -= action
            return
        }
        if (!said || !open.failing.add(action)) return
        val asked = open.asked[if (state.status == ChatStatus.Completable) COMPLETE else state.pending?.replyTo ?: state.awaiting]?.said
        // "Reconnecting…" under an answer may be the reads', which fail beside it.
        val error = errors[action] ?: errors[ChatFailedAction.Read].takeIf { action == ChatFailedAction.Answer }
        record(
            ChatFailed(
                action, if (action == ChatFailedAction.AgentStalled) null else error ?: ErrorCode.Unknown,
                open.surface, open.avatar, asked?.prompt, asked?.step,
            ),
        )
        errors -= action
    }

    companion object {
        /** Complete's place among the prompts, beside the agent items' ids. */
        private const val COMPLETE = "complete"

        /** Whether [items] hold [answer] as this phone gave it. */
        private fun landed(answer: PendingChatMessage, items: List<ChatItem>): Boolean = items.any { item ->
            item.role == ChatRole.User && item.replyTo == answer.replyTo && when (val message = answer.message) {
                is ChatMessage.Step -> item.step?.id == message.id && item.step?.skipped == false
                is ChatMessage.Text -> item.step == null && item.text == message.text
                is ChatMessage.Option -> item.optionId == message.id || message.id == SKIP_STEP && item.step?.skipped == true
                is ChatMessage.Options -> item.optionIds.toSet() == message.ids.toSet()
            }
        }

        /** Why a call of the chat failed, as `error_shown`'s code. */
        fun error(error: Throwable): ErrorCode = when (error) {
            is OnboardingChatException -> when (error.reason) {
                OnboardingChatException.Reason.Unavailable -> ErrorCode.Conflict
                OnboardingChatException.Reason.UnknownMessage -> ErrorCode.NotFound
                OnboardingChatException.Reason.InvalidAnswer -> ErrorCode.Refused
                OnboardingChatException.Reason.TooLarge -> ErrorCode.TooLarge
                OnboardingChatException.Reason.Limited -> ErrorCode.RateLimited
            }
            is CloudException -> when (error.reason) {
                // No cause: the server answered, with a 5xx.
                CloudException.Reason.Unreachable -> error.cause?.let(AnalyticsReasons::error) ?: ErrorCode.ServerError
                CloudException.Reason.SignInRequired -> ErrorCode.Unauthorized
                CloudException.Reason.NotFound -> ErrorCode.NotFound
                CloudException.Reason.Taken -> ErrorCode.Conflict
                CloudException.Reason.Invalid, CloudException.Reason.Limit -> ErrorCode.Refused
                CloudException.Reason.Failed -> ErrorCode.Unknown
            }
            else -> AnalyticsReasons.error(error)
        }
    }
}
