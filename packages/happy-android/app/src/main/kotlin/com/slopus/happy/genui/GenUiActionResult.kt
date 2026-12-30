package com.slopus.happy.genui

import androidx.compose.runtime.Immutable
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** How a Gen UI action ended (happy-cluster API.md "Gen UI action results"), tagged by `type` on the wire. */
@Immutable
sealed interface ActionOutcome {
    data class Success(val secretId: String? = null) : ActionOutcome
    data object Failure : ActionOutcome
    data object Unknown : ActionOutcome
}

/** What an element shows once its action has a result. */
enum class GenUiMark { Done, Failed }

/**
 * The card an action sits in (happy-cluster API.md "Gen UI action
 * results"): a stored artifact version, the catalog's or a task's, or the inline card a tool call
 * showed and the server recorded (`request_secret`'s). Results, local
 * marks and submissions are keyed by it.
 */
@Immutable
sealed interface GenUiCard {
    data class Version(val source: ArtifactSource, val version: Int) : GenUiCard
    data class ToolCall(val agentId: String, val callId: String) : GenUiCard

    /** Where the card's elements are submitted. */
    fun actionsPath(escape: (String) -> String): String = when (this) {
        is Version -> "${source.route}/versions/$version/actions"
        is ToolCall -> "/v0/agents/${escape(agentId)}/tool-calls/${escape(callId)}/actions"
    }
}

/**
 * One element's action result, the same object in the actions route's
 * answer (`action`) and the message the origin agent is told with
 * (`metadata.genUiAction`). IDs and a display name only, never a value.
 */
@Immutable
data class GenUiActionResult(
    val card: GenUiCard,
    val element: String,
    /** The action's type: `plugin`, `cluster_secret` or `handbook_apply`. */
    val kind: String,
    /** The plugin's or the secret's name. */
    val title: String,
    /** When, in ms. */
    val at: Long,
    /** The message the origin agent was told with; null where none was. */
    val messageId: String?,
    val outcome: ActionOutcome,
) {
    /** Whether it is about [element] of [card]. */
    fun names(card: GenUiCard, element: String): Boolean = this.card == card && this.element == element

    val mark: GenUiMark?
        get() = when (outcome) {
            is ActionOutcome.Success -> GenUiMark.Done
            ActionOutcome.Failure -> GenUiMark.Failed
            ActionOutcome.Unknown -> null
        }

    companion object {
        const val PLUGIN = "plugin"
        const val CLUSTER_SECRET = "cluster_secret"
        const val HANDBOOK_APPLY = "handbook_apply"

        /** What names a card, one of them each time. */
        private val CARDS = listOf("artifactId", "taskArtifactId", "toolCall")

        /**
         * The one decoder: null where it isn't one (no card or element); an
         * outcome of an unknown type is [ActionOutcome.Unknown]. It names
         * exactly one card: a catalog artifact's `artifactId` and `version`, a
         * task's own `taskArtifactId` and `version`, or an inline card's
         * `toolCall: {agentId, callId}`. One that names more is nobody's.
         */
        fun parse(json: JsonElement?): GenUiActionResult? {
            val o = json.obj ?: return null
            val outcome = o["outcome"].obj
            val card = when (CARDS.singleOrNull { key -> o[key].let { it != null && it != JsonNull } }) {
                "toolCall" -> o["toolCall"].obj.let { call ->
                    GenUiCard.ToolCall(call?.get("agentId").str?.takeIf { it.isNotEmpty() } ?: return null, call?.get("callId").str?.takeIf { it.isNotEmpty() } ?: return null)
                }
                "artifactId" -> GenUiCard.Version(ArtifactSource.Catalog(o["artifactId"].str?.takeIf { it.isNotEmpty() } ?: return null), o["version"].num?.toInt() ?: return null)
                "taskArtifactId" -> GenUiCard.Version(ArtifactSource.Task(o["taskArtifactId"].str?.takeIf { it.isNotEmpty() } ?: return null), o["version"].num?.toInt() ?: return null)
                else -> return null
            }
            return GenUiActionResult(
                card = card,
                element = o["element"].str?.takeIf { it.isNotEmpty() } ?: return null,
                kind = o["kind"].str.orEmpty(),
                title = o["title"].str.orEmpty(),
                at = o["at"].num?.toLong() ?: 0,
                messageId = o["messageId"].str,
                outcome = when (outcome?.get("type").str) {
                    "success" -> ActionOutcome.Success(outcome?.get("secret").obj?.get("id").str)
                    "failure" -> ActionOutcome.Failure
                    else -> ActionOutcome.Unknown
                },
            )
        }

        /**
         * What [element] of [card] shows: the newest by
         * [at] of the origin chat's loaded [messages], including its pending
         * message, and [local] (a refusal, or an in-flight result without a chat).
         * An unknown outcome participates in the join and can clear an older mark.
         */
        fun current(
            card: GenUiCard,
            element: String,
            local: GenUiActionResult?,
            messages: List<GenUiActionResult>,
        ): GenUiActionResult? {
            var best: GenUiActionResult? = null
            for (r in messages) {
                if (!r.names(card, element)) continue
                if (best == null || r.at >= best.at) best = r
            }
            val fromMessages = best
            return local?.takeIf { it.names(card, element) && (fromMessages == null || it.at > fromMessages.at) } ?: fromMessages
        }
    }
}

/** How the actions route answered a submission. */
@Immutable
sealed interface SubmitAnswer {
    /** `201`, or `200` for a repeat: the delivered result ([result], null if none came in the answer). */
    data class Taken(val result: GenUiActionResult?) : SubmitAnswer

    /** `409 not_set_up`: a plugin with no active installation yet. */
    data object NotSetUp : SubmitAnswer

    /** `404`, `409 no_origin` or any other 4xx: refused. */
    data object Refused : SubmitAnswer

    /** Unreachable, or a 5xx: send again under the same IDs. Every other 4xx is a refusal. */
    data object Retry : SubmitAnswer
}

/**
 * Submitting a Gen UI action's result (happy-cluster API.md "Gen UI
 * actions"): the request, reading its answer, and what the optimistic
 * message and mark become. A `plugin` element is submitted once its page
 * sees an active installation; a `cluster_secret` one when its form saves.
 */
object GenUiActionSubmit {
    fun path(card: GenUiCard, escape: (String) -> String): String = card.actionsPath(escape)

    /** A plugin's submission: its [id] and [messageId], the same on every retry, and the element's render key. No `secret`. */
    fun pluginBody(id: String, element: String, messageId: String): JsonObject = buildJsonObject {
        put("id", id)
        put("element", element)
        put("messageId", messageId)
    }

    fun answer(status: Int, code: String?, body: JsonElement?): SubmitAnswer = when {
        status in 200..299 -> SubmitAnswer.Taken(GenUiActionResult.parse(body.obj?.get("action")))
        status == 409 && code == "not_set_up" -> SubmitAnswer.NotSetUp
        status >= 500 -> SubmitAnswer.Retry
        else -> SubmitAnswer.Refused
    }

}

/**
 * One tapped `plugin` element's submission, from the tap until it is
 * answered for good: [submission] and [messageId] are made once and sent on
 * every attempt, at most one attempt runs at a time, and once taken or
 * refused nothing is sent again.
 */
class PluginSubmission(
    val card: GenUiCard,
    val element: String,
    val pluginId: String,
    val submission: String,
    val messageId: String,
    /** The one installation the element names; null: any of the plugin's. */
    val installationId: String? = null,
) {
    private var sending = false

    /** Counts attempts, so a retry timed for one that another attempt has since followed does nothing. */
    var attempt = 0
        private set

    /** Taken or refused. */
    var finished = false
        private set

    /** The page saw an active installation: whether it can submit now. */
    @Synchronized
    fun seen(): Boolean = start()

    /** The retry timed after attempt [after] answered [SubmitAnswer.Retry]: whether to send now (no attempt since). */
    @Synchronized
    fun resend(after: Int): Boolean = after == attempt && start()

    /** The computer doesn't take results after all: nothing is ever sent. */
    @Synchronized
    fun refuse() {
        sending = false
        finished = true
    }

    private fun start(): Boolean {
        if (finished || sending) return false
        sending = true
        attempt++
        return true
    }

    /** The attempt ended with [answer]: whether to send again later. */
    @Synchronized
    fun answered(answer: SubmitAnswer): Boolean {
        sending = false
        if (answer is SubmitAnswer.Taken || answer == SubmitAnswer.Refused) finished = true
        return answer == SubmitAnswer.Retry
    }
}
